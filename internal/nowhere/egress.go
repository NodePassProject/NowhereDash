package nowhere

import (
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"NowhereDash/internal/models"
)

// EgressConfig follows the current Egress role's URL grammar. In particular,
// Portal-only tls/crt/key/out/in and legacy routing options are not accepted.
type EgressConfig struct {
	PortalHost string `json:"portalHost"`
	PortalPort string `json:"portalPort"`
	Carrier    string `json:"carrier"`
	Family     string `json:"family"`
	SharedKey  string `json:"sharedKey"`
	Morph      string `json:"morph"`
	Grade      string `json:"grade"`
	Cipher     string `json:"cipher"`
	SNI        string `json:"sni"`
	Pin        string `json:"pin"`
	Dial       string `json:"dial"`
	Dial4      string `json:"dial4"`
	Dial6      string `json:"dial6"`
	Rate       int64  `json:"rate"`
	Etar       int64  `json:"etar"`
}

var egressSNI = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.?$`)

func BuildEgressURL(c EgressConfig) (string, error) {
	if !ValidSharedKey(c.SharedKey) {
		return "", fmt.Errorf("shared key must be 32 lowercase hexadecimal characters")
	}
	if c.Carrier == "" {
		c.Carrier = "udp"
	}
	if c.Family == "" {
		c.Family = "any"
	}
	endpoint := ServiceEndpoint{Host: c.PortalHost, TCPFamily: c.Family, UDPFamily: c.Family}
	switch c.Carrier {
	case "tcp":
		endpoint.TCPPort = c.PortalPort
	case "udp":
		endpoint.UDPPort = c.PortalPort
	default:
		return "", fmt.Errorf("Egress selects exactly one carrier: tcp or udp")
	}
	if err := endpoint.Validate(false); err != nil {
		return "", err
	}
	if c.Morph == "" {
		c.Morph = "1"
	}
	if c.Grade == "" {
		c.Grade = "core"
	}
	if c.Cipher == "" {
		c.Cipher = "aes"
	}
	if c.Morph != "0" && c.Morph != "1" {
		return "", fmt.Errorf("morph must be 0 or 1")
	}
	if c.Grade != "core" && c.Grade != "full" {
		return "", fmt.Errorf("grade must be core or full")
	}
	if c.Cipher != "aes" && c.Cipher != "chacha" {
		return "", fmt.Errorf("cipher must be aes or chacha")
	}
	if c.Rate < 0 || c.Etar < 0 || c.Rate > math.MaxInt32 || c.Etar > math.MaxInt32 {
		return "", fmt.Errorf("rate limits must be between 0 and 2147483647 Mbps")
	}
	if c.SNI != "" && c.SNI != "none" && (len(c.SNI) > 253 || !egressSNI.MatchString(c.SNI)) {
		return "", fmt.Errorf("SNI must be an ASCII DNS name or none")
	}
	if c.Pin != "" && c.Pin != "none" {
		if len(c.Pin) != 64 || strings.Trim(c.Pin, "0123456789abcdef") != "" {
			return "", fmt.Errorf("pin must be 64 lowercase hexadecimal characters")
		}
	}
	if err := validateDialPolicy(models.Tunnel{Dial: stringPtr(c.Dial), Dial4: stringPtr(c.Dial4), Dial6: stringPtr(c.Dial6)}); err != nil {
		return "", err
	}
	query := url.Values{"morph": {c.Morph}, "rate": {strconv.FormatInt(c.Rate, 10)}, "etar": {strconv.FormatInt(c.Etar, 10)}}
	if c.Morph == "1" {
		query.Set("grade", c.Grade)
		query.Set("cipher", c.Cipher)
	}
	for key, value := range map[string]string{"sni": c.SNI, "pin": c.Pin, "dial": c.Dial, "dial4": c.Dial4, "dial6": c.Dial6} {
		if value != "" {
			query.Set(key, value)
		}
	}
	// Explicit /tcp or /udp avoids the role-dependent HOST:PORT shorthand.
	return "egress://" + c.SharedKey + "@" + endpoint.Canonical() + "?" + query.Encode(), nil
}

// ParseEgressURL returns editable Egress fields only. Unknown role parameters
// fail instead of being silently converted to Portal configuration.
func ParseEgressURL(raw string) (EgressConfig, error) {
	var c EgressConfig
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "egress" || u.User == nil || u.Fragment != "" {
		return c, fmt.Errorf("invalid Egress URL")
	}
	if _, hasPassword := u.User.Password(); hasPassword {
		return c, fmt.Errorf("Egress shared key cannot include a password")
	}
	ep, err := parseServiceEndpoint(u, false)
	if err != nil {
		return c, err
	}
	if u.Path == "" {
		ep.TCPPort = ""
	} // Egress's HOST:PORT shorthand is QUIC.
	if ep.TCPPort != "" && ep.UDPPort != "" {
		return c, fmt.Errorf("Egress requires exactly one carrier")
	}
	c.PortalHost = ep.Host
	c.Carrier = ep.Network()
	c.PortalPort = ep.UDPPort
	c.Family = ep.UDPFamily
	if c.Carrier == "tcp" {
		c.PortalPort = ep.TCPPort
		c.Family = ep.TCPFamily
	}
	c.SharedKey = u.User.Username()
	c.Morph = "1"
	c.Grade = "core"
	c.Cipher = "aes"
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return c, err
	}
	allowed := map[string]bool{"morph": true, "grade": true, "cipher": true, "sni": true, "pin": true, "dial": true, "dial4": true, "dial6": true, "rate": true, "etar": true}
	for key, values := range query {
		if !allowed[key] || len(values) != 1 {
			return c, fmt.Errorf("unsupported or repeated Egress parameter: %s", key)
		}
	}
	for key, dst := range map[string]*string{"morph": &c.Morph, "grade": &c.Grade, "cipher": &c.Cipher, "sni": &c.SNI, "pin": &c.Pin, "dial": &c.Dial, "dial4": &c.Dial4, "dial6": &c.Dial6} {
		if query.Has(key) {
			*dst = query.Get(key)
		}
	}
	for key, dst := range map[string]*int64{"rate": &c.Rate, "etar": &c.Etar} {
		if query.Has(key) {
			n, e := strconv.ParseInt(query.Get(key), 10, 32)
			if e != nil {
				return c, e
			}
			*dst = n
		}
	}
	if _, err := BuildEgressURL(c); err != nil {
		return c, err
	}
	return c, nil
}

func IsEgressInstance(instance InstanceResult) bool {
	u, err := url.Parse(instance.URL)
	return err == nil && u.Scheme == "egress"
}

func SameEgressConfig(left, right string) bool {
	a, errA := ParseEgressURL(left)
	b, errB := ParseEgressURL(right)
	return left == right || (errA == nil && errB == nil && a == b)
}
