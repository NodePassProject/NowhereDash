package sse

import (
	"NowhereDash/internal/models"
	"NowhereDash/internal/nowhere"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestReplacedListenerCannotMarkNewConnectionFailed(t *testing.T) {
	db := openSSETestDB(t)
	ep := models.Endpoint{Name: "reconnect", URL: "http://test", Status: models.EndpointStatusOnline}
	if err := db.Create(&ep).Error; err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := db.DB()
	manager := NewManager(sqlDB, testSSEService(db), false)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"type\":\"initial\",\"instance\":{}}\n\n")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer func() { manager.Close(); upstream.Close() }()
	if err := manager.ConnectEndpoint(ep.ID, upstream.URL, "/api/v2", ""); err != nil {
		t.Fatal(err)
	}
	previous := manager.connections[ep.ID]
	deadline := time.Now().Add(time.Second)
	for !previous.IsConnected() && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if !previous.IsConnected() {
		t.Fatal("first listener did not connect")
	}
	if err := manager.ConnectEndpoint(ep.ID, upstream.URL, "/api/v2", ""); err != nil {
		t.Fatal(err)
	}
	current := manager.connections[ep.ID]
	if current == previous {
		t.Fatal("replacement reused mutable connection state")
	}
	manager.withCurrentConnection(context.Background(), previous, func() { manager.markEndpointFail(ep.ID) })
	deadline = time.Now().Add(time.Second)
	for !current.IsConnected() && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if !current.IsConnected() {
		t.Fatal("replacement listener did not connect")
	}
	var saved models.Endpoint
	db.First(&saved, ep.ID)
	if saved.Status != models.EndpointStatusOnline {
		t.Fatalf("replacement status = %s", saved.Status)
	}
	manager.DisconnectEndpoint(ep.ID)
}

func TestEndpointInventoryIncludesEgressWithoutPersistingAsPortal(t *testing.T) {
	db := openSSETestDB(t)
	if err := db.AutoMigrate(&models.EndpointTrafficCursor{}); err != nil {
		t.Fatal(err)
	}
	ep := models.Endpoint{Name: "inventory", URL: "http://test"}
	db.Create(&ep)
	service := testSSEService(db)
	send := func(kind, role, id string) {
		service.ProcessEvent(SSEResp{Type: kind, EndpointID: ep.ID, TimeStamp: time.Now(), Instance: nowhere.InstanceResult{ID: id, Type: role, URL: "egress://test", Status: "running"}})
	}
	send("initial", "", "")
	send("initial", "egress", "exit-1")
	send("update", "egress", "exit-1")
	db.First(&ep, ep.ID)
	if ep.TunnelCount+ep.EgressCount != 1 {
		t.Fatalf("Egress count = %d", ep.TunnelCount)
	}
	var count int64
	db.Model(&models.Tunnel{}).Count(&count)
	if count != 0 {
		t.Fatal("Egress inserted into Portal persistence")
	}
	service.ProcessEvent(portalEvent("initial", ep.ID, "portal-1", "portal://0123456789abcdef0123456789abcdef@*:2077?tls=1"))
	db.First(&ep, ep.ID)
	if ep.TunnelCount+ep.EgressCount != 2 {
		t.Fatal("Portal and Egress were not both counted")
	}
	send("create", "egress", "exit-2")
	send("delete", "egress", "exit-1")
	db.First(&ep, ep.ID)
	if ep.TunnelCount+ep.EgressCount != 2 {
		t.Fatalf("delete count = %d", ep.TunnelCount)
	}
	send("initial", "", "")
	send("initial", "egress", "exit-3")
	db.First(&ep, ep.ID)
	if ep.TunnelCount+ep.EgressCount != 1 {
		t.Fatal("stale Egress survived a new snapshot")
	}
}
