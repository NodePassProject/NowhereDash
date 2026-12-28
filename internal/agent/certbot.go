package agent

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// RunCertbot uses a fixed authenticator and argument vector. Configuration is
// data, never shell code. Certbot owns its ACME account and renewal state locally.
func RunCertbot(ctx context.Context, c Config, renew bool) error {
	if c.Certificate.Provider != "certbot" {
		return errors.New("node is not configured for Certbot")
	}
	if err := c.Certificate.Validate(); err != nil {
		return err
	}
	name := "nowheredash-" + c.Certificate.Domain
	args := []string{"certonly", "--standalone", "--non-interactive", "--email", c.Certificate.Email, "--cert-name", name, "-d", c.Certificate.Domain, "--keep-until-expiring"}
	if c.Certificate.AgreeTOS {
		args = append(args, "--agree-tos")
	}
	if renew {
		args = []string{"renew", "--non-interactive", "--cert-name", name}
	}
	if c.Certificate.Staging {
		args = append(args, "--staging")
	}
	cmd := exec.CommandContext(ctx, c.CertbotPath, args...)
	// Certbot diagnostics stay in its local log; do not relay account or plugin
	// output through the management channel.
	if err := cmd.Run(); err != nil {
		return errors.New("Certbot failed; inspect the node's /var/log/letsencrypt/letsencrypt.log")
	}
	return nil
}

func CheckPair(crt, key []byte, domain string, now time.Time) (*x509.Certificate, string, error) {
	pair, err := tls.X509KeyPair(crt, key)
	if err != nil || len(pair.Certificate) == 0 {
		return nil, "", errors.New("certificate and private key do not match")
	}
	leaf, err := x509.ParseCertificate(pair.Certificate[0])
	if err != nil {
		return nil, "", err
	}
	if err = leaf.VerifyHostname(domain); err != nil {
		return nil, "", errors.New("certificate does not cover the node domain")
	}
	if now.Before(leaf.NotBefore) || !now.Before(leaf.NotAfter) {
		return nil, "", errors.New("certificate is not currently valid")
	}
	sum := sha256.Sum256(leaf.Raw)
	return leaf, hex.EncodeToString(sum[:]), nil
}

func DeployPair(c Config, crt, key []byte) (CertificateState, error) {
	state := CertificateState{Provider: "certbot", Domain: c.Certificate.Domain}
	leaf, fingerprint, err := CheckPair(crt, key, c.Certificate.Domain, time.Now())
	if err != nil {
		return state, err
	}
	if !filepath.IsAbs(c.CertRoot) || filepath.Clean(c.CertRoot) == "/" {
		return state, errors.New("invalid managed certificate directory")
	}
	group, err := user.LookupGroup(c.RuntimeGroup)
	if err != nil {
		return state, errors.New("Nowhere runtime group does not exist")
	}
	gid, err := strconv.Atoi(group.Gid)
	if err != nil {
		return state, err
	}
	root := filepath.Join(c.CertRoot, c.Certificate.Domain)
	if err = os.MkdirAll(root, 0750); err != nil {
		return state, err
	}
	// Restrict every managed directory; parent /etc/nowhere must remain searchable
	// by the runtime group and is prepared by the installer.
	for _, p := range []string{c.CertRoot, root} {
		if err = os.Chown(p, -1, gid); err != nil {
			return state, err
		}
		if err = os.Chmod(p, 0750); err != nil {
			return state, err
		}
	}
	dir, err := os.MkdirTemp(root, "version-")
	if err != nil {
		return state, err
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.RemoveAll(dir)
		}
	}()
	if err = os.Chown(dir, -1, gid); err != nil {
		return state, err
	}
	if err = os.Chmod(dir, 0750); err != nil {
		return state, err
	}
	for name, data := range map[string][]byte{"fullchain.pem": crt, "privkey.pem": key} {
		p := filepath.Join(dir, name)
		if err = os.WriteFile(p, data, 0640); err != nil {
			return state, err
		}
		if err = os.Chown(p, -1, gid); err != nil {
			return state, err
		}
	}
	temp := filepath.Join(root, ".next-"+RandomToken())
	if err = os.Symlink(filepath.Base(dir), temp); err != nil {
		return state, err
	}
	defer os.Remove(temp)
	if err = os.Rename(temp, filepath.Join(root, "current")); err != nil {
		return state, err
	}
	keep = true
	state.CertPath = filepath.Join(root, "current", "fullchain.pem")
	state.KeyPath = filepath.Join(root, "current", "privkey.pem")
	state.Fingerprint = fingerprint
	state.NotAfter = leaf.NotAfter.UTC().Format(time.RFC3339)
	state.Ready = true
	return state, nil
}

func CurrentCertificate(c Config) (CertificateState, error) {
	state := CertificateState{Provider: c.Certificate.Provider, Domain: c.Certificate.Domain}
	if c.Certificate.Provider != "certbot" {
		return state, nil
	}
	root := filepath.Join(c.CertRoot, c.Certificate.Domain, "current")
	crt, err := os.ReadFile(filepath.Join(root, "fullchain.pem"))
	if err != nil {
		return state, err
	}
	key, err := os.ReadFile(filepath.Join(root, "privkey.pem"))
	if err != nil {
		return state, err
	}
	leaf, fp, err := CheckPair(crt, key, c.Certificate.Domain, time.Now())
	if err != nil {
		return state, err
	}
	state.CertPath = filepath.Join(root, "fullchain.pem")
	state.KeyPath = filepath.Join(root, "privkey.pem")
	state.Fingerprint = fp
	state.NotAfter = leaf.NotAfter.UTC().Format(time.RFC3339)
	state.Ready = true
	return state, nil
}

type localInstance struct {
	ID     string `json:"id"`
	URL    string `json:"url"`
	Status string `json:"status"`
}

func localRequest(ctx context.Context, c Config, method, path string, body io.Reader, out any) error {
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(c.LocalURL, "/")+c.APIPath+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("X-API-Key", c.APIKey)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := &http.Client{Timeout: 20 * time.Second, Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return errors.New("cannot contact local OpenCtrl")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("local OpenCtrl returned HTTP %d", resp.StatusCode)
	}
	if out != nil {
		return json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(out)
	}
	return nil
}

func certificateUsers(ctx context.Context, c Config, state CertificateState) ([]string, error) {
	var instances []localInstance
	if err := localRequest(ctx, c, "GET", "/instances", nil, &instances); err != nil {
		return nil, err
	}
	var ids []string
	for _, instance := range instances {
		u, err := url.Parse(instance.URL)
		if err != nil || u.Scheme != "portal" || instance.Status != "running" {
			continue
		}
		q := u.Query()
		if q.Get("tls") != "2" || q.Get("crt") != state.CertPath || q.Get("key") != state.KeyPath {
			continue
		}
		ids = append(ids, instance.ID)
	}
	return ids, nil
}

func restartCertificateUsers(ctx context.Context, c Config, ids []string) error {
	var failed []string
	for _, id := range ids {
		if err := localRequest(ctx, c, "PATCH", "/instances/"+url.PathEscape(id), strings.NewReader(`{"action":"restart"}`), nil); err != nil {
			failed = append(failed, id)
			continue
		}
		var instance localInstance
		if err := localRequest(ctx, c, "GET", "/instances/"+url.PathEscape(id), nil, &instance); err != nil || instance.Status != "running" {
			failed = append(failed, id)
		}
	}
	if len(failed) > 0 {
		return fmt.Errorf("certificate installed, but Portal restart failed for: %s", strings.Join(failed, ","))
	}
	return nil
}

func PrepareCertificate(ctx context.Context, c Config, renew bool) (CertificateState, error) {
	if c.Certificate.Provider != "certbot" {
		return CertificateState{Provider: c.Certificate.Provider}, nil
	}
	old, _ := CurrentCertificate(c)
	live := filepath.Join("/etc/letsencrypt/live", "nowheredash-"+c.Certificate.Domain)
	_, existingErr := os.Stat(filepath.Join(live, "fullchain.pem"))
	if err := RunCertbot(ctx, c, renew && existingErr == nil); err != nil {
		return old, err
	}
	crt, err := os.ReadFile(filepath.Join(live, "fullchain.pem"))
	if err != nil {
		return old, err
	}
	key, err := os.ReadFile(filepath.Join(live, "privkey.pem"))
	if err != nil {
		return old, err
	}
	_, fp, err := CheckPair(crt, key, c.Certificate.Domain, time.Now())
	if err != nil {
		return old, err
	}
	if old.Ready && old.Fingerprint == fp {
		return old, nil
	}
	current := filepath.Join(c.CertRoot, c.Certificate.Domain, "current")
	previous, _ := os.Readlink(current)
	paths := CertificateState{CertPath: filepath.Join(current, "fullchain.pem"), KeyPath: filepath.Join(current, "privkey.pem")}
	ids, err := certificateUsers(ctx, c, paths)
	if err != nil {
		return old, err
	}
	state, err := DeployPair(c, crt, key)
	if err != nil {
		return old, err
	}
	if err = restartCertificateUsers(ctx, c, ids); err != nil {
		if previous != "" {
			temp := current + ".rollback-" + RandomToken()
			if e := os.Symlink(previous, temp); e == nil {
				defer os.Remove(temp)
				if e = os.Rename(temp, current); e == nil {
					if restoreErr := restartCertificateUsers(ctx, c, ids); restoreErr == nil {
						return old, fmt.Errorf("new certificate activation failed; restored previous certificate: %w", err)
					}
				}
			}
			return old, fmt.Errorf("certificate activation and rollback require inspection: %w", err)
		}
		return state, err
	}
	return state, nil
}
