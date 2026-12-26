package endpoint

import (
	"NowhereDash/internal/agent"
	"NowhereDash/internal/endpointtraffic"
	"NowhereDash/internal/models"
)

// 使用统一模型定义
type Endpoint = models.Endpoint
type EndpointStatus = models.EndpointStatus

// 状态常量 - 保持向后兼容
const (
	StatusOnline     = models.EndpointStatusOnline
	StatusOffline    = models.EndpointStatusOffline
	StatusFail       = models.EndpointStatusFail
	StatusDisconnect = models.EndpointStatusDisconnect
)

// EndpointWithStats 带统计信息的端点
type EndpointWithStats struct {
	models.Endpoint
}

// CreateEndpointRequest 创建端点请求
type CreateEndpointRequest struct {
	ConnectionMode string                  `json:"connectionMode,omitempty"`
	Certificate    agent.CertificateConfig `json:"certificate,omitempty"`
	AgentID        string                  `json:"-"`
	AgentTokenHash string                  `json:"-"`
	Billing        *endpointtraffic.Plan   `json:"billing,omitempty"`
	Name           string                  `json:"name" validate:"required,max=50"`
	URL            string                  `json:"url" validate:"required,url"`
	APIPath        string                  `json:"apiPath" validate:"required"`
	APIKey         string                  `json:"apiKey" validate:"required,max=200"`
	PublicHost     string                  `json:"publicHost,omitempty"`
	Hostname       string                  `json:"hostname,omitempty"` // 连接IP，留空则自动从URL解析
	Color          string                  `json:"color,omitempty"`
}

// UpdateEndpointRequest 更新端点请求
type UpdateEndpointRequest struct {
	Billing    *endpointtraffic.Plan `json:"billing,omitempty"`
	ID         int64                 `json:"id" validate:"required"`
	Action     string                `json:"action" validate:"required,oneof=update rename updateConfig updateApiKey"`
	Name       string                `json:"name,omitempty" validate:"omitempty,max=50"`
	URL        string                `json:"url,omitempty" validate:"omitempty,url"`
	APIPath    string                `json:"apiPath,omitempty"`
	APIKey     string                `json:"apiKey,omitempty" validate:"omitempty,max=200"`
	PublicHost string                `json:"publicHost,omitempty"`
	Hostname   string                `json:"hostname,omitempty"` // 连接IP，留空则自动从URL解析
}

// EndpointResponse API 响应
type EndpointResponse struct {
	Success  bool        `json:"success"`
	Message  string      `json:"message,omitempty"`
	Error    string      `json:"error,omitempty"`
	Endpoint interface{} `json:"endpoint,omitempty"`
}

// NowhereInfo Nowhere实例的系统信息
type NowhereInfo struct {
	OS     string `json:"os"`
	Arch   string `json:"arch"`
	Name   string `json:"name"`
	Log    string `json:"log"`
	TLS    string `json:"tls"`
	Crt    string `json:"crt"`
	Key    string `json:"key"`
	Uptime *int64 `json:"uptime,omitempty"` // 使用指针类型，支持低版本兼容
}
