package lines

import (
	"testing"
	"time"

	"github.com/google/uuid"

	linesSvc "github.com/AnarCom/p-graph/internal/service/lines"
	"github.com/AnarCom/p-graph/internal/storage/inmemory"
)

func TestConsumerStoresFirstLineAndUpdatesRun(t *testing.T) {
	consumer := &Consumer{repository: inmemory.New[uuid.UUID, linesSvc.LinesState, linesSvc.NodeLine]()}
	runID := uuid.New()
	first := linesSvc.NodeLine{NodeID: "train", Line: 1, UpdatedAt: time.Unix(100, 0)}
	state, changed, err := consumer.applyLine(t.Context(), runID, first)
	if err != nil || !changed || state.Nodes[first.NodeID] != first {
		t.Fatalf("first line = %v, changed = %v, err = %v", state, changed, err)
	}

	second := linesSvc.NodeLine{NodeID: "eval", Line: 2, UpdatedAt: time.Unix(200, 0)}
	state, changed, err = consumer.applyLine(t.Context(), runID, second)
	if err != nil || !changed || state.Nodes[first.NodeID] != first || state.Nodes[second.NodeID] != second {
		t.Fatalf("second line = %v, changed = %v, err = %v", state, changed, err)
	}
}
