package pipelineSvc

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"

	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/AnarCom/p-graph/internal/model"
)

const (
	issueCodeUnknownNodeType = "UNKNOWN_NODE_TYPE"
	issueCodeInvalidConfig   = "INVALID_CONFIG"
)

type InvalidDraftError struct {
	Issues []model.ValidationIssue
}

func (e *InvalidDraftError) Error() string {
	return "invalid draft"
}

type draftValidator struct {
	mu       sync.Mutex
	compiled map[string]*jsonschema.Schema
}

func newDraftValidator() *draftValidator {
	return &draftValidator{compiled: make(map[string]*jsonschema.Schema)}
}

func (v *draftValidator) schemaFor(nt model.NodeTypeDefinition) (*jsonschema.Schema, error) {
	key := fmt.Sprintf("%s/%d", nt.Type, nt.Version)

	v.mu.Lock()
	defer v.mu.Unlock()
	if schema, ok := v.compiled[key]; ok {
		return schema, nil
	}

	doc, err := json.Marshal(nt.ConfigSchema)
	if err != nil {
		return nil, fmt.Errorf("marshal config schema of %q: %w", nt.Type, err)
	}
	decoded, err := jsonschema.UnmarshalJSON(bytes.NewReader(doc))
	if err != nil {
		return nil, fmt.Errorf("decode config schema of %q: %w", nt.Type, err)
	}
	compiler := jsonschema.NewCompiler()
	if err := compiler.AddResource(key, decoded); err != nil {
		return nil, fmt.Errorf("load config schema of %q: %w", nt.Type, err)
	}
	schema, err := compiler.Compile(key)
	if err != nil {
		return nil, fmt.Errorf("compile config schema of %q: %w", nt.Type, err)
	}
	v.compiled[key] = schema
	return schema, nil
}

func (v *draftValidator) validateDefinition(def model.PipelineDefinition, catalog model.NodeCatalog) []model.ValidationIssue {
	types := make(map[string]model.NodeTypeDefinition, len(catalog.NodeTypes))
	for _, nt := range catalog.NodeTypes {
		types[nodeTypeKey(nt.Type, nt.Version)] = nt
	}

	var issues []model.ValidationIssue
	for _, node := range def.Nodes {
		nt, ok := types[nodeTypeKey(node.Type, node.TypeVersion)]
		if !ok {
			issues = append(issues, model.ValidationIssue{
				Code:    issueCodeUnknownNodeType,
				Message: fmt.Sprintf("Неизвестный тип узла: %s v%d", node.Type, node.TypeVersion),
				Location: model.ValidationLocation{
					Kind:   model.ValidationLocationNode,
					NodeID: &node.ID,
				},
			})
			continue
		}
		issues = append(issues, v.validateNode(node, nt)...)
	}
	return issues
}

func nodeTypeKey(nodeType string, version int32) string {
	return fmt.Sprintf("%s/%d", nodeType, version)
}

func (v *draftValidator) validateNode(node model.PipelineNode, nt model.NodeTypeDefinition) []model.ValidationIssue {
	schema, err := v.schemaFor(nt)
	if err != nil {
		return []model.ValidationIssue{{
			Code:    issueCodeInvalidConfig,
			Message: err.Error(),
			Location: model.ValidationLocation{
				Kind:   model.ValidationLocationNode,
				NodeID: &node.ID,
			},
		}}
	}

	config := node.Config
	if config == nil {
		config = map[string]any{}
	}
	validateErr := schema.Validate(config)
	if validateErr == nil {
		return nil
	}

	var validationErr *jsonschema.ValidationError
	if !errors.As(validateErr, &validationErr) {
		return []model.ValidationIssue{{
			Code:    issueCodeInvalidConfig,
			Message: validateErr.Error(),
			Location: model.ValidationLocation{
				Kind:   model.ValidationLocationNode,
				NodeID: &node.ID,
			},
		}}
	}

	var issues []model.ValidationIssue
	for _, leaf := range leafErrors(validationErr) {
		configPath := "/" + strings.Join(leaf.InstanceLocation, "/")
		issues = append(issues, model.ValidationIssue{
			Code:    issueCodeInvalidConfig,
			Message: leaf.Error(),
			Location: model.ValidationLocation{
				Kind:       model.ValidationLocationConfig,
				NodeID:     &node.ID,
				ConfigPath: &configPath,
			},
		})
	}
	return issues
}

func leafErrors(err *jsonschema.ValidationError) []*jsonschema.ValidationError {
	if len(err.Causes) == 0 {
		return []*jsonschema.ValidationError{err}
	}
	var leaves []*jsonschema.ValidationError
	for _, cause := range err.Causes {
		leaves = append(leaves, leafErrors(cause)...)
	}
	return leaves
}
