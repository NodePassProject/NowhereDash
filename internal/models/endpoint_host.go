package models

import (
	"net"
	"net/url"
	"regexp"
	"strings"
)

var advertisedDNS = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.?$`)

// A node address is distinct from a loopback API or synthetic Agent transport.
func ValidAdvertisedHost(host string) bool {
	host = strings.Trim(host, "[]")
	if host == "" || len(host) > 253 || strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".agent.invalid") {
		return false
	}
	if ip := net.ParseIP(host); ip != nil {
		return !ip.IsLoopback() && !ip.IsUnspecified() && !ip.IsMulticast() && !ip.IsLinkLocalUnicast()
	}
	return advertisedDNS.MatchString(host)
}
func (e Endpoint) BusinessHost() string {
	for _, host := range []string{e.PublicHost, e.Hostname} {
		if ValidAdvertisedHost(host) {
			return strings.Trim(host, "[]")
		}
	}
	if u, err := url.Parse(e.URL); err == nil && ValidAdvertisedHost(u.Hostname()) {
		return u.Hostname()
	}
	return ""
}
