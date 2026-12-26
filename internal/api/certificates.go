package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"NowhereDash/internal/agent"
	"NowhereDash/internal/certd"
	"NowhereDash/internal/management"
	"NowhereDash/internal/models"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const certificatePrefix = "node_certificate_v1_"

// Metadata only: no certificate bytes, private keys or ACME credentials.
type nodeCertificate struct {
	ID         string    `json:"id"`
	EndpointID int64     `json:"endpointId"`
	Provider   string    `json:"provider"`
	Title      string    `json:"title"`
	Domain     string    `json:"domain,omitempty"`
	CertPath   string    `json:"certPath"`
	KeyPath    string    `json:"keyPath"`
	NotAfter   string    `json:"notAfter,omitempty"`
	RecordedAt time.Time `json:"recordedAt"`
	Verified   bool      `json:"verified"`
	PipelineID int64     `json:"pipelineId,omitempty"`
}

func saveNodeCertificate(db *gorm.DB, row nodeCertificate) (nodeCertificate, error) {
	digest := sha256.Sum256([]byte(fmt.Sprintf("%d\n%s\n%s\n%s", row.EndpointID, row.Provider, row.CertPath, row.KeyPath)))
	row.ID = hex.EncodeToString(digest[:12])
	key := certificatePrefix + strconv.FormatInt(row.EndpointID, 10) + "_" + row.ID
	handler := &certdHandler{db}
	var previous nodeCertificate
	if err := handler.load(key, &previous); err != nil {
		return row, err
	}
	if previous.ID == row.ID && previous.Title == row.Title && previous.Domain == row.Domain && previous.NotAfter == row.NotAfter && previous.Verified == row.Verified && previous.PipelineID == row.PipelineID {
		return previous, nil
	}
	row.RecordedAt = time.Now().UTC()
	err := handler.save(key, row)
	return row, err
}

func rememberAgentCertificate(db *gorm.DB, ep models.Endpoint, state *agent.CertificateState) {
	if state == nil || state.Provider != "certbot" || !state.Ready || state.Error != "" || !validCertdPath(state.CertPath) || !validCertdPath(state.KeyPath) || state.CertPath == state.KeyPath {
		return
	}
	expires, err := time.Parse(time.RFC3339, state.NotAfter)
	if err != nil || !expires.After(time.Now()) {
		return
	}
	// Keep the last deployed metadata across Agent disconnects and Dash restarts.
	_, _ = saveNodeCertificate(db, nodeCertificate{EndpointID: ep.ID, Provider: "certbot", Title: "Certbot · " + state.Domain, Domain: state.Domain, CertPath: state.CertPath, KeyPath: state.KeyPath, NotAfter: state.NotAfter, Verified: true})
}

func certificateEndpoint(c *gin.Context, db *gorm.DB, requested int64) (models.Endpoint, bool) {
	id, err := management.ResolveEndpoint(db, requested)
	var ep models.Endpoint
	if err != nil || db.First(&ep, id).Error != nil {
		certdFail(c, 400, errors.New("Select an accessible server"))
		return ep, false
	}
	return ep, true
}

func SetupCertificateRoutes(rg *gin.RouterGroup, db *gorm.DB) {
	g := rg.Group("/certificates")
	g.Use(func(c *gin.Context) { c.Header("Cache-Control", "no-store") })
	g.GET("", func(c *gin.Context) {
		requested, _ := strconv.ParseInt(c.Query("endpointId"), 10, 64)
		ep, ok := certificateEndpoint(c, db, requested)
		if !ok {
			return
		}
		_, state, _ := agent.DefaultHub.Status(ep.AgentID)
		rememberAgentCertificate(db, ep, &state)
		var stored []models.SystemConfig
		if db.Where("key LIKE ?", certificatePrefix+strconv.FormatInt(ep.ID, 10)+"_%").Order("updated_at DESC").Find(&stored).Error != nil {
			certdFail(c, 500, errors.New("Cannot load deployed certificates"))
			return
		}
		rows := []nodeCertificate{}
		for _, s := range stored {
			var row nodeCertificate
			if json.Unmarshal([]byte(s.Value), &row) == nil && row.EndpointID == ep.ID {
				rows = append(rows, row)
			}
		}
		// Existing tls=2 instances are a useful migration source. They prove only
		// that paths were configured, not that files are still present or valid.
		var instances []models.Tunnel
		if err := db.Where("endpoint_id = ? AND tls_mode = ?", ep.ID, "2").Find(&instances).Error; err != nil {
			certdFail(c, 500, errors.New("Cannot read existing instance certificates"))
			return
		}
		for _, instance := range instances {
			if instance.CertPath == nil || instance.KeyPath == nil || !validCertdPath(*instance.CertPath) || !validCertdPath(*instance.KeyPath) || *instance.CertPath == *instance.KeyPath {
				continue
			}
			known := false
			for _, row := range rows {
				if row.CertPath == *instance.CertPath && row.KeyPath == *instance.KeyPath {
					known = true
					break
				}
			}
			if !known {
				row, err := saveNodeCertificate(db, nodeCertificate{EndpointID: ep.ID, Provider: "manual", Title: instance.Name, CertPath: *instance.CertPath, KeyPath: *instance.KeyPath})
				if err != nil {
					certdFail(c, 500, err)
					return
				}
				rows = append(rows, row)
			}
		}
		certdOK(c, gin.H{"records": rows, "certbotAvailable": ep.ConnectionMode == "agent" && ep.CertificateProvider == "certbot", "certbotDomain": ep.CertificateDomain})
	})
	g.POST("/manual", func(c *gin.Context) {
		var row nodeCertificate
		if c.ShouldBindJSON(&row) != nil {
			certdFail(c, 400, errors.New("Invalid certificate record"))
			return
		}
		ep, ok := certificateEndpoint(c, db, row.EndpointID)
		if !ok {
			return
		}
		if strings.TrimSpace(row.Title) == "" || len(row.Title) > 120 || !validCertdPath(row.CertPath) || !validCertdPath(row.KeyPath) || row.CertPath == row.KeyPath {
			certdFail(c, 400, errors.New("Name and distinct absolute certificate/key paths are required"))
			return
		}
		// Manual entries explicitly describe administrator-supplied paths, not verified deployments.
		row = nodeCertificate{EndpointID: ep.ID, Provider: "manual", Title: strings.TrimSpace(row.Title), CertPath: row.CertPath, KeyPath: row.KeyPath}
		saved, err := saveNodeCertificate(db, row)
		if err != nil {
			certdFail(c, 500, err)
			return
		}
		certdOK(c, saved)
	})
	g.POST("/certd/confirm", func(c *gin.Context) { (&certdHandler{db}).confirmDeployment(c) })
}

func (h *certdHandler) confirmDeployment(c *gin.Context) {
	var req struct {
		EndpointID int64 `json:"endpointId"`
		PipelineID int64 `json:"pipelineId"`
		HistoryID  int64 `json:"historyId"`
	}
	if c.ShouldBindJSON(&req) != nil || req.PipelineID <= 0 || req.HistoryID <= 0 {
		certdFail(c, 400, errors.New("Pipeline and execution IDs are required"))
		return
	}
	ep, ok := certificateEndpoint(c, h.db, req.EndpointID)
	if !ok {
		return
	}
	var binding certdBinding
	if h.load(bindingKey(ep.ID, req.PipelineID), &binding) != nil || binding.EndpointID != ep.ID {
		certdFail(c, 400, errors.New("Bind the pipeline to this server first"))
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	var histories []struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
	}
	if err := client.Call(c.Request.Context(), "/api/pi/history/list", gin.H{"pipelineId": req.PipelineID}, &histories); err != nil {
		certdFail(c, 502, err)
		return
	}
	status := ""
	for _, history := range histories {
		if history.ID == req.HistoryID {
			status = history.Status
			break
		}
	}
	if status != "success" {
		certdOK(c, gin.H{"ready": false, "status": status})
		return
	}
	// Re-read the real deployment step rather than trusting paths supplied by the browser.
	p, err := client.Pipeline(c.Request.Context(), req.PipelineID)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	deps, err := certd.Deployments(p)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	var deployment *certd.Deployment
	for _, dep := range deps {
		if dep.StepID == binding.StepID && dep.CertPath == binding.CertPath && dep.KeyPath == binding.KeyPath {
			copy := dep
			deployment = &copy
		}
	}
	if deployment == nil {
		certdFail(c, 409, errors.New("Deployment paths changed; refresh and bind the SSH PEM step again"))
		return
	}
	var detail struct {
		History struct {
			PipelineID int64  `json:"pipelineId"`
			Pipeline   string `json:"pipeline"`
		} `json:"history"`
	}
	if err := client.Call(c.Request.Context(), fmt.Sprintf("/api/pi/history/detail?id=%d", req.HistoryID), gin.H{}, &detail); err != nil {
		certdFail(c, 502, err)
		return
	}
	if detail.History.PipelineID != req.PipelineID || !certd.DeploymentExecuted(detail.History.Pipeline, *deployment) {
		certdFail(c, 409, errors.New("This execution did not successfully deploy the selected PEM paths and SSH target"))
		return
	}
	cert, err := client.Certificate(c.Request.Context(), req.PipelineID)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	if cert.Expired || time.Now().Before(cert.NotBefore) {
		certdFail(c, 409, errors.New("The deployed certificate is not currently valid"))
		return
	}
	row, err := saveNodeCertificate(h.db, nodeCertificate{EndpointID: ep.ID, Provider: "certd", Title: binding.Title, Domain: strings.Join(cert.Domains, ", "), CertPath: binding.CertPath, KeyPath: binding.KeyPath, NotAfter: cert.NotAfter.Format(time.RFC3339), PipelineID: req.PipelineID, Verified: true})
	if err != nil {
		certdFail(c, 500, err)
		return
	}
	certdOK(c, gin.H{"ready": true, "certificate": row})
}
