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
	"sync"
	"testing"
)

func TestEgressLifecycleIsSeparateFromPortal(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "fleet")
	var mu sync.Mutex
	state := nowhere.InstanceResult{ID: "egress1", Type: "egress", Status: "running"}
	created := false
	mutations := 0
	urlUpdates := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if r.Method != "GET" {
			mutations++
		}
		if strings.HasSuffix(r.URL.Path, "/portal1") {
			json.NewEncoder(w).Encode(nowhere.InstanceResult{ID: "portal1", Type: "portal", URL: "portal://0123456789abcdef0123456789abcdef@*:2000"})
			return
		}
		switch r.Method {
		case "POST", "PUT":
			if r.Method == "PUT" {
				urlUpdates++
			}
			var body struct {
				URL string `json:"url"`
			}
			json.NewDecoder(r.Body).Decode(&body)
			state.URL = body.URL
			state.Status = "running"
			created = true
		case "PATCH":
			var body struct {
				Action  *string `json:"action"`
				Alias   *string `json:"alias"`
				Restart *bool   `json:"restart"`
			}
			json.NewDecoder(r.Body).Decode(&body)
			if body.Alias != nil {
				state.Alias = body.Alias
			}
			if body.Restart != nil {
				state.Restart = body.Restart
			}
			if body.Action != nil {
				if *body.Action == "stop" {
					state.Status = "stopped"
				} else {
					state.Status = "running"
				}
			}
		case "DELETE":
			created = false
		}
		if r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/instances") {
			rows := []nowhere.InstanceResult{{ID: "portal1", Type: "portal", URL: "portal://key@*:2000"}}
			if created {
				rows = append(rows, state)
			}
			json.NewEncoder(w).Encode(rows)
			return
		}
		json.NewEncoder(w).Encode(state)
	}))
	defer upstream.Close()
	db := openEndpointRegistrationTestDB(t)
	ep := models.Endpoint{Name: "Egress server", URL: upstream.URL}
	if err := db.Create(&ep).Error; err != nil {
		t.Fatal(err)
	}
	cacheKey := fmt.Sprint(ep.ID)
	nowhere.GetCache().Set(cacheKey, upstream.URL, "test-key")
	defer nowhere.GetCache().Delete(cacheKey)
	r := gin.New()
	SetupEgressRoutes(r.Group("/api"), db)
	query := "?endpointId=" + cacheKey
	request := EgressRequest{EndpointID: ep.ID, Name: "exit", Restart: true, EgressConfig: nowhere.EgressConfig{PortalHost: "portal.example.com", PortalPort: "2000", Carrier: "tcp", SharedKey: "0123456789abcdef0123456789abcdef", Morph: "0", Dial: "auto"}}
	urlRequest := EgressRequest{EndpointID: ep.ID, Name: request.Name, Restart: request.Restart, URL: "egress://0123456789abcdef0123456789abcdef@portal.example.com/tcp:2000?morph=0&dial=auto"}
	response := performJSONRequest(t, r, "POST", "/api/egresses", urlRequest)
	if response.Code != 201 {
		t.Fatal(response.Code, response.Body.String())
	}
	response = performJSONRequest(t, r, "GET", "/api/egresses"+query, nil)
	if response.Code != 200 || strings.Contains(response.Body.String(), "portal1") || !strings.Contains(response.Body.String(), "egress1") {
		t.Fatal(response.Body.String())
	}
	response = performJSONRequest(t, r, "POST", "/api/egresses/egress1/action"+query, map[string]string{"action": "stop"})
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	request.Name = "edited exit"
	response = performJSONRequest(t, r, "PUT", "/api/egresses/egress1", request)
	if response.Code != 200 || urlUpdates != 0 || !strings.Contains(response.Body.String(), `"status":"stopped"`) {
		t.Fatal("metadata edit must preserve state without updating the URL", response.Code)
	}
	request.PortalPort = "2001"
	response = performJSONRequest(t, r, "PUT", "/api/egresses/egress1", request)
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"status":"stopped"`) {
		t.Fatal(response.Code, response.Body.String())
	}
	before := mutations
	response = performJSONRequest(t, r, "DELETE", "/api/egresses/portal1"+query, nil)
	if response.Code != 400 || mutations != before {
		t.Fatal("Egress endpoint mutated a Portal")
	}
	response = performJSONRequest(t, r, "POST", "/api/egresses", map[string]any{"endpointId": ep.ID, "name": "legacy", "tls": "2"})
	if response.Code != 400 {
		t.Fatal("accepted Portal-only fields")
	}
	response = performJSONRequest(t, r, "DELETE", "/api/egresses/egress1"+query, nil)
	if response.Code != 200 || created {
		t.Fatal("delete failed")
	}
	t.Setenv("MANAGEMENT_MODE", "local")
	db.Model(&ep).Update("is_local", true)
	response = performJSONRequest(t, r, "GET", "/api/egresses?endpointId=999", nil)
	if response.Code != 400 {
		t.Fatal("local Egress accepted another endpoint")
	}
	response = performJSONRequest(t, r, "GET", "/api/egresses", nil)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
}
