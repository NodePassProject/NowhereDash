package agent

import (
	"net"
	"testing"
)

func TestReportedHostDoesNotAdvertiseManagementLoopback(t *testing.T) {
	ips := []net.IP{net.ParseIP("127.0.0.1"), net.ParseIP("10.0.0.2"), net.ParseIP("203.0.113.6")}
	if v := reportedHost("127.0.0.1", ips); v != "203.0.113.6" {
		t.Fatalf("reported %q", v)
	}
	if v := reportedHost("portal.example.com", ips); v != "portal.example.com" {
		t.Fatalf("explicit NAT/domain address lost: %q", v)
	}
	if v := reportedHost("", []net.IP{net.ParseIP("127.0.0.1"), net.ParseIP("::1")}); v != "" {
		t.Fatal("loopback reported as node address")
	}
}
