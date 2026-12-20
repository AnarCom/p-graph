package runs

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"testing"

	"github.com/AnarCom/p-graph/internal/model"
	runSvc "github.com/AnarCom/p-graph/internal/service/run"
	"github.com/AnarCom/p-graph/internal/types"
)

func TestScalarPortsUseParameters(t *testing.T) {
	portTypes := []string{"integer", "float", "boolean", "text", "artifact.file"}
	producer := model.PipelineNode{ID: "producer", Type: types.Python}
	consumer := model.PipelineNode{ID: "consumer", Type: types.Python}
	var edges []model.PipelineEdge
	portNames := []string{"count", "ratio", "enabled", "message", "file_in"}
	for i, name := range portNames {
		producer.Outputs = append(producer.Outputs, model.OutputPortDefinition{Name: name, DataType: portTypes[i]})
		consumer.Inputs = append(consumer.Inputs, model.InputPortDefinition{Name: name, DataType: portTypes[i]})
		edges = append(edges, model.PipelineEdge{
			ID: name, Source: model.EdgeEndpoint{NodeID: producer.ID, Port: name},
			Target: model.EdgeEndpoint{NodeID: consumer.ID, Port: name},
		})
	}
	consumer.Inputs[1].DataType = "any"
	def := model.PipelineDefinition{Nodes: []model.PipelineNode{producer, consumer}, Edges: edges}
	contents := map[string]model.NodeContent{"producer": {S3Key: "producer.py"}, "consumer": {S3Key: "consumer.py"}}
	manifest, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{})
	if err != nil {
		t.Fatal(err)
	}
	var wf workflow
	if err := json.Unmarshal(manifest, &wf); err != nil {
		t.Fatal(err)
	}
	templates := make(map[string]workflowTemplate)
	for _, template := range wf.Spec.Templates {
		templates[template.Name] = template
	}
	output := templates["node-producer"].Outputs
	inputTemplate := templates["node-consumer"]
	task := templates[mainTemplateName].DAG.Tasks[1]
	if len(output.Artifacts) != 2 || output.Artifacts[0].Name != "message" || output.Artifacts[1].Name != "file_in" {
		t.Fatalf("unexpected output artifacts: %+v", output.Artifacts)
	}
	if len(task.Arguments.Artifacts) != 3 || len(task.Dependencies) != 1 || task.Dependencies[0] != "producer" {
		t.Fatalf("unexpected consumer task: %+v", task)
	}
	if len(output.Parameters) != 3 || len(inputTemplate.Inputs.Parameters) != 3 || len(task.Arguments.Parameters) != 3 {
		t.Fatal("expected three parameters on the producer, consumer and task arguments")
	}
	for i, name := range portNames[:3] {
		param := output.Parameters[i]
		if param.Name != name || param.ValueFrom == nil || param.ValueFrom.Path != "/outputs/"+name {
			t.Fatalf("unexpected output parameter: %+v", param)
		}
		arg := task.Arguments.Parameters[i]
		if arg.Name != name || arg.Value != "{{tasks.producer.outputs.parameters."+name+"}}" {
			t.Fatalf("unexpected task argument: %+v", arg)
		}
	}
	env := make(map[string]string)
	for _, entry := range inputTemplate.Container.Env {
		env[entry.Name] = entry.Value
	}
	if env["PGRAPH_INPUTS"] != `["message","file_in"]` {
		t.Fatalf("expected only artifact input names, got %s", env["PGRAPH_INPUTS"])
	}
	if env["PGRAPH_VALUE_ratio"] != "{{inputs.parameters.ratio}}" || env["PGRAPH_PARAMETER_INPUTS"] != `{"count":"integer","enabled":"boolean","ratio":"float"}` {
		t.Fatalf("unexpected consumer parameter environment: %+v", env)
	}

	def.Nodes[1].Inputs[0].DataType = "float"
	if _, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("integer connected to float: expected invalid pipeline, got %v", err)
	}
	def.Nodes[1].Inputs[0].DataType = "number"
	def.Nodes[0].Outputs[0].DataType = "number"
	if _, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("number port: expected invalid pipeline, got %v", err)
	}
}

func TestValueInputSendsSingleFieldWithItsOwnType(t *testing.T) {
	const text = "Привет\n{{workflow.name}}"
	tests := []struct {
		dataType string
		value    string
		want     string
	}{
		{dataType: "boolean", value: "false", want: "false"},
		{dataType: "integer", value: "9007199254740993", want: "9007199254740993"},
		{dataType: "float", value: "2,5", want: "2.5"},
		{dataType: "json", value: `[1, true]`, want: base64.StdEncoding.EncodeToString([]byte(`[1,true]`))},
		{dataType: "text", value: text},
	}
	for _, test := range tests {
		t.Run(test.dataType, func(t *testing.T) {
			def := model.PipelineDefinition{
				Nodes: []model.PipelineNode{
					{ID: "value", Type: types.ValueInput, Config: map[string]any{
						"values": []any{map[string]any{
							"name": "field", "title": "Field", "dataType": test.dataType, "value": test.value,
						}},
					}},
					{ID: "consumer", Type: types.Python, Inputs: []model.InputPortDefinition{
						{Name: "input", DataType: test.dataType},
					}},
				},
				Edges: []model.PipelineEdge{{
					Source: model.EdgeEndpoint{NodeID: "value", Port: types.ValuePort},
					Target: model.EdgeEndpoint{NodeID: "consumer", Port: "input"},
				}},
			}
			contents := map[string]model.NodeContent{"consumer": {S3Key: "consumer.py"}}
			manifest, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{InputsBucket: "inputs"})
			if err != nil {
				t.Fatal(err)
			}
			var wf workflow
			if err := json.Unmarshal(manifest, &wf); err != nil {
				t.Fatal(err)
			}
			args := wf.Spec.Templates[len(wf.Spec.Templates)-1].DAG.Tasks[0].Arguments
			if test.dataType == "text" {
				key := (model.ValueOutput{Value: text}).TextKey("pipeline")
				if len(args.Parameters) != 0 || len(args.Artifacts) != 2 ||
					args.Artifacts[1].Name != "input" || args.Artifacts[1].S3 == nil ||
					args.Artifacts[1].S3.Key != key || args.Artifacts[1].S3.Bucket != "inputs" {
					t.Fatalf("expected one text artifact, got %+v", args)
				}
				return
			}
			if len(args.Artifacts) != 1 || len(args.Parameters) != 1 ||
				args.Parameters[0].Name != "input" || args.Parameters[0].Value != test.want {
				t.Fatalf("expected parameter %q, got %+v", test.want, args)
			}
		})
	}
}

func TestValueInputSendsAllValuesThroughOneMultipartPort(t *testing.T) {
	def := model.PipelineDefinition{
		Nodes: []model.PipelineNode{
			{
				ID: "settings", Type: types.ValueInput,
				Config: map[string]any{"values": []any{
					map[string]any{"name": "count", "title": "Count", "dataType": "integer", "value": "9007199254740993"},
					map[string]any{"name": "message", "title": "Message", "dataType": "text", "value": "Привет\n{{workflow.name}}"},
					map[string]any{"name": "enabled", "title": "Enabled", "dataType": "boolean", "value": "false"},
					map[string]any{"name": "ratio", "title": "Ratio", "dataType": "float", "value": "2,5"},
					map[string]any{"name": "payload", "title": "Payload", "dataType": "json", "value": `{"items":[true,null,3]}`},
				}},
			},
			{ID: "consumer", Type: types.Python, Inputs: []model.InputPortDefinition{
				{Name: "settings", DataType: types.MultipartPort},
			}},
		},
		Edges: []model.PipelineEdge{{
			Source: model.EdgeEndpoint{NodeID: "settings", Port: types.ValuePort},
			Target: model.EdgeEndpoint{NodeID: "consumer", Port: "settings"},
		}},
	}
	contents := map[string]model.NodeContent{"consumer": {S3Key: "consumer.py"}}
	manifest, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{})
	if err != nil {
		t.Fatal(err)
	}
	var wf workflow
	if err := json.Unmarshal(manifest, &wf); err != nil {
		t.Fatal(err)
	}
	args := wf.Spec.Templates[len(wf.Spec.Templates)-1].DAG.Tasks[0].Arguments
	if len(args.Artifacts) != 1 || len(args.Parameters) != 1 || args.Parameters[0].Name != "settings" {
		t.Fatalf("expected one multipart parameter and the script artifact, got %+v", args)
	}
	decoded, err := base64.StdEncoding.DecodeString(args.Parameters[0].Value)
	const want = `{"count":9007199254740993,"enabled":false,"message":"Привет\n{{workflow.name}}","payload":{"items":[true,null,3]},"ratio":2.5}`
	if err != nil || string(decoded) != want {
		t.Fatalf("combined value = %s, error = %v", decoded, err)
	}
	def.Nodes[1].Inputs[0].DataType = "json"
	if _, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("expected a multipart output connected to a JSON input to be rejected, got %v", err)
	}
	def.Nodes[1].Inputs[0].DataType = types.MultipartPort
	def.Nodes[1].Inputs = append(def.Nodes[1].Inputs, model.InputPortDefinition{Name: "second", DataType: types.MultipartPort})
	def.Edges = append(def.Edges, model.PipelineEdge{
		Source: model.EdgeEndpoint{NodeID: "settings", Port: types.ValuePort},
		Target: model.EdgeEndpoint{NodeID: "consumer", Port: "second"},
	})
	if _, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("expected a second value-input edge to be rejected, got %v", err)
	}
}

func TestControlPortsOrderTasksWithoutFiles(t *testing.T) {
	def := model.PipelineDefinition{
		Nodes: []model.PipelineNode{
			{ID: "text", Type: types.FileInput, Config: map[string]any{"inputName": "text"}},
			{ID: "print", Type: types.ConsolePrint},
			{ID: "first", Type: types.Python,
				Inputs:  []model.InputPortDefinition{{Name: "printed", DataType: "control"}},
				Outputs: []model.OutputPortDefinition{{Name: "done", DataType: "control"}},
			},
			{ID: "second", Type: types.Python, Inputs: []model.InputPortDefinition{{Name: "go", DataType: "control"}}},
		},
		Edges: []model.PipelineEdge{
			{ID: "text", Source: model.EdgeEndpoint{NodeID: "text", Port: "file"}, Target: model.EdgeEndpoint{NodeID: "print", Port: "text"}},
			{ID: "printed", Source: model.EdgeEndpoint{NodeID: "print", Port: "done"}, Target: model.EdgeEndpoint{NodeID: "first", Port: "printed"}},
			{ID: "next", Source: model.EdgeEndpoint{NodeID: "first", Port: "done"}, Target: model.EdgeEndpoint{NodeID: "second", Port: "go"}},
		},
	}
	contents := map[string]model.NodeContent{
		"first": {S3Key: "first.py"}, "second": {S3Key: "second.py"},
	}
	inputs := map[string]model.Artifact{"text": {S3Key: "input.txt"}}
	manifest, err := buildWorkflow(def, "pipeline", 1, "run", inputs, contents, S3Sources{})
	if err != nil {
		t.Fatal(err)
	}
	var wf workflow
	if err := json.Unmarshal(manifest, &wf); err != nil {
		t.Fatal(err)
	}
	for _, template := range wf.Spec.Templates {
		if template.Name != "node-first" && template.Name != "node-second" {
			continue
		}
		if len(template.Inputs.Artifacts) != 1 || len(template.Inputs.Parameters) != 0 || len(template.Outputs.Artifacts)+len(template.Outputs.Parameters) != 0 {
			t.Fatalf("unexpected control payload on %s", template.Name)
		}
		for _, env := range template.Container.Env {
			if env.Name == "PGRAPH_OUTPUTS" && env.Value != "[]" {
				t.Fatalf("expected no file for control outputs, got %q", env.Value)
			}
		}
	}
	tasks := wf.Spec.Templates[len(wf.Spec.Templates)-1].DAG.Tasks
	if len(tasks) != 3 || len(tasks[1].Dependencies) != 1 || tasks[1].Dependencies[0] != "print" || len(tasks[2].Dependencies) != 1 || tasks[2].Dependencies[0] != "first" {
		t.Fatalf("unexpected control dependencies: %+v", tasks)
	}
	def.Nodes[3].Inputs[0].DataType = "any"
	if _, err := buildWorkflow(def, "pipeline", 1, "run", inputs, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("control connected to a data input: expected invalid pipeline, got %v", err)
	}
}
