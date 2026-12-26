package agent

import (
	"io"
	"net"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// StreamConn carries an ordinary HTTP connection, including streaming SSE, over
// one authenticated WebSocket. Each stream has its own flow control and lifetime.
type StreamConn struct {
	*websocket.Conn
	reader  io.Reader
	writeMu sync.Mutex
}

func (c *StreamConn) Read(p []byte) (int, error) {
	for {
		if c.reader == nil {
			kind, r, err := c.NextReader()
			if err != nil {
				return 0, err
			}
			if kind != websocket.BinaryMessage {
				continue
			}
			c.reader = r
		}
		n, err := c.reader.Read(p)
		if err == io.EOF {
			c.reader = nil
			if n > 0 {
				return n, nil
			}
			continue
		}
		return n, err
	}
}

func (c *StreamConn) Write(p []byte) (int, error) {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	if err := c.WriteMessage(websocket.BinaryMessage, p); err != nil {
		return 0, err
	}
	return len(p), nil
}
func (c *StreamConn) LocalAddr() net.Addr  { return c.UnderlyingConn().LocalAddr() }
func (c *StreamConn) RemoteAddr() net.Addr { return c.UnderlyingConn().RemoteAddr() }
func (c *StreamConn) SetDeadline(t time.Time) error {
	if err := c.SetReadDeadline(t); err != nil {
		return err
	}
	return c.SetWriteDeadline(t)
}
