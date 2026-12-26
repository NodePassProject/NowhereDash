package api

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"

	"NowhereDash/internal/agent"
	"NowhereDash/internal/models"
	"NowhereDash/internal/sse"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"gorm.io/gorm"
)

func SetupAgentRoutes(public, protected *gin.RouterGroup, db *gorm.DB, mgr *sse.Manager) {
	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == "" }, HandshakeTimeout: 10 * time.Second}
	authenticate := func(c *gin.Context) (models.Endpoint, bool) {
		var ep models.Endpoint
		id := c.GetHeader("X-Agent-ID")
		token := strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer ")
		digest := sha256.Sum256([]byte(token))
		encoded := hex.EncodeToString(digest[:])
		if id == "" || len(token) != 64 || db.Where("agent_id = ? AND connection_mode = ?", id, "agent").First(&ep).Error != nil || ep.AgentTokenHash == "" || subtle.ConstantTimeCompare([]byte(encoded), []byte(ep.AgentTokenHash)) != 1 {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid agent credentials"})
			return ep, false
		}
		return ep, true
	}
	public.GET("/agent/connect", func(c *gin.Context) {
		ep, ok := authenticate(c)
		if !ok {
			return
		}
		conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
		if err != nil {
			return
		}
		session := agent.DefaultHub.Attach(ep.AgentID, conn)
		defer agent.DefaultHub.Detach(ep.AgentID, session)
		conn.SetReadLimit(64 << 10)
		if mgr != nil && ep.Status != models.EndpointStatusDisconnect {
			_ = mgr.ConnectEndpoint(ep.ID, ep.URL, ep.APIPath, ep.APIKey)
		}
		for {
			_ = conn.SetReadDeadline(time.Now().Add(75 * time.Second))
			var message agent.Message
			if conn.ReadJSON(&message) != nil {
				return
			}
			var count int64
			if db.Model(&models.Endpoint{}).Where("id = ? AND agent_token_hash = ?", ep.ID, ep.AgentTokenHash).Count(&count).Error != nil || count != 1 {
				return
			}
			agent.DefaultHub.Receive(session, message)
			rememberAgentCertificate(db, ep, message.State)
			if message.Type == "status" {
				if models.ValidAdvertisedHost(message.PublicHost) && message.PublicHost != ep.PublicHost {
					if db.Model(&models.Endpoint{}).Where("id = ? AND agent_token_hash = ?", ep.ID, ep.AgentTokenHash).Update("public_host", message.PublicHost).Error == nil {
						ep.PublicHost = message.PublicHost
					}
				}
				if session.Send(agent.Message{Type: "ack"}) != nil {
					return
				}
			}
		}
	})
	public.GET("/agent/stream/:streamId", func(c *gin.Context) {
		ep, ok := authenticate(c)
		if !ok {
			return
		}
		conn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
		if err != nil {
			return
		}
		if !agent.DefaultHub.AcceptStream(ep.AgentID, c.Param("streamId"), &agent.StreamConn{Conn: conn}) {
			_ = conn.Close()
		}
	})
	getEndpoint := func(c *gin.Context) (models.Endpoint, bool) {
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		var ep models.Endpoint
		if err != nil || db.First(&ep, id).Error != nil {
			c.JSON(404, gin.H{"error": "endpoint not found"})
			return ep, false
		}
		return ep, true
	}
	protected.GET("/endpoints/:id/agent", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		ep, ok := getEndpoint(c)
		if !ok {
			return
		}
		online, certificate, tasks := agent.DefaultHub.Status(ep.AgentID)
		c.JSON(200, gin.H{"connectionMode": ep.ConnectionMode, "online": online, "certificate": certificate, "tasks": tasks})
	})
	protected.POST("/endpoints/:id/agent/tasks", func(c *gin.Context) {
		ep, ok := getEndpoint(c)
		if !ok {
			return
		}
		if ep.ConnectionMode != "agent" {
			c.JSON(400, gin.H{"error": "endpoint does not use an Agent"})
			return
		}
		var req struct {
			Action string `json:"action"`
		}
		if c.ShouldBindJSON(&req) != nil {
			c.JSON(400, gin.H{"error": "invalid task"})
			return
		}
		if req.Action == "renew" && ep.CertificateProvider != "certbot" {
			c.JSON(400, gin.H{"error": "endpoint does not use Certbot"})
			return
		}
		id, err := agent.DefaultHub.Submit(ep.AgentID, req.Action)
		if err != nil {
			c.JSON(409, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusAccepted, gin.H{"taskId": id})
	})
}
