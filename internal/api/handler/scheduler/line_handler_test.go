package schedulerHandler

import (
	"context"
	"testing"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	"github.com/google/uuid"
)

type lineCall struct {
	runID  string
	nodeID string
	line   int32
}

type fakeLinePublisher struct {
	calls []lineCall
	err   error
}

func (p *fakeLinePublisher) PublishNodeLine(_ context.Context, runID, nodeID string, line int32) error {
	p.calls = append(p.calls, lineCall{runID: runID, nodeID: nodeID, line: line})
	return p.err
}

func newLineTestHandler(publisher *fakeLinePublisher) *SchedulerHandler {
	return NewSchedulerHandler(nil, nil, nil, publisher)
}

func TestUpdateNodeLinePublishesEvent(t *testing.T) {
	publisher := &fakeLinePublisher{}
	handler := newLineTestHandler(publisher)
	runID := uuid.NewString()

	response, err := handler.UpdateNodeLine(context.Background(), gen.UpdateNodeLineRequestObject{
		RunId:  runID,
		NodeId: "train",
		Body:   &gen.NodeLineRequest{Line: 42},
	})
	if err != nil {
		t.Fatalf("update node line: %v", err)
	}
	if response != (gen.UpdateNodeLine200JSONResponse{Accepted: true}) {
		t.Fatalf("response = %+v, want accepted", response)
	}
	if len(publisher.calls) != 1 {
		t.Fatalf("publish calls = %d, want 1", len(publisher.calls))
	}
	if publisher.calls[0] != (lineCall{runID: runID, nodeID: "train", line: 42}) {
		t.Fatalf("publish call = %+v", publisher.calls[0])
	}
}

func TestUpdateNodeLineRejectsInvalidRequests(t *testing.T) {
	for _, tc := range []struct {
		name   string
		runID  string
		nodeID string
		body   *gen.NodeLineRequest
	}{
		{"nil body", uuid.NewString(), "train", nil},
		{"zero line", uuid.NewString(), "train", &gen.NodeLineRequest{Line: 0}},
		{"negative line", uuid.NewString(), "train", &gen.NodeLineRequest{Line: -1}},
		{"invalid run id", "not-a-uuid", "train", &gen.NodeLineRequest{Line: 42}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			publisher := &fakeLinePublisher{}
			handler := newLineTestHandler(publisher)

			response, err := handler.UpdateNodeLine(context.Background(), gen.UpdateNodeLineRequestObject{
				RunId:  tc.runID,
				NodeId: tc.nodeID,
				Body:   tc.body,
			})
			if err != nil {
				t.Fatalf("update node line: %v", err)
			}
			if response != (gen.UpdateNodeLine200JSONResponse{Accepted: false}) {
				t.Fatalf("response = %+v, want rejected", response)
			}
			if len(publisher.calls) != 0 {
				t.Fatalf("publish calls = %d, want 0", len(publisher.calls))
			}
		})
	}
}

func TestUpdateNodeLineRejectedOnPublishError(t *testing.T) {
	publisher := &fakeLinePublisher{err: context.DeadlineExceeded}
	handler := newLineTestHandler(publisher)

	response, err := handler.UpdateNodeLine(context.Background(), gen.UpdateNodeLineRequestObject{
		RunId:  uuid.NewString(),
		NodeId: "train",
		Body:   &gen.NodeLineRequest{Line: 42},
	})
	if err != nil {
		t.Fatalf("update node line: %v", err)
	}
	if response != (gen.UpdateNodeLine200JSONResponse{Accepted: false}) {
		t.Fatalf("response = %+v, want rejected", response)
	}
}
