package api

import (
	"NowhereDash/internal/models"
	"NowhereDash/internal/nowhere"
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func ptrTopology(s string) *string { return &s }
func TestTopologyListsMultipleExitsWithoutSecretsAndReportsUnavailableNodes(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "fleet")
	key := "0123456789abcdef0123456789abcdef"
	db := openEndpointRegistrationTestDB(t)
	if err := db.AutoMigrate(&models.Tunnel{}); err != nil {
		t.Fatal(err)
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode([]nowhere.InstanceResult{
			{ID: "exit1", URL: "egress://" + key + "@portal.example.com/tcp:2000?morph=0", Status: "running"},
			{ID: "exit2", URL: "egress://" + key + "@203.0.113.9/udp:2001?morph=0", Status: "stopped"},
			{ID: "unrelated", URL: "egress://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@portal.example.com/tcp:2000", Status: "running"},
		})
	}))
	defer upstream.Close()
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "offline", 503) }))
	defer down.Close()
	a := models.Endpoint{Name: "portal-server", URL: upstream.URL, PublicHost: "portal.example.com", APIKey: "SUPER-SECRET"}
	b := models.Endpoint{Name: "offline-server", URL: down.URL}
	db.Create(&a)
	db.Create(&b)
	for _, ep := range []models.Endpoint{a, b} {
		id := fmt.Sprint(ep.ID)
		nowhere.GetCache().Set(id, ep.URL, ep.APIKey)
		defer nowhere.GetCache().Delete(id)
	}
	p := models.Tunnel{Name: "entry", EndpointID: a.ID, Type: models.TunnelTypePortal, ListenHost: "*", ListenPort: "2000", TCPPort: ptrTopology("2000"), UDPPort: ptrTopology("2001"), SharedKey: &key, Morph: ptrTopology("0"), Out: ptrTopology("egress")}
	db.Create(&p)
	r := gin.New()
	SetupTopologyRoutes(r.Group("/api"), db)
	response := performJSONRequest(t, r, "GET", fmt.Sprintf("/api/tunnels/%d/topology", p.ID), nil)
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	var result topologyResponse
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Egresses) != 2 || len(result.Unavailable) != 1 || result.Unavailable[0] != b.Name {
		t.Fatalf("unexpected topology: %+v", result)
	}
	if result.Egresses[0].ID != "exit1" || result.Egresses[1].ID != "exit2" {
		t.Fatal("missing multi-exit topology")
	}
	if result.Portal.Address != "portal.example.com:2000" {
		t.Fatal("topology must advertise the business address rather than a wildcard")
	}
	raw := response.Body.String()
	for _, secret := range []string{key, "SUPER-SECRET", "sharedKey", "apiKey", "egress://"} {
		if strings.Contains(raw, secret) {
			t.Fatal("topology exposed sensitive configuration")
		}
	}
	t.Setenv("MANAGEMENT_MODE", "local")
	db.Model(&b).Update("is_local", true)
	response = performJSONRequest(t, r, "GET", fmt.Sprintf("/api/tunnels/%d/topology", p.ID), nil)
	if response.Code != 403 {
		t.Fatal("local mode exposed another server topology")
	}
}
func TestTopologyDoesNotGuessAmbiguousOrRemoteLoopbackAssociations(t *testing.T) {
	key := "0123456789abcdef0123456789abcdef"
	a := models.Tunnel{ID: 1, EndpointID: 1, ListenHost: "*", ListenPort: "2000", SharedKey: &key, Endpoint: models.Endpoint{PublicHost: "a.example.com"}}
	b := a
	b.ID = 2
	b.EndpointID = 2
	b.Endpoint.PublicHost = "b.example.com"
	config := nowhere.EgressConfig{SharedKey: key, Carrier: "tcp", PortalPort: "2000", PortalHost: "unknown.example.com"}
	if id, kind := topologyMatch(config, 3, []models.Tunnel{a, b}); id != 0 || kind != "ambiguous" {
		t.Fatal("ambiguous association guessed")
	}
	config.PortalHost = "a.example.com"
	if id, _ := topologyMatch(config, 3, []models.Tunnel{a, b}); id != 1 {
		t.Fatal("exact host association lost")
	}
	config.PortalHost = "127.0.0.1"
	if id, _ := topologyMatch(config, 3, []models.Tunnel{a}); id != 0 {
		t.Fatal("remote loopback matched unrelated host")
	}
}
