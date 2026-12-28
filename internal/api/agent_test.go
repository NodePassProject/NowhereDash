package api

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"NowhereDash/internal/agent"
	"NowhereDash/internal/endpoint"
	"NowhereDash/internal/models"
	"NowhereDash/internal/nowhere"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

func TestAgentReverseHTTPStreamingAndMaintenance(t *testing.T) {
	database := openEndpointRegistrationTestDB(t)
	agent.DefaultHub = agent.NewHub()
	nowhere.GetCache().Clear()
	store := endpoint.NewRegistrationTokenStore(time.Minute)
	token, _, err := store.IssueWithOptions("reverse-edge", "agent", agent.CertificateConfig{Provider: "manual"})
	if err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	public := r.Group("/api")
	protected := r.Group("/api")
	registration := NewEndpointRegistrationHandler(endpoint.NewService(database), nil, store)
	public.POST("/endpoints/register", registration.HandleRegisterEndpoint)
	SetupAgentRoutes(public, protected, database, nil)
	protected.GET("/sse/nowhere-proxy", (&SSEHandler{}).HandleNowhereSSEProxy)
	response := performJSONRequest(t, r, "POST", "/api/endpoints/register", map[string]any{"token": token, "apiUrl": "http://127.0.0.1:10101/api/v2", "apiKey": "local-secret"})
	if response.Code != 201 {
		t.Fatalf("registration failed: %s", response.Body.String())
	}
	var credentials struct {
		AgentID string `json:"agentId"`
		Token   string `json:"agentToken"`
		ID      int64  `json:"endpointId"`
	}
	if err = json.Unmarshal(response.Body.Bytes(), &credentials); err != nil {
		t.Fatal(err)
	}
	var ep models.Endpoint
	if err = database.First(&ep, credentials.ID).Error; err != nil {
		t.Fatal(err)
	}
	if ep.ConnectionMode != "agent" || ep.AgentTokenHash == credentials.Token || !strings.HasSuffix(ep.URL, agent.HostSuffix) {
		t.Fatal("invalid stored agent registration")
	}
	node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "local-secret" {
			w.WriteHeader(401)
			return
		}
		if r.URL.Path == "/api/v2/events" {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "data: {\"type\":\"test\"}\n\n")
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `[{"id":"portal1","type":"portal","status":"running"}]`)
	}))
	defer node.Close()
	dash := httptest.NewServer(r)
	defer dash.Close()
	dir := t.TempDir()
	counter := filepath.Join(dir, "updates")
	updater := filepath.Join(dir, "updater")
	if err = os.WriteFile(updater, []byte("#!/bin/sh\nprintf update >> '"+counter+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- agent.Run(ctx, agent.Config{DashURL: dash.URL, AgentID: credentials.AgentID, Token: credentials.Token, LocalURL: node.URL, APIKey: "local-secret", APIPath: "/api/v2", UpdatePath: updater}, filepath.Join(dir, "tasks.json"))
	}()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("Agent did not stop")
		}
	}()
	wait := func(predicate func() bool) {
		t.Helper()
		deadline := time.Now().Add(8 * time.Second)
		for time.Now().Before(deadline) {
			if predicate() {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("timed out waiting for Agent")
	}
	wait(func() bool { online, _, _ := agent.DefaultHub.Status(credentials.AgentID); return online })
	instances, err := nowhere.GetInstances(credentials.ID)
	if err != nil || len(instances) != 1 || instances[0].ID != "portal1" {
		t.Fatalf("reverse API request: %v, %v", instances, err)
	}
	streamCtx, stopStream := context.WithCancel(ctx)
	req, _ := http.NewRequestWithContext(streamCtx, "GET", ep.URL+"/api/v2/events", nil)
	req.Header.Set("X-API-Key", "local-secret")
	transport := agent.Transport(&http.Transport{})
	defer transport.CloseIdleConnections()
	resp, err := (&http.Client{Transport: transport, Timeout: 3 * time.Second}).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	line, err := bufio.NewReader(resp.Body).ReadString('\n')
	if err != nil || !strings.Contains(line, `"type":"test"`) {
		t.Fatalf("SSE: %q %v", line, err)
	}
	stopStream()
	_ = resp.Body.Close()
	// The browser's raw SSE debug/log proxy must also use the Agent transport.
	// Checking only the manager stream misses this separate HTTP client.
	config, _ := json.Marshal(map[string]string{"url": ep.URL, "apiPath": "/api/v2", "apiKey": "local-secret"})
	proxyCtx, stopProxy := context.WithTimeout(ctx, 3*time.Second)
	proxyReq, _ := http.NewRequestWithContext(proxyCtx, "GET", dash.URL+"/api/sse/nowhere-proxy?endpointId="+url.QueryEscape(base64.StdEncoding.EncodeToString(config)), nil)
	proxyResp, proxyErr := http.DefaultClient.Do(proxyReq)
	if proxyErr != nil {
		stopProxy()
		t.Fatal(proxyErr)
	}
	proxyScanner := bufio.NewScanner(proxyResp.Body)
	found := false
	for proxyScanner.Scan() {
		if strings.Contains(proxyScanner.Text(), `"type":"test"`) {
			found = true
			break
		}
	}
	stopProxy()
	_ = proxyResp.Body.Close()
	if !found {
		t.Fatal("browser SSE proxy did not receive the Agent's event")
	}
	_, badResp, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(dash.URL, "http")+"/api/agent/connect", http.Header{"X-Agent-ID": []string{credentials.AgentID}, "Authorization": []string{"Bearer " + strings.Repeat("x", 64)}})
	if err == nil || badResp == nil || badResp.StatusCode != 401 {
		t.Fatal("invalid token was accepted")
	}
	if badResp != nil {
		badResp.Body.Close()
	}
	taskID, err := agent.DefaultHub.Submit(credentials.AgentID, "update")
	if err != nil {
		t.Fatal(err)
	}
	wait(func() bool {
		_, _, tasks := agent.DefaultHub.Status(credentials.AgentID)
		for _, task := range tasks {
			if task.ID == taskID && task.Type == "result" {
				return task.Error == ""
			}
		}
		return false
	})
	b, err := os.ReadFile(counter)
	if err != nil || string(b) != "update" {
		t.Fatalf("updater execution: %q %v", b, err)
	}
	if _, err = agent.DefaultHub.Submit(credentials.AgentID, "shell"); err == nil {
		t.Fatal("accepted arbitrary task")
	}
	cancel()
	wait(func() bool { online, _, _ := agent.DefaultHub.Status(credentials.AgentID); return !online })
	if _, err = nowhere.GetInstances(credentials.ID); err == nil {
		t.Fatal("offline Agent unexpectedly handled an API request")
	}
}

func TestAgentRegistrationBindsCertificateChoices(t *testing.T) {
	database := openEndpointRegistrationTestDB(t)
	store := endpoint.NewRegistrationTokenStore(time.Minute)
	certificate := agent.CertificateConfig{Provider: "certbot", Domain: "portal.example.com", Email: "ops@example.com", AgreeTOS: true}
	token, _, err := store.IssueWithOptions("certbot-edge", "agent", certificate)
	if err != nil {
		t.Fatal(err)
	}
	h := NewEndpointRegistrationHandler(endpoint.NewService(database), nil, store)
	r := gin.New()
	r.POST("/register", h.HandleRegisterEndpoint)
	response := performJSONRequest(t, r, "POST", "/register", map[string]any{"token": token, "apiUrl": "http://127.0.0.1:10101/api/v2", "apiKey": "secret", "certificate": map[string]string{"email": "attacker@example.com"}})
	if response.Code != 201 {
		t.Fatal(response.Body.String())
	}
	var saved models.Endpoint
	if err = database.Where("name = ?", "certbot-edge").First(&saved).Error; err != nil {
		t.Fatal(err)
	}
	if saved.CertificateDomain != certificate.Domain || saved.ACMEEmail != certificate.Email || saved.CertificateProvider != "certbot" {
		t.Fatal("installer overrode authenticated certificate selection")
	}
	var registered struct {
		Certificate agent.CertificateConfig `json:"certificate"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &registered); err != nil || !registered.Certificate.AgreeTOS {
		t.Fatal("installer did not receive the authenticated ACME consent")
	}
	certificate.AgreeTOS = false
	if _, _, err = store.IssueWithOptions("no-consent", "agent", certificate); err == nil {
		t.Fatal("Certbot registration accepted missing ACME consent")
	}
	if _, _, err = store.IssueWithOptions("invalid", "direct", certificate); err == nil {
		t.Fatal("direct mode accepted Certbot")
	}
}
