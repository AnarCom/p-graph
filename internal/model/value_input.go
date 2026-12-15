package model

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"

	"github.com/AnarCom/p-graph/internal/types"
)

var decimalValue = regexp.MustCompile(`^[+-]?(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)(?:[eE][+-]?[0-9]+)?$`)
var valueFieldName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

type ValueOutput struct {
	DataType string
	Value    string
}

func (v ValueOutput) TextKey(pipelineID string) string {
	return fmt.Sprintf("value-inputs/%s/%x.txt", pipelineID, sha256.Sum256([]byte(v.Value)))
}

func (n *PipelineNode) ValueOutput() (ValueOutput, error) {
	if len(n.Inputs) != 0 || len(n.Outputs) != 0 {
		return ValueOutput{}, fmt.Errorf("у узла фиксированный выход value, поля задаются в config.values")
	}
	values, ok := n.Config["values"].([]any)
	if !ok || len(values) == 0 {
		return ValueOutput{}, fmt.Errorf("добавьте хотя бы одно поле в config.values")
	}
	fields := make(map[string]any, len(values))
	for i, raw := range values {
		field, _ := raw.(map[string]any)
		name, _ := field["name"].(string)
		title, _ := field["title"].(string)
		if !valueFieldName.MatchString(name) || strings.TrimSpace(title) == "" {
			return ValueOutput{}, fmt.Errorf("некорректное имя или название поля %d", i+1)
		}
		if _, exists := fields[name]; exists {
			return ValueOutput{}, fmt.Errorf("повторяется имя поля %q", name)
		}
		value, ok := field["value"].(string)
		if !ok {
			return ValueOutput{}, fmt.Errorf("для поля %q укажите строковое значение", name)
		}
		dataType, _ := field["dataType"].(string)
		normalized, err := normalizeValue(dataType, value)
		if err != nil {
			return ValueOutput{}, fmt.Errorf("поле %q: %w", name, err)
		}
		if len(values) == 1 {
			if dataType == "json" {
				normalized = base64.StdEncoding.EncodeToString([]byte(normalized))
			}
			return ValueOutput{DataType: dataType, Value: normalized}, nil
		}
		if dataType == "text" {
			fields[name] = normalized
		} else {
			fields[name] = json.RawMessage(normalized)
		}
	}
	combined, err := json.Marshal(fields)
	if err != nil {
		return ValueOutput{}, fmt.Errorf("собрать значения в JSON: %w", err)
	}
	return ValueOutput{DataType: types.MultipartPort, Value: base64.StdEncoding.EncodeToString(combined)}, nil
}

func normalizeValue(dataType, raw string) (string, error) {
	if dataType == "text" {
		return raw, nil
	}
	raw = strings.TrimSpace(raw)
	switch dataType {
	case "integer":
		if value, ok := new(big.Int).SetString(raw, 10); ok {
			return value.String(), nil
		}
		return "", fmt.Errorf("введите целое число")
	case "float":
		if decimalValue.MatchString(raw) {
			value, err := strconv.ParseFloat(strings.ReplaceAll(raw, ",", "."), 64)
			if err == nil && !math.IsInf(value, 0) {
				encoded := strconv.FormatFloat(value, 'g', -1, 64)
				if !strings.ContainsAny(encoded, ".e") {
					encoded += ".0"
				}
				return encoded, nil
			}
		}
		return "", fmt.Errorf("введите конечное число")
	case "boolean":
		if raw == "true" || raw == "false" {
			return raw, nil
		}
		return "", fmt.Errorf("выберите логическое значение")
	case "json":
		var compact bytes.Buffer
		if err := json.Compact(&compact, []byte(raw)); err != nil {
			return "", fmt.Errorf("введите корректный JSON: %w", err)
		}
		return compact.String(), nil
	default:
		return "", fmt.Errorf("неподдерживаемый тип значения %q", dataType)
	}
}
