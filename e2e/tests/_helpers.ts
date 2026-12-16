import { Page, expect } from "@playwright/test";

/** Parsed WebSocket `state` messages captured from a page. */
export interface CapturedState {
  state: any;
  serverTime: number;
}

/**
 * Captures WebSocket `state` frames that a page receives. Attach BEFORE
 * navigating so the very first personalized state is recorded. Useful both for
 * asserting privacy (guesser never receives round.word while drawing) and for
 * reading the secret word from the drawer's own state.
 */
export class WsCapture {
  states: CapturedState[] = [];
  raw: string[] = [];

  attach(page: Page): this {
    page.on("websocket", (ws) => {
      ws.on("framereceived", (frame) => {
        const data =
          typeof frame.payload === "string"
            ? frame.payload
            : Buffer.from(frame.payload).toString("utf8");
        this.raw.push(data);
        try {
          const msg = JSON.parse(data);
          if (msg && msg.type === "state" && msg.state) {
            this.states.push({ state: msg.state, serverTime: msg.serverTime });
          }
        } catch {
          /* ignore non-JSON frames */
        }
      });
    });
    return this;
  }

  latest(): any | null {
    return this.states.length ? this.states[this.states.length - 1].state : null;
  }

  /** Latest round word that was revealed to this page (drawer sees it while drawing). */
  drawingWord(): string | null {
    for (let i = this.states.length - 1; i >= 0; i--) {
      const s = this.states[i].state;
      const w = s?.round?.word;
      if (w) return w as string;
    }
    return null;
  }

  async waitForState(pred: (s: any) => boolean, timeout = 20000): Promise<any> {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const s = this.latest();
      if (s && pred(s)) return s;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("waitForState: timeout waiting for a matching state snapshot");
  }
}

/**
 * True only for console noise injected by a third-party browser extension or a
 * browser-internal scheme — NOT the application itself.
 *
 * Rationale: security suites (Kaspersky, password managers, etc.) run their own
 * content scripts in the automation profile. Those scripts make requests and
 * can trip our strict CSP (`script-src 'self'`), producing messages like
 *   "Refused to load ... http://gc.kis.v2.scr.kaspersky-labs.com/... violates..."
 * We ignore exactly that class of message — anything scoped to a chrome-extension
 * or known antivirus/extension host. App-origin CSP violations, 4xx/5xx and any
 * other console.error still count and will fail the assertions.
 *
 * Most of this is prevented at the source by `launchOptions.args` in
 * playwright.config.ts (`--disable-extensions` etc.); this filter is a backstop.
 */
const EXTENSION_NOISE =
  /chrome-extension:\/\/|moz-extension:\/\/|safari-extension:\/\/|kaspersky|labs\.kaspersky|gc\.kis\.|sch\.kaspersky|chrome-extension|extension:\/\//i;

// Navigation-cancelled subresources. When a page is navigated away from while a
// fetch/subresource is still in flight, Chromium logs the browser-level
// "Failed to load resource: net::ERR_FAILED / ERR_ABORTED". These carry no URL
// and are not application errors (a 4xx/5xx would instead log "…the server
// responded with a status of NNN", which we still count). Filtering just these
// two network-cancellation strings keeps navigation-heavy tests clean without
// hiding real app failures.
const NETWORK_CANCEL = /Failed to load resource: net::ERR_(FAILED|ABORTED)\b/;

export function isExtensionNoise(text: string): boolean {
  return EXTENSION_NOISE.test(text) || NETWORK_CANCEL.test(text);
}

/** Collect console errors + page errors on a page (ignores extension noise). */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !isExtensionNoise(m.text())) errors.push(m.text());
  });
  page.on("pageerror", (e) => {
    const text = "pageerror: " + String(e);
    if (!isExtensionNoise(text)) errors.push(text);
  });
  return errors;
}

/** Create a room through the home page UI, returning its 5-char code. */
export async function createRoomViaUI(page: Page, nickname: string): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: /创建房间/ }).click();
  await page.getByPlaceholder("比如：小龟").fill(nickname);
  await page.getByRole("button", { name: "开一局", exact: true }).click();
  await page.waitForURL(/\/lobby\/[A-Z0-9]{5}$/, { timeout: 20000 });
  const m = page.url().match(/\/lobby\/([A-Z0-9]{5})$/);
  if (!m) throw new Error("无法从 URL 解析房间码: " + page.url());
  return m[1];
}

/** Join an existing room through the home page UI. */
export async function joinRoomViaUI(page: Page, code: string, nickname: string): Promise<void> {
  await page.goto("/");
  await page.getByRole("button", { name: /加入房间/ }).click();
  await page.getByPlaceholder("比如：小龟").fill(nickname);
  await page.getByPlaceholder("K7M2Q").fill(code);
  await page.getByRole("button", { name: "入座", exact: true }).click();
  await page.waitForURL(new RegExp(`/lobby/${code}$`), { timeout: 20000 });
}

/** Click 开始游戏 on the host lobby page (waits until it is enabled). */
export async function startGame(hostPage: Page): Promise<void> {
  const btn = hostPage.getByRole("button", { name: /开始游戏/ });
  await expect(btn).toBeEnabled({ timeout: 20000 });
  await btn.click();
}

/** Wait until a game-room page has rendered its canvas stage. */
export async function waitRoomReady(page: Page): Promise<void> {
  await expect(page.getByRole("img", { name: /第 .* 轮画布/ })).toBeVisible({ timeout: 25000 });
}

/** True if this room page is showing the drawer panel (sees 你的秘密词). */
export async function isDrawerPage(page: Page): Promise<boolean> {
  return (await page.getByText("你的秘密词").count()) > 0;
}

/**
 * Given two room pages, wait until exactly one shows the drawer panel and
 * return both roles.
 */
export async function resolveRoles(
  a: Page,
  b: Page,
): Promise<{ drawer: Page; guesser: Page }> {
  const started = Date.now();
  while (Date.now() - started < 25000) {
    const aDrawer = await isDrawerPage(a);
    const bDrawer = await isDrawerPage(b);
    if (aDrawer && !bDrawer) return { drawer: a, guesser: b };
    if (bDrawer && !aDrawer) return { drawer: b, guesser: a };
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("resolveRoles: 无法确定谁是程序员（两个页面都/都不是程序员）");
}

/** Fill the editor in text mode and run a program on the drawer page. */
export async function drawProgram(drawerPage: Page, source: string): Promise<void> {
  // Ensure text mode.
  const textBtn = drawerPage.getByRole("button", { name: "文本", exact: true });
  if ((await textBtn.count()) > 0) {
    const pressed = await textBtn.getAttribute("aria-pressed");
    if (pressed !== "true") await textBtn.click();
  }
  const ta = drawerPage.getByLabel("龟语代码编辑器");
  await ta.fill(source);
  const runBtn = drawerPage.getByRole("button", { name: /^运行/ });
  await runBtn.click();
}

/** Count rendered SVG path elements inside the given page's stage canvas. */
export async function stagePathCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const stage = document.querySelector('section [role="img"] svg');
    return stage ? stage.querySelectorAll("path").length : 0;
  });
}

/** Wait until the stage canvas on a page has at least n paths. */
export async function waitForStrokes(page: Page, n = 1): Promise<void> {
  await expect
    .poll(async () => stagePathCount(page), { timeout: 20000, intervals: [200, 400, 600] })
    .toBeGreaterThanOrEqual(n);
}

/** Submit a guess on the guesser page. */
export async function guess(guesserPage: Page, text: string): Promise<void> {
  const input = guesserPage.locator("#guess-input");
  await input.fill(text);
  await guesserPage.getByRole("button", { name: "猜", exact: true }).click();
}
