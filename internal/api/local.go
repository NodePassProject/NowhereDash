package api

import (
	"NowhereDash/internal/management"
	"NowhereDash/internal/models"
	"NowhereDash/internal/nowhere"
	"NowhereDash/internal/sse"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"net/http"
	"time"
)

func SetupLocalRoutes(group *gin.RouterGroup, db *gorm.DB, mgr *sse.Manager) {
	local := group.Group("/local")
	local.Use(func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		if management.Mode() != "local" {
			c.AbortWithStatusJSON(404, gin.H{"error": "local management is not enabled"})
			return
		}
		c.Next()
	})
	lookup := func(c *gin.Context) (models.Endpoint, bool) {
		var ep models.Endpoint
		if db.Where("is_local = ?", true).First(&ep).Error != nil {
			c.JSON(503, gin.H{"error": "local controller is not configured"})
			return ep, false
		}
		return ep, true
	}
	local.GET("/status", func(c *gin.Context) {
		ep, ok := lookup(c)
		if !ok {
			return
		}
		var counts struct {
			Total   int64
			Running int64
			Traffic int64
		}
		err := db.Model(&models.Tunnel{}).Select("COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END),0) AS running, COALESCE(SUM(tcp_rx+tcp_tx+udp_rx+udp_tx),0) AS traffic").Where("endpoint_id = ? AND type = ?", ep.ID, models.TunnelTypePortal).Scan(&counts).Error
		if err != nil {
			c.JSON(500, gin.H{"error": "cannot read local instances"})
			return
		}
		// No controller URL, API key, agent token or remote endpoint configuration.
		c.JSON(200, gin.H{"id": ep.ID, "name": ep.Name, "publicHost": ep.Hostname, "status": ep.Status, "os": ep.OS, "arch": ep.Arch, "uptime": ep.Uptime, "lastCheck": ep.LastCheck, "instances": counts.Total, "running": counts.Running, "trafficTotal": counts.Traffic})
	})
	local.PUT("/settings", func(c *gin.Context) {
		ep, ok := lookup(c)
		if !ok {
			return
		}
		var req struct {
			PublicHost string `json:"publicHost"`
		}
		if c.ShouldBindJSON(&req) != nil || !management.ValidPublicHost(req.PublicHost) {
			c.JSON(400, gin.H{"error": "enter a hostname or IP address without a protocol, path or port"})
			return
		}
		if err := db.Model(&ep).Update("hostname", req.PublicHost).Error; err != nil {
			c.JSON(500, gin.H{"error": "cannot save local public address"})
			return
		}
		c.JSON(200, gin.H{"success": true})
	})
	local.POST("/reconnect", func(c *gin.Context) {
		ep, ok := lookup(c)
		if !ok {
			return
		}
		if _, err := nowhere.GetInfo(ep.ID); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "cannot reach local OpenCtrl; check the local controller service"})
			return
		}
		if mgr != nil {
			if err := mgr.ConnectEndpoint(ep.ID, ep.URL, ep.APIPath, ep.APIKey); err != nil {
				c.JSON(503, gin.H{"error": "cannot reconnect local telemetry"})
				return
			}
		}
		_ = db.Model(&ep).Update("last_check", time.Now()).Error
		c.JSON(200, gin.H{"success": true})
	})
}
