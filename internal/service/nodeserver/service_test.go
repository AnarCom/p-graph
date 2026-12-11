package nodeserver

import "testing"

func TestCancelRunner(t *testing.T) {
	service := NewService(nil)

	if !service.Cancel() {
		t.Fatal("expected cancellation to be accepted")
	}

	if !service.finish() {
		t.Fatal("expected cancellation to be recorded")
	}

	if service.Cancel() {
		t.Fatal("accepted cancellation after the runner exited")
	}
}
