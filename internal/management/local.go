// Package management separates dashboard deployment mode from endpoint transport.
package management

import (
	"errors"
	"net"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"NowhereDash/internal/models"
	"gorm.io/gorm"
)

type Config struct{ Mode, URL, APIPath, APIKey, PublicHost string }

var publicHostPattern = regexp.MustCompile(`^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$`)

func ValidPublicHost(host string) bool {
	return host != "" && len(host) <= 253 && (net.ParseIP(host) != nil || publicHostPattern.MatchString(host))
}

func Mode() string {
	mode := os.Getenv("MANAGEMENT_MODE")
	if mode == "" {
		return "fleet"
	}
	return mode
}

// ResolveEndpoint binds local operations on the server. Clients need no node ID
// and cannot redirect a local operation by supplying a different endpoint.
func ResolveEndpoint(db *gorm.DB, requested int64) (int64, error) {
	if Mode() != "local" {
		if requested < 1 {
			return 0, errors.New("select an endpoint")
		}
		return requested, nil
	}
	var ep models.Endpoint
	if err := db.Where("is_local = ?", true).First(&ep).Error; err != nil {
		return 0, errors.New("local controller is not configured")
	}
	if requested != 0 && requested != ep.ID {
		return 0, errors.New("local mode can only manage this server")
	}
	return ep.ID, nil
}

func FromEnv() (Config, error) {
	c := Config{Mode: Mode()}
	if c.Mode != "fleet" && c.Mode != "local" {
		return c, errors.New("MANAGEMENT_MODE must be fleet or local")
	}
	if c.Mode == "fleet" {
		return c, nil
	}
	c.URL = strings.TrimRight(os.Getenv("LOCAL_OPENCTRL_URL"), "/")
	if c.URL == "" {
		c.URL = "http://127.0.0.1:10101"
	}
	u, err := url.Parse(c.URL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || (u.Hostname() != "127.0.0.1" && u.Hostname() != "::1") || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
		return c, errors.New("local management requires a loopback OpenCtrl base URL")
	}
	c.APIPath = os.Getenv("LOCAL_OPENCTRL_API_PATH")
	if c.APIPath == "" {
		c.APIPath = "/api/v2"
	}
	if !strings.HasPrefix(c.APIPath, "/") || strings.ContainsAny(c.APIPath, "?#\r\n") || strings.Contains(c.APIPath, "..") {
		return c, errors.New("invalid local OpenCtrl API prefix")
	}
	c.APIKey = strings.TrimSpace(os.Getenv("LOCAL_OPENCTRL_API_KEY"))
	c.PublicHost = strings.TrimSpace(os.Getenv("LOCAL_PUBLIC_HOST"))
	if c.PublicHost != "" && !ValidPublicHost(c.PublicHost) {
		return c, errors.New("invalid local public host")
	}
	if c.APIKey == "" {
		path := os.Getenv("LOCAL_OPENCTRL_API_KEY_FILE")
		if path != "" {
			b, e := os.ReadFile(path)
			if e != nil {
				return c, errors.New("cannot read local OpenCtrl API key file")
			}
			c.APIKey = strings.TrimSpace(string(b))
		}
	}
	if c.APIKey == "" || len(c.APIKey) > 200 || strings.ContainsAny(c.APIKey, "\r\n") {
		return c, errors.New("local mode requires LOCAL_OPENCTRL_API_KEY or LOCAL_OPENCTRL_API_KEY_FILE")
	}
	return c, nil
}

// Bootstrap never repurposes a fleet database or deletes its endpoint data.
// Repeated starts retain the local endpoint ID and its Portal associations.
func Bootstrap(db *gorm.DB, c Config) (int64, error) {
	if c.Mode != "local" {
		return 0, nil
	}
	var id int64
	err := db.Transaction(func(tx *gorm.DB) error {
		var remote int64
		if err := tx.Model(&models.Endpoint{}).Where("is_local = ?", false).Count(&remote).Error; err != nil {
			return err
		}
		if remote > 0 {
			return errors.New("local mode requires a separate database without fleet endpoints")
		}
		var rows []models.Endpoint
		if err := tx.Where("is_local = ?", true).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) > 1 {
			return errors.New("local mode found multiple local endpoints")
		}
		if len(rows) == 1 {
			id = rows[0].ID
			updates := map[string]any{"url": c.URL, "api_path": c.APIPath, "api_key": c.APIKey, "connection_mode": "direct"}
			if rows[0].Status != models.EndpointStatusOnline {
				updates["status"] = models.EndpointStatusOffline
			}
			return tx.Model(&rows[0]).Updates(updates).Error
		}
		host := c.PublicHost
		if host == "" {
			host = "127.0.0.1"
		}
		ep := models.Endpoint{Name: "Local node", URL: c.URL, Hostname: host, APIPath: c.APIPath, APIKey: c.APIKey, ConnectionMode: "direct", IsLocal: true, Status: models.EndpointStatusOffline, LastCheck: time.Now()}
		if err := tx.Create(&ep).Error; err != nil {
			return err
		}
		id = ep.ID
		return nil
	})
	return id, err
}
