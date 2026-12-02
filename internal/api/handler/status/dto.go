package statusHandler

import "github.com/AnarCom/p-graph/internal/model"

type RunStatusMessage struct {
	Type      string          `json:"type"`
	Status    model.RunStatus `json:"status"`
	UpdatedAt string          `json:"updatedAt"`
	Nodes     []NodeStatus    `json:"nodes"`
}

type NodeStatus struct {
	NodeID   string          `json:"nodeId"`
	Status   model.RunStatus `json:"status"`
	Attempt  int32           `json:"attempt"`
	ExitCode *int32          `json:"exitCode,omitempty"`
}

type ErrorMessage struct {
	Type string `json:"type"`
	Code string `json:"code"`
}

func snapshotToMessage(snapshot model.RunSnapshot) RunStatusMessage {
	message := RunStatusMessage{Type: "run_status", Status: snapshot.Status, UpdatedAt: snapshot.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"), Nodes: make([]NodeStatus, 0, len(snapshot.Operations))}
	for _, operation := range snapshot.Operations {
		message.Nodes = append(message.Nodes, NodeStatus{NodeID: operation.NodeID, Status: operation.Status, Attempt: operation.Attempt, ExitCode: operation.ExitCode})
	}
	return message
}
