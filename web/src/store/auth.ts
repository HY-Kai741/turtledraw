import { create } from "zustand";
import { api, ApiError } from "@/lib/api";
import type { AccountStats, GalleryItem, User } from "@/lib/types";

export type AuthStatus = "loading" | "ready" | "error";

interface AuthStore {
  user: User | null;
  status: AuthStatus;
  stats: AccountStats | null;
  recentWorks: GalleryItem[];
  /** Retryable message when a network (non-401) failure occurred during load. */
  error: string | null;

  /** Initial mount: resolves the current session. Never throws. */
  load: () => Promise<void>;
  /** Re-fetch the current account (used after login / mutations). */
  refresh: () => Promise<void>;
  /** Store a user returned by login/register without waiting for /me. */
  setAuth: (user: User) => void;
  /** Revoke the current session then clear local state. */
  logout: () => Promise<void>;
  /** Clear local auth state only. */
  clear: () => void;
}

export const useAuthStore = create<AuthStore>((set) => {
  const fetchMe = async (asLoading: boolean) => {
    if (asLoading) set({ status: "loading" });
    try {
      const me = await api.getMe();
      set({
        user: me.user,
        stats: me.stats,
        recentWorks: me.recentWorks ?? [],
        status: "ready",
        error: null,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // Not signed in — a normal state, not an error.
        set({ user: null, stats: null, recentWorks: [], status: "ready", error: null });
        return;
      }
      // Network / server error: treat as signed out but keep a retry hint.
      set({
        user: null,
        stats: null,
        recentWorks: [],
        status: "error",
        error: err instanceof ApiError ? err.message : "无法连接服务器，请稍后重试",
      });
    }
  };

  return {
    user: null,
    status: "loading",
    stats: null,
    recentWorks: [],
    error: null,

    load: () => fetchMe(true),
    refresh: () => fetchMe(false),

    setAuth: (user) => set({ user, status: "ready", error: null }),

    logout: async () => {
      try {
        await api.logout();
      } catch {
        /* Even if the request fails, clear local state. */
      }
      set({ user: null, stats: null, recentWorks: [], status: "ready", error: null });
    },

    clear: () => set({ user: null, stats: null, recentWorks: [], status: "ready", error: null }),
  };
});
