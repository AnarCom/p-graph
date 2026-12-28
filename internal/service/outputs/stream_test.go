package outputsSvc

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"testing"
)

type trackedSource struct {
	io.Reader
	read   int64
	closes int
}

func (s *trackedSource) Read(p []byte) (int, error) {
	n, e := s.Reader.Read(p)
	s.read += int64(n)
	return n, e
}
func (s *trackedSource) Close() error { s.closes++; return nil }

type zeros struct{}

func (zeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }

func TestRawOutputIsLazyAndCloses(t *testing.T) {
	const size = 64 << 20
	source := &trackedSource{Reader: io.LimitReader(zeros{}, size)}
	stream, err := openOutputStream(source)
	if err != nil {
		t.Fatal(err)
	}
	if source.read > 32*1024 || source.closes != 0 {
		t.Fatal("opening buffered the artifact or closed its source")
	}
	n, err := io.Copy(io.Discard, stream)
	if err != nil || n != size {
		t.Fatalf("read %d: %v", n, err)
	}
	_ = stream.Close()
	if source.closes != 1 {
		t.Fatalf("closed %d times", source.closes)
	}
}

func TestRawShortOutputs(t *testing.T) {
	for _, payload := range []string{"", "x", "plain output"} {
		source := &trackedSource{Reader: bytes.NewBufferString(payload)}
		s, err := openOutputStream(source)
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(s)
		_ = s.Close()
		if err != nil || string(got) != payload || source.closes != 1 {
			t.Fatalf("payload %q: %q, %v, closes %d", payload, got, err, source.closes)
		}
	}
}

func artifact(t *testing.T, size int64) []byte {
	t.Helper()
	var b bytes.Buffer
	gz := gzip.NewWriter(&b)
	tarw := tar.NewWriter(gz)
	if err := tarw.WriteHeader(&tar.Header{Name: "dir/", Mode: 0755, Typeflag: tar.TypeDir}); err != nil {
		t.Fatal(err)
	}
	if size >= 0 {
		if err := tarw.WriteHeader(&tar.Header{Name: "dir/out", Mode: 0600, Size: size}); err != nil {
			t.Fatal(err)
		}
		if _, err := io.CopyN(tarw, zeros{}, size); err != nil {
			t.Fatal(err)
		}
	}
	if err := tarw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestArchiveStreamsFileAndEarlyClose(t *testing.T) {
	const size = 64 << 20
	data := artifact(t, size)
	for _, abort := range []bool{false, true} {
		source := &trackedSource{Reader: bytes.NewReader(data)}
		s, err := openOutputStream(source)
		if err != nil {
			t.Fatal(err)
		}
		if source.read == int64(len(data)) {
			t.Fatal("opening drained the compressed archive")
		}
		if abort {
			_, err = io.CopyN(io.Discard, s, 1024)
		} else {
			var n int64
			n, err = io.Copy(io.Discard, s)
			if n != size {
				t.Fatalf("size %d", n)
			}
		}
		if err != nil {
			t.Fatal(err)
		}
		_ = s.Close()
		_ = s.Close()
		if source.closes != 1 {
			t.Fatalf("closed %d times", source.closes)
		}
	}
}

func TestInvalidArchivesReleaseSource(t *testing.T) {
	for _, data := range [][]byte{{0x1f, 0x8b, 0}, artifact(t, -1)} {
		source := &trackedSource{Reader: bytes.NewReader(data)}
		s, err := openOutputStream(source)
		if s != nil || !errors.Is(err, ErrOutputNotFound) || source.closes != 1 {
			t.Fatalf("stream %v, error %v, closes %d", s, err, source.closes)
		}
	}
}
