package nowhere

import (
	"NowhereDash/internal/models"
	"encoding/json"
	"net/url"
	"reflect"
	"strings"
	"testing"
)

const testSharedKey = "0123456789abcdef0123456789abcdef"

func TestNW36MorphOptions(t *testing.T) {
	for _, options := range []string{"", "grade=full&cipher=chacha", "grade=core&cipher=chacha", "grade=full&cipher=aes", "morph=0&grade=full&cipher=chacha"} {
		portal, err := ParsePortalURL("portal://" + testSharedKey + "@*:2000?" + options)
		if err != nil {
			t.Fatal(err)
		}
		for _, raw := range []string{BuildTunnelURLs(*portal), func() string {
			raw, err := BuildVectorURL(*portal, "entry.example", "")
			if err != nil {
				t.Fatal(err)
			}
			return raw
		}()} {
			parsed, _ := url.Parse(raw)
			q := parsed.Query()
			if valueOr(portal.Morph, "1") == "0" {
				if q.Has("grade") || q.Has("cipher") {
					t.Fatalf("disabled Morph options leaked: %s", raw)
				}
			} else if q.Get("grade") != valueOr(portal.Grade, "core") || q.Get("cipher") != valueOr(portal.Cipher, "aes") {
				t.Fatalf("Morph options lost: %s", raw)
			}
		}
	}
	for _, options := range []string{"grade=", "grade=other", "cipher=", "cipher=AES", "morph=0&cipher=other", "grade=%GG"} {
		if _, err := ParsePortalURL("portal://" + testSharedKey + "@*:2000?" + options); err == nil {
			t.Fatalf("invalid Morph accepted: %s", options)
		}
	}
}

func TestNW3VectorSelectsReachableAddressFamily(t *testing.T) {
	portal := ParseTunnelURL("portal://" + testSharedKey + "@*/tcp4:2006/udp6:2017")
	raw, err := BuildVectorURL(*portal, "2001:db8::1", "")
	if err != nil || !strings.Contains(raw, "/udp6:2017?") || strings.Contains(raw, "tcp4:") {
		t.Fatalf("Vector carrier selection = %q, %v", raw, err)
	}
}

func TestInstanceResultDecodesCommandAndConfigURLAliases(t *testing.T) {
	tests := []struct {
		name       string
		payload    string
		wantURL    string
		wantConfig string
	}{
		{
			name:       "canonical fields win",
			payload:    `{"url":"portal://canonical@:1001","commandURL":"portal://alias@:1002","config":"portal://canonical@:1001?rate=0","configURL":"portal://alias@:1002?rate=1"}`,
			wantURL:    "portal://canonical@:1001",
			wantConfig: "portal://canonical@:1001?rate=0",
		},
		{
			name:       "upper URL aliases",
			payload:    `{"commandURL":"portal://upper@:2001","configURL":"portal://upper@:2001?rate=0"}`,
			wantURL:    "portal://upper@:2001",
			wantConfig: "portal://upper@:2001?rate=0",
		},
		{
			name:       "lower URL aliases",
			payload:    `{"commandUrl":"portal://lower@:3001","configUrl":"portal://lower@:3001?rate=0"}`,
			wantURL:    "portal://lower@:3001",
			wantConfig: "portal://lower@:3001?rate=0",
		},
		{
			name:       "snake URL aliases",
			payload:    `{"command_url":"portal://snake@:4001","config_url":"portal://snake@:4001?rate=0"}`,
			wantURL:    "portal://snake@:4001",
			wantConfig: "portal://snake@:4001?rate=0",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var instance InstanceResult
			if err := json.Unmarshal([]byte(test.payload), &instance); err != nil {
				t.Fatalf("decode instance: %v", err)
			}
			if instance.URL != test.wantURL {
				t.Fatalf("URL = %q, want %q", instance.URL, test.wantURL)
			}
			if instance.Config == nil || *instance.Config != test.wantConfig {
				t.Fatalf("Config = %#v, want %q", instance.Config, test.wantConfig)
			}
		})
	}
}

func TestNW3PortalRoundTrip(t *testing.T) {
	for _, suffix := range []string{
		"", "?morph=0&rate=100&etar=200",
		"?out=user%2Bname:p%40ss%3Aword@proxy.example:1080&dial4=127.0.0.1&dial6=::1",
		"?tls=2&crt=%2Fcert+name.pem&key=%2Fkey%20name.pem",
		"?out=egress",
	} {
		t.Run(suffix, func(t *testing.T) {
			portal, err := ParsePortalURL("portal://" + testSharedKey + "@*/tcp4:2006/udp6:2017" + suffix)
			if err != nil {
				t.Fatal(err)
			}
			if valueOr(portal.ALPN, "") != "nw3" {
				t.Fatal("incorrect ALPN")
			}
			rebuilt := BuildTunnelURLs(*portal)
			actual, err := ParsePortalURL(rebuilt)
			if err != nil {
				t.Fatal(err)
			}
			if valueOr(actual.Out, "") != valueOr(portal.Out, "") ||
				valueOr(actual.Dial4, "") != valueOr(portal.Dial4, "") ||
				valueOr(actual.Dial6, "") != valueOr(portal.Dial6, "") ||
				valueOr(actual.Morph, "") != valueOr(portal.Morph, "") {
				t.Fatalf("round trip changed routing: %s", rebuilt)
			}
			query, _ := url.Parse(rebuilt)
			for _, key := range []string{"next", "socks", "up", "down", "mux", "log", "alpn"} {
				if query.Query().Has(key) {
					t.Fatalf("obsolete %s emitted: %s", key, rebuilt)
				}
			}
			if strings.Contains(suffix, "user%2B") && !strings.Contains(rebuilt, "out=user%2Bname:p%40ss%3Aword@proxy.example:1080") {
				t.Fatal("SOCKS credentials encoded twice")
			}
			if strings.Contains(suffix, "crt=") && valueOr(actual.CertPath, "") != "/cert+name.pem" {
				t.Fatal("literal plus changed")
			}
		})
	}
}

func TestNW3PortalValidation(t *testing.T) {
	for _, key := range []string{"secret", strings.Repeat("A", 32), strings.Repeat("a", 31), strings.Repeat("g", 32)} {
		if _, err := ParsePortalURL("portal://" + key + "@*:2000"); err == nil {
			t.Errorf("invalid key accepted: %q", key)
		}
	}
	for _, suffix := range []string{
		"out=", "out=none", "out=egress&dial=auto", "out=egress&dial4=auto", "out=egress&dial6=auto",
		"dial=auto&dial4=auto", "dial4=::1", "dial6=127.0.0.1", "dial6=::ffff:127.0.0.1",
		"dial=localhost", "dial4=", "morph=", "morph=2", "rate=2147483648", "etar=-1",
		"tls=2", "tls=1&crt=/cert&key=/key", "out=user:@host:1080", "out=user:p+ass@host:1080",
		"out=user%3Apass%40host%3A1080", "out=host:0", "out=host:65536",
		"next=upstream@host:2000", "%6eext=upstream@host:2000", "socks=host:1080",
	} {
		if _, err := ParsePortalURL("portal://" + testSharedKey + "@*:2000?" + suffix); err == nil {
			t.Errorf("invalid options accepted: %s", suffix)
		}
	}
	if _, err := ParsePortalURL("portal://" + testSharedKey + "@*/tcp:2000?out=egress"); err != nil {
		t.Fatalf("TLS Egress rejected: %v", err)
	}
	for _, suffix := range []string{"out=direct", "dial4=auto&dial6=::1", "dial=::ffff:127.0.0.1", "morph=0&morph=%GG&unknown=%GG&log=%GG", "out=direct&out=%GG"} {
		if _, err := ParsePortalURL("portal://" + testSharedKey + "@*:2000?" + suffix); err != nil {
			t.Errorf("valid options rejected: %s: %v", suffix, err)
		}
	}
}

func TestNW3ExpandedConfigPreservesSecrets(t *testing.T) {
	command := "portal://" + testSharedKey + "@*:2000?out=user%2Bname:p%40ss@proxy.example:1080&tls=2&crt=%2Fcert.pem&key=%2Fkey.pem&dial4=auto&dial6=::1"
	config := "portal://*:2000?out=proxy.example:1080&tls=2&morph=1&rate=0&etar=0&dial4=auto&dial6=::1"
	portal := ParseInstanceTunnel(InstanceResult{URL: command, Config: &config})
	if portal.ConfigLine == nil || *portal.ConfigLine != config || valueOr(portal.SharedKey, "") != testSharedKey ||
		valueOr(portal.CertPath, "") != "/cert.pem" || valueOr(portal.KeyPath, "") != "/key.pem" ||
		valueOr(portal.Out, "") != "user%2Bname:p%40ss@proxy.example:1080" || portal.Dial != nil {
		t.Fatalf("redacted config lost credentials or dial mode: %+v", portal)
	}
	for _, stale := range []string{
		"portal://*:2001?out=proxy.example:1080&tls=2&dial4=auto&dial6=::1",
		"portal://*:2000?out=proxy.example:1080&tls=2&dial=auto",
		"portal://*:2000?out=direct&tls=2&dial4=auto&dial6=::1",
	} {
		if MatchingPortalConfigURL(command, &stale) != "" {
			t.Errorf("stale config accepted: %s", stale)
		}
	}
	empty := ""
	ApplyInstanceConfig(portal, InstanceResult{URL: command, Config: &empty})
	if valueOr(portal.ConfigLine, "") != "" || valueOr(portal.Out, "") != "user%2Bname:p%40ss@proxy.example:1080" {
		t.Fatal("empty OpenCtrl config overwrote command")
	}
}

func TestNW3VectorURL(t *testing.T) {
	for _, item := range []struct{ endpoint, host, path string }{
		{"*:2000", "portal.example", "/tcp:2000"},
		{"*/tcp4:2006/udp6:2017", "portal.example", "/tcp4:2006"},
		{"*/udp6:2017", "2001:db8::1", "/udp6:2017"},
	} {
		portal := ParseTunnelURL("portal://" + testSharedKey + "@" + item.endpoint)
		raw, err := BuildVectorURL(*portal, item.host, "user:p%40ss@127.0.0.1:1080")
		if err != nil {
			t.Fatal(err)
		}
		parsed, err := url.Parse(raw)
		if err != nil || parsed.Path != item.path || parsed.User.Username() != testSharedKey ||
			!strings.Contains(parsed.RawQuery, "in=user:p%40ss@127.0.0.1:1080") || parsed.Query().Get("morph") != "1" {
			t.Fatalf("invalid Vector export: %s, %v", raw, err)
		}
		for _, key := range []string{"out", "socks", "up", "down", "mux", "log"} {
			if parsed.Query().Has(key) {
				t.Fatalf("removed Vector option %s: %s", key, raw)
			}
		}
	}
}

func TestTunnelToMapOmitsNilMetadata(t *testing.T) {
	updates := TunnelToMap(&models.Tunnel{})
	for _, key := range []string{"tags", "peer", "config_line"} {
		if _, exists := updates[key]; exists {
			t.Fatalf("%s must be omitted when metadata is nil", key)
		}
	}

	tags := map[string]string{"region": "sg"}
	sid := "peer-id"
	withMetadata := TunnelToMap(&models.Tunnel{
		Tags: &tags,
		Peer: &models.Peer{SID: &sid},
	})
	if !reflect.DeepEqual(withMetadata["tags"], `{"region":"sg"}`) {
		t.Fatalf("serialized tags = %#v", withMetadata["tags"])
	}
	if !reflect.DeepEqual(withMetadata["peer"], `{"sid":"peer-id","type":null,"alias":null}`) {
		t.Fatalf("serialized peer = %#v", withMetadata["peer"])
	}
}
