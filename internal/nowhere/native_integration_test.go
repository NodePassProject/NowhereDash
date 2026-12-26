package nowhere

import (
	"bytes"
	"encoding/binary"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"NowhereDash/internal/models"

	"golang.org/x/net/proxy"
)

type nativeOutput struct {
	mu     sync.Mutex
	buffer bytes.Buffer
	ready  chan struct{}
	once   sync.Once
}

func (output *nativeOutput) Write(data []byte) (int, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	n, err := output.buffer.Write(data)
	value := output.buffer.String()
	if strings.Contains(value, "portal starting:") || strings.Contains(value, "vector starting:") || strings.Contains(value, "egress starting:") || strings.Contains(value, "STATE=READY") ||
		strings.Contains(value, "portal::run: listening on") ||
		strings.Contains(value, "vector::Vector::run: starting:") {
		output.once.Do(func() { close(output.ready) })
	}
	return n, err
}

func (output *nativeOutput) String() string {
	output.mu.Lock()
	defer output.mu.Unlock()
	return output.buffer.String()
}

func startNative(t *testing.T, binary, rawURL string) *nativeOutput {
	t.Helper()
	output := &nativeOutput{ready: make(chan struct{})}
	command := exec.Command(binary, rawURL)
	command.Dir = t.TempDir()
	command.Stdout, command.Stderr = output, output
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { _ = command.Wait(); close(done) }()
	t.Cleanup(func() {
		_ = command.Process.Kill()
		<-done
	})
	select {
	case <-output.ready:
	case <-done:
		t.Fatalf("native startup failed: %s", output.String())
	case <-time.After(10 * time.Second):
		t.Fatalf("native startup timed out: %s", output.String())
	}
	return output
}

func nativePin(t *testing.T, output *nativeOutput) string {
	t.Helper()
	pattern := regexp.MustCompile(`tls certificate fingerprint: ([0-9a-f]{64})`)
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); {
		if match := pattern.FindStringSubmatch(output.String()); len(match) == 2 {
			return "&pin=" + match[1]
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("missing certificate fingerprint: %s", output.String())
	return ""
}

func nativeFreePort(t *testing.T, network string) string {
	t.Helper()
	var address net.Addr
	if network == "udp" {
		listener, err := net.ListenPacket("udp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		address = listener.LocalAddr()
		_ = listener.Close()
	} else {
		listener, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		address = listener.Addr()
		_ = listener.Close()
	}
	_, port, _ := net.SplitHostPort(address.String())
	return port
}

func nativePortal(t *testing.T, carrier string) models.Tunnel {
	t.Helper()
	tcp, udp := "", ""
	if carrier != "udp" {
		tcp = nativeFreePort(t, "tcp")
	}
	if carrier != "tcp" {
		udp = nativeFreePort(t, "udp")
	}
	return models.Tunnel{
		Type: models.TunnelTypePortal, ListenHost: "127.0.0.1", TCPPort: &tcp, UDPPort: &udp,
		TCPFamily: "4", UDPFamily: "4", SharedKey: stringPtr(testSharedKey), Morph: stringPtr("1"), LogLevel: models.LogLevelInfo,
	}
}

// Opt in with the pinned official v3 binary to verify URL builders against
// real TLS, QUIC, Morph, nested credentials and SOCKS authentication.
func TestNativeV3URLIntegration(t *testing.T) {
	binary := os.Getenv("NOWHERE_TEST_BINARY")
	if binary == "" || testing.Short() {
		t.Skip("set NOWHERE_TEST_BINARY to a Nowhere 3.x binary")
	}
	for _, mode := range []string{"tcp", "udp", "socks", "egress-tcp", "egress-udp"} {
		for _, profile := range []struct{ grade, cipher string }{{"core", "aes"}, {"full", "aes"}, {"core", "chacha"}, {"full", "chacha"}} {
			t.Run(mode+"/"+profile.grade+"/"+profile.cipher, func(t *testing.T) {
				target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					_, _ = io.WriteString(w, "native-v3-ok")
				}))
				defer target.Close()
				portal := nativePortal(t, strings.TrimPrefix(mode, "egress-"))
				portal.Grade, portal.Cipher = stringPtr(profile.grade), stringPtr(profile.cipher)
				if strings.HasPrefix(mode, "egress-") {
					portal.Out = stringPtr("egress")
				}
				if mode == "socks" {
					origin := nativePortal(t, "udp")
					originOutput := startNative(t, binary, BuildTunnelURLs(origin))
					egress := "user%2Bname:p%40ss%3Aword@127.0.0.1:" + nativeFreePort(t, "tcp")
					vector, err := BuildVectorURL(origin, "", egress)
					if err != nil {
						t.Fatal(err)
					}
					startNative(t, binary, vector+nativePin(t, originOutput))
					portal.Out = &egress
				}
				command := BuildTunnelURLs(portal)
				if _, err := ParsePortalURL(command); err != nil {
					t.Fatal(err)
				}
				portalOutput := startNative(t, binary, command)
				if strings.HasPrefix(mode, "egress-") {
					startNative(t, binary, "egress://"+testSharedKey+"@"+EndpointFromTunnel(portal).Canonical()+"?morph=1&grade="+profile.grade+"&cipher="+profile.cipher+nativePin(t, portalOutput))
				}
				listener := "127.0.0.1:" + nativeFreePort(t, "tcp")
				vector, err := BuildVectorURL(portal, "", "user%2Bname:p%40ss%3Aword@"+listener)
				if err != nil {
					t.Fatal(err)
				}
				startNative(t, binary, vector+nativePin(t, portalOutput))
				dialer, err := proxy.SOCKS5("tcp", listener, &proxy.Auth{User: "user+name", Password: "p@ss:word"}, &net.Dialer{Timeout: 5 * time.Second})
				if err != nil {
					t.Fatal(err)
				}
				transport := &http.Transport{Dial: dialer.Dial}
				defer transport.CloseIdleConnections()
				client := &http.Client{Transport: transport, Timeout: 10 * time.Second}
				response, err := client.Get(target.URL)
				if err != nil {
					t.Fatal(err)
				}
				defer response.Body.Close()
				body, err := io.ReadAll(response.Body)
				if err != nil || string(body) != "native-v3-ok" {
					t.Fatalf("native relay response = %q, %v", body, err)
				}
				nativeUDPMultipleDestinations(t, listener)
			})
		}
	}
}

func nativeUDPMultipleDestinations(t *testing.T, listener string) {
	t.Helper()
	control, err := net.DialTimeout("tcp", listener, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer control.Close()
	_ = control.SetDeadline(time.Now().Add(10 * time.Second))
	write := func(data []byte) {
		t.Helper()
		if _, err := control.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	read := func(size int) []byte {
		t.Helper()
		data := make([]byte, size)
		if _, err := io.ReadFull(control, data); err != nil {
			t.Fatal(err)
		}
		return data
	}
	write([]byte{5, 1, 2})
	if !bytes.Equal(read(2), []byte{5, 2}) {
		t.Fatal("SOCKS method rejected")
	}
	user, password := "user+name", "p@ss:word"
	write(append(append(append([]byte{1, byte(len(user))}, []byte(user)...), byte(len(password))), []byte(password)...))
	if !bytes.Equal(read(2), []byte{1, 0}) {
		t.Fatal("SOCKS authentication failed")
	}
	write([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0})
	response := read(10)
	if response[1] != 0 || response[3] != 1 {
		t.Fatalf("UDP ASSOCIATE rejected: %v", response)
	}
	client, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.IP(response[4:8]), Port: int(binary.BigEndian.Uint16(response[8:10]))})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	_ = client.SetDeadline(time.Now().Add(10 * time.Second))
	for i := 0; i < 2; i++ {
		target, err := net.ListenPacket("udp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer target.Close()
		go func() {
			buffer := make([]byte, 2048)
			_ = target.SetReadDeadline(time.Now().Add(10 * time.Second))
			n, peer, err := target.ReadFrom(buffer)
			if err == nil {
				_, _ = target.WriteTo(buffer[:n], peer)
			}
		}()
		payload := []byte{byte('a' + i), 42, 7}
		packet := []byte{0, 0, 0, 1, 127, 0, 0, 1, 0, 0}
		binary.BigEndian.PutUint16(packet[8:10], uint16(target.LocalAddr().(*net.UDPAddr).Port))
		packet = append(packet, payload...)
		if _, err := client.Write(packet); err != nil {
			t.Fatal(err)
		}
		buffer := make([]byte, 2048)
		n, err := client.Read(buffer)
		if err != nil || !bytes.Equal(buffer[:n], packet) {
			t.Fatalf("UDP destination %d response = %v, %v", i, buffer[:n], err)
		}
	}
}
