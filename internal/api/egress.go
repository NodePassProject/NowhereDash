package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"NowhereDash/internal/management"
	"NowhereDash/internal/models"
	"NowhereDash/internal/nowhere"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type EgressRequest struct {
	URL        string `json:"url"`
	EndpointID int64  `json:"endpointId"`
	Name       string `json:"name"`
	Restart    bool   `json:"restart"`
	nowhere.EgressConfig
}
type egressView struct {
	ID          string                `json:"id"`
	Name        string                `json:"name"`
	Status      string                `json:"status"`
	Restart     bool                  `json:"restart"`
	TotalRx     int64                 `json:"totalRx"`
	TotalTx     int64                 `json:"totalTx"`
	Config      *nowhere.EgressConfig `json:"config,omitempty"`
	ConfigError string                `json:"configError,omitempty"`
}

func waitEgressStatus(endpointID int64, instanceID, wanted string) (*nowhere.InstanceResult, error) {
	deadline := time.Now().Add(5 * time.Second)
	for {
		instance, err := nowhere.GetInstance(endpointID, instanceID)
		if err != nil {
			return nil, err
		}
		if instance.Status == wanted {
			return instance, nil
		}
		if time.Now().After(deadline) {
			return instance, errors.New("Egress process status did not settle")
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func egressResponse(instance nowhere.InstanceResult) egressView {
	result := egressView{ID: instance.ID, Name: instance.ID, Status: instance.Status, TotalRx: instance.TCPRx + instance.UDPRx, TotalTx: instance.TCPTx + instance.UDPTx}
	if instance.Alias != nil && *instance.Alias != "" {
		result.Name = *instance.Alias
	}
	if instance.Restart != nil {
		result.Restart = *instance.Restart
	}
	config, err := nowhere.ParseEgressURL(instance.URL)
	if err != nil {
		result.ConfigError = "Cannot edit this Egress configuration; check its URL against the current documentation"
	} else {
		result.Config = &config
	}
	return result
}

func SetupEgressRoutes(rg *gin.RouterGroup, db *gorm.DB) {
	g := rg.Group("/egresses")
	g.Use(func(c *gin.Context) { c.Header("Cache-Control", "no-store") })
	fail := func(c *gin.Context, status int, message string) { c.JSON(status, gin.H{"error": message}) }
	resolve := func(c *gin.Context, id int64) (int64, bool) {
		resolved, err := management.ResolveEndpoint(db, id)
		var count int64
		if err != nil || db.Model(&models.Endpoint{}).Where("id = ?", resolved).Count(&count).Error != nil || count != 1 {
			fail(c, 400, "Select an accessible execution server")
			return 0, false
		}
		return resolved, true
	}
	queryEndpoint := func(c *gin.Context) (int64, bool) {
		id, _ := strconv.ParseInt(c.Query("endpointId"), 10, 64)
		return resolve(c, id)
	}
	decode := func(c *gin.Context) (EgressRequest, bool) {
		var req EgressRequest
		decoder := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&req); err != nil {
			fail(c, 400, "Invalid Egress parameters; Portal and legacy fields are not accepted")
			return req, false
		}
		if decoder.Decode(&struct{}{}) != io.EOF {
			fail(c, 400, "Expected one configuration object")
			return req, false
		}
		if strings.TrimSpace(req.Name) == "" || len(req.Name) > 100 {
			fail(c, 400, "Egress name is required (at most 100 bytes)")
			return req, false
		}
		if req.URL != "" {
			config, err := nowhere.ParseEgressURL(strings.TrimSpace(req.URL))
			if err != nil {
				fail(c, 400, "Invalid Egress URL")
				return req, false
			}
			req.EgressConfig = config
		}
		return req, true
	}
	idPattern := regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	get := func(c *gin.Context, endpointID int64) (*nowhere.InstanceResult, bool) {
		if !idPattern.MatchString(c.Param("id")) {
			fail(c, 400, "Invalid instance ID")
			return nil, false
		}
		instance, err := nowhere.GetInstance(endpointID, c.Param("id"))
		if err != nil {
			fail(c, 502, "Cannot read this OpenCtrl instance")
			return nil, false
		}
		if !nowhere.IsEgressInstance(*instance) {
			fail(c, 400, "This instance is not an Egress")
			return nil, false
		}
		return instance, true
	}
	g.GET("", func(c *gin.Context) {
		id, ok := queryEndpoint(c)
		if !ok {
			return
		}
		instances, err := nowhere.GetInstances(id)
		if err != nil {
			fail(c, 502, "Cannot read Egress instances from OpenCtrl")
			return
		}
		rows := []egressView{}
		for _, instance := range instances {
			if nowhere.IsEgressInstance(instance) {
				rows = append(rows, egressResponse(instance))
			}
		}
		c.JSON(200, gin.H{"success": true, "data": rows})
	})
	g.POST("", func(c *gin.Context) {
		req, ok := decode(c)
		if !ok {
			return
		}
		id, ok := resolve(c, req.EndpointID)
		if !ok {
			return
		}
		command, err := nowhere.BuildEgressURL(req.EgressConfig)
		if err != nil {
			fail(c, 400, err.Error())
			return
		}
		instance, err := nowhere.CreateInstance(id, command)
		if err != nil {
			fail(c, 502, "OpenCtrl could not create the Egress")
			return
		}
		if instance.ID == "" {
			fail(c, 502, "OpenCtrl returned no instance ID")
			return
		}
		if _, err = nowhere.RenameInstance(id, instance.ID, strings.TrimSpace(req.Name)); err == nil {
			_, err = nowhere.SetRestartInstance(id, instance.ID, req.Restart)
		}
		if err != nil {
			_ = nowhere.DeleteInstance(id, instance.ID)
			fail(c, 502, "Could not apply Egress metadata; the new instance was removed")
			return
		}
		instance.URL = command
		instance.Alias = &req.Name
		instance.Restart = &req.Restart
		c.JSON(201, gin.H{"success": true, "data": egressResponse(instance)})
	})
	g.PUT("/:id", func(c *gin.Context) {
		req, ok := decode(c)
		if !ok {
			return
		}
		id, ok := resolve(c, req.EndpointID)
		if !ok {
			return
		}
		old, ok := get(c, id)
		if !ok {
			return
		}
		command, err := nowhere.BuildEgressURL(req.EgressConfig)
		if err != nil {
			fail(c, 400, err.Error())
			return
		}
		instance := *old
		configChanged := !nowhere.SameEgressConfig(old.URL, command)
		if configChanged {
			instance, err = nowhere.UpdateInstance(id, old.ID, command)
		}
		if err == nil {
			_, err = nowhere.RenameInstance(id, old.ID, strings.TrimSpace(req.Name))
		}
		if err == nil {
			_, err = nowhere.SetRestartInstance(id, old.ID, req.Restart)
		}
		if err == nil && configChanged && old.Status == "stopped" {
			_, err = nowhere.ControlInstance(id, old.ID, "stop")
			if err == nil {
				_, err = waitEgressStatus(id, old.ID, "stopped")
			}
		}
		if err != nil {
			var rollback error
			current, readErr := nowhere.GetInstance(id, old.ID)
			if readErr != nil || !nowhere.SameEgressConfig(current.URL, old.URL) {
				_, rollback = nowhere.UpdateInstance(id, old.ID, old.URL)
			}
			if old.Alias != nil {
				_, e := nowhere.RenameInstance(id, old.ID, *old.Alias)
				rollback = errors.Join(rollback, e)
			}
			if old.Restart != nil {
				_, e := nowhere.SetRestartInstance(id, old.ID, *old.Restart)
				rollback = errors.Join(rollback, e)
			}
			if old.Status == "stopped" {
				_, e := nowhere.ControlInstance(id, old.ID, "stop")
				rollback = errors.Join(rollback, e)
				_, e = waitEgressStatus(id, old.ID, "stopped")
				rollback = errors.Join(rollback, e)
			}
			if rollback != nil {
				fail(c, 502, "Update failed and recovery was incomplete; inspect this Egress on its server")
			} else {
				fail(c, 502, "Egress update failed; the original configuration was restored")
			}
			return
		}
		if current, e := nowhere.GetInstance(id, old.ID); e == nil {
			instance = *current
		}
		instance.ID = old.ID
		instance.URL = command
		instance.Alias = &req.Name
		instance.Restart = &req.Restart
		c.JSON(200, gin.H{"success": true, "data": egressResponse(instance)})
	})
	g.POST("/:id/action", func(c *gin.Context) {
		id, ok := queryEndpoint(c)
		if !ok {
			return
		}
		instance, ok := get(c, id)
		if !ok {
			return
		}
		var body struct {
			Action string `json:"action"`
		}
		if c.ShouldBindJSON(&body) != nil || (body.Action != "start" && body.Action != "stop" && body.Action != "restart") {
			fail(c, 400, "Supported actions: start, stop, restart")
			return
		}
		if _, err := nowhere.ControlInstance(id, instance.ID, body.Action); err != nil {
			fail(c, 502, "Egress action failed")
			return
		}
		wanted := "running"
		if body.Action == "stop" {
			wanted = "stopped"
		}
		if _, err := waitEgressStatus(id, instance.ID, wanted); err != nil {
			fail(c, 502, "Egress action was submitted but process status was not confirmed; refresh before retrying")
			return
		}
		c.JSON(200, gin.H{"success": true})
	})
	g.DELETE("/:id", func(c *gin.Context) {
		id, ok := queryEndpoint(c)
		if !ok {
			return
		}
		instance, ok := get(c, id)
		if !ok {
			return
		}
		if nowhere.DeleteInstance(id, instance.ID) != nil {
			fail(c, 502, "Could not delete the Egress")
			return
		}
		c.JSON(200, gin.H{"success": true})
	})
}
