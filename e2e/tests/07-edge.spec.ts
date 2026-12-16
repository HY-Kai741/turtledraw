import { test, expect, Browser, APIRequestContext, Page } from "@playwright/test";
import { execSync, spawn } from "child_process";
import * as path from "path";
import {
  createRoomViaUI,
  joinRoomViaUI,
  startGame,
  waitRoomReady,
} from "./_helpers";

const uniq = () => Math.floor(Math.random() * 1e6).toString(36);

const SERVER_DIR = path.resolve(process.cwd(), "../server");
const SERVER_EXE =
  process.env.TURTLEDRAW_SERVER_EXE || path.join(SERVER_DIR, "bin", "turtledraw.exe");

// Derive the port from BASE_URL (e.g. the QA worker's :18091) so this test
// stops/restarts the SAME server the rest of the suite talks to. Falls back to
// the historical :18088. DATA_DIR is configurable so we never touch another
// worker's database.
const QA_PORT =
  process.env.QA_PORT ||
  (process.env.BASE_URL ? new URL(process.env.BASE_URL).port : "") ||
  "18088";
const QA_DATA_DIR = process.env.QA_DATA_DIR || "./tmp-e2e-data";
const QA_TRUST_PROXY = process.env.TRUST_PROXY || "0";

function findServerPid(): number | null {
  const out = execSync("netstat -ano", { encoding: "utf8" });
  for (const line of out.split(/\r?\n/)) {
    if (line.includes(`:${QA_PORT}`) && /LISTENING/i.test(line)) {
      const parts = line.trim().split(/\s+/);
      const pid = Number(parts[parts.length - 1]);
      if (pid > 0) return pid;
    }
  }
  return null;
}

function startServer() {
  const child = spawn(SERVER_EXE, [], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      ADDR: `:${QA_PORT}`,
      DATA_DIR: QA_DATA_DIR,
      WEB_DIR: "../web/dist",
      GAME_TICK_MS: "100",
      TRUST_PROXY: QA_TRUST_PROXY,
    },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test.describe("边界情况", () => {
  test("房间满员后加入返回 ROOM_FULL", async ({ request }: { request: APIRequestContext }) => {
    const create = await request.post("/api/rooms", { data: { nickname: "满员房主" } });
    expect(create.status()).toBe(201);
    const code: string = (await create.json()).code;
    for (let i = 1; i <= 7; i++) {
      const r = await request.post(`/api/rooms/${code}/join`, { data: { nickname: `客${i}` } });
      expect(r.status(), `第 ${i} 位加入应成功`).toBe(201);
    }
    const full = await request.post(`/api/rooms/${code}/join`, {
      data: { nickname: "第九人" },
    });
    expect(full.status()).toBe(409);
    expect((await full.json()).error.code).toBe("ROOM_FULL");
  });

  test("游戏进行中再加入返回 ROOM_IN_PROGRESS", async ({
    browser,
    request,
  }: {
    browser: Browser;
    request: APIRequestContext;
  }) => {
    const tag = uniq();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();
    const code = await createRoomViaUI(hostPage, `进行主${tag}`);
    await joinRoomViaUI(guestPage, code, `进行客${tag}`);
    await expect(hostPage.getByText(`进行客${tag}`).first()).toBeVisible({ timeout: 15000 });
    await startGame(hostPage);
    await waitRoomReady(hostPage);

    const late = await request.post(`/api/rooms/${code}/join`, { data: { nickname: "迟到者" } });
    expect(late.status()).toBe(409);
    expect((await late.json()).error.code).toBe("ROOM_IN_PROGRESS");

    await hostCtx.close();
    await guestCtx.close();
  });

  test("不存在的房间：API 404、访问房间/大厅页回首页", async ({
    browser,
    request,
  }: {
    browser: Browser;
    request: APIRequestContext;
  }) => {
    const api = await request.get("/api/rooms/ZZZZZ");
    expect(api.status()).toBe(404);
    expect((await api.json()).error.code).toBe("ROOM_NOT_FOUND");

    const ctx = await browser.newContext();
    const page: Page = await ctx.newPage();
    await page.goto("/lobby/ZZZZZ");
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 15000 }).toBe("/");

    await page.goto("/room/ZZZZZ");
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 15000 }).toBe("/");
    await ctx.close();
  });

  test("WS 断开时顶部出现重连提示（短暂停服再拉起）", async ({
    browser,
    request,
  }: {
    browser: Browser;
    request: APIRequestContext;
  }) => {
    test.setTimeout(60_000);
    const tag = uniq();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();
    const code = await createRoomViaUI(hostPage, `断线主${tag}`);
    await joinRoomViaUI(guestPage, code, `断线客${tag}`);
    await expect(hostPage.getByText(`断线客${tag}`).first()).toBeVisible({ timeout: 15000 });
    await startGame(hostPage);
    await waitRoomReady(hostPage);
    await waitRoomReady(guestPage);

    // Deterministically drop every live socket by stopping our own QA server.
    const pid = findServerPid();
    expect(pid, `测试服务器应在 :${QA_PORT} 上运行`).toBeTruthy();
    try {
      if (pid) execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
      // The client should surface its reconnecting banner as the socket closes.
      await expect(guestPage.getByText(/连接断开，正在重连/).first()).toBeVisible({
        timeout: 20000,
      });
    } finally {
      // Always bring the server back so later runs / the report are healthy.
      startServer();
      let ok = false;
      for (let i = 0; i < 60; i++) {
        try {
          const r = await request.get("/api/health");
          if (r.ok()) {
            ok = true;
            break;
          }
        } catch {
          /* not up yet */
        }
        await sleep(250);
      }
      expect(ok, "重启后服务器应恢复健康").toBeTruthy();
    }

    await hostCtx.close();
    await guestCtx.close();
  });
});
