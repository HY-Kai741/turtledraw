import { ApiError } from "./api";

export type AuthField = "username" | "email" | "password" | "identifier" | "code" | "confirm";

export interface FriendlyError {
  message: string;
  field?: AuthField;
}

function waitText(sec?: number): string {
  if (sec == null || sec <= 0) return "请稍后再试。";
  if (sec < 60) return `请 ${Math.ceil(sec)} 秒后再试。`;
  return `请 ${Math.ceil(sec / 60)} 分钟后再试。`;
}

/** Message for an account-locked response, including any Retry-After wait. */
export function lockMessage(err: ApiError): string {
  return `尝试次数过多，账号被暂时锁定。${waitText(err.retryAfterSec)}`;
}

/** Message for a rate-limited response, including any Retry-After wait. */
export function rateMessage(err: ApiError): string {
  return `操作过于频繁，${waitText(err.retryAfterSec)}`;
}

/**
 * Translate an API error into a friendly Chinese message + optional field.
 * Login failures deliberately never reveal whether the account exists.
 */
export function friendlyAuthError(err: unknown): FriendlyError {
  if (!(err instanceof ApiError)) {
    return { message: "出了点问题，请稍后重试。" };
  }
  switch (err.code) {
    case "INVALID_CREDENTIALS":
      return { message: "用户名或密码不正确。" };
    case "ACCOUNT_LOCKED":
      return { message: lockMessage(err) };
    case "RATE_LIMITED":
      return { message: rateMessage(err) };
    case "CHALLENGE_EXPIRED":
      return { message: "验证已过期，请返回重新输入密码。", field: "code" };
    case "INVALID_2FA_CODE":
      return { message: "验证码不正确，请检查后重试。", field: "code" };
    case "USERNAME_TAKEN":
      return { message: "这个用户名已被占用，换一个试试。", field: "username" };
    case "EMAIL_TAKEN":
      return { message: "这个邮箱已经注册过了。", field: "email" };
    case "WEAK_PASSWORD":
      return {
        message: err.message || "密码强度不足，请换一个更长或更复杂的密码。",
        field: "password",
      };
    case "INVALID_CURRENT_PASSWORD":
      return { message: "当前密码不正确。", field: "password" };
    case "NO_PENDING_2FA":
      return { message: "验证已过期，请重新生成密钥。", field: "code" };
    case "TWO_FACTOR_NOT_ENABLED":
      return { message: "双重验证当前并未开启。" };
    case "ALREADY_ENABLED":
      return { message: "双重验证已经开启了。" };
    case "REGISTRATION_DISABLED":
      return { message: "本站暂未开放注册。" };
    case "RESET_TOKEN_INVALID":
      return { message: "重置链接无效或已过期，请重新申请。" };
    case "CSRF_FAILED":
      return { message: "请求校验失败，请刷新页面后重试。" };
    case "NOT_FOUND":
      return { message: "找不到对应的记录，可能已被移除。" };
    case "UNAUTHORIZED":
      return { message: "登录状态已失效，请重新登录。" };
    case "NETWORK_ERROR":
      return { message: "网络异常，无法连接服务器。" };
    case "TIMEOUT":
      return { message: "请求超时，请稍后重试。" };
    default:
      return { message: err.message || "出了点问题，请稍后重试。" };
  }
}
