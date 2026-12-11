package scheduler

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
)

type RegisterClient struct {
	client   *gen.Client
	identity gen.RunnerRegistration
}

func NewRegisterClient(baseURL string, identity gen.RunnerRegistration) (*RegisterClient, error) {
	endpoint, err := url.Parse(baseURL)
	if err != nil || endpoint.Host == "" || (endpoint.Scheme != "http" && endpoint.Scheme != "https") {
		return nil, errors.New("PGRAPH_SCHEDULER_URL must be an HTTP or HTTPS URL")
	}

	client, err := gen.NewClient(baseURL, gen.WithHTTPClient(&http.Client{Timeout: 5 * time.Second}))
	if err != nil {
		return nil, fmt.Errorf("create scheduler client: %w", err)
	}

	return &RegisterClient{client: client, identity: identity}, nil
}

func (r *RegisterClient) Register(ctx context.Context) (bool, error) {
	response, err := r.client.RegisterRunner(ctx, r.identity)
	if err != nil {
		return false, err
	}
	defer response.Body.Close()

	switch response.StatusCode {
	case http.StatusNoContent:
		return false, nil
	case http.StatusAccepted:
		return true, nil
	default:
		return false, fmt.Errorf("registration returned HTTP %d", response.StatusCode)
	}
}

func (r *RegisterClient) Unregister(ctx context.Context) error {
	response, err := r.client.UnregisterRunner(ctx, r.identity)
	if err != nil {
		return err
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusNoContent {
		return fmt.Errorf("unregistration returned HTTP %d", response.StatusCode)
	}

	return nil
}
