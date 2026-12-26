// Package certd integrates Certd's signed OpenKey API. Credentials never leave
// the backend; certificate metadata is derived from the actual PEM leaf.
package certd

import (
	"bytes"
	"context"
	"crypto/md5" // Certd's OpenKey protocol requires MD5(content + secret).
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Config struct {
	BaseURL   string `json:"baseUrl"`
	KeyID     string `json:"keyId"`
	KeySecret string `json:"keySecret,omitempty"`
}

func (c Config) Validate() error {
	u, err := url.Parse(c.BaseURL)
	if err != nil || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return errors.New("Certd URL must be an HTTP(S) base URL without credentials, query or fragment")
	}
	if strings.TrimSpace(c.KeyID) == "" || strings.TrimSpace(c.KeySecret) == "" {
		return errors.New("Certd Key ID and Key Secret are required")
	}
	return nil
}

type Client struct {
	Config Config
	HTTP   *http.Client
}

func NewClient(config Config) *Client {
	return &Client{Config: config, HTTP: &http.Client{Timeout: 30 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (c *Client) Call(ctx context.Context, path string, body any, out any) error {
	if err := c.Config.Validate(); err != nil {
		return err
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	content, _ := json.Marshal(struct {
		KeyID    string `json:"keyId"`
		T        int64  `json:"t"`
		Encrypt  bool   `json:"encrypt"`
		SignType string `json:"signType"`
	}{c.Config.KeyID, time.Now().Unix(), false, "md5"})
	sum := md5.Sum(append(append([]byte{}, content...), []byte(c.Config.KeySecret)...))
	token := base64.StdEncoding.EncodeToString(content) + "." + base64.StdEncoding.EncodeToString([]byte(hex.EncodeToString(sum[:])))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.Config.BaseURL, "/")+path, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-certd-token", token)
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return errors.New("Cannot connect to Certd")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Certd HTTP %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8*1024*1024+1))
	if err != nil {
		return errors.New("Cannot read Certd response")
	}
	if len(raw) > 8*1024*1024 {
		return errors.New("Certd response too large")
	}
	var envelope struct {
		Code *int            `json:"code"`
		Data json.RawMessage `json:"data"`
	}
	if json.Unmarshal(raw, &envelope) != nil || envelope.Code == nil {
		return errors.New("Invalid Certd response")
	}
	if *envelope.Code != 0 {
		return fmt.Errorf("Certd API error %d (check OpenKey user scope, permissions and pipeline configuration)", *envelope.Code)
	}
	if out == nil {
		return nil
	}
	if err := json.Unmarshal(envelope.Data, out); err != nil {
		return errors.New("Unsupported Certd response data")
	}
	return nil
}

type Certificate struct {
	Domains       []string  `json:"domains"`
	NotBefore     time.Time `json:"notBefore"`
	NotAfter      time.Time `json:"notAfter"`
	RemainingDays int       `json:"remainingDays"`
	Expired       bool      `json:"expired"`
}

func ParseCertificate(crt string, now time.Time) (Certificate, error) {
	block, _ := pem.Decode([]byte(crt))
	if block == nil || block.Type != "CERTIFICATE" {
		return Certificate{}, errors.New("Certd returned no PEM certificate")
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return Certificate{}, errors.New("Invalid Certd certificate")
	}
	domains := append([]string{}, cert.DNSNames...)
	for _, ip := range cert.IPAddresses {
		domains = append(domains, ip.String())
	}
	return Certificate{Domains: domains, NotBefore: cert.NotBefore, NotAfter: cert.NotAfter, RemainingDays: int(math.Floor(cert.NotAfter.Sub(now).Hours() / 24)), Expired: !now.Before(cert.NotAfter)}, nil
}
func (c *Client) Certificate(ctx context.Context, id int64) (Certificate, error) {
	var data struct {
		Crt string `json:"crt"`
	}
	if err := c.Call(ctx, "/api/v1/cert/get", map[string]any{"pipelineId": id, "format": "pem", "autoApply": false}, &data); err != nil {
		return Certificate{}, err
	}
	return ParseCertificate(data.Crt, time.Now())
}

type Deployment struct {
	StepID   string `json:"stepId"`
	Title    string `json:"title"`
	AccessID any    `json:"accessId"`
	CertPath string `json:"certPath"`
	KeyPath  string `json:"keyPath"`
}
type Pipeline struct {
	ID      int64  `json:"id"`
	Title   string `json:"title"`
	Content string `json:"content"`
	Type    string `json:"type"`
	From    string `json:"from"`
}

func (c *Client) Pipeline(ctx context.Context, id int64) (Pipeline, error) {
	var detail struct {
		Pipeline Pipeline `json:"pipeline"`
	}
	err := c.Call(ctx, fmt.Sprintf("/api/pi/pipeline/detail?id=%d", id), map[string]any{}, &detail)
	return detail.Pipeline, err
}
func steps(content string) (map[string]any, []map[string]any, error) {
	var root map[string]any
	if json.Unmarshal([]byte(content), &root) != nil {
		return nil, nil, errors.New("Invalid pipeline content")
	}
	var result []map[string]any
	var visit func(any)
	visit = func(v any) {
		switch x := v.(type) {
		case map[string]any:
			if x["runnableType"] == "step" {
				result = append(result, x)
				return
			}
			for _, k := range []string{"stages", "tasks", "steps"} {
				if child, ok := x[k]; ok {
					visit(child)
				}
			}
		case []any:
			for _, child := range x {
				visit(child)
			}
		}
	}
	visit(root)
	return root, result, nil
}
func Deployments(p Pipeline) ([]Deployment, error) {
	_, ss, err := steps(p.Content)
	if err != nil {
		return nil, err
	}
	res := []Deployment{}
	for _, s := range ss {
		if s["type"] != "uploadCertToHost" {
			continue
		}
		input, _ := s["input"].(map[string]any)
		if input["certType"] != "pem" {
			continue
		}
		crt, _ := input["crtPath"].(string)
		key, _ := input["keyPath"].(string)
		id, _ := s["id"].(string)
		title, _ := s["title"].(string)
		if literalPath(crt) && literalPath(key) {
			res = append(res, Deployment{id, title, input["accessId"], crt, key})
		}
	}
	return res, nil
}

// DeploymentExecuted checks the historical snapshot, not today's pipeline
// definition. Disabled/skipped steps must never establish deployment readiness.
func DeploymentExecuted(content string, expected Deployment) bool {
	_, ss, err := steps(content)
	if err != nil {
		return false
	}
	for _, step := range ss {
		if step["id"] != expected.StepID || step["type"] != "uploadCertToHost" {
			continue
		}
		input, _ := step["input"].(map[string]any)
		status, _ := step["status"].(map[string]any)
		return input["certType"] == "pem" && input["crtPath"] == expected.CertPath && input["keyPath"] == expected.KeyPath && fmt.Sprint(input["accessId"]) == fmt.Sprint(expected.AccessID) && status["result"] == "success"
	}
	return false
}
func literalPath(p string) bool {
	return strings.HasPrefix(p, "/") && !strings.ContainsAny(p, "\x00\r\n") && !strings.Contains(p, "${") && !strings.Contains(p, "{{")
}

// BuildPipeline uses an existing, working DNS application step as a blueprint,
// and creates only that step and one SSH PEM deployment step. It never copies
// arbitrary scripts or deployment targets from the reference pipeline.
func BuildPipeline(source Pipeline, domains []string, accessID int64, crt, key, title string) (map[string]any, error) {
	if len(domains) == 0 || accessID <= 0 || !literalPath(crt) || !literalPath(key) || crt == key {
		return nil, errors.New("Domains, SSH authorization and distinct absolute PEM paths are required")
	}
	for _, d := range domains {
		u, err := url.Parse("https://" + d)
		if err != nil || u.Hostname() != d || strings.ContainsAny(d, " /:@?#\\\r\n") || !strings.Contains(d, ".") {
			return nil, errors.New("Invalid certificate domain")
		}
	}
	_, ss, err := steps(source.Content)
	if err != nil {
		return nil, err
	}
	var apply map[string]any
	for _, s := range ss {
		if s["type"] == "CertApply" {
			if apply != nil {
				return nil, errors.New("Reference pipeline must have exactly one CertApply step")
			}
			apply = s
		}
	}
	if apply == nil {
		return nil, errors.New("Reference pipeline must contain a CertApply step")
	}
	input, _ := apply["input"].(map[string]any)
	if input == nil {
		return nil, errors.New("Reference CertApply input is missing")
	}
	// Per-domain verification plans cannot safely be reused for different domains.
	if plan, ok := input["domainsVerifyPlan"]; ok && plan != nil {
		if obj, ok := plan.(map[string]any); !ok || len(obj) > 0 {
			return nil, errors.New("Use a reference CertApply with reusable DNS authorization, without per-domain verification plans")
		}
	}
	if input["challengeType"] != "dns" || input["dnsProviderAccess"] == nil {
		return nil, errors.New("Reference CertApply must use DNS validation with saved DNS authorization")
	}
	input["domains"] = domains
	input["forceUpdate"] = false
	if input["renewDays"] == nil {
		input["renewDays"] = 20
	}

	apply = map[string]any{"id": "nd-apply", "runnableType": "step", "type": "CertApply", "title": "Apply certificate", "strategy": map[string]any{"runStrategy": 0}, "input": input}
	// Certd output references use the step ID; retain the reference's expression
	// syntax by substituting its original ID when a deployment exists.
	var expression any
	for _, s := range ss {
		if s["type"] == "uploadCertToHost" {
			i, _ := s["input"].(map[string]any)
			expression = i["cert"]
			break
		}
	}
	if expression == nil {
		return nil, errors.New("Reference pipeline needs an SSH deployment with a certificate output reference")
	}
	oldID := ""
	for _, s := range ss {
		if s["type"] == "CertApply" {
			oldID, _ = s["id"].(string)
		}
	}
	expr, ok := expression.(string)
	if !ok || oldID == "" || expr != "step."+oldID+".cert" {
		return nil, errors.New("Unsupported certificate output reference")
	}
	expr = strings.ReplaceAll(expr, oldID, "nd-apply")
	deploy := map[string]any{"id": "nd-deploy", "runnableType": "step", "type": "uploadCertToHost", "title": "Deploy PEM to node", "strategy": map[string]any{"runStrategy": 0}, "input": map[string]any{"cert": expr, "certType": "pem", "uploadType": "sftp", "accessId": accessID, "crtPath": crt, "keyPath": key}}
	stage := func(id string, step map[string]any) any {
		return map[string]any{"id": id, "runnableType": "stage", "title": id, "tasks": []any{map[string]any{"id": id + "-task", "runnableType": "task", "title": id, "steps": []any{step}}}}
	}
	root := map[string]any{"runnableType": "pipeline", "title": title, "stages": []any{stage("apply", apply), stage("deploy", deploy)}, "triggers": []any{map[string]any{"id": "nd-renew", "title": "Daily certificate renewal", "type": "timer", "props": map[string]any{"cron": "0 3 * * *"}}}}
	content, _ := json.Marshal(root)
	return map[string]any{"title": title, "type": "cert", "keepHistoryCount": 100, "content": string(content)}, nil
}
