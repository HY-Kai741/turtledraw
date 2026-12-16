import type {
  AuthResponse,
  DailyResponse,
  DailySubmitResult,
  GalleryItem,
  GalleryResponse,
  MetaResponse,
  RoomBrief,
} from "./types";

/** Normalized API error carrying the protocol error code + readable message. */
export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

const DEFAULT_TIMEOUT = 12000;

interface RequestOptions {
  method?: "GET" | "POST";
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

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? "GET",
      headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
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
    throw new ApiError(
      errObj?.code ?? `HTTP_${res.status}`,
      errObj?.message ?? `请求失败（${res.status}）`,
      res.status,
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
};

export function errorMessage(err: unknown, fallback = "出了点问题"): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return fallback;
}

export function errorCode(err: unknown): string {
  return err instanceof ApiError ? err.code : "UNKNOWN";
}
