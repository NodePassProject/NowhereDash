package agent

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func testPair(t *testing.T, domain string, expiry time.Time) ([]byte, []byte) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: domain}, DNSNames: []string{domain}, NotBefore: time.Now().Add(-time.Hour), NotAfter: expiry, KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	priv, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: priv})
}

func TestCertificateValidationAndAtomicDeployment(t *testing.T) {
	group, err := user.LookupGroupId(strconv.Itoa(os.Getegid()))
	if err != nil {
		t.Fatal(err)
	}
	c := Config{Certificate: CertificateConfig{Provider: "certbot", Domain: "portal.example.com", Email: "admin@example.com"}, CertRoot: filepath.Join(t.TempDir(), "tls"), RuntimeGroup: group.Name}
	crt, key := testPair(t, c.Certificate.Domain, time.Now().Add(time.Hour))
	first, err := DeployPair(c, crt, key)
	if err != nil {
		t.Fatal(err)
	}
	if !first.Ready {
		t.Fatal("certificate not ready")
	}
	oldTarget, err := os.Readlink(filepath.Dir(first.CertPath))
	if err != nil {
		t.Fatal(err)
	}
	_, wrongKey := testPair(t, c.Certificate.Domain, time.Now().Add(time.Hour))
	if _, err = DeployPair(c, crt, wrongKey); err == nil {
		t.Fatal("accepted mismatched key")
	}
	if target, _ := os.Readlink(filepath.Dir(first.CertPath)); target != oldTarget {
		t.Fatal("failed validation changed the active certificate")
	}
	badDomain, _ := testPair(t, "other.example.com", time.Now().Add(time.Hour))
	if _, _, err = CheckPair(badDomain, key, c.Certificate.Domain, time.Now()); err == nil {
		t.Fatal("accepted wrong domain/key")
	}
	expired, expiredKey := testPair(t, c.Certificate.Domain, time.Now().Add(-time.Minute))
	if _, err = DeployPair(c, expired, expiredKey); err == nil {
		t.Fatal("accepted expired certificate")
	}
	crt2, key2 := testPair(t, c.Certificate.Domain, time.Now().Add(2*time.Hour))
	second, err := DeployPair(c, crt2, key2)
	if err != nil {
		t.Fatal(err)
	}
	if first.Fingerprint == second.Fingerprint || first.CertPath != second.CertPath {
		t.Fatal("renewal must change version while retaining stable paths")
	}
	info, err := os.Stat(second.KeyPath)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0640 {
		t.Fatalf("private key permissions = %o", info.Mode().Perm())
	}
	if current, err := CurrentCertificate(c); err != nil || current.Fingerprint != second.Fingerprint {
		t.Fatalf("current pair: %v", err)
	}
}

func TestCertbotArgumentsAndInputValidation(t *testing.T) {
	dir := t.TempDir()
	capture := filepath.Join(dir, "args")
	binary := filepath.Join(dir, "certbot")
	if err := os.WriteFile(binary, []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > '"+capture+"'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	c := Config{CertbotPath: binary, Certificate: CertificateConfig{Provider: "certbot", Domain: "portal.example.com", Email: "ops@example.com", AgreeTOS: true}}
	if err := RunCertbot(context.Background(), c, false); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(capture)
	args := string(b)
	for _, value := range []string{"certonly\n", "--standalone\n", "--agree-tos\n", "--email\nops@example.com\n", "--cert-name\nnowheredash-portal.example.com\n"} {
		if !strings.Contains(args, value) {
			t.Fatalf("missing argument %q", value)
		}
	}
	if err := RunCertbot(context.Background(), c, true); err != nil {
		t.Fatal(err)
	}
	b, _ = os.ReadFile(capture)
	if !strings.HasPrefix(string(b), "renew\n") {
		t.Fatal("renew did not select existing lineage")
	}
	// Legacy installed Agents can renew existing accounts without silently
	// accepting new terms; new installation consent is enforced at registration.
	c.Certificate.AgreeTOS = false
	if err := RunCertbot(context.Background(), c, false); err != nil {
		t.Fatal(err)
	}
	b, _ = os.ReadFile(capture)
	if strings.Contains(string(b), "--agree-tos") {
		t.Fatal("accepted terms without recorded consent")
	}
	for _, domain := range []string{"--config", "a.example.com;touch /tmp/x", "*.example.com", "a..example.com"} {
		c.Certificate.Domain = domain
		if err := RunCertbot(context.Background(), c, false); err == nil {
			t.Fatalf("accepted domain %q", domain)
		}
	}
	c.Certificate.Domain = "portal.example.com"
	c.Certificate.Email = "name\r\nops@example.com"
	if err := RunCertbot(context.Background(), c, false); err == nil {
		t.Fatal("accepted invalid email")
	}
}

func TestRenewalRestartsOnlyPreviouslyRunningCertificateUsers(t *testing.T) {
	paths := CertificateState{CertPath: "/cert/current/fullchain.pem", KeyPath: "/cert/current/privkey.pem"}
	var restarted []string
	node := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-API-Key") != "secret" {
			w.WriteHeader(401)
			return
		}
		if r.Method == "GET" && r.URL.Path == "/api/v2/instances" {
			_ = json.NewEncoder(w).Encode([]localInstance{
				{ID: "running", Status: "running", URL: "portal://key@*:2000?tls=2&crt=/cert/current/fullchain.pem&key=/cert/current/privkey.pem"},
				{ID: "stopped", Status: "stopped", URL: "portal://key@*:2001?tls=2&crt=/cert/current/fullchain.pem&key=/cert/current/privkey.pem"},
				{ID: "other", Status: "running", URL: "portal://key@*:2002?tls=2&crt=/other/fullchain.pem&key=/other/privkey.pem"},
			})
			return
		}
		if r.Method == "PATCH" {
			restarted = append(restarted, strings.TrimPrefix(r.URL.Path, "/api/v2/instances/"))
			_, _ = w.Write([]byte(`{"status":"running"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(localInstance{ID: "running", Status: "running"})
	}))
	defer node.Close()
	c := Config{LocalURL: node.URL, APIPath: "/api/v2", APIKey: "secret"}
	ids, err := certificateUsers(context.Background(), c, paths)
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 1 || ids[0] != "running" {
		t.Fatalf("selected unrelated/stopped instances: %v", ids)
	}
	if err = restartCertificateUsers(context.Background(), c, ids); err != nil {
		t.Fatal(err)
	}
	if len(restarted) != 1 || restarted[0] != "running" {
		t.Fatalf("unexpected restarts: %v", restarted)
	}
}
