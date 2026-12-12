package schedulerHandler

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/service/statusupdate"
	"github.com/AnarCom/p-graph/internal/storage"
	operationStorage "github.com/AnarCom/p-graph/internal/storage/operation"
	runStorage "github.com/AnarCom/p-graph/internal/storage/run"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type rejectedStatusUpdate struct {
	storage.Conn
	status model.RunStatus
	err    error
}

func (r rejectedStatusUpdate) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	return pgconn.NewCommandTag("UPDATE 0"), nil
}

func (r rejectedStatusUpdate) QueryRow(context.Context, string, ...any) pgx.Row {
	return r
}

func (r rejectedStatusUpdate) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	*dest[0].(*model.RunStatus) = r.status
	return nil
}

func TestRejectedStatusCallbacksDistinguishCancellationFromMissingRows(t *testing.T) {
	for _, tc := range []struct {
		name   string
		row    rejectedStatusUpdate
		level  string
		detail string
	}{
		{"cancelling", rejectedStatusUpdate{status: model.RunStatusCancelling}, "INFO", "status Cancelling"},
		{"cancelled", rejectedStatusUpdate{status: model.RunStatusCancelled}, "INFO", "status Cancelled"},
		{"missing", rejectedStatusUpdate{err: pgx.ErrNoRows}, "ERROR", "not found"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			ctx := storage.WithExecutor(t.Context(), tc.row)
			tx := storage.NewTransactor(nil)
			service := statusupdate.NewStatusUpdateService(
				runStorage.NewRunPostgresStorage(), operationStorage.NewOperationPostgresStorage(), tx, nil,
			)
			handler := NewSchedulerHandler(service, nil, tx, nil)
			runID := uuid.NewString()
			body := &gen.CallbackStatusRequest{Status: gen.Failed}

			run, err := handler.UpdateRunStatus(ctx, gen.UpdateRunStatusRequestObject{RunId: runID, Body: body})
			if err != nil || run != (gen.UpdateRunStatus200JSONResponse{Accepted: false}) {
				t.Fatalf("run callback = %v, %v", run, err)
			}
			node, err := handler.UpdateNodeStatus(ctx, gen.UpdateNodeStatusRequestObject{
				RunId: runID, NodeId: "python-transform-2", Body: body,
			})
			if err != nil || node != (gen.UpdateNodeStatus200JSONResponse{Accepted: false}) {
				t.Fatalf("node callback = %v, %v", node, err)
			}
			for _, field := range []string{"level=" + tc.level, "status=Failed", tc.detail} {
				if strings.Count(logs.String(), field) != 2 {
					t.Fatalf("expected %q in both callback logs:\n%s", field, &logs)
				}
			}
		})
	}
}
