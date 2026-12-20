package runs

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/AnarCom/p-graph/internal/model"
	runSvc "github.com/AnarCom/p-graph/internal/service/run"
	"github.com/AnarCom/p-graph/internal/types"
	resources "github.com/AnarCom/p-graph/internal/validation/resources"
)

const (
	defaultPythonVersion = "3.12"
	pythonRunnerImage    = "pgraph-python-runner"
	runnerArtifactMode   = 0o644

	codePath         = "/code.py"
	inputPathPrefix  = "/inputs/"
	outputDir        = "/outputs"
	outputVolumeName = "runner-outputs"

	consolePrintTemplateName = "console-print"
	mainTemplateName         = "main"
)

const runnerPodSpecPatch = `
securityContext:
  fsGroup: 10001
volumes:
  - name: no-service-account
    emptyDir: {}
containers:
  - name: main
    volumeMounts:
      - name: no-service-account
        mountPath: /var/run/secrets/kubernetes.io/serviceaccount
        readOnly: true
`

type S3Sources struct {
	Endpoint        string
	Insecure        bool
	CodeBucket      string
	InputsBucket    string
	OutputsBucket   string
	CallbackBaseURL string
}

type workflow struct {
	APIVersion string           `json:"apiVersion"`
	Kind       string           `json:"kind"`
	Metadata   workflowMetadata `json:"metadata"`
	Spec       workflowSpec     `json:"spec"`
}

type workflowMetadata struct {
	GenerateName string            `json:"generateName"`
	Labels       map[string]string `json:"labels"`
}

type workflowSpec struct {
	ServiceAccountName string                  `json:"serviceAccountName"`
	Entrypoint         string                  `json:"entrypoint"`
	Templates          []workflowTemplate      `json:"templates"`
	Volumes            []workflowVolume        `json:"volumes,omitempty"`
	Hooks              map[string]workflowHook `json:"hooks,omitempty"`
}

type workflowVolume struct {
	Name     string   `json:"name"`
	EmptyDir struct{} `json:"emptyDir"`
}

type workflowHook struct {
	Expression string `json:"expression,omitempty"`
	Template   string `json:"template"`
}
type templateParameter struct {
	Name      string              `json:"name"`
	Value     string              `json:"value,omitempty"`
	ValueFrom *parameterValueFrom `json:"valueFrom,omitempty"`
}
type parameterValueFrom struct {
	Path string `json:"path"`
}
type taskHook struct {
	Expression string        `json:"expression"`
	Template   string        `json:"template"`
	Arguments  hookArguments `json:"arguments"`
}
type hookArguments struct {
	Parameters []templateParameter `json:"parameters"`
}
type httpSpec struct {
	Method  string       `json:"method"`
	URL     string       `json:"url"`
	Body    string       `json:"body"`
	Headers []httpHeader `json:"headers"`
}
type httpHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

type workflowArtifact struct {
	Name string      `json:"name"`
	S3   *s3Artifact `json:"s3,omitempty"`
	Path string      `json:"path,omitempty"`
	From string      `json:"from,omitempty"`
	Mode int         `json:"mode,omitempty"`
}

type s3Artifact struct {
	Endpoint        string       `json:"endpoint"`
	Bucket          string       `json:"bucket"`
	Key             string       `json:"key"`
	AccessKeySecret secretKeyRef `json:"accessKeySecret"`
	SecretKeySecret secretKeyRef `json:"secretKeySecret"`
	Insecure        bool         `json:"insecure"`
}

type secretKeyRef struct {
	Name string `json:"name"`
	Key  string `json:"key"`
}

const (
	minioSecretName   = "minio-root"
	minioAccessKeyKey = "rootUser"
	minioSecretKeyKey = "rootPassword"
)

type workflowTemplate struct {
	Name         string         `json:"name"`
	Inputs       *templateIO    `json:"inputs,omitempty"`
	Outputs      *templateIO    `json:"outputs,omitempty"`
	Container    *containerSpec `json:"container,omitempty"`
	PodSpecPatch string         `json:"podSpecPatch,omitempty"`
	DAG          *dagSpec       `json:"dag,omitempty"`
	HTTP         *httpSpec      `json:"http,omitempty"`
}

type dagSpec struct {
	Tasks    []dagTask `json:"tasks"`
	FailFast *bool     `json:"failFast,omitempty"`
}

type dagTask struct {
	Name         string              `json:"name"`
	Dependencies []string            `json:"dependencies,omitempty"`
	Template     string              `json:"template"`
	Arguments    *templateIO         `json:"arguments,omitempty"`
	Hooks        map[string]taskHook `json:"hooks,omitempty"`
}

type templateIO struct {
	Artifacts  []workflowArtifact  `json:"artifacts,omitempty"`
	Parameters []templateParameter `json:"parameters,omitempty"`
}

type containerResources struct {
	Requests map[string]string `json:"requests"`
}

type containerSpec struct {
	Resources    *containerResources    `json:"resources,omitempty"`
	Image        string                 `json:"image"`
	Command      []string               `json:"command"`
	Args         []string               `json:"args,omitempty"`
	Env          []containerEnv         `json:"env,omitempty"`
	VolumeMounts []containerVolumeMount `json:"volumeMounts,omitempty"`
}

type containerVolumeMount struct {
	Name      string `json:"name"`
	MountPath string `json:"mountPath"`
}

type containerEnv struct {
	Name      string           `json:"name"`
	Value     string           `json:"value,omitempty"`
	ValueFrom *containerEnvRef `json:"valueFrom,omitempty"`
}
type containerEnvRef struct {
	FieldRef *containerFieldRef `json:"fieldRef,omitempty"`
}
type containerFieldRef struct {
	FieldPath string `json:"fieldPath"`
}

var taskNameRe = regexp.MustCompile(`[^a-zA-Z0-9-]`)
var parameterPortName = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)

func taskName(nodeID string) string {
	return taskNameRe.ReplaceAllString(nodeID, "-")
}

func buildWorkflow(def model.PipelineDefinition, pipelineID string, revision int32, runID string, inputs map[string]model.Artifact, contents map[string]model.NodeContent, sources S3Sources) (json.RawMessage, error) {
	tasks := make([]dagTask, 0, len(def.Nodes))
	taskIndex := make(map[string]int, len(def.Nodes))
	var templates []workflowTemplate
	values := make(map[string]model.ValueOutput)
	consolePrintAdded := false
	endCount := 0

	for _, node := range def.Nodes {
		if name, dataType, found := node.UnsupportedPort(); found {
			return nil, fmt.Errorf("%w: node %q port %q has unsupported type %q", runSvc.ErrInvalidPipeline, node.ID, name, dataType)
		}
		switch node.Type {
		case types.FileInput:
		case types.ValueInput:
			nodeValue, err := node.ValueOutput()
			if err != nil {
				return nil, fmt.Errorf("%w: node %q: %v", runSvc.ErrInvalidPipeline, node.ID, err)
			}
			values[node.ID] = nodeValue
		case types.End:
			endCount++
			if endCount > 1 {
				return nil, fmt.Errorf("%w: pipeline has more than one end node", runSvc.ErrInvalidPipeline)
			}
		case types.ConsolePrint:
			if !consolePrintAdded {
				templates = append(templates, consolePrintTemplate())
				consolePrintAdded = true
			}
			tasks = append(tasks, dagTask{
				Name:      taskName(node.ID),
				Template:  consolePrintTemplateName,
				Arguments: &templateIO{},
				Hooks:     nodeHooks(taskName(node.ID), node.ID),
			})
			taskIndex[node.ID] = len(tasks) - 1
		case types.Python:
			content, ok := contents[node.ID]
			if !ok {
				return nil, fmt.Errorf("%w: %s", runSvc.ErrNodeContentNotFound, node.ID)
			}
			tasks = append(tasks, dagTask{
				Name:      taskName(node.ID),
				Template:  "node-" + taskName(node.ID),
				Arguments: &templateIO{Artifacts: []workflowArtifact{codeArtifact(sources, content)}},
				Hooks:     nodeHooks(taskName(node.ID), node.ID),
			})
			taskIndex[node.ID] = len(tasks) - 1
		default:
			return nil, fmt.Errorf("%w: %s", runSvc.ErrUnsupportedNodeType, node.Type)
		}
	}

	if len(tasks) == 0 {
		return nil, fmt.Errorf("%w: pipeline has no runnable nodes", runSvc.ErrInvalidPipeline)
	}

	connected := make(map[string]bool)
	valueConnections := make(map[string]bool)
	parameterInputs := make(map[string]map[string]string)
	for _, edge := range def.Edges {
		src := findNode(def, edge.Source.NodeID)
		if src == nil {
			return nil, fmt.Errorf("edge %q references unknown node %q", edge.ID, edge.Source.NodeID)
		}
		dst := findNode(def, edge.Target.NodeID)
		if dst == nil {
			return nil, fmt.Errorf("edge %q references unknown node %q", edge.ID, edge.Target.NodeID)
		}

		portKey := dst.ID + "/" + edge.Target.Port
		if connected[portKey] {
			return nil, fmt.Errorf("%w: port %q of node %q already connected", runSvc.ErrInvalidPipeline, edge.Target.Port, dst.ID)
		}
		connected[portKey] = true
		output := src.OutputPort(edge.Source.Port)
		input := dst.InputPort(edge.Target.Port)
		if output == nil && (src.Type == types.ValueInput || src.Type == types.ConsolePrint) {
			return nil, fmt.Errorf("%w: node %q has no output %q", runSvc.ErrInvalidPipeline, src.ID, edge.Source.Port)
		}
		if src.Type == types.ValueInput {
			if valueConnections[src.ID] {
				return nil, fmt.Errorf("%w: value-input %q has more than one outgoing connection", runSvc.ErrInvalidPipeline, src.ID)
			}
			valueConnections[src.ID] = true
		}
		var sourceType, targetType string
		if output != nil {
			sourceType = output.DataType
		}
		if input != nil {
			targetType = input.DataType
		}
		if !types.ExecutionPortsCompatible(sourceType, targetType) {
			return nil, fmt.Errorf("%w: edge %q has incompatible port types", runSvc.ErrInvalidPipeline, edge.ID)
		}

		if dst.Type == types.End {
			if sourceType == types.ControlPort {
				return nil, fmt.Errorf("%w: control edge %q cannot be a pipeline result", runSvc.ErrInvalidPipeline, edge.ID)
			}
			if input == nil {
				return nil, fmt.Errorf("%w: node %q has no input %q", runSvc.ErrInvalidPipeline, dst.ID, edge.Target.Port)
			}
			switch src.Type {
			case types.Python:
				if output == nil {
					return nil, fmt.Errorf("%w: node %q has no output %q", runSvc.ErrInvalidPipeline, src.ID, edge.Source.Port)
				}
			case types.FileInput:
				if _, ok := src.Config["inputName"].(string); !ok {
					return nil, fmt.Errorf("node %q has no inputName config", src.ID)
				}
			case types.ValueInput:
			default:
				return nil, fmt.Errorf("%w: end node %q cannot read results from %q", runSvc.ErrInvalidPipeline, dst.ID, src.Type)
			}
			continue
		}

		idx, ok := taskIndex[dst.ID]
		if !ok {
			return nil, fmt.Errorf("%w: edge %q targets non-runnable node %q", runSvc.ErrInvalidPipeline, edge.ID, dst.ID)
		}
		task := &tasks[idx]
		if sourceType == types.ControlPort {
			if _, ok := taskIndex[src.ID]; !ok {
				return nil, fmt.Errorf("%w: invalid control source %q", runSvc.ErrInvalidPipeline, src.ID)
			}
			addDependency(task, src.ID)
			continue
		}
		if (src.Type == types.ValueInput || src.Type == types.Python) && types.IsParameterPort(sourceType) {
			if dst.Type != types.Python || input == nil {
				return nil, fmt.Errorf("%w: edge %q requires a Python input or a pipeline result", runSvc.ErrInvalidPipeline, edge.ID)
			}
			parameter := values[src.ID].Value
			if src.Type == types.Python {
				addDependency(task, src.ID)
				parameter = fmt.Sprintf("{{tasks.%s.outputs.parameters.%s}}", taskName(src.ID), output.Name)
			}
			if parameterInputs[dst.ID] == nil {
				parameterInputs[dst.ID] = make(map[string]string)
			}
			parameterInputs[dst.ID][input.Name] = sourceType
			task.Arguments.Parameters = append(task.Arguments.Parameters, templateParameter{Name: input.Name, Value: parameter})
			continue
		}

		switch src.Type {
		case types.FileInput:
			inputName, ok := src.Config["inputName"].(string)
			if !ok {
				return nil, fmt.Errorf("node %q has no inputName config", src.ID)
			}
			artifact, ok := inputs[inputName]
			if !ok {
				return nil, fmt.Errorf("%w: %s", runSvc.ErrMissingInput, inputName)
			}
			task.Arguments.Artifacts = append(task.Arguments.Artifacts, workflowArtifact{
				Name: edge.Target.Port,
				S3:   s3Spec(sources, sources.InputsBucket, artifact.S3Key),
			})
		case types.ValueInput:
			task.Arguments.Artifacts = append(task.Arguments.Artifacts, workflowArtifact{
				Name: edge.Target.Port,
				S3:   s3Spec(sources, sources.InputsBucket, values[src.ID].TextKey(pipelineID)),
			})
		case types.Python:
			if output == nil {
				return nil, fmt.Errorf("%w: node %q has no output %q", runSvc.ErrInvalidPipeline, src.ID, edge.Source.Port)
			}
			addDependency(task, src.ID)
			task.Arguments.Artifacts = append(task.Arguments.Artifacts, workflowArtifact{
				Name: edge.Target.Port,
				From: fmt.Sprintf("{{tasks.%s.outputs.artifacts.%s}}", taskName(src.ID), edge.Source.Port),
			})
		case types.End:
			return nil, fmt.Errorf("%w: connections from outputs of end node %q are not allowed", runSvc.ErrInvalidPipeline, src.ID)
		default:
			return nil, fmt.Errorf("%w: %s", runSvc.ErrUnsupportedNodeType, src.Type)
		}
	}

	for _, node := range def.Nodes {
		switch node.Type {
		case types.ConsolePrint:
			if !connected[node.ID+"/text"] {
				return nil, fmt.Errorf("%w: input %q of node %q is not connected", runSvc.ErrInvalidPipeline, "text", node.ID)
			}
		case types.Python, types.End:
			for _, port := range node.Inputs {
				if !connected[node.ID+"/"+port.Name] {
					return nil, fmt.Errorf("%w: input %q of node %q is not connected", runSvc.ErrInvalidPipeline, port.Name, node.ID)
				}
			}
		}
		if node.Type == types.Python {
			template, err := pythonTemplate("node-"+taskName(node.ID), runID, node, sources, parameterInputs[node.ID])
			if err != nil {
				return nil, err
			}
			templates = append(templates, template)
		}
	}

	templates = append(templates, nodeNotifyTemplate(sources.CallbackBaseURL, runID), runNotifyTemplate(sources.CallbackBaseURL, runID))
	templates = append(templates, workflowTemplate{
		Name: mainTemplateName,
		DAG:  &dagSpec{Tasks: tasks, FailFast: boolPtr(false)},
	})

	wf := workflow{
		APIVersion: "argoproj.io/v1alpha1",
		Kind:       "Workflow",
		Metadata: workflowMetadata{
			GenerateName: "pgraph-run-",
			Labels: map[string]string{
				"pipeline-id": pipelineID,
				"revision":    fmt.Sprintf("%d", revision),
			},
		},
		Spec: workflowSpec{
			ServiceAccountName: "argo",
			Entrypoint:         mainTemplateName,
			Templates:          templates,
			Volumes:            []workflowVolume{{Name: outputVolumeName}},
			Hooks: map[string]workflowHook{
				"pending": {Expression: `workflow.status == "Pending"`, Template: "notify-run"},
				"running": {Expression: `workflow.status == "Running"`, Template: "notify-run"},
				"exit":    {Template: "notify-run"},
			},
		},
	}

	return json.Marshal(wf)
}

func boolPtr(value bool) *bool { return &value }

func nodeHooks(task, nodeID string) map[string]taskHook {
	hooks := make(map[string]taskHook, 5)
	for _, status := range []string{"Pending", "Running", "Succeeded", "Failed", "Error", "Omitted"} {
		key := strings.ToLower(status)
		hooks[key] = taskHook{
			Expression: fmt.Sprintf(`tasks["%s"].status == "%s"`, task, status),
			Template:   "notify-node",
			Arguments:  hookArguments{Parameters: []templateParameter{{Name: "nodeId", Value: nodeID}, {Name: "status", Value: status}}},
		}
	}
	return hooks
}

func nodeNotifyTemplate(baseURL, runID string) workflowTemplate {
	return workflowTemplate{Name: "notify-node", Inputs: &templateIO{Parameters: []templateParameter{{Name: "nodeId"}, {Name: "status"}}}, HTTP: &httpSpec{Method: "POST", URL: strings.TrimRight(baseURL, "/") + "/internal/runs/" + runID + "/nodes/{{inputs.parameters.nodeId}}/status", Body: `{"status":"{{inputs.parameters.status}}"}`, Headers: []httpHeader{{Name: "Content-Type", Value: "application/json"}}}}
}

func runNotifyTemplate(baseURL, runID string) workflowTemplate {
	return workflowTemplate{Name: "notify-run", HTTP: &httpSpec{Method: "POST", URL: strings.TrimRight(baseURL, "/") + "/internal/runs/" + url.PathEscape(runID) + "/status", Body: `{"status":"{{workflow.status}}"}`, Headers: []httpHeader{{Name: "Content-Type", Value: "application/json"}}}}
}

func s3Spec(sources S3Sources, bucket, key string) *s3Artifact {
	return &s3Artifact{
		Endpoint:        sources.Endpoint,
		Bucket:          bucket,
		Key:             key,
		AccessKeySecret: secretKeyRef{Name: minioSecretName, Key: minioAccessKeyKey},
		SecretKeySecret: secretKeyRef{Name: minioSecretName, Key: minioSecretKeyKey},
		Insecure:        sources.Insecure,
	}
}

func codeArtifact(sources S3Sources, content model.NodeContent) workflowArtifact {
	return workflowArtifact{Name: "code", S3: s3Spec(sources, sources.CodeBucket, content.S3Key)}
}

func runOutputKey(runID, nodeID, port string) string {
	return fmt.Sprintf("runs/%s/%s/%s", runID, taskName(nodeID), port)
}

func pythonTemplate(name, runID string, node model.PipelineNode, sources S3Sources, parameterInputs map[string]string) (workflowTemplate, error) {
	image, err := pythonImage(node)
	if err != nil {
		return workflowTemplate{}, err
	}
	requirements, err := nodeRequirements(node)
	if err != nil {
		return workflowTemplate{}, err
	}
	args := []string{"/runner.sh", base64.StdEncoding.EncodeToString([]byte(strings.Join(requirements, "\n")))}
	requests, err := resources.Requests(node.Config)
	if err != nil {
		return workflowTemplate{}, fmt.Errorf("%w: node %q: %v", runSvc.ErrInvalidPipeline, node.ID, err)
	}
	template, err := runnerTemplate(name, runID, node, sources, image, codePath, args, parameterInputs)
	if err == nil && len(requests) > 0 {
		template.Container.Resources = &containerResources{Requests: requests}
	}
	return template, err
}

func runnerTemplate(name, runID string, node model.PipelineNode, sources S3Sources, image, scriptPath string, args []string, parameterInputs map[string]string) (workflowTemplate, error) {
	inputs := templateIO{Artifacts: []workflowArtifact{{Name: "code", Path: scriptPath, Mode: runnerArtifactMode}}}
	inputNames := make([]string, 0, len(node.Inputs))
	var parameterEnv []containerEnv
	for _, port := range node.Inputs {
		if port.DataType == types.ControlPort {
			continue
		}
		if _, ok := parameterInputs[port.Name]; ok {
			if !parameterPortName.MatchString(port.Name) {
				return workflowTemplate{}, fmt.Errorf("%w: invalid parameter input name %q", runSvc.ErrInvalidPipeline, port.Name)
			}
			inputs.Parameters = append(inputs.Parameters, templateParameter{Name: port.Name})
			parameterEnv = append(parameterEnv, containerEnv{
				Name:  "PGRAPH_VALUE_" + port.Name,
				Value: fmt.Sprintf("{{inputs.parameters.%s}}", port.Name),
			})
			continue
		}
		inputNames = append(inputNames, port.Name)
		inputs.Artifacts = append(inputs.Artifacts, workflowArtifact{
			Name: port.Name,
			Path: inputPathPrefix + port.Name,
			Mode: runnerArtifactMode,
		})
	}
	inputNamesJSON, err := json.Marshal(inputNames)
	if err != nil {
		return workflowTemplate{}, fmt.Errorf("encode runner input names: %w", err)
	}
	outputs := templateIO{Artifacts: make([]workflowArtifact, 0, len(node.Outputs))}
	parameterOutputs := make(map[string]string)
	for _, port := range node.Outputs {
		if port.DataType == types.ControlPort {
			continue
		}
		if types.IsParameterPort(port.DataType) {
			if !parameterPortName.MatchString(port.Name) {
				return workflowTemplate{}, fmt.Errorf("%w: invalid parameter output name %q", runSvc.ErrInvalidPipeline, port.Name)
			}
			parameterOutputs[port.Name] = port.DataType
			outputs.Parameters = append(outputs.Parameters, templateParameter{
				Name:      port.Name,
				ValueFrom: &parameterValueFrom{Path: outputDir + "/" + port.Name},
			})
			continue
		}
		outputs.Artifacts = append(outputs.Artifacts, workflowArtifact{
			Name: port.Name,
			Path: outputDir + "/" + port.Name,
			S3:   s3Spec(sources, sources.OutputsBucket, runOutputKey(runID, node.ID, port.Name)),
		})
	}
	inputTypesJSON, err := json.Marshal(parameterInputs)
	if err != nil {
		return workflowTemplate{}, fmt.Errorf("encode parameter input types: %w", err)
	}
	outputTypesJSON, err := json.Marshal(parameterOutputs)
	if err != nil {
		return workflowTemplate{}, fmt.Errorf("encode parameter output types: %w", err)
	}
	outputNamesJSON, err := json.Marshal(outputPortNames(node.Outputs))
	if err != nil {
		return workflowTemplate{}, fmt.Errorf("encode runner output names: %w", err)
	}
	return workflowTemplate{
		Name:         name,
		Inputs:       &inputs,
		Outputs:      &outputs,
		PodSpecPatch: runnerPodSpecPatch,
		Container: &containerSpec{
			Image:   image,
			Command: []string{"/nodeserver"},
			Args:    args,
			VolumeMounts: []containerVolumeMount{
				{Name: outputVolumeName, MountPath: outputDir},
			},
			Env: append([]containerEnv{
				{Name: "PGRAPH_INPUTS", Value: string(inputNamesJSON)},
				{Name: "PGRAPH_OUTPUTS", Value: string(outputNamesJSON)},
				{Name: "PGRAPH_PARAMETER_INPUTS", Value: string(inputTypesJSON)},
				{Name: "PGRAPH_PARAMETER_OUTPUTS", Value: string(outputTypesJSON)},
				{Name: "PGRAPH_OUTPUT_DIR", Value: outputDir},
				{Name: "POD_IP", ValueFrom: &containerEnvRef{FieldRef: &containerFieldRef{FieldPath: "status.podIP"}}},
				{Name: "PGRAPH_RUN_ID", Value: runID},
				{Name: "PGRAPH_NODE_ID", Value: node.ID},
				{Name: "PGRAPH_SCHEDULER_URL", Value: strings.TrimRight(sources.CallbackBaseURL, "/")},
			}, parameterEnv...),
		},
	}, nil
}

func outputPortNames(outputs []model.OutputPortDefinition) []string {
	names := make([]string, 0, len(outputs))
	for _, output := range outputs {
		if output.DataType != types.ControlPort {
			names = append(names, output.Name)
		}
	}

	return names
}

func pythonImage(node model.PipelineNode) (string, error) {
	version := defaultPythonVersion
	if raw, ok := node.Config["pythonVersion"]; ok && raw != nil {
		v, ok := raw.(string)
		if !ok {
			return "", fmt.Errorf("%w: node %q: pythonVersion must be a string", runSvc.ErrInvalidPipeline, node.ID)
		}
		version = v
	}
	switch version {
	case "3.12", "3.13", "3.14":
	default:
		return "", fmt.Errorf("%w: node %q: unsupported pythonVersion %q (supported: 3.12, 3.13, 3.14)", runSvc.ErrInvalidPipeline, node.ID, version)
	}
	return pythonRunnerImage + ":" + version, nil
}

func nodeRequirements(node model.PipelineNode) ([]string, error) {
	raw, ok := node.Config["requirements"]
	if !ok || raw == nil {
		return nil, nil
	}
	items, ok := raw.([]any)
	if !ok {
		return nil, fmt.Errorf("%w: node %q: requirements must be an array", runSvc.ErrInvalidPipeline, node.ID)
	}
	requirements := make([]string, 0, len(items))
	for _, item := range items {
		requirement, ok := item.(string)
		if !ok {
			return nil, fmt.Errorf("%w: node %q: requirements must be strings", runSvc.ErrInvalidPipeline, node.ID)
		}
		requirements = append(requirements, requirement)
	}
	return requirements, nil
}

func consolePrintTemplate() workflowTemplate {
	return workflowTemplate{
		Name:   consolePrintTemplateName,
		Inputs: &templateIO{Artifacts: []workflowArtifact{{Name: "text", Path: inputPathPrefix + "text"}}},
		Container: &containerSpec{
			Image:   "alpine:3.18",
			Command: []string{"sh", "-c"},
			Args:    []string{"cat " + inputPathPrefix + "text"},
		},
	}
}

func addDependency(task *dagTask, sourceNodeID string) {
	dependency := taskName(sourceNodeID)
	if !slices.Contains(task.Dependencies, dependency) {
		task.Dependencies = append(task.Dependencies, dependency)
	}
}

func findNode(def model.PipelineDefinition, nodeID string) *model.PipelineNode {
	for i := range def.Nodes {
		if def.Nodes[i].ID == nodeID {
			return &def.Nodes[i]
		}
	}
	return nil
}
