package runner

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"time"

	nodeAPI "github.com/AnarCom/p-graph/internal/api/gen/nodeserver"
)

type RunnerClient struct{ http *http.Client }

func NewRunnerClient() *RunnerClient { return &RunnerClient{http: &http.Client{Timeout: 3 * time.Second}} }

func (c *RunnerClient) Cancel(ctx context.Context, address string, port int) error {
	baseURL := "http://" + net.JoinHostPort(address, strconv.Itoa(port))
	client, err := nodeAPI.NewClient(baseURL, nodeAPI.WithHTTPClient(c.http))
	if err != nil {
		return fmt.Errorf("create node server client: %w", err)
	}
	resp, err := client.Cancel(ctx)
	if err != nil {
		return fmt.Errorf("call runner cancel endpoint: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusAccepted {
		return fmt.Errorf("runner rejected cancellation: %d", resp.StatusCode)
	}
	return nil
}
