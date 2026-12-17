package runs

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/AnarCom/p-graph/internal/model"
)

func TestPythonTemplateResourceRequests(t *testing.T) {
	for _, tc := range []struct {
		name   string
		config map[string]any
		want   string
	}{
		{"all", map[string]any{"cpu": 0.5, "ram": "2Gi", "diskSpace": "5Gi", "bound": "gpu", "vram": "8Gi"}, `"requests":{"cpu":"0.5","ephemeral-storage":"5Gi","memory":"2Gi"}`},
		{"partial", map[string]any{"ram": "512Mi"}, `"requests":{"memory":"512Mi"}`},
		{"none", nil, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			template, err := pythonTemplate("python", "run", model.PipelineNode{ID: "py", Config: tc.config}, S3Sources{}, nil)
			if err != nil {
				t.Fatal(err)
			}
			data, err := json.Marshal(template)
			if err != nil {
				t.Fatal(err)
			}
			s := string(data)
			if tc.want != "" && !strings.Contains(s, tc.want) {
				t.Fatal(s)
			}
			if tc.want == "" && strings.Contains(s, `"resources"`) {
				t.Fatal(s)
			}
			for _, key := range []string{`"limits"`, `"vram"`, `"bound"`} {
				if strings.Contains(s, key) {
					t.Fatalf("unexpected %s: %s", key, s)
				}
			}
		})
	}
	if _, err := pythonTemplate("py", "run", model.PipelineNode{Config: map[string]any{"cpu": -1}}, S3Sources{}, nil); err == nil {
		t.Fatal("accepted invalid request")
	}
}
