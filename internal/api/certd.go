package api

import (
	"archive/zip"
	"bytes"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"NowhereDash/internal/certd"
	"NowhereDash/internal/models"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const certdConfigKey = "certd_config_v1"
const certdBindingPrefix = "certd_binding_v1_"

type certdHandler struct{ db *gorm.DB }
type certdBinding struct {
	EndpointID int64  `json:"endpointId"`
	PipelineID int64  `json:"pipelineId"`
	Title      string `json:"title"`
	StepID     string `json:"stepId"`
	CertPath   string `json:"certPath"`
	KeyPath    string `json:"keyPath"`
}

func SetupCertdRoutes(rg *gin.RouterGroup, db *gorm.DB) {
	h := &certdHandler{db}
	g := rg.Group("/certd")
	g.Use(func(c *gin.Context) { c.Header("Cache-Control", "no-store") })
	g.GET("/config", h.getConfig)
	g.PUT("/config", h.saveConfig)
	g.POST("/test", h.test)
	g.GET("/pipelines", h.pipelines)
	g.GET("/ssh-accesses", h.sshAccesses)
	g.GET("/pipelines/:id", h.pipeline)
	g.POST("/pipelines", h.createPipeline)
	g.POST("/pipelines/:id/trigger", h.trigger)
	g.GET("/pipelines/:id/certificate", h.certificate)
	g.GET("/pipelines/:id/download", h.download)
	g.GET("/pipelines/:id/history", h.history)
	g.GET("/bindings", h.bindings)
	g.PUT("/bindings", h.saveBinding)
	g.DELETE("/bindings/:endpointId/:pipelineId", h.deleteBinding)
}
func (h *certdHandler) load(key string, out any) error {
	var rows []models.SystemConfig
	if err := h.db.Where("key = ?", key).Limit(1).Find(&rows).Error; err != nil {
		return err
	}
	if len(rows) == 0 {
		return nil
	}
	return json.Unmarshal([]byte(rows[0].Value), out)
}
func (h *certdHandler) save(key string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return h.db.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "key"}}, DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"})}).Create(&models.SystemConfig{Key: key, Value: string(b)}).Error
}
func certdFail(c *gin.Context, status int, err error) {
	c.JSON(status, gin.H{"success": false, "error": err.Error()})
}
func certdOK(c *gin.Context, data any) { c.JSON(http.StatusOK, gin.H{"success": true, "data": data}) }
func (h *certdHandler) config() (certd.Config, error) {
	var cfg certd.Config
	err := h.load(certdConfigKey, &cfg)
	return cfg, err
}
func (h *certdHandler) getConfig(c *gin.Context) {
	cfg, err := h.config()
	if err != nil {
		certdFail(c, 500, errors.New("Cannot load Certd configuration"))
		return
	}
	certdOK(c, gin.H{"baseUrl": cfg.BaseURL, "keyId": cfg.KeyID, "hasSecret": cfg.KeySecret != ""})
}
func (h *certdHandler) saveConfig(c *gin.Context) {
	var cfg certd.Config
	if c.ShouldBindJSON(&cfg) != nil {
		certdFail(c, 400, errors.New("Invalid configuration"))
		return
	}
	cfg.BaseURL = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
	cfg.KeyID = strings.TrimSpace(cfg.KeyID)
	oldConfig, loadErr := h.config()
	if loadErr != nil {
		certdFail(c, 500, errors.New("Cannot load configuration"))
		return
	}
	if oldConfig.BaseURL != "" && oldConfig.BaseURL != cfg.BaseURL {
		var count int64
		if h.db.Model(&models.SystemConfig{}).Where("key LIKE ?", certdBindingPrefix+"%").Count(&count).Error != nil {
			certdFail(c, 500, errors.New("Cannot check certificate bindings"))
			return
		}
		if count > 0 {
			certdFail(c, 400, errors.New("Unbind node certificates before switching Certd servers"))
			return
		}
	}
	if cfg.KeySecret == "" {
		old, err := h.config()
		if err != nil {
			certdFail(c, 500, errors.New("Cannot load configuration"))
			return
		}
		if cfg.BaseURL != old.BaseURL || cfg.KeyID != old.KeyID {
			certdFail(c, 400, errors.New("Re-enter Key Secret when changing URL or Key ID"))
			return
		}
		cfg.KeySecret = old.KeySecret
	}
	if err := cfg.Validate(); err != nil {
		certdFail(c, 400, err)
		return
	}
	if h.save(certdConfigKey, cfg) != nil {
		certdFail(c, 500, errors.New("Cannot save configuration"))
		return
	}
	h.getConfig(c)
}
func (h *certdHandler) client(c *gin.Context) *certd.Client {
	cfg, err := h.config()
	if err != nil {
		certdFail(c, 500, errors.New("Cannot load configuration"))
		return nil
	}
	if err = cfg.Validate(); err != nil {
		certdFail(c, 400, err)
		return nil
	}
	return certd.NewClient(cfg)
}
func certdID(c *gin.Context) (int64, bool) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		certdFail(c, 400, errors.New("Invalid pipeline ID"))
		return 0, false
	}
	return id, true
}
func (h *certdHandler) test(c *gin.Context) {
	client := h.client(c)
	if client == nil {
		return
	}
	var data any
	if err := client.Call(c.Request.Context(), "/api/pi/pipeline/page", gin.H{"page": gin.H{"offset": 0, "limit": 1}, "query": gin.H{}}, &data); err != nil {
		certdFail(c, 502, err)
		return
	}
	certdOK(c, gin.H{"connected": true})
}
func (h *certdHandler) pipelines(c *gin.Context) {
	client := h.client(c)
	if client == nil {
		return
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	if page < 1 {
		page = 1
	}
	var data struct {
		Records []struct {
			ID     int64  `json:"id"`
			Title  string `json:"title"`
			Status string `json:"status"`
		} `json:"records"`
		Total int64 `json:"total"`
	}
	if err := client.Call(c.Request.Context(), "/api/pi/pipeline/page", gin.H{"page": gin.H{"offset": (page - 1) * 50, "limit": 50}, "query": gin.H{}}, &data); err != nil {
		certdFail(c, 502, err)
		return
	}
	certdOK(c, data)
}
func (h *certdHandler) pipeline(c *gin.Context) {
	id, ok := certdID(c)
	if !ok {
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	p, err := client.Pipeline(c.Request.Context(), id)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	deps, err := certd.Deployments(p)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	certdOK(c, gin.H{"id": p.ID, "title": p.Title, "deployments": deps})
}
func (h *certdHandler) trigger(c *gin.Context) {
	id, ok := certdID(c)
	if !ok {
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	var data struct {
		HistoryID   int64  `json:"historyId"`
		PipelineID  int64  `json:"pipelineId"`
		TriggerType string `json:"triggerType"`
	}
	if err := client.Call(c.Request.Context(), fmt.Sprintf("/api/pi/pipeline/trigger?id=%d", id), gin.H{}, &data); err != nil {
		certdFail(c, 502, err)
		return
	}
	certdOK(c, data)
}
func (h *certdHandler) certificate(c *gin.Context) {
	id, ok := certdID(c)
	if !ok {
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	cert, err := client.Certificate(c.Request.Context(), id)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	certdOK(c, cert)
}
func bindingKey(e, p int64) string { return fmt.Sprintf("%s%d_%d", certdBindingPrefix, e, p) }
func (h *certdHandler) bindings(c *gin.Context) {
	var rows []models.SystemConfig
	if err := h.db.Where("key LIKE ?", certdBindingPrefix+"%").Find(&rows).Error; err != nil {
		certdFail(c, 500, errors.New("Cannot load certificate bindings"))
		return
	}
	result := []certdBinding{}
	for _, row := range rows {
		var b certdBinding
		if json.Unmarshal([]byte(row.Value), &b) != nil {
			certdFail(c, 500, errors.New("Invalid stored certificate binding"))
			return
		}
		if e := c.Query("endpointId"); e != "" && e != strconv.FormatInt(b.EndpointID, 10) {
			continue
		}
		result = append(result, b)
	}
	certdOK(c, result)
}
func (h *certdHandler) endpointExists(id int64) bool {
	var count int64
	return id > 0 && h.db.Model(&models.Endpoint{}).Where("id = ?", id).Count(&count).Error == nil && count == 1
}
func (h *certdHandler) saveBinding(c *gin.Context) {
	var b certdBinding
	if c.ShouldBindJSON(&b) != nil || b.PipelineID <= 0 || !h.endpointExists(b.EndpointID) {
		certdFail(c, 400, errors.New("Select an existing node and pipeline"))
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	p, err := client.Pipeline(c.Request.Context(), b.PipelineID)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	b.Title = p.Title
	if b.StepID != "" {
		deps, err := certd.Deployments(p)
		if err != nil {
			certdFail(c, 502, err)
			return
		}
		found := false
		for _, d := range deps {
			if d.StepID == b.StepID {
				b.CertPath = d.CertPath
				b.KeyPath = d.KeyPath
				found = true
				break
			}
		}
		if !found {
			certdFail(c, 400, errors.New("Deployment step not found; refresh pipeline"))
			return
		}
	}
	if !validCertdPath(b.CertPath) || !validCertdPath(b.KeyPath) || b.CertPath == b.KeyPath {
		certdFail(c, 400, errors.New("Distinct absolute certificate and key paths are required"))
		return
	}
	if h.save(bindingKey(b.EndpointID, b.PipelineID), b) != nil {
		certdFail(c, 500, errors.New("Cannot save binding"))
		return
	}
	certdOK(c, b)
}
func validCertdPath(p string) bool {
	return strings.HasPrefix(p, "/") && !strings.ContainsAny(p, "\x00\r\n") && !strings.Contains(p, "${") && !strings.Contains(p, "{{")
}
func (h *certdHandler) deleteBinding(c *gin.Context) {
	e, err1 := strconv.ParseInt(c.Param("endpointId"), 10, 64)
	p, err2 := strconv.ParseInt(c.Param("pipelineId"), 10, 64)
	if err1 != nil || err2 != nil || e <= 0 || p <= 0 {
		certdFail(c, 400, errors.New("Invalid binding"))
		return
	}
	if h.db.Where("key = ?", bindingKey(e, p)).Delete(&models.SystemConfig{}).Error != nil {
		certdFail(c, 500, errors.New("Cannot remove binding"))
		return
	}
	certdOK(c, gin.H{"removed": true})
}
func (h *certdHandler) createPipeline(c *gin.Context) {
	var req struct {
		SourceID   int64    `json:"sourceId"`
		EndpointID int64    `json:"endpointId"`
		AccessID   int64    `json:"accessId"`
		Domains    []string `json:"domains"`
		CertPath   string   `json:"certPath"`
		KeyPath    string   `json:"keyPath"`
		Title      string   `json:"title"`
	}
	if c.ShouldBindJSON(&req) != nil || req.SourceID <= 0 || !h.endpointExists(req.EndpointID) || strings.TrimSpace(req.Title) == "" {
		certdFail(c, 400, errors.New("Reference pipeline, node and title are required"))
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	source, err := client.Pipeline(c.Request.Context(), req.SourceID)
	if err != nil {
		certdFail(c, 502, err)
		return
	}
	body, err := certd.BuildPipeline(source, req.Domains, req.AccessID, req.CertPath, req.KeyPath, req.Title)
	if err != nil {
		certdFail(c, 400, err)
		return
	}
	var result struct {
		ID int64 `json:"id"`
	}
	if err = client.Call(c.Request.Context(), "/api/pi/pipeline/save", body, &result); err != nil {
		certdFail(c, 502, err)
		return
	}
	if result.ID <= 0 {
		certdFail(c, 502, errors.New("Certd did not return a pipeline ID"))
		return
	}
	b := certdBinding{EndpointID: req.EndpointID, PipelineID: result.ID, Title: req.Title, StepID: "nd-deploy", CertPath: req.CertPath, KeyPath: req.KeyPath}
	if h.save(bindingKey(b.EndpointID, b.PipelineID), b) != nil {
		certdFail(c, 500, fmt.Errorf("Pipeline %d created in Certd, but local binding failed; bind it manually", result.ID))
		return
	}
	certdOK(c, b)
}

func (h *certdHandler) history(c *gin.Context) {
	id, ok := certdID(c)
	if !ok {
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	var data []struct {
		ID         int64   `json:"id"`
		Status     string  `json:"status"`
		CreateTime string  `json:"createTime"`
		EndTime    *string `json:"endTime"`
	}
	if err := client.Call(c.Request.Context(), "/api/pi/history/list", gin.H{"pipelineId": id}, &data); err != nil {
		certdFail(c, 502, err)
		return
	}
	certdOK(c, data)
}

// Download is explicit because it includes the private key. Ordinary metadata
// and pipeline endpoints never return certificate/private key material.
func (h *certdHandler) download(c *gin.Context) {
	id, ok := certdID(c)
	if !ok {
		return
	}
	client := h.client(c)
	if client == nil {
		return
	}
	var data struct {
		Crt string `json:"crt"`
		Key string `json:"key"`
	}
	if err := client.Call(c.Request.Context(), "/api/v1/cert/get", gin.H{"pipelineId": id, "format": "pem", "autoApply": false}, &data); err != nil {
		certdFail(c, 502, err)
		return
	}
	if _, err := tls.X509KeyPair([]byte(data.Crt), []byte(data.Key)); err != nil {
		certdFail(c, 502, errors.New("Certd returned an invalid certificate/key pair"))
		return
	}
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	for _, file := range []struct{ name, content string }{{"fullchain.pem", data.Crt}, {"privkey.pem", data.Key}} {
		header := &zip.FileHeader{Name: file.name, Method: zip.Deflate}
		header.SetMode(0600)
		f, err := writer.CreateHeader(header)
		if err != nil {
			certdFail(c, 500, errors.New("Cannot prepare certificate download"))
			return
		}
		if _, err = f.Write([]byte(file.content)); err != nil {
			certdFail(c, 500, errors.New("Cannot prepare certificate download"))
			return
		}
	}
	if writer.Close() != nil {
		certdFail(c, 500, errors.New("Cannot prepare certificate download"))
		return
	}
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=certd-%d.zip", id))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(200, "application/zip", buf.Bytes())
}

func (h *certdHandler) sshAccesses(c *gin.Context) {
	client := h.client(c)
	if client == nil {
		return
	}
	var data []struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
	}
	if err := client.Call(c.Request.Context(), "/api/pi/access/list", gin.H{"query": gin.H{"type": "ssh"}}, &data); err != nil {
		certdFail(c, 502, err)
		return
	}
	certdOK(c, data)
}
