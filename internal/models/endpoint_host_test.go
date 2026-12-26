package models

import "testing"

func TestEndpointBusinessHostIsIndependentOfManagementURL(t *testing.T) {
	e := Endpoint{URL: "http://127.0.0.1:10101", Hostname: "127.0.0.1", PublicHost: "203.0.113.6"}
	if e.BusinessHost() != "203.0.113.6" {
		t.Fatal("public host not preferred")
	}
	e.PublicHost = ""
	if e.BusinessHost() != "" {
		t.Fatal("management loopback advertised")
	}
	e.URL = "http://test.agent.invalid"
	if e.BusinessHost() != "" {
		t.Fatal("Agent transport host advertised")
	}
	e.Hostname = "portal.example.com"
	if e.BusinessHost() != e.Hostname {
		t.Fatal("existing hostname fallback lost")
	}
	for _, h := range []string{"127.0.0.1", "::1", "0.0.0.0", "bad/path", "host:123", "localhost", "abc.agent.invalid"} {
		if ValidAdvertisedHost(h) {
			t.Fatalf("accepted %q", h)
		}
	}
}
