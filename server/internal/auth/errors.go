// Package auth implements the password, session, rate-limit, TOTP and mail
// primitives that back the TurtleDraw account system, plus a Service that
// orchestrates them against the SQLite store. See docs/auth-design.md.
package auth

import "fmt"

// APIError is a typed error carrying the HTTP status and protocol error code
// that the REST layer should emit. Message is always Chinese and user-readable.
type APIError struct {
	Status     int
	Code       string
	Message    string
	RetryAfter int // seconds; only meaningful for 429 responses
}

func (e *APIError) Error() string {
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

func newErr(status int, code, message string) *APIError {
	return &APIError{Status: status, Code: code, Message: message}
}

func newRateErr(retryAfter int) *APIError {
	secs := retryAfter
	if secs < 1 {
		secs = 1
	}
	return &APIError{Status: 429, Code: "RATE_LIMITED", Message: "操作过于频繁，请稍后再试", RetryAfter: secs}
}

// Common protocol errors (see docs/auth-design.md §8).
var (
	ErrInvalidInput          = newErr(400, "INVALID_INPUT", "输入格式不正确")
	ErrWeakPassword          = newErr(400, "WEAK_PASSWORD", "密码不符合安全要求")
	ErrUsernameTaken         = newErr(409, "USERNAME_TAKEN", "用户名已被占用")
	ErrEmailTaken            = newErr(409, "EMAIL_TAKEN", "邮箱已被占用")
	ErrRegistrationDisabled  = newErr(403, "REGISTRATION_DISABLED", "当前未开放注册")
	ErrInvalidCredentials    = newErr(401, "INVALID_CREDENTIALS", "用户名或密码错误")
	ErrAccountLocked         = newErr(429, "ACCOUNT_LOCKED", "账号因多次登录失败被临时锁定，请稍后再试")
	ErrInvalid2FACode        = newErr(401, "INVALID_2FA_CODE", "两步验证码不正确")
	ErrInvalid2FACodeBad     = newErr(400, "INVALID_2FA_CODE", "两步验证码不正确")
	ErrChallengeExpired      = newErr(401, "CHALLENGE_EXPIRED", "验证已过期，请重新登录")
	ErrUnauthorized          = newErr(401, "UNAUTHORIZED", "请先登录")
	ErrNotFound              = newErr(404, "NOT_FOUND", "资源不存在")
	ErrInvalidCurrentPassword = newErr(400, "INVALID_CURRENT_PASSWORD", "当前密码不正确")
	ErrResetTokenInvalid     = newErr(400, "RESET_TOKEN_INVALID", "重置链接无效或已过期")
	ErrAlreadyEnabled        = newErr(409, "ALREADY_ENABLED", "两步验证已启用")
	ErrNoPending2FA          = newErr(400, "NO_PENDING_2FA", "没有待确认的两步验证设置")
	ErrTwoFactorNotEnabled   = newErr(409, "TWO_FACTOR_NOT_ENABLED", "两步验证未启用")
)

// WithMessage returns a copy of e with a custom (more specific) message.
func (e *APIError) WithMessage(msg string) *APIError {
	c := *e
	c.Message = msg
	return &c
}

// AsAPIError converts err to *APIError, or a generic internal error.
func AsAPIError(err error) *APIError {
	if err == nil {
		return nil
	}
	if ae, ok := err.(*APIError); ok {
		return ae
	}
	return newErr(500, "INTERNAL", "服务器内部错误")
}
