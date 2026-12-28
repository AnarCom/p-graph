package outputsHandler

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type closingBody struct {
	io.Reader
	closed bool
}

func (b *closingBody) Close() error { b.closed = true; return nil }

type disconnectedWriter struct{ header http.Header }

func (w disconnectedWriter) Header() http.Header       { return w.header }
func (w disconnectedWriter) WriteHeader(int)           {}
func (w disconnectedWriter) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func TestDownloadClosesOnSuccessAndClientDisconnect(t *testing.T) {
	for _, disconnect := range []bool{false, true} {
		body := &closingBody{Reader: strings.NewReader("output")}
		response := streamedOutputResponse{body: body}
		var writer http.ResponseWriter = httptest.NewRecorder()
		if disconnect {
			writer = disconnectedWriter{header: make(http.Header)}
		}
		var err error
		var aborted any
		func() {
			defer func() { aborted = recover() }()
			err = response.VisitDownloadRunOutputResponse(writer)
		}()
		if !body.closed {
			t.Fatal("remote object left open")
		}
		if disconnect && aborted != http.ErrAbortHandler {
			t.Fatalf("abort = %v", aborted)
		}
		if !disconnect {
			if aborted != nil {
				t.Fatalf("unexpected abort: %v", aborted)
			}
			rec := writer.(*httptest.ResponseRecorder)
			if err != nil || rec.Code != 200 || rec.Body.String() != "output" {
				t.Fatalf("response %v, %v", rec, err)
			}
		}
	}
}

type failedSource struct{}

func (failedSource) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

type signalledBody struct {
	io.Reader
	closed chan struct{}
}

func (b signalledBody) Close() error { close(b.closed); return nil }

func TestSourceFailureDoesNotFinishTruncatedHTTPResponse(t *testing.T) {
	closed := make(chan struct{})
	body := signalledBody{Reader: io.MultiReader(strings.NewReader(strings.Repeat("x", 64*1024)), failedSource{}), closed: closed}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if err := (streamedOutputResponse{body: body}).VisitDownloadRunOutputResponse(w); err != nil {
			t.Error(err)
		}
	}))
	defer server.Close()
	response, err := server.Client().Get(server.URL)
	if err == nil {
		_, err = io.ReadAll(response.Body)
		if closeErr := response.Body.Close(); closeErr != nil {
			t.Error(closeErr)
		}
	}
	if err == nil {
		t.Fatal("client accepted truncated output as a complete response")
	}
	<-closed
}
