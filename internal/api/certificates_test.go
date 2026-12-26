package api

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"NowhereDash/internal/agent"
	"NowhereDash/internal/models"
	"github.com/gin-gonic/gin"
)

func TestCertificateInventoryScopePersistenceAndManualTrust(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "fleet")
	db := openEndpointRegistrationTestDB(t)
	if err := db.AutoMigrate(&models.SystemConfig{}, &models.Tunnel{}); err != nil {
		t.Fatal(err)
	}
	one := models.Endpoint{Name: "one", URL: "http://one.test"}
	two := models.Endpoint{Name: "two", URL: "http://two.test"}
	if err := db.Create(&one).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&two).Error; err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	SetupCertificateRoutes(r.Group("/api"), db)
	request := map[string]any{"endpointId": one.ID, "title": "existing certificate", "provider": "certd", "verified": true, "certPath": "/cert/fullchain.pem", "keyPath": "/cert/privkey.pem"}
	response := performJSONRequest(t, r, "POST", "/api/certificates/manual", request)
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"verified":false`) || !strings.Contains(response.Body.String(), `"provider":"manual"`) {
		t.Fatal(response.Body.String())
	}
	// New handler and reload must keep metadata, without cross-server leakage.
	r = gin.New()
	SetupCertificateRoutes(r.Group("/api"), db)
	for _, test := range []struct {
		id       int64
		contains bool
	}{{one.ID, true}, {two.ID, false}} {
		response = performJSONRequest(t, r, "GET", fmt.Sprintf("/api/certificates?endpointId=%d", test.id), nil)
		if response.Code != 200 || strings.Contains(response.Body.String(), "/cert/fullchain.pem") != test.contains {
			t.Fatal(response.Code, response.Body.String())
		}
	}
	request["keyPath"] = "/cert/fullchain.pem"
	if response = performJSONRequest(t, r, "POST", "/api/certificates/manual", request); response.Code != 400 {
		t.Fatal("same certificate/key accepted")
	}
	request["keyPath"] = "relative.pem"
	if response = performJSONRequest(t, r, "POST", "/api/certificates/manual", request); response.Code != 400 {
		t.Fatal("relative key path accepted")
	}
	request["endpointId"] = 9999
	if response = performJSONRequest(t, r, "POST", "/api/certificates/manual", request); response.Code != 400 {
		t.Fatal("unknown server accepted")
	}
}

func TestCertdInventoryRequiresExecutedDeploymentBeforeAutofill(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "fleet")
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	leaf := &x509.Certificate{SerialNumber: big.NewInt(1), DNSNames: []string{"portal.example.com"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, leaf, leaf, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	crt := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
	status := "start"
	result := "success"
	target := 4
	pipeline := func(historical bool) string {
		step := map[string]any{"runnableType": "step", "id": "deploy", "type": "uploadCertToHost", "input": map[string]any{"certType": "pem", "accessId": 4, "crtPath": "/node/cert.pem", "keyPath": "/node/key.pem"}}
		if historical {
			step["status"] = map[string]any{"result": result}
			step["input"].(map[string]any)["accessId"] = target
		}
		b, _ := json.Marshal(map[string]any{"stages": []any{map[string]any{"tasks": []any{map[string]any{"steps": []any{step}}}}}})
		return string(b)
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var data any
		switch r.URL.Path {
		case "/api/pi/history/list":
			data = []any{map[string]any{"id": 9, "status": status}}
		case "/api/pi/pipeline/detail":
			data = map[string]any{"pipeline": map[string]any{"id": 2, "content": pipeline(false)}}
		case "/api/pi/history/detail":
			data = map[string]any{"history": map[string]any{"pipelineId": 2, "pipeline": pipeline(true)}}
		case "/api/v1/cert/get":
			data = map[string]any{"crt": crt}
		default:
			t.Errorf("unexpected call %s", r.URL.Path)
		}
		json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": data})
	}))
	defer upstream.Close()
	db := openEndpointRegistrationTestDB(t)
	db.AutoMigrate(&models.SystemConfig{}, &models.Tunnel{})
	ep := models.Endpoint{Name: "node"}
	db.Create(&ep)
	h := &certdHandler{db}
	h.save(certdConfigKey, map[string]any{"baseUrl": upstream.URL, "keyId": "id", "keySecret": "private-secret"})
	h.save(bindingKey(ep.ID, 2), certdBinding{EndpointID: ep.ID, PipelineID: 2, StepID: "deploy", Title: "portal", CertPath: "/node/cert.pem", KeyPath: "/node/key.pem"})
	r := gin.New()
	SetupCertificateRoutes(r.Group("/api"), db)
	body := map[string]any{"endpointId": ep.ID, "pipelineId": 2, "historyId": 9, "certPath": "/spoof"}
	response := performJSONRequest(t, r, "POST", "/api/certificates/certd/confirm", body)
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"ready":false`) {
		t.Fatal(response.Body.String())
	}
	status = "success"
	result = "skip"
	if response = performJSONRequest(t, r, "POST", "/api/certificates/certd/confirm", body); response.Code != 409 {
		t.Fatal("skipped step counted as deployed", response.Body.String())
	}
	result = "success"
	target = 999
	if response = performJSONRequest(t, r, "POST", "/api/certificates/certd/confirm", body); response.Code != 409 {
		t.Fatal("different SSH target accepted", response.Body.String())
	}
	target = 4
	response = performJSONRequest(t, r, "POST", "/api/certificates/certd/confirm", body)
	if response.Code != 200 || !strings.Contains(response.Body.String(), `"ready":true`) || strings.Contains(response.Body.String(), "/spoof") {
		t.Fatal(response.Code, response.Body.String())
	}
	response = performJSONRequest(t, r, "GET", fmt.Sprintf("/api/certificates?endpointId=%d", ep.ID), nil)
	if !strings.Contains(response.Body.String(), "/node/cert.pem") || strings.Contains(response.Body.String(), "private-secret") || strings.Contains(response.Body.String(), "BEGIN CERTIFICATE") {
		t.Fatal(response.Body.String())
	}
}

func TestAgentCertificateMetadataSurvivesDisconnectAndRejectsInvalidState(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "fleet")
	db := openEndpointRegistrationTestDB(t)
	db.AutoMigrate(&models.SystemConfig{}, &models.Tunnel{})
	ep := models.Endpoint{Name: "agent", ConnectionMode: "agent", CertificateProvider: "certbot", CertificateDomain: "example.com"}
	db.Create(&ep)
	state := agent.CertificateState{Provider: "certbot", Domain: "example.com", Ready: true, CertPath: "/managed/fullchain.pem", KeyPath: "/managed/privkey.pem", NotAfter: time.Now().Add(time.Hour).UTC().Format(time.RFC3339)}
	rememberAgentCertificate(db, ep, &state)
	state.Error = "renewal failed"
	state.CertPath = "/bad/cert.pem"
	rememberAgentCertificate(db, ep, &state)
	r := gin.New()
	SetupCertificateRoutes(r.Group("/api"), db)
	response := performJSONRequest(t, r, "GET", fmt.Sprintf("/api/certificates?endpointId=%d", ep.ID), nil)
	if response.Code != 200 || !strings.Contains(response.Body.String(), "/managed/fullchain.pem") || strings.Contains(response.Body.String(), "/bad/") {
		t.Fatal(response.Body.String())
	}
	var envelope struct {
		Data struct {
			Records []nodeCertificate `json:"records"`
		} `json:"data"`
	}
	json.Unmarshal(response.Body.Bytes(), &envelope)
	if len(envelope.Data.Records) != 1 || !envelope.Data.Records[0].Verified {
		t.Fatal("confirmed deployment lost on disconnect")
	}
}

func TestLocalCertificateInventoryRejectsOtherServers(t *testing.T) {
	t.Setenv("MANAGEMENT_MODE", "local")
	db := openEndpointRegistrationTestDB(t)
	db.AutoMigrate(&models.SystemConfig{}, &models.Tunnel{})
	ep := models.Endpoint{Name: "local", IsLocal: true}
	db.Create(&ep)
	r := gin.New()
	SetupCertificateRoutes(r.Group("/api"), db)
	if response := performJSONRequest(t, r, "GET", "/api/certificates?endpointId=999", nil); response.Code != 400 {
		t.Fatal(response.Body.String())
	}
	if response := performJSONRequest(t, r, "GET", "/api/certificates", nil); response.Code != 200 {
		t.Fatal(response.Body.String())
	}
}
