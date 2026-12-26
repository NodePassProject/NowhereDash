package agent

import (
	"errors"
	"net/url"
	"strings"
	"time"
)

// ValidatePortalCommand blocks starting managed TLS before certificate deployment
// is acknowledged. Manual and Certd paths continue to use their existing flow.
func ValidatePortalCommand(host, command string) error {
	if !strings.HasSuffix(host, HostSuffix) {
		return nil
	}
	u, err := url.Parse(command)
	if err != nil || u.Scheme != "portal" {
		return nil
	}
	q := u.Query()
	if q.Get("tls") != "2" {
		return nil
	}
	if !strings.HasPrefix(q.Get("crt"), "/etc/nowhere/agent-tls/") && !strings.HasPrefix(q.Get("key"), "/etc/nowhere/agent-tls/") {
		return nil
	}
	online, state, _ := DefaultHub.Status(strings.TrimSuffix(host, HostSuffix))
	expires, err := time.Parse(time.RFC3339, state.NotAfter)
	if !online || !state.Ready || err != nil || !time.Now().Before(expires) {
		return errors.New("Agent managed certificate is not ready")
	}
	if q.Get("crt") != state.CertPath || q.Get("key") != state.KeyPath {
		return errors.New("Portal certificate paths do not match this Agent's managed certificate")
	}
	return nil
}
