package api

import (
	"net"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"

	"NowhereDash/internal/management"
	"NowhereDash/internal/models"
	"NowhereDash/internal/nowhere"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type topologyPortal struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	EndpointID   int64  `json:"endpointId"`
	EndpointName string `json:"endpointName"`
	InstanceID   string `json:"instanceId"`
	Status       string `json:"status"`
	Address      string `json:"address"`
}
type topologyExit struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	EndpointID    int64  `json:"endpointId"`
	EndpointName  string `json:"endpointName"`
	Status        string `json:"status"`
	Host          string `json:"host"`
	PortalAddress string `json:"portalAddress"`
	Carrier       string `json:"carrier"`
	Compatible    bool   `json:"compatible"`
	Match         string `json:"match"`
}
type topologyResponse struct {
	Portal        topologyPortal `json:"portal"`
	Outlet        string         `json:"outlet"`
	OutletAddress string         `json:"outletAddress,omitempty"`
	Egresses      []topologyExit `json:"egresses"`
	Unavailable   []string       `json:"unavailableEndpoints"`
	Ambiguous     int            `json:"ambiguous"`
}

func topologyValue(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
func topologyHost(s string) string {
	return strings.TrimSuffix(strings.ToLower(strings.Trim(s, "[]")), ".")
}
func topologyPort(p models.Tunnel, carrier string) string {
	if p.TCPPort != nil || p.UDPPort != nil {
		if carrier == "tcp" {
			return topologyValue(p.TCPPort)
		}
		return topologyValue(p.UDPPort)
	}
	if carrier == "tcp" && topologyValue(p.Network) == "udp" || carrier == "udp" && topologyValue(p.Network) == "tcp" {
		return ""
	}
	return p.ListenPort
}
func topologyLoopback(host string) bool {
	ip := net.ParseIP(topologyHost(host))
	return topologyHost(host) == "localhost" || ip != nil && ip.IsLoopback()
}

// Match configuration, never claim live registration. Prefer exact known host
// aliases; a unique key+carrier+port can cover a NAT/public hostname override.
// Reused keys with ambiguous destinations are deliberately not guessed.
func topologyMatch(c nowhere.EgressConfig, exitEndpoint int64, portals []models.Tunnel) (int64, string) {
	candidates := []models.Tunnel{}
	exact := []models.Tunnel{}
	for _, p := range portals {
		if topologyValue(p.SharedKey) != c.SharedKey || topologyPort(p, c.Carrier) != c.PortalPort {
			continue
		}
		if topologyLoopback(c.PortalHost) && p.EndpointID != exitEndpoint {
			continue
		}
		candidates = append(candidates, p)
		aliases := []string{p.ListenHost, p.Endpoint.PublicHost, p.Endpoint.Hostname}
		if u, e := url.Parse(p.Endpoint.URL); e == nil {
			aliases = append(aliases, u.Hostname())
		}
		for _, host := range aliases {
			if topologyHost(host) == topologyHost(c.PortalHost) {
				exact = append(exact, p)
				break
			}
		}
	}
	if len(exact) == 1 {
		return exact[0].ID, "host"
	}
	if len(exact) > 1 {
		return 0, "ambiguous"
	}
	if len(candidates) == 1 {
		return candidates[0].ID, "unique-config"
	}
	if len(candidates) > 1 {
		return 0, "ambiguous"
	}
	return 0, ""
}
func topologyCompatible(p models.Tunnel, c nowhere.EgressConfig) bool {
	morph := topologyValue(p.Morph)
	if morph == "" {
		morph = "1"
	}
	if morph != c.Morph {
		return false
	}
	if morph == "0" {
		return true
	}
	grade, cipher := topologyValue(p.Grade), topologyValue(p.Cipher)
	if grade == "" {
		grade = "core"
	}
	if cipher == "" {
		cipher = "aes"
	}
	return grade == c.Grade && cipher == c.Cipher
}
func SetupTopologyRoutes(rg *gin.RouterGroup, db *gorm.DB) {
	rg.GET("/tunnels/:id/topology", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil || id < 1 {
			c.JSON(400, gin.H{"error": "Invalid Portal ID"})
			return
		}
		var portal models.Tunnel
		if err = db.Preload("Endpoint").Where("id = ? AND type = ?", id, models.TunnelTypePortal).First(&portal).Error; err != nil {
			c.JSON(404, gin.H{"error": "Portal not found"})
			return
		}
		if _, err = management.ResolveEndpoint(db, portal.EndpointID); err != nil {
			c.JSON(403, gin.H{"error": "Portal is outside the local server"})
			return
		}
		var portals []models.Tunnel
		q := db.Preload("Endpoint").Where("type = ?", models.TunnelTypePortal)
		if management.Mode() == "local" {
			q = q.Where("endpoint_id = ?", portal.EndpointID)
		}
		if q.Find(&portals).Error != nil {
			c.JSON(500, gin.H{"error": "Cannot read Portal configuration"})
			return
		}
		var endpoints []models.Endpoint
		eq := db.Model(&models.Endpoint{})
		if management.Mode() == "local" {
			eq = eq.Where("id = ?", portal.EndpointID)
		}
		if eq.Find(&endpoints).Error != nil {
			c.JSON(500, gin.H{"error": "Cannot read managed servers"})
			return
		}
		portalHost := portal.ListenHost
		if !models.ValidAdvertisedHost(portalHost) {
			portalHost = portal.Endpoint.BusinessHost()
		}
		portalAddress := ""
		if portalHost != "" {
			portalAddress = net.JoinHostPort(portalHost, portal.ListenPort)
		}
		response := topologyResponse{Portal: topologyPortal{ID: id, Name: portal.Name, EndpointID: portal.EndpointID, EndpointName: portal.Endpoint.Name, InstanceID: topologyValue(portal.InstanceID), Status: string(portal.Status), Address: portalAddress}, Outlet: topologyValue(portal.Out), Egresses: []topologyExit{}, Unavailable: []string{}}
		if response.Outlet == "" {
			response.Outlet = "direct"
		}
		if response.Outlet != "direct" && response.Outlet != "egress" {
			response.OutletAddress = response.Outlet[strings.LastIndex(response.Outlet, "@")+1:]
			response.Outlet = "socks"
		}
		var mu sync.Mutex
		var wg sync.WaitGroup
		limit := make(chan struct{}, 4)
		for _, endpoint := range endpoints {
			endpoint := endpoint
			wg.Add(1)
			go func() {
				defer wg.Done()
				limit <- struct{}{}
				defer func() { <-limit }()
				rows, e := nowhere.GetInstances(endpoint.ID)
				mu.Lock()
				defer mu.Unlock()
				if e != nil {
					response.Unavailable = append(response.Unavailable, endpoint.Name)
					return
				}
				for _, row := range rows {
					if !nowhere.IsEgressInstance(row) {
						continue
					}
					config, e := nowhere.ParseEgressURL(row.URL)
					if e != nil {
						continue
					}
					matched, kind := topologyMatch(config, endpoint.ID, portals)
					if kind == "ambiguous" && topologyValue(portal.SharedKey) == config.SharedKey && topologyPort(portal, config.Carrier) == config.PortalPort {
						response.Ambiguous++
						continue
					}
					if matched != id {
						continue
					}
					name := row.ID
					if row.Alias != nil && *row.Alias != "" {
						name = *row.Alias
					}
					response.Egresses = append(response.Egresses, topologyExit{ID: row.ID, Name: name, EndpointID: endpoint.ID, EndpointName: endpoint.Name, Status: row.Status, Host: endpoint.BusinessHost(), PortalAddress: net.JoinHostPort(config.PortalHost, config.PortalPort), Carrier: config.Carrier, Compatible: topologyCompatible(portal, config), Match: kind})
				}
			}()
		}
		wg.Wait()
		sort.Slice(response.Egresses, func(i, j int) bool {
			a, b := response.Egresses[i], response.Egresses[j]
			if a.EndpointName != b.EndpointName {
				return a.EndpointName < b.EndpointName
			}
			return a.ID < b.ID
		})
		sort.Strings(response.Unavailable)
		c.JSON(http.StatusOK, response)
	})
}
