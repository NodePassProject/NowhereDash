package sse

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"NowhereDash/internal/endpoint"
	"NowhereDash/internal/models"
	"NowhereDash/internal/nowhere"
	tunnels "NowhereDash/internal/tunnel"

	"golang.org/x/net/proxy"
)

type controllerOutput struct {
	mu     sync.Mutex
	buffer bytes.Buffer
	key    chan string
	once   sync.Once
}

var controllerKeyPattern = regexp.MustCompile(`API key created: ([A-Za-z0-9_-]+)`)

func (output *controllerOutput) Write(data []byte) (int, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	n, err := output.buffer.Write(data)
	if match := controllerKeyPattern.FindStringSubmatch(output.buffer.String()); len(match) == 2 {
		output.once.Do(func() { output.key <- match[1] })
	}
	return n, err
}

func controllerFreePort(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_, port, _ := net.SplitHostPort(listener.Addr().String())
	_ = listener.Close()
	return port
}

func awaitControllerState(t *testing.T, check func() bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if check() {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatal("timed out waiting for OpenCtrl/SSE reconciliation")
}

// Both executables are copied or run from temporary paths; no saved dashboard
// database, controller configuration or existing node is used.
func TestOpenCtrlV2FormAndSSEIntegration(t *testing.T) {
	controllerBinary, runtimeBinary := os.Getenv("OPENCTRL_TEST_BINARY"), os.Getenv("NOWHERE_V2_TEST_BINARY")
	if controllerBinary == "" || runtimeBinary == "" || testing.Short() {
		t.Skip("set OPENCTRL_TEST_BINARY and NOWHERE_V2_TEST_BINARY for live API/SSE verification")
	}
	directory := t.TempDir()
	binary, err := os.ReadFile(controllerBinary)
	if err != nil {
		t.Fatal(err)
	}
	localBinary := filepath.Join(directory, "openctrl")
	if err := os.WriteFile(localBinary, binary, 0700); err != nil {
		t.Fatal(err)
	}
	port := controllerFreePort(t)
	output := &controllerOutput{key: make(chan string, 1)}
	process := exec.Command(localBinary, "master://127.0.0.1:"+port+"?bin="+runtimeBinary+"&tls=0")
	process.Dir, process.Stdout, process.Stderr = directory, output, output
	if err := process.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { _ = process.Wait(); close(done) }()
	t.Cleanup(func() {
		_ = process.Process.Signal(os.Interrupt)
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			_ = process.Process.Kill()
			<-done
		}
	})
	var apiKey string
	select {
	case apiKey = <-output.key:
	case <-done:
		t.Fatal("OpenCtrl exited before creating the test API key")
	case <-time.After(10 * time.Second):
		t.Fatal("OpenCtrl did not create the test API key")
	}
	database := openSSETestDB(t)
	if err := database.AutoMigrate(&models.EndpointTrafficCursor{}, &models.PortalSubscription{}, &models.PortalSubscriptionTunnel{}, &models.PortalSubscriptionExternalNode{}); err != nil {
		t.Fatal(err)
	}
	sqlDB, err := database.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	node := models.Endpoint{Name: "live-v2-test", URL: "http://127.0.0.1:" + port, APIPath: "/api/v2", APIKey: apiKey}
	if err := database.Create(&node).Error; err != nil {
		t.Fatal(err)
	}
	cacheKey := strconv.FormatInt(node.ID, 10)
	nowhere.GetCache().Set(cacheKey, node.URL+node.APIPath, apiKey)
	t.Cleanup(func() { nowhere.GetCache().Delete(cacheKey) })
	awaitControllerState(t, func() bool { _, err := nowhere.GetInstances(node.ID); return err == nil })
	service := testSSEService(database)
	service.endpointService = endpoint.NewService(database)
	service.disableLogStore = true
	manager := NewManager(sqlDB, service, false)
	service.SetManager(manager)
	t.Cleanup(manager.Close)
	if err := manager.ConnectEndpoint(node.ID, node.URL, node.APIPath, apiKey); err != nil {
		t.Fatal(err)
	}

	tcp, udp, morph := controllerFreePort(t), controllerFreePort(t), "1"
	req := tunnels.PortalRequest{
		EndpointID: node.ID, Name: "form-created-v2", ListenHost: "127.0.0.1", SharedKey: "test@key+value",
		TCPPort: &tcp, UDPPort: &udp, TCPFamily: "4", UDPFamily: "4", Morph: &morph,
		Next: "up%40key@127.0.0.1/udp4:3017", Mux: "1", LogLevel: models.LogLevelInfo,
	}
	tunnelService := tunnels.NewService(database)
	created, err := tunnelService.CreatePortal(req)
	if err != nil {
		t.Fatal(err)
	}
	if created.InstanceID == nil {
		t.Fatal("created Portal has no instance ID")
	}
	t.Cleanup(func() { _ = nowhere.DeleteInstance(node.ID, *created.InstanceID) })
	var stored models.Tunnel
	t.Cleanup(func() {
		if t.Failed() {
			remote, _ := nowhere.GetInstance(node.ID, *created.InstanceID)
			diagnostic, _ := json.Marshal(map[string]interface{}{"stored": stored, "remote": remote})
			t.Logf("live reconciliation state: %s", diagnostic)
		}
	})
	awaitControllerState(t, func() bool {
		stored = models.Tunnel{}
		return database.First(&stored, created.ID).Error == nil && stored.Name == req.Name &&
			stored.Status == models.TunnelStatusRunning && stored.LastEventTime.Valid && strings.Contains(stored.CommandLine, "next=up%40key@127.0.0.1/udp4:3017")
	})
	if stored.SharedKey == nil || *stored.SharedKey != req.SharedKey || stored.Next == nil || *stored.Next != req.Next || stored.Up == nil || *stored.Up != "udp" || stored.Mux == nil || *stored.Mux != "0" {
		t.Fatalf("live SSE lost form values: %+v", stored)
	}
	disabled, morphOff := "", "0"
	req.TCPPort, req.Morph, req.Next = &disabled, &morphOff, "none"
	req.Socks = "user:p%40ss@127.0.0.1:1080"
	updated, err := tunnelService.UpdatePortal(created.ID, req)
	if err != nil {
		t.Fatal(err)
	}
	awaitControllerState(t, func() bool {
		stored = models.Tunnel{}
		return database.First(&stored, updated.ID).Error == nil && stored.Status == models.TunnelStatusRunning &&
			strings.Contains(stored.CommandLine, "morph=0") && strings.Contains(stored.CommandLine, "socks=user:p%40ss@127.0.0.1:1080") &&
			stored.LastEventTime.Time.After(updated.LastEventTime.Time)
	})
	if stored.TCPPort == nil || *stored.TCPPort != "" || stored.UDPPort == nil || *stored.UDPPort != udp || stored.Morph == nil || *stored.Morph != "0" || stored.Next == nil || *stored.Next != "none" || stored.Socks == nil || *stored.Socks != req.Socks {
		t.Fatalf("live SSE reverted disabled form fields: %+v", stored)
	}
	if _, err := nowhere.RenameInstance(node.ID, *created.InstanceID, "sse-updated-name"); err != nil {
		t.Fatal(err)
	}
	awaitControllerState(t, func() bool {
		return database.First(&stored, updated.ID).Error == nil && stored.Name == "sse-updated-name"
	})

	info, err := nowhere.GetInfo(node.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !nowhere.VersionAtLeast(info.Ver, "2.1.0") {
		return // Older controllers collect metrics from EVENT logs.
	}
	t.Run("ipc_metrics_with_log_none", func(t *testing.T) {
		req.TCPPort, req.UDPPort, req.Morph = &tcp, &disabled, &morph
		req.Socks, req.LogLevel = "none", models.LogLevelNone
		updated, err := tunnelService.UpdatePortal(created.ID, req)
		if err != nil {
			t.Fatal(err)
		}
		listener := "127.0.0.1:" + controllerFreePort(t)
		vectorURL, err := nowhere.BuildVectorURL(*updated, "", listener)
		if err != nil {
			t.Fatal(err)
		}
		vector := exec.Command(runtimeBinary, vectorURL)
		vector.Dir = t.TempDir()
		if err := vector.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = vector.Process.Kill(); _ = vector.Wait() })
		awaitControllerState(t, func() bool {
			conn, err := net.DialTimeout("tcp", listener, 100*time.Millisecond)
			if err != nil {
				return false
			}
			_ = conn.Close()
			return true
		})
		content := strings.Repeat("ipc-telemetry-without-event-logs\n", 2048)
		target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			data, err := io.ReadAll(r.Body)
			if err != nil || string(data) != content {
				t.Errorf("relay request corrupted: length=%d err=%v", len(data), err)
			}
			_, _ = io.WriteString(w, content)
		}))
		defer target.Close()
		dialer, err := proxy.SOCKS5("tcp", listener, nil, &net.Dialer{Timeout: 5 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		transport := &http.Transport{Dial: dialer.Dial, DisableKeepAlives: true}
		defer transport.CloseIdleConnections()
		client := &http.Client{Transport: transport, Timeout: 10 * time.Second}
		transfer := func() {
			t.Helper()
			// Controller restart is asynchronous; wait for the replacement
			// listener and Vector's transport reconnection without reading logs.
			awaitControllerState(t, func() bool {
				response, err := client.Post(target.URL, "text/plain", strings.NewReader(content))
				if err != nil {
					return false
				}
				body, err := io.ReadAll(response.Body)
				_ = response.Body.Close()
				if err != nil || string(body) != content {
					t.Fatalf("relay response corrupted: length=%d err=%v", len(body), err)
				}
				return true
			})
		}
		awaitTraffic := func(minimum int64) {
			t.Helper()
			awaitControllerState(t, func() bool {
				stored = models.Tunnel{}
				return database.First(&stored, updated.ID).Error == nil &&
					stored.TCPRx >= minimum && stored.TCPTx >= minimum && stored.LogLevel == models.LogLevelNone
			})
		}
		transfer()
		awaitTraffic(int64(len(content)))
		beforeRestart := stored.TCPRx + stored.TCPTx
		if err := tunnelService.ControlTunnel(tunnels.TunnelActionRequest{InstanceID: *updated.InstanceID, Action: "restart"}); err != nil {
			t.Fatal(err)
		}
		awaitControllerState(t, func() bool {
			instance, err := nowhere.GetInstance(node.ID, *updated.InstanceID)
			return err == nil && instance.Status == "running" && instance.TCPRx+instance.TCPTx >= beforeRestart
		})
		transfer()
		awaitTraffic(int64(2 * len(content)))
		beforeReset := stored.TCPRx + stored.TCPTx
		if err := tunnelService.ResetTunnelTrafficByInstanceID(*updated.InstanceID); err != nil {
			t.Fatal(err)
		}
		awaitControllerState(t, func() bool {
			stored = models.Tunnel{}
			return database.First(&stored, updated.ID).Error == nil && stored.TCPRx == 0 && stored.TCPTx == 0
		})
		transfer()
		awaitTraffic(int64(len(content)))
		var billed models.Endpoint
		awaitControllerState(t, func() bool {
			return database.First(&billed, node.ID).Error == nil && billed.TrafficTotal >= beforeReset+stored.TCPRx+stored.TCPTx
		})
	})
	t.Run("installer_migrates_legacy_log_urls", func(t *testing.T) {
		if _, err := exec.LookPath("bash"); err != nil {
			t.Skip("Bash installer integration requires bash and jq")
		}
		if _, err := exec.LookPath("jq"); err != nil {
			t.Skip("Bash installer integration requires jq")
		}
		legacyURL := "portal://legacy%40key@127.0.0.1/tcp4:" + controllerFreePort(t) + "?log=%65vent&next=up%40key@127.0.0.1/udp4:3017"
		legacy, err := nowhere.CreateInstance(node.ID, legacyURL)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = nowhere.DeleteInstance(node.ID, legacy.ID) })
		awaitControllerState(t, func() bool {
			remote, err := nowhere.GetInstance(node.ID, legacy.ID)
			return err == nil && remote.Status == "error"
		})
		if _, err := nowhere.RenameInstance(node.ID, legacy.ID, "preserve-during-upgrade"); err != nil {
			t.Fatal(err)
		}
		installer, err := filepath.Abs("../../scripts/install.sh")
		if err != nil {
			t.Fatal(err)
		}
		migration := exec.Command("bash", "-c", `source "$TEST_INSTALLER"
NODE_PORT="$TEST_PORT"
NODE_LISTEN_HOST=127.0.0.1
NODE_TLS=0
NODE_STATE_DIR="$TEST_STATE_DIR"
NODE_API_KEY_FILE="$TEST_STATE_DIR/unused-key-cache"
make_work_dir
[[ "$(extract_node_api_key)" == "$TEST_API_KEY" ]]
migrate_node_log_levels "$TEST_API_KEY"`)
		migration.Dir = t.TempDir()
		migration.Env = append(os.Environ(), "DEBUG=0", "TEST_INSTALLER="+installer, "TEST_PORT="+port, "TEST_API_KEY="+apiKey, "TEST_STATE_DIR="+filepath.Join(directory, "gob"))
		if output, err := migration.CombinedOutput(); err != nil {
			t.Fatalf("installer migration failed: %v\n%s", err, output)
		}
		awaitControllerState(t, func() bool {
			remote, err := nowhere.GetInstance(node.ID, legacy.ID)
			return err == nil && remote.Status == "running" && remote.URL == strings.Replace(legacyURL, "log=%65vent", "log=info", 1) &&
				remote.Alias != nil && *remote.Alias == "preserve-during-upgrade"
		})
	})
}
