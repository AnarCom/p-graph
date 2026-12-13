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
	Name  string `json:"name"`
	Value string `json:"value,omitempty"`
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
	Artifacts  []workflowArtifact  `json:"artifacts"`
	Parameters []templateParameter `json:"parameters,omitempty"`
}

type containerSpec struct {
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

func taskName(nodeID string) string {
	return taskNameRe.ReplaceAllString(nodeID, "-")
}

func buildWorkflow(def model.PipelineDefinition, pipelineID string, revision int32, runID string, inputs map[string]model.Artifact, contents map[string]model.NodeContent, sources S3Sources) (json.RawMessage, error) {
	tasks := make([]dagTask, 0, len(def.Nodes))
	taskIndex := make(map[string]int, len(def.Nodes))
	var templates []workflowTemplate
	consolePrintAdded := false
	endCount := 0

	for _, node := range def.Nodes {
		switch node.Type {
		case types.FileInput:
		case types.TextInput:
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
			template, err := pythonTemplate("node-"+taskName(node.ID), runID, node, sources)
			if err != nil {
				return nil, err
			}
			templates = append(templates, template)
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

		if dst.Type == types.End {
			if !hasInput(dst, edge.Target.Port) {
				return nil, fmt.Errorf("%w: node %q has no input %q", runSvc.ErrInvalidPipeline, dst.ID, edge.Target.Port)
			}
			switch src.Type {
			case types.Python:
				if !hasOutput(src, edge.Source.Port) {
					return nil, fmt.Errorf("%w: node %q has no output %q", runSvc.ErrInvalidPipeline, src.ID, edge.Source.Port)
				}
			case types.FileInput:
				if _, ok := src.Config["inputName"].(string); !ok {
					return nil, fmt.Errorf("node %q has no inputName config", src.ID)
				}
			case types.TextInput:
				if _, ok := contents[src.ID]; !ok {
					return nil, fmt.Errorf("%w: %s", runSvc.ErrNodeContentNotFound, src.ID)
				}
			default:
				return nil, fmt.Errorf("%w: end node %q accepts only artifact sources, got %q", runSvc.ErrInvalidPipeline, dst.ID, src.Type)
			}
			continue
		}

		idx, ok := taskIndex[dst.ID]
		if !ok {
			return nil, fmt.Errorf("%w: edge %q targets non-runnable node %q", runSvc.ErrInvalidPipeline, edge.ID, dst.ID)
		}
		task := &tasks[idx]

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
		case types.TextInput:
			content, ok := contents[src.ID]
			if !ok {
				return nil, fmt.Errorf("%w: %s", runSvc.ErrNodeContentNotFound, src.ID)
			}
			task.Arguments.Artifacts = append(task.Arguments.Artifacts, workflowArtifact{
				Name: edge.Target.Port,
				S3:   s3Spec(sources, sources.InputsBucket, content.S3Key),
			})
		case types.Python:
			if !hasOutput(src, edge.Source.Port) {
				return nil, fmt.Errorf("%w: node %q has no output %q", runSvc.ErrInvalidPipeline, src.ID, edge.Source.Port)
			}
			addDependency(task, src.ID)
			task.Arguments.Artifacts = append(task.Arguments.Artifacts, workflowArtifact{
				Name: edge.Target.Port,
				From: fmt.Sprintf("{{tasks.%s.outputs.artifacts.%s}}", taskName(src.ID), edge.Source.Port),
			})
		case types.ConsolePrint:
			addDependency(task, src.ID)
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

func pythonTemplate(name, runID string, node model.PipelineNode, sources S3Sources) (workflowTemplate, error) {
	image, err := pythonImage(node)
	if err != nil {
		return workflowTemplate{}, err
	}
	requirements, err := nodeRequirements(node)
	if err != nil {
		return workflowTemplate{}, err
	}
	args := []string{"/runner.sh", base64.StdEncoding.EncodeToString([]byte(strings.Join(requirements, "\n")))}
	return runnerTemplate(name, runID, node, sources, image, codePath, args)
}

func runnerTemplate(name, runID string, node model.PipelineNode, sources S3Sources, image, scriptPath string, args []string) (workflowTemplate, error) {
	inputs := templateIO{Artifacts: []workflowArtifact{{Name: "code", Path: scriptPath, Mode: runnerArtifactMode}}}
	inputNames := make([]string, 0, len(node.Inputs))
	for _, port := range node.Inputs {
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
	for _, port := range node.Outputs {
		outputs.Artifacts = append(outputs.Artifacts, workflowArtifact{
			Name: port.Name,
			Path: outputDir + "/" + port.Name,
			S3:   s3Spec(sources, sources.OutputsBucket, runOutputKey(runID, node.ID, port.Name)),
		})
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
			Env: []containerEnv{
				{Name: "PGRAPH_INPUTS", Value: string(inputNamesJSON)},
				{Name: "PGRAPH_OUTPUTS", Value: outputNames(node.Outputs)},
				{Name: "PGRAPH_OUTPUT_DIR", Value: outputDir},
				{Name: "POD_IP", ValueFrom: &containerEnvRef{FieldRef: &containerFieldRef{FieldPath: "status.podIP"}}},
				{Name: "PGRAPH_RUN_ID", Value: runID},
				{Name: "PGRAPH_NODE_ID", Value: node.ID},
				{Name: "PGRAPH_SCHEDULER_URL", Value: strings.TrimRight(sources.CallbackBaseURL, "/")},
			},
		},
	}, nil
}

func outputNames(outputs []model.OutputPortDefinition) string {
	names := make([]string, 0, len(outputs))
	for _, output := range outputs {
		names = append(names, output.Name)
	}

	return strings.Join(names, " ")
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

func hasOutput(node *model.PipelineNode, port string) bool {
	for _, output := range node.Outputs {
		if output.Name == port {
			return true
		}
	}
	return false
}

func hasInput(node *model.PipelineNode, port string) bool {
	for _, input := range node.Inputs {
		if input.Name == port {
			return true
		}
	}
	return false
}

func findNode(def model.PipelineDefinition, nodeID string) *model.PipelineNode {
	for i := range def.Nodes {
		if def.Nodes[i].ID == nodeID {
			return &def.Nodes[i]
		}
	}
	return nil
}
