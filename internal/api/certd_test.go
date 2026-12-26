package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"NowhereDash/internal/models"
	"github.com/gin-gonic/gin"
)

func TestCertdConfigSecretRetention(t *testing.T) {
	database := openEndpointRegistrationTestDB(t)
	if err := database.AutoMigrate(&models.SystemConfig{}); err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	SetupCertdRoutes(r.Group("/api"), database)
	req := map[string]any{"baseUrl": "https://certd.test/", "keyId": "id", "keySecret": "private-secret"}
	response := performJSONRequest(t, r, "PUT", "/api/certd/config", req)
	if response.Code != 200 || strings.Contains(response.Body.String(), "private-secret") || !strings.Contains(response.Body.String(), `"hasSecret":true`) {
		t.Fatal(response.Code, response.Body.String())
	}
	req["keySecret"] = ""
	req["baseUrl"] = "https://certd.test"
	response = performJSONRequest(t, r, "PUT", "/api/certd/config", req)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	var row models.SystemConfig
	database.Where("key = ?", certdConfigKey).First(&row)
	if !strings.Contains(row.Value, "private-secret") {
		t.Fatal("secret lost")
	}
	req["baseUrl"] = "https://other.test"
	response = performJSONRequest(t, r, "PUT", "/api/certd/config", req)
	if response.Code != 400 {
		t.Fatal("forwarded old secret to new host")
	}
	response = performJSONRequest(t, r, "GET", "/api/certd/config", nil)
	if response.Header().Get("Cache-Control") != "no-store" || strings.Contains(response.Body.String(), "private-secret") {
		t.Fatal(response.Body.String())
	}
}
func TestCertdBindingReadsDeploymentAndReturnsMetadataOnly(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-certd-token") == "" {
			t.Error("unsigned request")
		}
		switch r.URL.Path {
		case "/api/pi/pipeline/detail":
			json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": map[string]any{"pipeline": map[string]any{"id": 2, "title": "portal", "content": `{"stages":[{"tasks":[{"steps":[{"runnableType":"step","id":"deploy","type":"uploadCertToHost","input":{"certType":"pem","accessId":4,"crtPath":"/node/cert.pem","keyPath":"/node/key.pem"}}]}]}]}`}}})
		case "/api/v1/cert/get":
			fmt.Fprint(w, `{"code":0,"data":{"crt":"invalid","key":"PRIVATE-KEY-MUST-NOT-LEAK"}}`)
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	database := openEndpointRegistrationTestDB(t)
	database.AutoMigrate(&models.SystemConfig{})
	node := models.Endpoint{Name: "node", URL: "http://node.test", APIKey: "test"}
	if err := database.Create(&node).Error; err != nil {
		t.Fatal(err)
	}
	h := &certdHandler{database}
	h.save(certdConfigKey, map[string]any{"baseUrl": upstream.URL, "keyId": "id", "keySecret": "secret"})
	r := gin.New()
	SetupCertdRoutes(r.Group("/api"), database)
	req := map[string]any{"endpointId": node.ID, "pipelineId": 2, "stepId": "deploy", "certPath": "/untrusted", "keyPath": "/untrusted"}
	response := performJSONRequest(t, r, "PUT", "/api/certd/bindings", req)
	if response.Code != 200 || !strings.Contains(response.Body.String(), "/node/cert.pem") || strings.Contains(response.Body.String(), "untrusted") {
		t.Fatal(response.Code, response.Body.String())
	}
	response = performJSONRequest(t, r, "GET", fmt.Sprintf("/api/certd/bindings?endpointId=%d", node.ID), nil)
	if response.Code != 200 || !strings.Contains(response.Body.String(), "portal") {
		t.Fatal(response.Body.String())
	}
	response = performJSONRequest(t, r, "GET", "/api/certd/pipelines/2/certificate", nil)
	if response.Code != 502 || strings.Contains(response.Body.String(), "PRIVATE-KEY") {
		t.Fatal(response.Code, response.Body.String())
	}
	req["stepId"] = "missing"
	response = performJSONRequest(t, r, "PUT", "/api/certd/bindings", req)
	if response.Code != 400 {
		t.Fatal("accepted unknown deployment")
	}
}

func TestCertdPaginationSSHRedactionAndCreate(t *testing.T) {
	var saved bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		data := any(nil)
		switch r.URL.Path {
		case "/api/pi/pipeline/page":
			page := body["page"].(map[string]any)
			if page["offset"] != float64(50) || page["limit"] != float64(50) {
				t.Errorf("wrong Certd pagination: %v", page)
			}
			data = map[string]any{"records": []any{map[string]any{"id": 8, "title": "reference", "status": "success", "content": "private-config"}}, "total": 51}
		case "/api/pi/access/list":
			if body["query"].(map[string]any)["type"] != "ssh" {
				t.Error("not filtering SSH authorizations")
			}
			data = []any{map[string]any{"id": 9, "name": "node ssh", "access": "private-ssh-credentials"}}
		case "/api/pi/pipeline/detail":
			data = map[string]any{"pipeline": map[string]any{"id": 8, "title": "reference", "content": `{"stages":[{"tasks":[{"steps":[{"runnableType":"step","id":"apply","type":"CertApply","input":{"domains":["old.example.com"],"challengeType":"dns","dnsProviderAccess":7}},{"runnableType":"step","id":"deploy","type":"uploadCertToHost","input":{"cert":"step.apply.cert","certType":"pem","accessId":4,"crtPath":"/node/cert.pem","keyPath":"/node/key.pem","script":"never-copy"}}]}]}]}`}}
		case "/api/pi/pipeline/save":
			saved = true
			content := body["content"].(string)
			if !strings.Contains(content, "new.example.com") || strings.Contains(content, "never-copy") || !strings.Contains(content, `"accessId":9`) {
				t.Errorf("bad generated content %s", content)
			}
			data = map[string]any{"id": 15}
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": data})
	}))
	defer upstream.Close()
	database := openEndpointRegistrationTestDB(t)
	if err := database.AutoMigrate(&models.SystemConfig{}); err != nil {
		t.Fatal(err)
	}
	node := models.Endpoint{Name: "node", URL: "http://node.test", APIKey: "test"}
	if err := database.Create(&node).Error; err != nil {
		t.Fatal(err)
	}
	h := &certdHandler{database}
	if err := h.save(certdConfigKey, map[string]any{"baseUrl": upstream.URL, "keyId": "id", "keySecret": "secret"}); err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	SetupCertdRoutes(r.Group("/api"), database)
	for _, path := range []string{"/api/certd/pipelines?page=2", "/api/certd/ssh-accesses"} {
		response := performJSONRequest(t, r, "GET", path, nil)
		if response.Code != 200 || strings.Contains(response.Body.String(), "private-") {
			t.Fatal(response.Code, response.Body.String())
		}
	}
	response := performJSONRequest(t, r, "POST", "/api/certd/pipelines", map[string]any{"sourceId": 8, "endpointId": node.ID, "accessId": 9, "domains": []string{"new.example.com"}, "title": "new", "certPath": "/new/fullchain.pem", "keyPath": "/new/key.pem"})
	if response.Code != 200 || !saved || !strings.Contains(response.Body.String(), `"pipelineId":15`) {
		t.Fatal(response.Code, response.Body.String())
	}
	response = performJSONRequest(t, r, "GET", fmt.Sprintf("/api/certd/bindings?endpointId=%d", node.ID), nil)
	if !strings.Contains(response.Body.String(), "/new/fullchain.pem") {
		t.Fatal("new pipeline binding missing", response.Body.String())
	}
}
