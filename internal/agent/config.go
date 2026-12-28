// Package agent implements the outbound node management channel. Node secrets
// stay in the node configuration, rather than being sent through command lines.
package agent

import (
	"encoding/json"
	"errors"
	"net/mail"
	"net/url"
	"os"
	"regexp"
	"strings"
)

const HostSuffix = ".agent.invalid"

type CertificateConfig struct {
	Provider string `json:"provider"`
	Domain   string `json:"domain,omitempty"`
	Email    string `json:"email,omitempty"`
	Staging  bool   `json:"staging,omitempty"`
	AgreeTOS bool   `json:"agreeTos,omitempty"`
}

var domainPattern = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$`)

func (c CertificateConfig) Validate() error {
	if c.Provider == "" || c.Provider == "certd" || c.Provider == "manual" {
		return nil
	}
	if c.Provider != "certbot" {
		return errors.New("unknown certificate provider")
	}
	if len(c.Domain) > 253 || !domainPattern.MatchString(c.Domain) {
		return errors.New("Certbot requires a lowercase DNS domain without a wildcard")
	}
	address, err := mail.ParseAddress(c.Email)
	if err != nil || address.Address != c.Email || strings.ContainsAny(c.Email, "\r\n") {
		return errors.New("a valid ACME contact email is required")
	}
	return nil
}

type Config struct {
	PublicHost   string            `json:"publicHost,omitempty"`
	DashURL      string            `json:"dashUrl"`
	Token        string            `json:"token"`
	AgentID      string            `json:"agentId"`
	LocalURL     string            `json:"localUrl"`
	APIKey       string            `json:"apiKey"`
	APIPath      string            `json:"apiPath"`
	Certificate  CertificateConfig `json:"certificate"`
	CertbotPath  string            `json:"certbotPath,omitempty"`
	CertRoot     string            `json:"certRoot,omitempty"`
	RuntimeGroup string            `json:"runtimeGroup,omitempty"`
	UpdatePath   string            `json:"updatePath,omitempty"`
}

func LoadConfig(path string) (Config, error) {
	var c Config
	b, err := os.ReadFile(path)
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal(b, &c); err != nil {
		return c, err
	}
	u, err := url.Parse(c.DashURL)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Scheme != "https" && u.Scheme != "http") {
		return c, errors.New("invalid Dash URL")
	}
	if u.Scheme == "http" && u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1" && u.Hostname() != "::1" {
		return c, errors.New("remote Dash connections require HTTPS; use a loopback SSH tunnel for local testing")
	}
	local, err := url.Parse(c.LocalURL)
	if err != nil || local.Scheme != "http" || local.Hostname() != "127.0.0.1" || local.User != nil || local.Path != "" || local.RawQuery != "" || local.Fragment != "" {
		return c, errors.New("local OpenCtrl must use HTTP on 127.0.0.1")
	}
	if c.Token == "" || c.AgentID == "" || strings.ContainsAny(c.AgentID, "/\\?#\r\n") || c.APIKey == "" {
		return c, errors.New("missing agent credentials")
	}
	if c.APIPath == "" {
		c.APIPath = "/api/v2"
	}
	if c.CertbotPath == "" {
		c.CertbotPath = "/usr/bin/certbot"
	}
	if c.CertRoot == "" {
		c.CertRoot = "/etc/nowhere/agent-tls"
	}
	if c.UpdatePath == "" {
		c.UpdatePath = "/usr/local/bin/nowhere-ctl"
	}
	if c.RuntimeGroup == "" {
		c.RuntimeGroup = "openctrl"
	}
	return c, c.Certificate.Validate()
}

type CertificateState struct {
	Provider    string `json:"provider"`
	Domain      string `json:"domain,omitempty"`
	CertPath    string `json:"certPath,omitempty"`
	KeyPath     string `json:"keyPath,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
	NotAfter    string `json:"notAfter,omitempty"`
	Ready       bool   `json:"ready"`
	Error       string `json:"error,omitempty"`
}

type Message struct {
	PublicHost string            `json:"publicHost,omitempty"`
	At         int64             `json:"at,omitempty"`
	Type       string            `json:"type"`
	ID         string            `json:"id,omitempty"`
	Action     string            `json:"action,omitempty"`
	State      *CertificateState `json:"certificate,omitempty"`
	Error      string            `json:"error,omitempty"`
}
