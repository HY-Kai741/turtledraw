import { test, expect, Browser, Page, APIRequestContext } from "@playwright/test";
import { execSync, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import {
  createRoomViaUI,
  joinRoomViaUI,
  startGame,
  waitRoomReady,
} from "./_helpers";

// 本 spec 自己管理一个专用服务进程（:18090 + 独立数据目录），
// 与 07-edge 使用的 :18088 完全隔离，互不影响。
const PORT = 18090;
const BASE = `http://localhost:${PORT}`;
const SERVER_DIR = path.resolve(process.cwd(), "../server");
const SERVER_EXE =
  process.env.TURTLEDRAW_SERVER_EXE || path.join(SERVER_DIR, "bin", "turtledraw.exe");
const DATA_DIR = "./tmp-fixes-data"; // relative to SERVER_DIR

const uniq = () => Math.floor(Math.random() * 1e6).toString(36);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function findServerPid(port: number): number | null {
  const out = execSync("netstat -ano", { encoding: "utf8" });
  for (const line of out.split(/\r?\n/)) {
    if (line.includes(`:${port}`) && /LISTENING/i.test(line)) {
      const parts = line.trim().split(/\s+/);
      const pid = Number(parts[parts.length - 1]);
      if (pid > 0) return pid;
    }
  }
  return null;
}

function startServer(): void {
  const child = spawn(SERVER_EXE, [], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      ADDR: `:${PORT}`,
      DATA_DIR,
      WEB_DIR: "../web/dist",
      GAME_TICK_MS: "100",
    },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

function stopServer(): void {
  const pid = findServerPid(PORT);
  if (!pid) return;
  try {
    execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
  } catch {
    /* already gone */
  }
}

async function waitHealthy(request: APIRequestContext, tries = 80): Promise<void> {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await request.get("/api/health");
      if (r.ok()) return;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error("专用测试服务未在预期时间内就绪");
}

test.describe.configure({ mode: "serial" });

test.describe("终止态浮层（重连耗尽 / 4401）", () => {
  // All page.goto("/") and request.get("/") in this block hit the dedicated server.
  test.use({ baseURL: BASE });

  test.beforeAll(async ({ request }) => {
    test.setTimeout(120_000);
    stopServer();
    try {
      fs.rmSync(path.join(SERVER_DIR, DATA_DIR), { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    startServer();
    await waitHealthy(request);
  });

  test.afterAll(async () => {
    stopServer();
    try {
      fs.rmSync(path.join(SERVER_DIR, DATA_DIR), { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  test("重连耗尽后出现终态浮层，含「重新连接 / 返回首页」，返回首页成功", async ({
    browser,
    request,
  }: {
    browser: Browser;
    request: APIRequestContext;
  }) => {
    // Reconnect window = sum of RECONNECT_DELAYS (500+1000+2000+3000+4000+4000 ≈ 14.5s)
    // plus per-attempt connection-failure time; leave plenty of headroom.
    test.setTimeout(120_000);

    const tag = uniq();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage: Page = await hostCtx.newPage();
    const guestPage: Page = await guestCtx.newPage();

    const code = await createRoomViaUI(hostPage, `终态主${tag}`);
    await joinRoomViaUI(guestPage, code, `终态客${tag}`);
    await expect(hostPage.getByText(`终态客${tag}`).first()).toBeVisible({ timeout: 15000 });
    await startGame(hostPage);
    await waitRoomReady(hostPage);
    await waitRoomReady(guestPage);

    const pid = findServerPid(PORT);
    expect(pid, "专用测试服务应在 :18090 上运行").toBeTruthy();

    try {
      // Keep the server DOWN so the client burns through every reconnect attempt.
      if (pid) execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });

      // The terminal overlay (S2) must appear once attempts are exhausted.
      await expect(guestPage.getByRole("heading", { name: "连接已断开" })).toBeVisible({
        timeout: 45000,
      });
      await expect(guestPage.getByRole("button", { name: /重新连接/ })).toBeVisible();
      await expect(guestPage.getByRole("button", { name: /返回首页/ })).toBeVisible();
    } finally {
      // Always bring our dedicated server back for the remaining test / runs.
      startServer();
      await waitHealthy(request);
    }

    // With the server restored, "返回首页" deterministically recovers to home.
    await guestPage.getByRole("button", { name: /返回首页/ }).click();
    await expect.poll(() => new URL(guestPage.url()).pathname, { timeout: 15000 }).toBe("/");

    await hostCtx.close();
    await guestCtx.close();
  });

  test("无效身份（WS 4401）：刷新后给出提示并回到首页", async ({
    browser,
  }: {
    browser: Browser;
  }) => {
    test.setTimeout(60_000);

    const tag = uniq();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage: Page = await hostCtx.newPage();
    const guestPage: Page = await guestCtx.newPage();

    const code = await createRoomViaUI(hostPage, `坏身份主${tag}`);
    await joinRoomViaUI(guestPage, code, `坏身份客${tag}`);
    await expect(hostPage.getByText(`坏身份客${tag}`).first()).toBeVisible({ timeout: 15000 });
    await startGame(hostPage);
    await waitRoomReady(hostPage);
    await waitRoomReady(guestPage);

    // Corrupt the saved room token, then reload: the server rejects the WS
    // handshake with 4401 → RoomPage toasts「身份已失效…」and returns home.
    await guestPage.evaluate((roomCode: string) => {
      const key = `turtledraw:room:${roomCode}`;
      const raw = sessionStorage.getItem(key);
      if (!raw) throw new Error("未找到房间身份：" + key);
      const obj = JSON.parse(raw) as Record<string, unknown>;
      obj.token = "invalid-token-" + Date.now();
      sessionStorage.setItem(key, JSON.stringify(obj));
    }, code);

    await guestPage.reload();

    // Visible prompt from RoomPage's onTerminal(4401) path (toast).
    await expect(guestPage.getByText(/身份已失效/).first()).toBeVisible({ timeout: 12000 });
    // And it lands back on the home page.
    await expect.poll(() => new URL(guestPage.url()).pathname, { timeout: 15000 }).toBe("/");

    await hostCtx.close();
    await guestCtx.close();
  });
});
