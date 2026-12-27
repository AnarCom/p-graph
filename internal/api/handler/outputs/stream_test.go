package outputsHandler

import (
	"errors"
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
		err := response.VisitDownloadRunOutputResponse(writer)
		if !body.closed {
			t.Fatal("remote object left open")
		}
		if disconnect && !errors.Is(err, io.ErrClosedPipe) {
			t.Fatalf("error %v", err)
		}
		if !disconnect {
			rec := writer.(*httptest.ResponseRecorder)
			if err != nil || rec.Code != 200 || rec.Body.String() != "output" {
				t.Fatalf("response %v, %v", rec, err)
			}
		}
	}
}
