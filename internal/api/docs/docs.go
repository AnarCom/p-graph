package docs

import (
	_ "embed"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/AnarCom/p-graph/api"
)

//go:embed swagger.html
var swaggerHTML []byte

func Register(router *mux.Router) {
	router.HandleFunc("/openapi-apiserver.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/yaml")
		w.Write(api.ApiserverSpec)
	})
	router.HandleFunc("/openapi-scheduler.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/yaml")
		w.Write(api.SchedulerSpec)
	})
	router.HandleFunc("/docs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(swaggerHTML)
	})
}
