package scheduler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
)

func TestRegisterUsesStatusWithoutBody(t *testing.T) {
	identity := gen.RunnerRegistration{
		RunId:   "run",
		NodeId:  "node",
		Address: "127.0.0.1",
		Port:    8081,
	}
	tests := []struct {
		name     string
		status   int
		cancel   bool
		hasError bool
	}{
		{"registered", http.StatusNoContent, false, false},
		{"already cancelling", http.StatusAccepted, true, false},
		{"refused", http.StatusConflict, false, true},
		{"unavailable", http.StatusServiceUnavailable, false, true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/internal/runners/register" {
					t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
				}

				var payload gen.RunnerRegistration
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload != identity {
					t.Errorf("registration payload = %+v, err = %v", payload, err)
				}

				w.WriteHeader(tt.status)
			}))
			defer server.Close()

			registry, err := NewRegisterClient(server.URL, identity)
			if err != nil {
				t.Fatal(err)
			}

			cancel, err := registry.Register(t.Context())
			if cancel != tt.cancel || (err != nil) != tt.hasError {
				t.Fatalf("register = (%t, %v), want cancel=%t and error=%t", cancel, err, tt.cancel, tt.hasError)
			}
		})
	}
}
