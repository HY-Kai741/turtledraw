import type {
  AuditEvent,
  AuthConfig,
  AuthMeResponse,
  AuthResponse,
  DailyResponse,
  DailySubmitResult,
  GalleryItem,
  GalleryResponse,
  LoginResult,
  MetaResponse,
  RegisterResponse,
  RoomBrief,
  SessionInfo,
  Setup2faResponse,
  User,
} from "./types";

/** Normalized API error carrying the protocol error code + readable message. */
export class ApiError extends Error {
  code: string;
  status: number;
  /** Seconds to wait, parsed from a `Retry-After` response header when present. */
  retryAfterSec?: number;
  constructor(code: string, message: string, status = 0, retryAfterSec?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

const DEFAULT_TIMEOUT = 12000;

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  timeout?: number;
  signal?: AbortSignal;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = opts.timeout ?? DEFAULT_TIMEOUT;
  const timer = window.setTimeout(() => controller.abort(), timeout);

  // Chain an external signal if provided.
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  const headers: Record<string, string> = { "X-Requested-With": "turtledraw" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? "GET",
      headers,
      credentials: "same-origin",
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    window.clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new ApiError("TIMEOUT", "请求超时，请检查网络后重试", 0);
    }
    throw new ApiError("NETWORK_ERROR", "网络异常，无法连接服务器", 0);
  } finally {
    window.clearTimeout(timer);
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const errObj =
      data && typeof data === "object" && "error" in data
        ? (data as { error?: { code?: string; message?: string } }).error
        : undefined;
    const retryHeader = res.headers.get("Retry-After");
    const retryAfterSec =
      retryHeader != null && retryHeader.trim() !== "" && !Number.isNaN(Number(retryHeader))
        ? Math.max(0, Number(retryHeader))
        : undefined;
    throw new ApiError(
      errObj?.code ?? `HTTP_${res.status}`,
      errObj?.message ?? `请求失败（${res.status}）`,
      res.status,
      retryAfterSec,
    );
  }

  return data as T;
}

export const api = {
  getMeta(signal?: AbortSignal): Promise<MetaResponse> {
    return request<MetaResponse>("/meta", { signal });
  },

  createRoom(nickname: string): Promise<AuthResponse> {
    return request<AuthResponse>("/rooms", { method: "POST", body: { nickname } });
  },

  joinRoom(code: string, nickname: string): Promise<AuthResponse> {
    return request<AuthResponse>(`/rooms/${encodeURIComponent(code)}/join`, {
      method: "POST",
      body: { nickname },
    });
  },

  getRoom(code: string, signal?: AbortSignal): Promise<RoomBrief> {
    return request<RoomBrief>(`/rooms/${encodeURIComponent(code)}`, { signal });
  },

  getDaily(date: string | undefined, clientId: string, signal?: AbortSignal): Promise<DailyResponse> {
    const params = new URLSearchParams();
    if (date) params.set("date", date);
    params.set("clientId", clientId);
    return request<DailyResponse>(`/daily?${params.toString()}`, { signal, timeout: 15000 });
  },

  submitDaily(payload: {
    date: string;
    clientId: string;
    commands: string;
  }): Promise<DailySubmitResult> {
    return request<DailySubmitResult>("/daily/submit", {
      method: "POST",
      body: payload,
      timeout: 20000,
    });
  },

  getGallery(limit = 24, offset = 0, signal?: AbortSignal): Promise<GalleryResponse> {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    return request<GalleryResponse>(`/gallery?${params.toString()}`, { signal });
  },

  getGalleryItem(id: string, signal?: AbortSignal): Promise<GalleryItem> {
    return request<GalleryItem>(`/gallery/${encodeURIComponent(id)}`, { signal });
  },

  // ---- Auth (docs/auth-design.md §8) ----

  getAuthConfig(signal?: AbortSignal): Promise<AuthConfig> {
    return request<AuthConfig>("/auth/config", { signal });
  },

  register(payload: { username: string; email: string; password: string }): Promise<RegisterResponse> {
    return request<RegisterResponse>("/auth/register", { method: "POST", body: payload });
  },

  login(payload: { identifier: string; password: string }): Promise<LoginResult> {
    return request<LoginResult>("/auth/login", { method: "POST", body: payload });
  },

  login2fa(payload: { challengeToken: string; code: string }): Promise<{ user: User }> {
    return request<{ user: User }>("/auth/login/2fa", { method: "POST", body: payload });
  },

  logout(): Promise<void> {
    return request<void>("/auth/logout", { method: "POST" });
  },

  forgotPassword(email: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/auth/forgot", { method: "POST", body: { email } });
  },

  resetPassword(token: string, newPassword: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/auth/reset", {
      method: "POST",
      body: { token, newPassword },
    });
  },

  getMe(signal?: AbortSignal): Promise<AuthMeResponse> {
    return request<AuthMeResponse>("/auth/me", { signal });
  },

  getSessions(signal?: AbortSignal): Promise<{ sessions: SessionInfo[] }> {
    return request<{ sessions: SessionInfo[] }>("/account/sessions", { signal });
  },

  revokeSession(id: string): Promise<void> {
    return request<void>(`/account/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  revokeOtherSessions(): Promise<{ revoked: number }> {
    return request<{ revoked: number }>("/account/sessions/revoke-others", { method: "POST" });
  },

  changePassword(currentPassword: string, newPassword: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/account/password", {
      method: "POST",
      body: { currentPassword, newPassword },
    });
  },

  getAudit(limit = 20, signal?: AbortSignal): Promise<{ events: AuditEvent[] }> {
    const params = new URLSearchParams({ limit: String(limit) });
    return request<{ events: AuditEvent[] }>(`/account/audit?${params.toString()}`, { signal });
  },

  setup2fa(): Promise<Setup2faResponse> {
    return request<Setup2faResponse>("/account/2fa/setup", { method: "POST" });
  },

  enable2fa(code: string): Promise<{ recoveryCodes: string[] }> {
    return request<{ recoveryCodes: string[] }>("/account/2fa/enable", {
      method: "POST",
      body: { code },
    });
  },

  disable2fa(password: string, code: string): Promise<void> {
    return request<void>("/account/2fa/disable", {
      method: "POST",
      body: { password, code },
    });
  },

  deleteAccount(password: string, code?: string): Promise<void> {
    const body: { password: string; code?: string } = { password };
    if (code != null && code !== "") body.code = code;
    return request<void>("/account/delete", { method: "POST", body });
  },
};

export function errorMessage(err: unknown, fallback = "出了点问题"): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}

export function errorCode(err: unknown): string {
  return err instanceof ApiError ? err.code : "UNKNOWN";
}
