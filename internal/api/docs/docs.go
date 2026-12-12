package docs

import (
	_ "embed"
	"html/template"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/AnarCom/p-graph/api"
)

//go:embed swagger.html
var docsHTML string

var docsPage = template.Must(template.New("docs").Parse(docsHTML))

func Register(router *mux.Router) {
	router.HandleFunc("/openapi-apiserver.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/yaml")
		w.Write(api.ApiserverSpec)
	})
	router.HandleFunc("/openapi-scheduler.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/yaml")
		w.Write(api.SchedulerSpec)
	})
	router.HandleFunc("/openapi-nodeserver.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/yaml")
		w.Write(api.NodeserverSpec)
	})
	router.HandleFunc("/asyncapi-apiserver.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/yaml")
		w.Write(api.ApiserverAsyncSpec)
	})
	router.HandleFunc("/docs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_ = docsPage.Execute(w, string(api.ApiserverAsyncSpec))
	})
	websocketRedirect := http.RedirectHandler("/docs#websocket", http.StatusMovedPermanently)
	router.Handle("/docs/websocket", websocketRedirect)
	router.Handle("/docs/websocket/", websocketRedirect)
}
