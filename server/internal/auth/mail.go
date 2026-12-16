package auth

import (
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"net/smtp"
	"strconv"
	"strings"
	"time"
)

// Message is a plain-text email.
type Message struct {
	To      string
	Subject string
	Body    string
}

// Mailer abstracts email delivery so tests can use an in-memory fake.
type Mailer interface {
	Send(msg Message) error
}

// SMTPConfig configures the net/smtp Mailer.
type SMTPConfig struct {
	Host     string
	Port     int
	Username string
	Password string
	From     string
	TLSMode  string // starttls | tls | none
}

// Configured reports whether email delivery is enabled (HOST and FROM required).
func (c SMTPConfig) Configured() bool {
	return strings.TrimSpace(c.Host) != "" && strings.TrimSpace(c.From) != ""
}

// SMTPMailer delivers mail via net/smtp.
type SMTPMailer struct {
	cfg SMTPConfig
}

// NewSMTPMailer builds a Mailer from config.
func NewSMTPMailer(cfg SMTPConfig) *SMTPMailer {
	if cfg.Port == 0 {
		cfg.Port = 587
	}
	if cfg.TLSMode == "" {
		cfg.TLSMode = "starttls"
	}
	return &SMTPMailer{cfg: cfg}
}

func (m *SMTPMailer) message(msg Message) []byte {
	var b strings.Builder
	from := m.cfg.From
	b.WriteString("From: " + from + "\r\n")
	b.WriteString("To: " + msg.To + "\r\n")
	b.WriteString("Subject: " + msg.Subject + "\r\n")
	b.WriteString("MIME-Version: 1.0\r\n")
	b.WriteString("Content-Type: text/plain; charset=\"UTF-8\"\r\n")
	b.WriteString("Date: " + time.Now().Format(time.RFC1123Z) + "\r\n")
	b.WriteString("\r\n")
	b.WriteString(msg.Body)
	b.WriteString("\r\n")
	return []byte(b.String())
}

func (m *SMTPMailer) envelopeFrom() string {
	// Extract bare address from "Name <addr>" if present.
	if i := strings.LastIndex(m.cfg.From, "<"); i >= 0 {
		if j := strings.Index(m.cfg.From[i:], ">"); j > 0 {
			return m.cfg.From[i+1 : i+j]
		}
	}
	return strings.TrimSpace(m.cfg.From)
}

// Send delivers msg according to the configured TLS mode.
func (m *SMTPMailer) Send(msg Message) error {
	if !m.cfg.Configured() {
		return errors.New("SMTP 未配置")
	}
	addr := net.JoinHostPort(m.cfg.Host, strconv.Itoa(m.cfg.Port))
	body := m.message(msg)
	from := m.envelopeFrom()

	switch strings.ToLower(m.cfg.TLSMode) {
	case "tls":
		return m.sendImplicitTLS(addr, from, msg.To, body)
	default:
		return m.sendPlainOrStartTLS(addr, from, msg.To, body)
	}
}

func (m *SMTPMailer) sendPlainOrStartTLS(addr, from, to string, body []byte) error {
	c, err := smtp.Dial(addr)
	if err != nil {
		return err
	}
	defer c.Close()
	if strings.ToLower(m.cfg.TLSMode) != "none" {
		if ok, _ := c.Extension("STARTTLS"); ok {
			if err := c.StartTLS(&tls.Config{ServerName: m.cfg.Host}); err != nil {
				return err
			}
		}
	}
	if err := m.authAndSend(c, from, to, body); err != nil {
		return err
	}
	return c.Quit()
}

func (m *SMTPMailer) sendImplicitTLS(addr, from, to string, body []byte) error {
	conn, err := tls.Dial("tcp", addr, &tls.Config{ServerName: m.cfg.Host})
	if err != nil {
		return err
	}
	c, err := smtp.NewClient(conn, m.cfg.Host)
	if err != nil {
		conn.Close()
		return err
	}
	defer c.Close()
	if err := m.authAndSend(c, from, to, body); err != nil {
		return err
	}
	return c.Quit()
}

func (m *SMTPMailer) authAndSend(c *smtp.Client, from, to string, body []byte) error {
	if m.cfg.Username != "" {
		auth := smtp.PlainAuth("", m.cfg.Username, m.cfg.Password, m.cfg.Host)
		if err := c.Auth(auth); err != nil {
			return err
		}
	}
	if err := c.Mail(from); err != nil {
		return err
	}
	if err := c.Rcpt(to); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(body); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	return nil
}

// ResetMessage builds the plain-text password-reset email body.
func ResetMessage(baseURL, token string) Message {
	link := strings.TrimRight(baseURL, "/") + "/reset-password?token=" + urlQueryEscape(token)
	body := fmt.Sprintf(
		"你好，\n\n我们收到了重置 TurtleDraw 密码的请求。\n请点击下面的链接设置新密码（30 分钟内有效，仅可使用一次）：\n\n%s\n\n如果这不是你本人的操作，请忽略此邮件，你的密码不会改变。\n\n— TurtleDraw",
		link,
	)
	return Message{Subject: "重置你的 TurtleDraw 密码", Body: body}
}

func urlQueryEscape(s string) string {
	// Simple RFC 3986 percent-encoding for the token (base64url already safe).
	var b strings.Builder
	for _, r := range []byte(s) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') ||
			r == '-' || r == '_' || r == '.' || r == '~' {
			b.WriteByte(r)
		} else {
			b.WriteString(fmt.Sprintf("%%%02X", r))
		}
	}
	return b.String()
}
