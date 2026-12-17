// Package resources validates Python resource requests independently of transport and storage.
package resources

import (
	"encoding/json"
	"fmt"
	"math"
	"strconv"

	"k8s.io/apimachinery/pkg/api/resource"
)

// Limits is the capacity allowed for a single Python task, not a workflow budget.
type Limits struct {
	CPU       float64 `mapstructure:"cpu"`
	RAM       string  `mapstructure:"ram"`
	VRAM      string  `mapstructure:"vram"`
	DiskSpace string  `mapstructure:"disk_space"`
}

type Issue struct{ Field, Message string }

func (l Limits) Validate() error {
	if !validCPU(l.CPU) {
		return fmt.Errorf("cpu must be positive with at most three decimal places")
	}
	for _, f := range []struct {
		name, value string
		zero        bool
	}{{"ram", l.RAM, false}, {"vram", l.VRAM, true}, {"disk_space", l.DiskSpace, false}} {
		if _, err := quantity(f.value, f.zero); err != nil {
			return fmt.Errorf("%s: %w", f.name, err)
		}
	}
	return nil
}

func quantity(s string, zero bool) (resource.Quantity, error) {
	q, err := resource.ParseQuantity(s)
	if err != nil || q.Sign() < 0 || (!zero && q.Sign() == 0) {
		return resource.Quantity{}, fmt.Errorf("invalid resource quantity %q", s)
	}
	return q, nil
}

func validCPU(n float64) bool {
	if math.IsNaN(n) || math.IsInf(n, 0) || n <= 0 {
		return false
	}
	// Decimal comparison avoids accepting sub-millicore requests or float tolerances.
	q, err := resource.ParseQuantity(strconv.FormatFloat(n, 'f', -1, 64))
	if err != nil {
		return false
	}
	return q.AsDec().Scale() <= 3
}

func number(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int32:
		return float64(n), true
	case int64:
		return float64(n), true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	default:
		return 0, false
	}
}

// Validate checks only present fields. A nil limit checks syntax without capacity checks.
func Validate(config map[string]any, limit *Limits) []Issue {
	var issues []Issue
	add := func(field, message string) { issues = append(issues, Issue{field, message}) }
	if raw, present := config["bound"]; present {
		if s, ok := raw.(string); !ok || (s != "cpu" && s != "gpu") {
			add("bound", "must be cpu or gpu")
		}
	}
	if raw, present := config["cpu"]; present {
		n, ok := number(raw)
		if !ok || !validCPU(n) {
			add("cpu", "must be a positive number of vCPUs with at most three decimal places")
		} else if limit != nil && n > limit.CPU {
			add("cpu", fmt.Sprintf("requested %v exceeds maximum %v", n, limit.CPU))
		}
	}
	for _, f := range []struct {
		name string
		zero bool
	}{{"ram", false}, {"vram", true}, {"diskSpace", false}} {
		raw, present := config[f.name]
		if !present {
			continue
		}
		s, ok := raw.(string)
		q, err := quantity(s, f.zero)
		if !ok || err != nil {
			add(f.name, fmt.Sprintf("invalid resource quantity %v", raw))
			continue
		}
		if limit == nil {
			continue
		}
		max := map[string]string{"ram": limit.RAM, "vram": limit.VRAM, "diskSpace": limit.DiskSpace}[f.name]
		capacity, err := resource.ParseQuantity(max)
		if err != nil {
			add(f.name, "invalid configured maximum")
			continue
		}
		if q.Cmp(capacity) > 0 {
			add(f.name, fmt.Sprintf("requested %s exceeds maximum %s", s, max))
		}
	}
	return issues
}

// Requests converts validated, explicitly supplied fields into Kubernetes requests.
func Requests(config map[string]any) (map[string]string, error) {
	if issues := Validate(config, nil); len(issues) > 0 {
		return nil, fmt.Errorf("%s: %s", issues[0].Field, issues[0].Message)
	}
	requests := map[string]string{}
	if raw, present := config["cpu"]; present {
		n, _ := number(raw)
		requests["cpu"] = strconv.FormatFloat(n, 'f', -1, 64)
	}
	for field, key := range map[string]string{"ram": "memory", "diskSpace": "ephemeral-storage"} {
		if raw, present := config[field]; present {
			requests[key] = raw.(string)
		}
	}
	return requests, nil
}

// ValidateHierarchy checks configured per-task capacity against the user's total budget.
// It does not account for active tasks or reserve any resources.
func ValidateHierarchy(node, user Limits) error {
	if err := node.Validate(); err != nil {
		return fmt.Errorf("python_node_resources: %w", err)
	}
	if err := user.Validate(); err != nil {
		return fmt.Errorf("user_compute_resources: %w", err)
	}
	config := map[string]any{"cpu": node.CPU, "ram": node.RAM, "vram": node.VRAM, "diskSpace": node.DiskSpace}
	if issues := Validate(config, &user); len(issues) > 0 {
		return fmt.Errorf("python_node_resources.%s exceeds user_compute_resources: %s", issues[0].Field, issues[0].Message)
	}
	return nil
}
