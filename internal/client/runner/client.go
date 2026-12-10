package runner

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"time"
)

type Client struct{ http *http.Client }

func NewClient() *Client { return &Client{http: &http.Client{Timeout: 3 * time.Second}} }

func (c *Client) Cancel(ctx context.Context, address string, port int) error {
	url := "http://" + net.JoinHostPort(address, strconv.Itoa(port)) + "/cancel"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, nil)
	if err != nil {
		return fmt.Errorf("build runner cancel request: %w", err)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("call runner cancel endpoint: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusAccepted {
		return fmt.Errorf("runner rejected cancellation: %d", resp.StatusCode)
	}
	return nil
}
