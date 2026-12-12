package kafka

import (
	"strings"

	"github.com/google/uuid"
)

const nodeKeySeparator = ":"

func RunKey(runID string) string {
	return runID
}

func NodeKey(runID, nodeID string) string {
	return runID + nodeKeySeparator + nodeID
}

func ParseKey(key string) (uuid.UUID, string, error) {
	run, nodeID, _ := strings.Cut(key, nodeKeySeparator)
	runID, err := uuid.Parse(run)
	return runID, nodeID, err
}
