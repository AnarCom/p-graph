package linesSvc

import (
	"maps"
	"time"
)

type NodeLine struct {
	NodeID    string
	Line      int32
	UpdatedAt time.Time
}

type LinesState struct {
	Nodes map[string]NodeLine
}

func (s LinesState) Apply(line NodeLine) (LinesState, bool, bool) {
	previous, exists := s.Nodes[line.NodeID]
	if line.NodeID == "" || (exists && !line.UpdatedAt.After(previous.UpdatedAt)) {
		return s, false, false
	}
	nodes := make(map[string]NodeLine, len(s.Nodes)+1)
	maps.Copy(nodes, s.Nodes)
	nodes[line.NodeID] = line
	return LinesState{Nodes: nodes}, true, !exists || previous.Line != line.Line
}
