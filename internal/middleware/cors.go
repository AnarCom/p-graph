package middleware

import (
	"net/http"
	"slices"

	"github.com/gorilla/handlers"
)

var allowedOrigins = []string{
	"http://localhost:5173",
	"http://apiserver.local",
}

func CORS(h http.Handler) http.Handler {
	return handlers.CORS(
		handlers.AllowedOrigins(allowedOrigins),
		handlers.AllowedMethods([]string{
			http.MethodGet,
			http.MethodPut,
			http.MethodPost,
			http.MethodDelete,
		}),
		handlers.AllowedHeaders([]string{"Content-Type"}),
	)(h)
}

func CheckOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	return slices.Contains(allowedOrigins, origin)
}
