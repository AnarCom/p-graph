package nodeserver

import (
	"net/http"
	"net/http/httptest"
	"testing"

	gen "github.com/AnarCom/p-graph/internal/api/gen/nodeserver"
)

type cancelResult bool

func (c cancelResult) Cancel() bool {
	return bool(c)
}

func TestCancelResponse(t *testing.T) {
	tests := []struct {
		status   int
		accepted bool
	}{
		{http.StatusAccepted, true},
		{http.StatusConflict, false},
	}

	for _, tt := range tests {
		handler := gen.Handler(gen.NewStrictHandler(NewHandler(cancelResult(tt.accepted)), nil))
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/cancel", nil))

		if response.Code != tt.status {
			t.Errorf("cancel returned %d, want %d", response.Code, tt.status)
		}
	}
}
