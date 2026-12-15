package model

import (
	"time"

	"github.com/AnarCom/p-graph/internal/types"
)

type Pipeline struct {
	PipelineID string
	FolderID   *string
	Name       string
	CreatedAt  time.Time
}

type NodeTypeStatus string

const (
	NodeTypeStatusActive     NodeTypeStatus = "active"
	NodeTypeStatusDeprecated NodeTypeStatus = "deprecated"
	NodeTypeStatusDisabled   NodeTypeStatus = "disabled"
)

type ConfigValueType string

const (
	ConfigValueTypeString  ConfigValueType = "string"
	ConfigValueTypeNumber  ConfigValueType = "number"
	ConfigValueTypeInteger ConfigValueType = "integer"
	ConfigValueTypeBoolean ConfigValueType = "boolean"
	ConfigValueTypeArray   ConfigValueType = "array"
	ConfigValueTypeObject  ConfigValueType = "object"
)

type ValidationLocationKind string

const (
	ValidationLocationGraph  ValidationLocationKind = "graph"
	ValidationLocationNode   ValidationLocationKind = "node"
	ValidationLocationPort   ValidationLocationKind = "port"
	ValidationLocationEdge   ValidationLocationKind = "edge"
	ValidationLocationConfig ValidationLocationKind = "config"
)

type NodeCatalog struct {
	CatalogVersion string
	NodeTypes      []NodeTypeDefinition
}

type NodeTypeDefinition struct {
	Type         string
	Version      int32
	Title        string
	Description  *string
	Category     string
	Status       NodeTypeStatus
	Inputs       []InputPortDefinition
	Outputs      []OutputPortDefinition
	ConfigSchema ConfigSchema
}

type InputPortDefinition struct {
	Name           string
	Title          string
	DataType       string
	MinConnections *int32
	MaxConnections *int32
}

type OutputPortDefinition struct {
	Name     string
	Title    string
	DataType string
}

type ConfigSchema struct {
	Schema               *string                         `json:"$schema,omitempty"`
	Type                 string                          `json:"type"`
	Properties           map[string]ConfigPropertySchema `json:"properties"`
	Required             []string                        `json:"required,omitempty"`
	AdditionalProperties *bool                           `json:"additionalProperties,omitempty"`
}

type ConfigPropertySchema struct {
	Type        ConfigValueType    `json:"type"`
	Title       *string            `json:"title,omitempty"`
	Description *string            `json:"description,omitempty"`
	Default     any                `json:"default,omitempty"`
	Enum        []any              `json:"enum,omitempty"`
	Items       *ConfigItemsSchema `json:"items,omitempty"`
}

type ConfigItemsSchema struct {
	Type ConfigValueType `json:"type"`
}

type PipelineDraft struct {
	PipelineID   string
	BaseRevision *int64
	Definition   PipelineDefinition
}

type PipelineDefinition struct {
	SchemaVersion      string
	NodeCatalogVersion string
	Inputs             map[string]PipelineInput
	Nodes              []PipelineNode
	Edges              []PipelineEdge
	UI                 *GraphUI
}

type PipelineInput struct {
	Type     string
	Title    string
	Required bool
}

type PipelineNode struct {
	ID          string
	Type        string
	TypeVersion int32
	Title       *string
	Config      map[string]any
	Inputs      []InputPortDefinition
	Outputs     []OutputPortDefinition
	UI          *NodeUI
}

func (n *PipelineNode) InputPort(name string) *InputPortDefinition {
	for i := range n.Inputs {
		if n.Inputs[i].Name == name {
			return &n.Inputs[i]
		}
	}
	return nil
}

func (n *PipelineNode) OutputPort(name string) *OutputPortDefinition {
	if n.Type == types.ConsolePrint && name == "done" {
		return &OutputPortDefinition{Name: name, Title: "Завершено", DataType: types.ControlPort}
	}
	if n.Type == types.ValueInput {
		if name == types.ValuePort {
			values, _ := n.Config["values"].([]any)
			dataType := types.MultipartPort
			if len(values) == 1 {
				field, _ := values[0].(map[string]any)
				dataType, _ = field["dataType"].(string)
			}
			return &OutputPortDefinition{Name: name, Title: "Выход", DataType: dataType}
		}
		return nil
	}
	for i := range n.Outputs {
		if n.Outputs[i].Name == name {
			return &n.Outputs[i]
		}
	}
	return nil
}

func (n *PipelineNode) UnsupportedPort() (name string, dataType string, found bool) {
	for _, port := range n.Inputs {
		if !types.IsSupportedPortType(port.DataType) {
			return port.Name, port.DataType, true
		}
	}
	for _, port := range n.Outputs {
		if !types.IsSupportedPortType(port.DataType) {
			return port.Name, port.DataType, true
		}
	}
	return "", "", false
}

type EdgeEndpoint struct {
	NodeID string
	Port   string
}

type PipelineEdge struct {
	ID     string
	Source EdgeEndpoint
	Target EdgeEndpoint
}

type NodeContent struct {
	PipelineID  string
	NodeID      string
	ContentType string
	S3Key       string
}

type Position struct {
	X float64
	Y float64
}

type Viewport struct {
	X    float64
	Y    float64
	Zoom float64
}

type NodeUI struct {
	Position *Position
	Extra    map[string]any
}

type GraphUI struct {
	Viewport *Viewport
	Extra    map[string]any
}

type ValidationResult struct {
	Valid  bool
	Issues []ValidationIssue
}

type ValidationIssue struct {
	Code     string
	Message  string
	Location ValidationLocation
}

type ValidationLocation struct {
	Kind       ValidationLocationKind
	NodeID     *string
	EdgeID     *string
	Port       *string
	ConfigPath *string
}
