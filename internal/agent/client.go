package agent

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

func wsURL(c Config, path string) string {
	u, _ := url.Parse(c.DashURL)
	if u.Scheme == "https" {
		u.Scheme = "wss"
	} else {
		u.Scheme = "ws"
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/api/agent/" + path
	return u.String()
}
func dialWS(ctx context.Context, c Config, path string) (*websocket.Conn, error) {
	header := http.Header{"Authorization": []string{"Bearer " + c.Token}, "X-Agent-ID": []string{c.AgentID}}
	d := websocket.Dialer{HandshakeTimeout: 15 * time.Second, Proxy: nil}
	conn, resp, err := d.DialContext(ctx, wsURL(c, path), header)
	if resp != nil && resp.Body != nil {
		resp.Body.Close()
	}
	if err != nil {
		return nil, errors.New("cannot establish authenticated Dash connection")
	}
	return conn, nil
}

func forwardStream(ctx context.Context, c Config, id string) {
	u, _ := url.Parse(c.LocalURL)
	local, err := (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, "tcp", u.Host)
	if err != nil {
		return
	}
	defer local.Close()
	ws, err := dialWS(ctx, c, "stream/"+id)
	if err != nil {
		return
	}
	remote := &StreamConn{Conn: ws}
	defer remote.Close()
	finished := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = local.Close()
			_ = remote.Close()
		case <-finished:
		}
	}()
	defer close(finished)
	done := make(chan struct{}, 1)
	go func() { _, _ = io.Copy(local, remote); done <- struct{}{} }()
	_, _ = io.Copy(remote, local)
	_ = local.Close()
	_ = remote.Close()
	<-done
}

// Run keeps maintenance execution independent of individual control connections.
// Task receipts are persisted locally so reconnects cannot repeat an update.
func Run(ctx context.Context, c Config, statePath string) error {
	var mu sync.Mutex
	state, err := CurrentCertificate(c)
	if err != nil {
		state.Error = "certificate is not deployed"
	}
	results := map[string]Message{}
	if data, e := os.ReadFile(statePath); e == nil {
		if json.Unmarshal(data, &results) != nil {
			return errors.New("invalid agent task journal")
		}
	}
	for id, m := range results {
		if m.Type == "task" {
			results[id] = Message{Type: "result", ID: id, Action: m.Action, At: time.Now().UnixMilli(), Error: "agent restarted during maintenance; inspect local service before retrying"}
		}
	}
	var current *Session
	busy := false
	var nextRenewal time.Time
	persist := func() error {
		if err := os.MkdirAll(filepath.Dir(statePath), 0700); err != nil {
			return err
		}
		b, e := json.Marshal(results)
		if e != nil {
			return e
		}
		if e = os.WriteFile(statePath+".tmp", b, 0600); e != nil {
			return e
		}
		return os.Rename(statePath+".tmp", statePath)
	}
	startTask := func(m Message) {
		mu.Lock()
		if existing, ok := results[m.ID]; ok {
			s := current
			mu.Unlock()
			if s != nil && existing.Type == "result" {
				_ = s.Send(existing)
			}
			return
		}
		if busy {
			s := current
			mu.Unlock()
			if s != nil {
				_ = s.Send(Message{Type: "result", ID: m.ID, Action: m.Action, Error: "node maintenance is already running"})
			}
			return
		}
		trimResults(results, 199)
		busy = true
		results[m.ID] = m
		if e := persist(); e != nil {
			delete(results, m.ID)
			busy = false
			mu.Unlock()
			return
		}
		mu.Unlock()
		go func() {
			taskCtx, cancel := context.WithTimeout(ctx, 20*time.Minute)
			defer cancel()
			var taskErr error
			var next CertificateState
			switch m.Action {
			case "renew":
				next, taskErr = PrepareCertificate(taskCtx, c, true)
			case "update":
				// The installer is a local, root-owned executable. Dash cannot
				// select an executable, URL, arguments, or arbitrary shell code.
				logFile, e := os.OpenFile(filepath.Join(filepath.Dir(statePath), "update.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
				if e != nil {
					taskErr = errors.New("cannot open local update log")
				} else {
					cmd := exec.CommandContext(taskCtx, c.UpdatePath, "update", "--yes")
					cmd.Stdout, cmd.Stderr = logFile, logFile
					if e = cmd.Run(); e != nil {
						taskErr = errors.New("node update failed; inspect the Agent state directory's update.log")
					}
					_ = logFile.Close()
				}
			default:
				taskErr = errors.New("unsupported maintenance action")
			}
			result := Message{Type: "result", ID: m.ID, Action: m.Action, At: time.Now().UnixMilli()}
			if taskErr != nil {
				result.Error = taskErr.Error()
			}
			mu.Lock()
			if m.Action == "renew" {
				nextRenewal = time.Now().Add(12 * time.Hour)
				if taskErr != nil {
					nextRenewal = time.Now().Add(5 * time.Minute)
				}
				state = next
				if taskErr != nil {
					state.Error = taskErr.Error()
				}
				snapshot := state
				result.State = &snapshot
			}
			results[m.ID] = result
			trimResults(results, 200)
			_ = persist()
			busy = false
			s := current
			mu.Unlock()
			if s != nil {
				_ = s.Send(result)
			}
		}()
	}
	// Certificate issuance is independent of connecting to Dash. Existing nodes
	// remain manageable if issuance fails; readiness is reported separately.
	if c.Certificate.Provider == "certbot" {
		// Check immediately after every service start (including machine reboot).
		// Certbot itself decides whether issuance is due. This loop is independent
		// of the Dash connection and retries failed/busy checks without overlap.
		renewTicker := time.NewTicker(time.Minute)
		defer renewTicker.Stop()
		go runRenewalScheduler(ctx, renewTicker.C, func(now time.Time) bool {
			mu.Lock()
			defer mu.Unlock()
			return !busy && !now.Before(nextRenewal)
		}, func() {
			startTask(Message{Type: "task", ID: "renew-" + RandomToken(), Action: "renew"})
		})
	}
	for ctx.Err() == nil {
		conn, e := dialWS(ctx, c, "connect")
		if e == nil {
			s := &Session{Conn: conn}
			connectionCtx, cancel := context.WithCancel(ctx)
			mu.Lock()
			current = s
			snapshot := state
			var replay []Message
			for _, r := range results {
				if r.Type == "result" {
					replay = append(replay, r)
				}
			}
			mu.Unlock()
			_ = s.Send(Message{Type: "status", State: &snapshot, PublicHost: ReportedHost(c)})
			for _, r := range replay {
				_ = s.Send(r)
			}
			conn.SetReadLimit(64 << 10)
			_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
			go func() {
				tick := time.NewTicker(25 * time.Second)
				defer tick.Stop()
				for {
					select {
					case <-connectionCtx.Done():
						return
					case <-tick.C:
						mu.Lock()
						ss := state
						mu.Unlock()
						if s.Send(Message{Type: "status", State: &ss, PublicHost: ReportedHost(c)}) != nil {
							_ = conn.Close()
							return
						}
					}
				}
			}()
			go func() { <-connectionCtx.Done(); _ = conn.Close() }()
			streams := make(chan struct{}, 64)
			for {
				var m Message
				if conn.ReadJSON(&m) != nil {
					break
				}
				_ = conn.SetReadDeadline(time.Now().Add(90 * time.Second))
				switch m.Type {
				case "dial":
					select {
					case streams <- struct{}{}:
						go func(id string) { defer func() { <-streams }(); forwardStream(connectionCtx, c, id) }(m.ID)
					default:
					}
				case "task":
					startTask(m)
				}
			}
			cancel()
			mu.Lock()
			if current == s {
				current = nil
			}
			mu.Unlock()
			_ = conn.Close()
		}
		log.Print("Agent disconnected; reconnecting in 5 seconds")
		timer := time.NewTimer(5 * time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
		case <-timer.C:
		}
	}
	return ctx.Err()
}
