package model

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"regexp"
	"strconv"
	"strings"
)

var decimalValue = regexp.MustCompile(`^[+-]?(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)(?:[eE][+-]?[0-9]+)?$`)

func (n *PipelineNode) ValueInputType() string {
	if dataType, ok := n.Config["dataType"].(string); ok {
		return dataType
	}
	return "text"
}

// ValueParameter encodes a value for an Argo parameter.
func (n *PipelineNode) ValueParameter() (string, error) {
	raw, _ := n.Config["value"].(string)
	raw = strings.TrimSpace(raw)
	switch n.ValueInputType() {
	case "text":
		return "", nil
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
		return base64.StdEncoding.EncodeToString(compact.Bytes()), nil
	default:
		return "", fmt.Errorf("неподдерживаемый тип значения %q", n.ValueInputType())
	}
}
