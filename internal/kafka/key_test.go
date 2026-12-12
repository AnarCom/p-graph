package kafka

import (
	"testing"

	"github.com/google/uuid"
)

func TestParseKey(t *testing.T) {
	runID := uuid.New()
	for _, test := range []struct{ key, nodeID string }{
		{RunKey(runID.String()), ""},
		{NodeKey(runID.String(), "train"), "train"},
		{NodeKey(runID.String(), ""), ""},
		{NodeKey(runID.String(), "nested:node"), "nested:node"},
	} {
		gotRunID, gotNodeID, err := ParseKey(test.key)
		if err != nil || gotRunID != runID || gotNodeID != test.nodeID {
			t.Fatalf("ParseKey(%q) = %v, %q, %v", test.key, gotRunID, gotNodeID, err)
		}
	}
}

func TestParseKeyRejectsInvalid(t *testing.T) {
	for _, key := range []string{"", "not-a-uuid", "not-a-uuid:node", ":", "1:2:3"} {
		if _, _, err := ParseKey(key); err == nil {
			t.Fatalf("invalid key %q accepted", key)
		}
	}
}
