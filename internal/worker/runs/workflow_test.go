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

func TestValueInputSuppliesParametersAndText(t *testing.T) {
	const payload = `{"note":"$(PGRAPH_RUN_ID) {{workflow.name}} Привет"}`
	wantParameters := map[string]string{
		"count": "9007199254740993", "ratio": "2.5", "enabled": "false",
		"payload": base64.StdEncoding.EncodeToString([]byte(payload)),
	}
	values := []struct{ name, dataType, value string }{
		{"count", "integer", "9007199254740993"},
		{"ratio", "float", "2,5"},
		{"enabled", "boolean", "false"},
		{"payload", "json", payload},
		{"message", "text", ""},
	}
	consumer := model.PipelineNode{ID: "consumer", Type: types.Python}
	var def model.PipelineDefinition
	for _, value := range values {
		def.Nodes = append(def.Nodes, model.PipelineNode{
			ID: value.name, Type: types.ValueInput,
			Config: map[string]any{"dataType": value.dataType, "value": value.value},
		})
		def.Edges = append(def.Edges, model.PipelineEdge{
			ID: value.name, Source: model.EdgeEndpoint{NodeID: value.name, Port: types.ValuePort},
			Target: model.EdgeEndpoint{NodeID: consumer.ID, Port: value.name},
		})
		consumer.Inputs = append(consumer.Inputs, model.InputPortDefinition{Name: value.name, DataType: value.dataType})
	}
	def.Nodes = append(def.Nodes, consumer)
	contents := map[string]model.NodeContent{"consumer": {S3Key: "consumer.py"}, "message": {S3Key: "message.txt"}}
	manifest, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{})
	if err != nil {
		t.Fatal(err)
	}
	var wf workflow
	if err := json.Unmarshal(manifest, &wf); err != nil {
		t.Fatal(err)
	}
	tasks := wf.Spec.Templates[len(wf.Spec.Templates)-1].DAG.Tasks
	if len(tasks) != 1 || len(tasks[0].Dependencies) != 0 {
		t.Fatalf("expected only the consuming task, got %+v", tasks)
	}
	args := tasks[0].Arguments
	if len(args.Artifacts) != 2 || args.Artifacts[1].S3.Key != "message.txt" {
		t.Fatalf("unexpected artifact arguments: %+v", args.Artifacts)
	}
	if len(args.Parameters) != len(wantParameters) {
		t.Fatalf("unexpected parameter arguments: %+v", args.Parameters)
	}
	for _, parameter := range args.Parameters {
		if parameter.Value != wantParameters[parameter.Name] {
			t.Fatalf("unexpected parameter argument: %+v", parameter)
		}
	}
	def.Nodes[0].Config["value"] = "1.5"
	if _, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("fractional integer input: expected invalid pipeline, got %v", err)
	}
}

func TestControlPortsOrderTasksWithoutFiles(t *testing.T) {
	def := model.PipelineDefinition{
		Nodes: []model.PipelineNode{
			{ID: "text", Type: types.ValueInput, Config: map[string]any{"dataType": "text"}},
			{ID: "print", Type: types.ConsolePrint},
			{ID: "first", Type: types.Python,
				Inputs:  []model.InputPortDefinition{{Name: "printed", DataType: "control"}},
				Outputs: []model.OutputPortDefinition{{Name: "done", DataType: "control"}},
			},
			{ID: "second", Type: types.Python, Inputs: []model.InputPortDefinition{{Name: "go", DataType: "control"}}},
		},
		Edges: []model.PipelineEdge{
			{ID: "text", Source: model.EdgeEndpoint{NodeID: "text", Port: "value"}, Target: model.EdgeEndpoint{NodeID: "print", Port: "text"}},
			{ID: "printed", Source: model.EdgeEndpoint{NodeID: "print", Port: "done"}, Target: model.EdgeEndpoint{NodeID: "first", Port: "printed"}},
			{ID: "next", Source: model.EdgeEndpoint{NodeID: "first", Port: "done"}, Target: model.EdgeEndpoint{NodeID: "second", Port: "go"}},
		},
	}
	contents := map[string]model.NodeContent{
		"text": {S3Key: "input.txt"}, "first": {S3Key: "first.py"}, "second": {S3Key: "second.py"},
	}
	manifest, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{})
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
			if env.Name == "PGRAPH_OUTPUTS" && env.Value != "" {
				t.Fatalf("expected no file for control outputs, got %q", env.Value)
			}
		}
	}
	tasks := wf.Spec.Templates[len(wf.Spec.Templates)-1].DAG.Tasks
	if len(tasks) != 3 || len(tasks[1].Dependencies) != 1 || tasks[1].Dependencies[0] != "print" || len(tasks[2].Dependencies) != 1 || tasks[2].Dependencies[0] != "first" {
		t.Fatalf("unexpected control dependencies: %+v", tasks)
	}
	def.Nodes[3].Inputs[0].DataType = "any"
	if _, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("control connected to a data input: expected invalid pipeline, got %v", err)
	}
	def.Nodes[3].Inputs[0].DataType = "control"
	def.Nodes[0].Config["dataType"] = "control"
	if _, err := buildWorkflow(def, "pipeline", 1, "run", nil, contents, S3Sources{}); !errors.Is(err, runSvc.ErrInvalidPipeline) {
		t.Fatalf("control value input: expected invalid pipeline, got %v", err)
	}
}
