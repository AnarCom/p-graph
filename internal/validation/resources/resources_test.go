package resources

import (
	"math"
	"reflect"
	"testing"
)

func TestValidate(t *testing.T) {
	limits := Limits{CPU: 4, RAM: "1Gi", VRAM: "0", DiskSpace: "10Gi"}
	if err := limits.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name   string
		config map[string]any
		field  string
	}{
		{"absent", nil, ""},
		{"partial", map[string]any{"cpu": 0.001}, ""},
		{"equal", map[string]any{"bound": "gpu", "cpu": 4, "ram": "1024Mi", "vram": "0", "diskSpace": "10Gi"}, ""},
		{"cpu over", map[string]any{"cpu": 4.001}, "cpu"},
		{"ram over", map[string]any{"ram": "1025Mi"}, "ram"},
		{"vram over", map[string]any{"vram": "1Gi"}, "vram"},
		{"disk over", map[string]any{"diskSpace": "11Gi"}, "diskSpace"},
		{"bound", map[string]any{"bound": "io"}, "bound"},
		{"precision", map[string]any{"cpu": 0.0001}, "cpu"},
		{"nan", map[string]any{"cpu": math.NaN()}, "cpu"},
		{"infinity", map[string]any{"cpu": math.Inf(1)}, "cpu"},
		{"cpu string", map[string]any{"cpu": "1"}, "cpu"},
		{"cpu zero", map[string]any{"cpu": 0}, "cpu"},
		{"ram zero", map[string]any{"ram": "0"}, "ram"},
		{"disk zero", map[string]any{"diskSpace": "0"}, "diskSpace"},
		{"negative", map[string]any{"vram": "-1Gi"}, "vram"},
		{"numeric ram", map[string]any{"ram": 1024}, "ram"},
		{"units", map[string]any{"ram": "1GB"}, "ram"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			issues := Validate(tc.config, &limits)
			if tc.field == "" {
				if len(issues) > 0 {
					t.Fatal(issues)
				}
				return
			}
			if len(issues) != 1 || issues[0].Field != tc.field {
				t.Fatalf("issues=%v", issues)
			}
		})
	}
	for _, field := range []string{"bound", "cpu", "ram", "vram", "diskSpace"} {
		if issues := Validate(map[string]any{field: nil}, &limits); len(issues) != 1 || issues[0].Field != field {
			t.Fatalf("null %s: %v", field, issues)
		}
	}
}

func TestLimits(t *testing.T) {
	for _, limits := range []Limits{{}, {CPU: 1, RAM: "1Gi", VRAM: "0", DiskSpace: "0"}, {CPU: 1, RAM: "1Gi", VRAM: "bad", DiskSpace: "1Gi"}, {CPU: 0.0001, RAM: "1Gi", VRAM: "0", DiskSpace: "1Gi"}} {
		if limits.Validate() == nil {
			t.Fatalf("accepted %+v", limits)
		}
	}
}

func TestRequests(t *testing.T) {
	got, err := Requests(map[string]any{"cpu": 0.125, "ram": "2Gi", "diskSpace": "10Gi", "bound": "gpu", "vram": "8Gi"})
	want := map[string]string{"cpu": "0.125", "memory": "2Gi", "ephemeral-storage": "10Gi"}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, %v", got, err)
	}
	if got, err := Requests(nil); err != nil || len(got) != 0 {
		t.Fatalf("absent: %v, %v", got, err)
	}
	if _, err := Requests(map[string]any{"ram": nil}); err == nil {
		t.Fatal("accepted null")
	}
}

func TestHierarchy(t *testing.T) {
	node := Limits{CPU: 4, RAM: "8Gi", VRAM: "0", DiskSpace: "20Gi"}
	user := Limits{CPU: 8, RAM: "32Gi", VRAM: "0", DiskSpace: "100Gi"}
	if err := ValidateHierarchy(node, user); err != nil {
		t.Fatal(err)
	}
	if err := ValidateHierarchy(node, node); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"cpu", "ram", "vram", "diskSpace"} {
		t.Run(field, func(t *testing.T) {
			n := node
			switch field {
			case "cpu":
				n.CPU = 9
			case "ram":
				n.RAM = "33Gi"
			case "vram":
				n.VRAM = "1Gi"
			case "diskSpace":
				n.DiskSpace = "101Gi"
			}
			if err := ValidateHierarchy(n, user); err == nil {
				t.Fatal("accepted node above user budget")
			}
		})
	}
	if err := ValidateHierarchy(node, Limits{}); err == nil {
		t.Fatal("accepted absent user budget")
	}
}
