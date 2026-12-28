package outputsSvc

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"sync"
)

// outputStream owns both the decoder and the remote object. Closing an HTTP
// response early must release the S3 connection without draining the artifact.
type outputStream struct {
	io.Reader
	source   io.Closer
	decoder  io.Closer
	once     sync.Once
	closeErr error
}

func (s *outputStream) Close() error {
	s.once.Do(func() {
		if s.decoder != nil {
			s.closeErr = s.decoder.Close()
		}
		s.closeErr = errors.Join(s.closeErr, s.source.Close())
	})
	return s.closeErr
}

func (s *outputStream) Read(p []byte) (int, error) {
	n, err := s.Reader.Read(p)
	if err != nil {
		_ = s.Close()
	}
	return n, err
}

func openOutputStream(source io.ReadCloser) (io.ReadCloser, error) {
	buffered := bufio.NewReaderSize(source, 32*1024)
	magic, err := buffered.Peek(2)
	if err != nil && err != io.EOF {
		_ = source.Close()
		return nil, fmt.Errorf("read output artifact: %w", err)
	}
	stream := &outputStream{Reader: buffered, source: source}
	if len(magic) < 2 || magic[0] != 0x1f || magic[1] != 0x8b {
		return stream, nil
	}

	decoder, err := gzip.NewReader(buffered)
	if err != nil {
		_ = stream.Close()
		return nil, fmt.Errorf("%w: open artifact archive: %v", ErrOutputNotFound, err)
	}
	stream.decoder = decoder
	archive := tar.NewReader(decoder)
	for {
		header, err := archive.Next()
		if err != nil {
			_ = stream.Close()
			return nil, fmt.Errorf("%w: read artifact header: %v", ErrOutputNotFound, err)
		}
		if header.Typeflag != tar.TypeReg && header.Typeflag != tar.TypeRegA {
			continue
		}
		stream.Reader = archive
		return stream, nil
	}
}
