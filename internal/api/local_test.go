package api

import (
	"NowhereDash/internal/models"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"strings"
	"testing"
)

func TestLocalOverviewExcludesConnectionSecrets(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "local")
	db := openEndpointRegistrationTestDB(t)
	if err := db.AutoMigrate(&models.Tunnel{}); err != nil {
		t.Fatal(err)
	}
	ep := models.Endpoint{Name: "Local node", URL: "http://127.0.0.1:10101", APIPath: "/api/v2", APIKey: "private-controller-secret", IsLocal: true}
	if err := db.Create(&ep).Error; err != nil {
		t.Fatal(err)
	}
	portal := models.Tunnel{Name: "one", EndpointID: ep.ID, Type: models.TunnelTypePortal, Status: models.TunnelStatusRunning, ListenHost: "*", ListenPort: "12090", CommandLine: "portal", TCPRx: 12, TCPTx: 8}
	if err := db.Create(&portal).Error; err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	SetupLocalRoutes(r.Group("/api"), db, nil)
	response := performJSONRequest(t, r, "GET", "/api/local/status", nil)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	for _, secret := range []string{ep.APIKey, "apiKey", ep.URL, "agentToken"} {
		if strings.Contains(response.Body.String(), secret) {
			t.Fatalf("local overview contains connection material: %s", secret)
		}
	}
	var data struct {
		Instances int
		Running   int
		Traffic   int `json:"trafficTotal"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	if data.Instances != 1 || data.Running != 1 || data.Traffic != 20 {
		t.Fatalf("wrong local stats: %+v", data)
	}
	t.Setenv("MANAGEMENT_MODE", "fleet")
	if response = performJSONRequest(t, r, "GET", "/api/local/status", nil); response.Code != 404 {
		t.Fatal("fleet exposes local-only workflow")
	}
}

func TestLocalPublicHostSettingsPersistAndRejectURLs(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "local")
	db := openEndpointRegistrationTestDB(t)
	ep := models.Endpoint{Name: "Local", IsLocal: true, Hostname: "old.example.com"}
	if err := db.Create(&ep).Error; err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	SetupLocalRoutes(r.Group("/api"), db, nil)
	for _, host := range []string{"https://example.com", "example.com/path", "example.com:443", ""} {
		response := performJSONRequest(t, r, "PUT", "/api/local/settings", map[string]interface{}{"publicHost": host})
		if response.Code != 400 {
			t.Fatalf("invalid host %q accepted: %d", host, response.Code)
		}
	}
	response := performJSONRequest(t, r, "PUT", "/api/local/settings", map[string]interface{}{"publicHost": "node.example.com"})
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	var saved models.Endpoint
	if err := db.First(&saved, ep.ID).Error; err != nil || saved.Hostname != "node.example.com" {
		t.Fatalf("public hostname not persisted: %q, %v", saved.Hostname, err)
	}
}
