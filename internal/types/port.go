package types

const (
	ControlPort   = "control"
	MultipartPort = "multipart"
)

func IsSupportedPortType(dataType string) bool {
	return dataType != "" && dataType != "number"
}

func IsParameterPort(dataType string) bool {
	switch dataType {
	case "integer", "float", "boolean", "json", MultipartPort:
		return true
	default:
		return false
	}
}

// ExecutionPortsCompatible checks links involving parameter or control ports.
func ExecutionPortsCompatible(source, target string) bool {
	if source == ControlPort || target == ControlPort {
		return source == target
	}
	if target == "any" || source == target {
		return true
	}
	return !IsParameterPort(source) && !IsParameterPort(target)
}
