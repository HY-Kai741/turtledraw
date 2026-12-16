package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/term"

	"turtledraw/internal/auth"
	"turtledraw/internal/game"
	"turtledraw/internal/httpapi"
	"turtledraw/internal/store"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	if v := os.Getenv(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

func envBool(key string, def bool) bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(key))) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	}
	return def
}

// appConfig captures runtime configuration assembled from the environment.
type appConfig struct {
	addr                string
	dataDir             string
	webDir              string
	tickMs              int
	allowRegistration   bool
	cookieSecure        string
	trustProxy          bool
	publicBaseURL       string
	sessionTTLDays      int
	appKey              string
	smtp                auth.SMTPConfig
	logger              *slog.Logger
}

func loadConfig() appConfig {
	return appConfig{
		addr:              env("ADDR", ":8080"),
		dataDir:           env("DATA_DIR", "./data"),
		webDir:            env("WEB_DIR", "../web/dist"),
		tickMs:            envInt("GAME_TICK_MS", 250),
		allowRegistration: envBool("ALLOW_REGISTRATION", true),
		cookieSecure:      strings.ToLower(env("COOKIE_SECURE", "auto")),
		trustProxy:        envBool("TRUST_PROXY", false),
		publicBaseURL:     env("PUBLIC_BASE_URL", "http://localhost:8080"),
		sessionTTLDays:    envInt("SESSION_TTL_DAYS", 30),
		appKey:            os.Getenv("APP_KEY"),
		smtp: auth.SMTPConfig{
			Host:     os.Getenv("SMTP_HOST"),
			Port:     envInt("SMTP_PORT", 587),
			Username: os.Getenv("SMTP_USERNAME"),
			Password: os.Getenv("SMTP_PASSWORD"),
			From:     os.Getenv("SMTP_FROM"),
			TLSMode:  env("SMTP_TLS", "starttls"),
		},
	}
}

func clampSessionTTLDays(d int) time.Duration {
	if d < 1 {
		d = 1
	}
	if d > 90 {
		d = 90
	}
	return time.Duration(d) * 24 * time.Hour
}

// buildService constructs the auth service, sharing the store/cipher.
func buildService(cfg appConfig, st *store.Store, logger *slog.Logger) (*auth.Service, error) {
	key, err := auth.LoadOrCreateAppKey(cfg.appKey, cfg.dataDir)
	if err != nil {
		return nil, err
	}
	cipher, err := auth.NewSecretCipher(key)
	if err != nil {
		return nil, err
	}
	var mailer auth.Mailer
	if cfg.smtp.Configured() {
		mailer = auth.NewSMTPMailer(cfg.smtp)
	}
	return auth.NewService(auth.Config{
		Store:               st,
		Argon2:              auth.DefaultArgon2Params,
		Limiter:             auth.NewLimiter(nil),
		Cipher:              cipher,
		Mailer:              mailer,
		PublicBaseURL:       cfg.publicBaseURL,
		RegistrationEnabled: cfg.allowRegistration,
		SessionTTL:          clampSessionTTLDays(cfg.sessionTTLDays),
		Logger:              logger,
	}), nil
}

func main() {
	if len(os.Args) > 1 {
		os.Exit(runCLI(os.Args[1:]))
	}

	cfg := loadConfig()
	cfg.logger = slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	logger := cfg.logger

	st, err := store.Open(cfg.dataDir)
	if err != nil {
		logger.Error("open store failed", "err", err)
		os.Exit(1)
	}
	defer st.Close()

	svc, err := buildService(cfg, st, logger)
	if err != nil {
		logger.Error("init auth failed", "err", err)
		os.Exit(1)
	}

	mgr := game.New(game.Options{Tick: time.Duration(cfg.tickMs) * time.Millisecond}, st, logger)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go mgr.Start(ctx)

	srv := httpapi.New(mgr, st, cfg.webDir, logger, svc, httpapi.Config{
		CookieSecure:  cfg.cookieSecure,
		TrustProxy:    cfg.trustProxy,
		PublicBaseURL: cfg.publicBaseURL,
		SessionTTL:    clampSessionTTLDays(cfg.sessionTTLDays),
	})
	httpServer := &http.Server{
		Addr:              cfg.addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		logger.Info("server listening",
			"addr", cfg.addr, "dataDir", cfg.dataDir, "webDir", cfg.webDir, "tickMs", cfg.tickMs,
			"registrationEnabled", cfg.allowRegistration, "smtpEnabled", svc.SMTPEnabled(),
			"cookieSecure", cfg.cookieSecure, "trustProxy", cfg.trustProxy,
			"publicBaseURL", cfg.publicBaseURL, "sessionTTLDays", cfg.sessionTTLDays)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("listen failed", "err", err)
			os.Exit(1)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	<-sig
	logger.Info("shutting down")

	shutCtx, shutCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutCancel()
	_ = httpServer.Shutdown(shutCtx)
	cancel()
}

// runCLI handles `turtledraw reset-password <username> [--password-stdin]`.
func runCLI(args []string) int {
	switch args[0] {
	case "reset-password":
		return cliResetPassword(args[1:])
	case "-h", "--help", "help":
		printUsage()
		return 0
	default:
		fmt.Fprintf(os.Stderr, "未知命令: %s\n", args[0])
		printUsage()
		return 2
	}
}

func printUsage() {
	fmt.Println("用法:")
	fmt.Println("  turtledraw                     启动服务")
	fmt.Println("  turtledraw reset-password <username> [--password-stdin]")
}

func cliResetPassword(args []string) int {
	var username string
	passwordStdin := false
	for _, a := range args {
		switch a {
		case "--password-stdin":
			passwordStdin = true
		default:
			if strings.HasPrefix(a, "-") {
				fmt.Fprintf(os.Stderr, "未知参数: %s\n", a)
				return 2
			}
			if username == "" {
				username = a
			}
		}
	}
	if username == "" {
		fmt.Fprintln(os.Stderr, "缺少用户名")
		printUsage()
		return 2
	}

	cfg := loadConfig()
	logger := slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelError}))

	password, err := readNewPassword(passwordStdin)
	if err != nil {
		fmt.Fprintf(os.Stderr, "读取密码失败: %v\n", err)
		return 1
	}

	st, err := store.Open(cfg.dataDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "打开数据库失败: %v\n", err)
		return 1
	}
	defer st.Close()

	svc, err := buildService(cfg, st, logger)
	if err != nil {
		fmt.Fprintf(os.Stderr, "初始化失败: %v\n", err)
		return 1
	}
	if err := svc.CLIResetPassword(username, password); err != nil {
		if ae := auth.AsAPIError(err); ae != nil {
			fmt.Fprintf(os.Stderr, "重置失败: %s\n", ae.Message)
		} else {
			fmt.Fprintf(os.Stderr, "重置失败: %v\n", err)
		}
		return 1
	}
	fmt.Printf("已重置用户 %s 的密码，并撤销其全部会话。\n", username)
	return 0
}

// readNewPassword reads the new password, either from stdin (--password-stdin)
// or interactively (prompting twice). Interactive input is read without echo
// when stdin is a terminal; if stdin is piped it falls back to line reading.
// The value is never echoed into logs.
func readNewPassword(fromStdin bool) (string, error) {
	if fromStdin {
		data, err := io.ReadAll(os.Stdin)
		if err != nil {
			return "", err
		}
		pw := strings.TrimRight(string(data), "\r\n")
		if pw == "" {
			return "", fmt.Errorf("密码为空")
		}
		return pw, nil
	}
	fd := int(os.Stdin.Fd())
	if term.IsTerminal(fd) {
		return readPasswordNoEcho(fd)
	}
	return readPasswordLines()
}

// readPasswordNoEcho prompts twice and reads the password with terminal echo
// disabled.
func readPasswordNoEcho(fd int) (string, error) {
	fmt.Fprint(os.Stderr, "请输入新密码: ")
	first, err := term.ReadPassword(fd)
	fmt.Fprintln(os.Stderr)
	if err != nil {
		return "", err
	}
	fmt.Fprint(os.Stderr, "请再次输入新密码: ")
	second, err := term.ReadPassword(fd)
	fmt.Fprintln(os.Stderr)
	if err != nil {
		return "", err
	}
	if string(first) != string(second) {
		return "", fmt.Errorf("两次输入的密码不一致")
	}
	if len(first) == 0 {
		return "", fmt.Errorf("密码为空")
	}
	return string(first), nil
}

// readPasswordLines is the non-terminal fallback: it reads two lines from stdin.
func readPasswordLines() (string, error) {
	reader := bufio.NewReader(os.Stdin)
	fmt.Fprint(os.Stderr, "请输入新密码: ")
	first, err := reader.ReadString('\n')
	if err != nil {
		return "", err
	}
	fmt.Fprint(os.Stderr, "请再次输入新密码: ")
	second, err := reader.ReadString('\n')
	if err != nil {
		return "", err
	}
	pw := strings.TrimRight(first, "\r\n")
	if pw != strings.TrimRight(second, "\r\n") {
		return "", fmt.Errorf("两次输入的密码不一致")
	}
	if pw == "" {
		return "", fmt.Errorf("密码为空")
	}
	return pw, nil
}
