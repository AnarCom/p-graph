package outputsHandler

import (
	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	outputsSvc "github.com/AnarCom/p-graph/internal/service/outputs"
)

func runOutputsToGen(outputs outputsSvc.RunOutputs) gen.GetRunOutputs200JSONResponse {
	resp := gen.GetRunOutputs200JSONResponse{
		Status:  outputs.Status,
		Outputs: make([]gen.RunOutput, 0, len(outputs.Outputs)),
	}
	for _, out := range outputs.Outputs {
		resp.Outputs = append(resp.Outputs, gen.RunOutput{Port: out.Port, Status: out.Status})
	}
	return resp
}

func downloadRunOutputNotFound(body any) gen.DownloadRunOutput404JSONResponse {
	var resp gen.DownloadRunOutput404JSONResponse
	switch v := body.(type) {
	case gen.RunNotFound:
		_ = resp.FromRunNotFound(v)
	case gen.OutputNotFound:
		_ = resp.FromOutputNotFound(v)
	}
	return resp
}
