package statusHandler

import (
	"github.com/AnarCom/p-graph/internal/model"
	statusSvc "github.com/AnarCom/p-graph/internal/service/status"
)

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

func stateToMessage(state statusSvc.RunState) RunStatusMessage {
	message := RunStatusMessage{
		Type:      "run_status",
		Status:    state.Status.RunStatus(),
		UpdatedAt: state.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		Nodes:     make([]NodeStatus, 0, len(state.Nodes)),
	}
	for _, node := range state.Nodes {
		message.Nodes = append(message.Nodes, NodeStatus{
			NodeID:   node.NodeID,
			Status:   node.Status.RunStatus(),
			Attempt:  node.Attempt,
			ExitCode: node.ExitCode,
		})
	}
	return message
}
