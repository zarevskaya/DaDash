package docker

import (
	"context"
	"testing"
)

func TestPerformActionRejectsInvalidInputs(t *testing.T) {
	if err := PerformAction(context.Background(), "../bad", "start"); err == nil {
		t.Fatal("expected error for invalid container id or missing socket")
	}
	if err := PerformAction(context.Background(), "abc123", "destroy"); err == nil {
		t.Fatal("expected error for disallowed action")
	}
	if _, err := FetchLogs(context.Background(), "../bad", 50); err == nil {
		t.Fatal("expected error for invalid container id")
	}
}
