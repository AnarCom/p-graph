package websocket

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/AnarCom/p-graph/internal/middleware"
	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: middleware.CheckOrigin,
}

type Config struct {
	WriteWait        time.Duration
	PongWait         time.Duration
	PingPeriod       time.Duration
	CloseGracePeriod time.Duration
	MaxConnection    time.Duration
}

type Frame struct {
	Data  []byte
	Final bool
}

func Serve(w http.ResponseWriter, r *http.Request, cfg Config, tag string, events <-chan Frame) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		slog.Error(tag+": upgrade", "error", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	defer func() {
		if err := conn.Close(); err != nil {
			slog.Warn(tag+": close conn", "error", err)
		}
	}()

	if err := conn.SetReadDeadline(time.Now().Add(cfg.PongWait)); err != nil {
		slog.Error(tag+": set read deadline", "error", err)
		return
	}
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(cfg.PongWait))
	})

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	readErr := make(chan error, 1)
	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				readErr <- err
				return
			}
		}
	}()

	ticker := time.NewTicker(cfg.PingPeriod)
	defer ticker.Stop()
	lifetime := time.NewTimer(cfg.MaxConnection)
	defer lifetime.Stop()

	var closeCode int
	peerClosed := false
loop:
	for {
		select {
		case frame, ok := <-events:
			if !ok {
				closeCode = websocket.CloseGoingAway
				break loop
			}
			if err := writeFrame(conn, cfg, frame.Data); err != nil {
				slog.Error(tag+": write frame", "error", err)
				closeCode = websocket.CloseInternalServerErr
				break loop
			}
			if frame.Final {
				closeCode = websocket.CloseNormalClosure
				break loop
			}
		case <-ticker.C:
			if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(cfg.WriteWait)); err != nil {
				closeCode = websocket.CloseGoingAway
				break loop
			}
		case <-lifetime.C:
			closeCode = websocket.CloseNormalClosure
			break loop
		case err := <-readErr:
			var closeErr *websocket.CloseError
			if errors.As(err, &closeErr) {
				closeCode = closeErr.Code
				peerClosed = true
			} else {
				closeCode = websocket.CloseGoingAway
			}
			break loop
		case <-ctx.Done():
			closeCode = websocket.CloseGoingAway
			break loop
		}
	}
	cancel()

	if !peerClosed {
		if err := conn.WriteControl(
			websocket.CloseMessage,
			websocket.FormatCloseMessage(closeCode, ""),
			time.Now().Add(cfg.WriteWait),
		); err != nil {
			slog.Warn(tag+": write close", "error", err)
		}
		if err := conn.SetReadDeadline(time.Now().Add(cfg.CloseGracePeriod)); err != nil {
			slog.Warn(tag+": set read deadline", "error", err)
		}
	}
	<-readerDone
}

func writeFrame(conn *websocket.Conn, cfg Config, payload []byte) error {
	if err := conn.SetWriteDeadline(time.Now().Add(cfg.WriteWait)); err != nil {
		return err
	}
	return conn.WriteMessage(websocket.TextMessage, payload)
}
