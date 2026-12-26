package agent

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type Session struct {
	Conn  *websocket.Conn
	mu    sync.Mutex
	done  chan struct{}
	state CertificateState
	tasks map[string]Message
}

func (s *Session) Send(m Message) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = s.Conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return s.Conn.WriteJSON(m)
}

type pendingStream struct {
	agentID string
	session *Session
	conn    chan net.Conn
}
type Hub struct {
	mu       sync.Mutex
	sessions map[string]*Session
	pending  map[string]*pendingStream
}

var DefaultHub = NewHub()

func trimResults(tasks map[string]Message, limit int) {
	var completed []Message
	for _, m := range tasks {
		if m.Type == "result" {
			completed = append(completed, m)
		}
	}
	sort.Slice(completed, func(i, j int) bool { return completed[i].At < completed[j].At })
	for _, m := range completed {
		if len(tasks) <= limit {
			break
		}
		delete(tasks, m.ID)
	}
}

func NewHub() *Hub {
	return &Hub{sessions: map[string]*Session{}, pending: map[string]*pendingStream{}}
}
func RandomToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func (h *Hub) Attach(id string, conn *websocket.Conn) *Session {
	s := &Session{Conn: conn, done: make(chan struct{}), tasks: map[string]Message{}}
	h.mu.Lock()
	old := h.sessions[id]
	h.sessions[id] = s
	h.mu.Unlock()
	if old != nil {
		_ = old.Conn.Close()
	}
	return s
}
func (h *Hub) Detach(id string, s *Session) {
	h.mu.Lock()
	if h.sessions[id] == s {
		delete(h.sessions, id)
	}
	h.mu.Unlock()
	close(s.done)
	_ = s.Conn.Close()
}
func (h *Hub) Receive(s *Session, m Message) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if m.State != nil {
		s.state = *m.State
	}
	if m.Type == "result" {
		s.tasks[m.ID] = m
		trimResults(s.tasks, 200)
	}
}
func (h *Hub) Status(id string) (bool, CertificateState, []Message) {
	h.mu.Lock()
	s := h.sessions[id]
	h.mu.Unlock()
	if s == nil {
		return false, CertificateState{}, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tasks := make([]Message, 0, len(s.tasks))
	for _, t := range s.tasks {
		tasks = append(tasks, t)
	}
	sort.Slice(tasks, func(i, j int) bool { return tasks[i].At > tasks[j].At })
	return true, s.state, tasks
}
func (h *Hub) Submit(id, action string) (string, error) {
	if action != "renew" && action != "update" {
		return "", errors.New("unsupported agent action")
	}
	h.mu.Lock()
	s := h.sessions[id]
	h.mu.Unlock()
	if s == nil {
		return "", errors.New("agent is offline")
	}
	m := Message{Type: "task", ID: RandomToken(), Action: action, At: time.Now().UnixMilli()}
	s.mu.Lock()
	trimResults(s.tasks, 199)
	for _, task := range s.tasks {
		if task.Type == "task" {
			s.mu.Unlock()
			return "", errors.New("node maintenance is already running")
		}
	}
	s.tasks[m.ID] = m
	s.mu.Unlock()
	if err := s.Send(m); err != nil {
		s.mu.Lock()
		delete(s.tasks, m.ID)
		s.mu.Unlock()
		return "", err
	}
	return m.ID, nil
}
func (h *Hub) AcceptStream(agentID, streamID string, conn net.Conn) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	p := h.pending[streamID]
	if p == nil || p.agentID != agentID || h.sessions[agentID] != p.session {
		return false
	}
	delete(h.pending, streamID)
	p.conn <- conn
	return true
}
func (h *Hub) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	if !strings.HasSuffix(host, HostSuffix) {
		return (&net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}).DialContext(ctx, network, address)
	}
	id := strings.TrimSuffix(host, HostSuffix)
	h.mu.Lock()
	s := h.sessions[id]
	if s == nil {
		h.mu.Unlock()
		return nil, errors.New("agent is offline")
	}
	streamID := RandomToken()
	p := &pendingStream{id, s, make(chan net.Conn, 1)}
	if len(h.pending) >= 1024 {
		h.mu.Unlock()
		return nil, errors.New("too many pending agent streams")
	}
	h.pending[streamID] = p
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.pending, streamID)
		h.mu.Unlock()
		select {
		case c := <-p.conn:
			_ = c.Close()
		default:
		}
	}()
	if err := s.Send(Message{Type: "dial", ID: streamID}); err != nil {
		return nil, err
	}
	timer := time.NewTimer(15 * time.Second)
	defer timer.Stop()
	select {
	case conn := <-p.conn:
		return conn, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-s.done:
		return nil, errors.New("agent disconnected")
	case <-timer.C:
		return nil, errors.New("agent stream timed out")
	}
}

// Transport preserves direct endpoint behavior and routes only reserved agent
// hosts through an outbound authenticated channel. It never uses an HTTP proxy.
func Transport(base *http.Transport) *http.Transport {
	t := base.Clone()
	t.Proxy = nil
	t.DialContext = DefaultHub.DialContext
	return t
}
