package certd

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/md5"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"io"
	"math/big"
	"net/http"
	"strings"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestSignedRequestAndErrors(t *testing.T) {
	client := NewClient(Config{BaseURL: "https://certd.test/prefix", KeyID: "key", KeySecret: "secret"})
	response := `{"code":0,"data":{"value":42}}`
	client.HTTP.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/prefix/api/v1/cert/get" || r.Method != "POST" {
			t.Fatal(r.URL, r.Method)
		}
		token := strings.Split(r.Header.Get("x-certd-token"), ".")
		if len(token) != 2 {
			t.Fatal("missing signature")
		}
		content, _ := base64.StdEncoding.DecodeString(token[0])
		signature, _ := base64.StdEncoding.DecodeString(token[1])
		sum := md5.Sum(append(content, []byte("secret")...))
		if string(signature) != hex.EncodeToString(sum[:]) {
			t.Fatal("signature mismatch")
		}
		var payload struct {
			KeyID    string `json:"keyId"`
			T        int64  `json:"t"`
			Encrypt  bool   `json:"encrypt"`
			SignType string `json:"signType"`
		}
		json.Unmarshal(content, &payload)
		if payload.KeyID != "key" || payload.SignType != "md5" || payload.Encrypt || time.Now().Unix()-payload.T > 2 {
			t.Fatalf("token %+v", payload)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(response))}, nil
	})
	var result struct{ Value int }
	if err := client.Call(context.Background(), "/api/v1/cert/get", map[string]any{"pipelineId": 1}, &result); err != nil || result.Value != 42 {
		t.Fatal(err, result)
	}
	for _, r := range []string{`{"code":1,"message":"private key material"}`, `{"data":{}}`, `not json`, `{"code":0,"data":"encrypted"}`} {
		response = r
		if err := client.Call(context.Background(), "/api/v1/cert/get", nil, &result); err == nil || strings.Contains(err.Error(), "private key material") {
			t.Fatalf("unsafe error for %s: %v", r, err)
		}
	}
	if err := client.HTTP.CheckRedirect(nil, nil); err != http.ErrUseLastResponse {
		t.Fatal("redirect can forward OpenKey")
	}
}
func TestCertificateExpiryAndNoPrivateKey(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "portal.example.com"}, DNSNames: []string{"portal.example.com", "*.example.com"}, NotBefore: now.Add(-time.Hour), NotAfter: now.Add(49 * time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	crt := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
	metadata, err := ParseCertificate(crt, now)
	if err != nil || metadata.RemainingDays != 2 || metadata.Expired || len(metadata.Domains) != 2 {
		t.Fatal(metadata, err)
	}
	metadata, err = ParseCertificate(crt, now.Add(50*time.Hour))
	if err != nil || !metadata.Expired || metadata.RemainingDays != -1 {
		t.Fatal(metadata, err)
	}
	if _, err = ParseCertificate("PRIVATE KEY", now); err == nil {
		t.Fatal("accepted invalid PEM")
	}
}
func referencePipeline(t *testing.T) Pipeline {
	t.Helper()
	return Pipeline{ID: 1, Title: "reference", Type: "cert", Content: `{"runnableType":"pipeline","stages":[{"tasks":[{"steps":[{"runnableType":"step","id":"old-apply","type":"CertApply","input":{"domains":["old.example.com"],"challengeType":"dns","dnsProviderAccess":7,"dnsProviderType":"aliyun","forceUpdate":true}},{"runnableType":"step","id":"old-deploy","type":"uploadCertToHost","input":{"cert":"step.old-apply.cert","accessId":8,"certType":"pem","crtPath":"/old/fullchain.pem","keyPath":"/old/key.pem","script":"do-not-copy","scriptPre":"do-not-copy"}},{"runnableType":"step","type":"arbitraryShell","input":{"script":"do-not-copy"}}]}]}]}`}
}
func TestBuildPipelineTargetsAndDomainIsolation(t *testing.T) {
	source := referencePipeline(t)
	deps, err := Deployments(source)
	if err != nil || len(deps) != 1 || deps[0].CertPath != "/old/fullchain.pem" {
		t.Fatal(deps, err)
	}
	body, err := BuildPipeline(source, []string{"new.example.com", "*.new.example.com"}, 99, "/new/cert.pem", "/new/key.pem", "new cert")
	if err != nil {
		t.Fatal(err)
	}
	content := body["content"].(string)
	for _, forbidden := range []string{"do-not-copy", "old.example.com", "/old/", "old-apply", "arbitraryShell"} {
		if strings.Contains(content, forbidden) {
			t.Fatalf("copied %s", forbidden)
		}
	}
	root, ss, err := steps(content)
	if err != nil || len(ss) != 2 {
		t.Fatal(ss, err)
	}
	apply := ss[0]["input"].(map[string]any)
	deploy := ss[1]["input"].(map[string]any)
	if apply["dnsProviderAccess"] != float64(7) || apply["forceUpdate"] != false || deploy["accessId"] != float64(99) || deploy["cert"] != "step.nd-apply.cert" || root["triggers"] == nil {
		t.Fatal(content)
	}
	for _, domains := range [][]string{nil, {"https://bad.example"}, {"bad.example/path"}, {"foo.example\n"}} {
		if _, err := BuildPipeline(source, domains, 99, "/cert", "/key", "x"); err == nil {
			t.Fatal("accepted invalid domains", domains)
		}
	}
	source.Content = strings.Replace(source.Content, `"challengeType":"dns"`, `"challengeType":"http"`, 1)
	if _, err := BuildPipeline(source, []string{"new.example.com"}, 99, "/cert", "/key", "x"); err == nil {
		t.Fatal("accepted non-DNS reference")
	}
}
