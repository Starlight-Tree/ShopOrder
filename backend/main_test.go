package main

// 起動と停止（main.go）。

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"sync/atomic"
	"testing"
	"time"
)

// 停止の合図（SIGTERM）のとき、処理中の要求が終わるまで戻らない（戻ると、呼ぶ側が DB を閉じてプロセスを終える）。
func TestServeWaitsForInFlightRequestsOnShutdown(t *testing.T) {
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	entered, release := make(chan struct{}), make(chan struct{})
	var finished atomic.Bool
	addr := make(chan string, 1)
	srv := &http.Server{
		Addr: "127.0.0.1:0",
		Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			close(entered)
			<-release
			finished.Store(true)
			_, _ = w.Write([]byte("ok"))
		}),
		BaseContext: func(l net.Listener) context.Context { addr <- l.Addr().String(); return context.Background() },
	}
	served := make(chan error, 1)
	go func() { served <- serveUntilDone(ctx, srv) }()
	reply := make(chan string, 1)
	go func() {
		resp, err := http.Get("http://" + <-addr)
		if err != nil {
			reply <- fmt.Sprintf("%T", err)
			return
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		reply <- string(b)
	}()
	<-entered
	stop()
	select {
	case <-served:
		t.Fatal("処理中の要求を待たずに戻った")
	case <-time.After(200 * time.Millisecond):
	}
	close(release)
	if err := <-served; err != nil {
		t.Errorf("正常な停止は nil: %v", err)
	}
	if !finished.Load() {
		t.Error("処理が終わる前に戻った")
	}
	if got := <-reply; got != "ok" {
		t.Errorf("応答が届いていない: %s", got)
	}
}
