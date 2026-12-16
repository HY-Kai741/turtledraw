import { test, expect, Browser, BrowserContext, Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import {
  WsCapture,
  collectErrors,
  createRoomViaUI,
  joinRoomViaUI,
  startGame,
  waitRoomReady,
  resolveRoles,
  drawProgram,
  waitForStrokes,
  guess,
} from "./_helpers";

// ---------------------------------------------------------------------------
// Setup notes
//
// * The suite talks to the QA worker's own server (default :18091). We talk to
//   it as if it sat behind a trusted reverse proxy (TRUST_PROXY=1) and give each
//   browser context a distinct X-Forwarded-For address. That mirrors a real
//   multi-client deployment and lets every scenario register/log in without the
//   per-IP 5/hour registration budget being exhausted — without loosening any
//   application limit. Individual attempts inside one scenario still share a
//   bucket and stay under the real limits.
// * Every scenario uses a fresh account so tests stay order-independent.
// ---------------------------------------------------------------------------

const BASE = process.env.BASE_URL || "http://localhost:18091";
const DAILY_JSON = path.resolve(process.cwd(), "../server/internal/content/daily.json");

interface Cred {
  username: string;
  email: string;
  password: string;
}

const uniq = () => Math.floor(Math.random() * 1e9).toString(36);

function mkCred(prefix: string): Cred {
  const tag = uniq();
  const username = `${prefix}${tag}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 18);
  const email = `${prefix}${tag}@qa.example.com`.toLowerCase();
  // Independent random password: 10-128 chars, not all one char, not weak,
  // does not contain the username.
  const password = `Zx9!${Math.random().toString(36).slice(2, 12)}Qm7`;
  return { username, email, password };
}

let ipSeq = 40;
async function newClient(browser: Browser, userAgent: string): Promise<{
  ctx: BrowserContext;
  page: Page;
}> {
  // A unique simulated client IP per context. Module-level state is reset per
  // test by the runner, so a plain counter can collide across tests; a random
  // address in a large space keeps each client's rate-limit bucket distinct.
  ipSeq++;
  const ip = `10.${1 + Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 250)}.${
    ((ipSeq + Math.floor(Math.random() * 200)) % 250) + 1
  }`;
  const ctx = await browser.newContext({
    extraHTTPHeaders: { "X-Forwarded-For": ip },
    userAgent,
    viewport: { width: 1440, height: 900 },
  });
  const page = await ctx.newPage();
  return { ctx, page };
}

function origin(page: Page): string {
  return new URL(page.url()).origin;
}

// ---------------- UI helpers ----------------

async function registerViaUI(page: Page, cred: Cred): Promise<void> {
  await page.goto("/login");
  await page.getByRole("tab", { name: "注册" }).click();
  await page.getByLabel("用户名", { exact: true }).fill(cred.username);
  await page.getByLabel("邮箱", { exact: true }).fill(cred.email);
  await page.getByLabel("密码", { exact: true }).fill(cred.password);
  await page.getByLabel("确认密码", { exact: true }).fill(cred.password);
  await page.getByRole("button", { name: "创建账号" }).click();
  await expect(page.locator("header").getByText("@" + cred.username)).toBeVisible({
    timeout: 20000,
  });
}

async function fillLogin(page: Page, identifier: string, password: string): Promise<void> {
  await page.getByLabel("用户名或邮箱", { exact: true }).fill(identifier);
  await page.getByLabel("密码", { exact: true }).fill(password);
}

async function loginViaUI(page: Page, identifier: string, password: string): Promise<void> {
  await page.goto("/login");
  await fillLogin(page, identifier, password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
}

async function logoutViaAccount(page: Page): Promise<void> {
  await page.goto("/account");
  await page.getByRole("button", { name: /退出登录/ }).click();
  await expect(page.getByRole("link", { name: /登录.*注册/ })).toBeVisible({ timeout: 15000 });
}

function headerAccount(page: Page, username: string) {
  return page.locator("header").getByText("@" + username);
}

// ---------------- TOTP (RFC 6238, HMAC-SHA1, 6 digits, 30s) ----------------

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.replace(/[\s=]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpNow(secret: string, at: number = Date.now(), period = 30, digits = 6): string {
  const key = base32Decode(secret);
  const counter = Math.floor(at / 1000 / period);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[off] & 0x7f) << 24) |
    ((hmac[off + 1] & 0xff) << 16) |
    ((hmac[off + 2] & 0xff) << 8) |
    (hmac[off + 3] & 0xff);
  return (bin % 10 ** digits).toString().padStart(digits, "0");
}

/** A 6-digit code that differs from the current valid one. */
function wrongTotp(secret: string): string {
  const good = totpNow(secret);
  const first = (Number(good[0]) + 1) % 10;
  return String(first) + good.slice(1);
}

// ---------------- daily.json ----------------

interface RawProblem {
  title: string;
  hint: string;
  allowed: string[];
  maxCommands: number;
  commands: string;
}
function loadProblems(): RawProblem[] {
  return JSON.parse(fs.readFileSync(DAILY_JSON, "utf8")) as RawProblem[];
}

async function assertNoHScroll(page: Page, label: string): Promise<void> {
  const res = await page.evaluate(() => ({
    se: document.documentElement.scrollWidth,
    ce: document.documentElement.clientWidth,
    sb: document.body.scrollWidth,
  }));
  expect(res.se, `${label}: document 横向溢出 (${res.se} > ${res.ce})`).toBeLessThanOrEqual(
    res.ce + 1,
  );
  expect(res.sb, `${label}: body 横向溢出 (${res.sb} > ${res.ce})`).toBeLessThanOrEqual(
    res.ce + 1,
  );
}

// ===========================================================================
// 1. 注册与登录态
// ===========================================================================
test.describe("账号 · 注册与登录态", () => {
  test("注册→自动登录→刷新仍登录→退出→受保护页重定向", async ({ browser }) => {
    const acc = await newClient(browser, "QA-Auth-A");
    const cred = mkCred("qa");
    const errors = collectErrors(acc.page);

    // Home → click 登录 / 注册 → /login.
    await acc.page.goto("/");
    await acc.page.getByRole("link", { name: /登录.*注册/ }).click();
    await expect(acc.page).toHaveURL(/\/login$/, { timeout: 15000 });

    // Register.
    await registerViaUI(acc.page, cred);
    await expect(headerAccount(acc.page, cred.username)).toBeVisible();

    // Reload → still signed in (resolved via /api/auth/me).
    await acc.page.reload();
    await expect(headerAccount(acc.page, cred.username)).toBeVisible({ timeout: 15000 });
    const me = await acc.page.request.get(origin(acc.page) + "/api/auth/me");
    expect(me.ok()).toBeTruthy();
    const meBody = await me.json();
    expect(meBody.user?.username).toBe(cred.username);

    // /account is reachable while signed in.
    await acc.page.goto("/account");
    await expect(acc.page.getByRole("heading", { name: "我的档案" })).toBeVisible();

    // Logout → header returns to 登录 / 注册.
    await acc.page.getByRole("button", { name: /退出登录/ }).click();
    await expect(acc.page.getByRole("link", { name: /登录.*注册/ })).toBeVisible({
      timeout: 15000,
    });

    // /account now redirects to /login.
    await acc.page.goto("/account");
    await expect(acc.page).toHaveURL(/\/login$/, { timeout: 15000 });

    expect(errors, errors.join("\n")).toEqual([]);
    await acc.ctx.close();
  });
});

// ===========================================================================
// 2. 登录方式与错误
// ===========================================================================
test.describe("账号 · 登录方式与错误", () => {
  test("统一错误不泄露；用户名/邮箱登录；弱口令/重复/两次不一致", async ({ browser }) => {
    const acc = await newClient(browser, "QA-Auth-B");
    const cred = mkCred("qa");
    await registerViaUI(acc.page, cred);

    // Fresh guest view for the login flows.
    await acc.ctx.clearCookies();
    await acc.page.goto("/login");

    // 2.1 Wrong password vs non-existent identifier → identical message.
    await fillLogin(acc.page, cred.username, "Definitely-Wrong-9999");
    await acc.page.getByRole("button", { name: "登录", exact: true }).click();
    const wrongExisting = acc.page.getByRole("alert").first();
    await expect(wrongExisting).toContainText("用户名或密码不正确", { timeout: 15000 });

    await fillLogin(acc.page, "no_such_user_" + uniq(), "Definitely-Wrong-9999");
    await acc.page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(acc.page.getByRole("alert").first()).toContainText("用户名或密码不正确", {
      timeout: 15000,
    });

    // 2.2 Login by username.
    await fillLogin(acc.page, cred.username, cred.password);
    await acc.page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(headerAccount(acc.page, cred.username)).toBeVisible({ timeout: 20000 });

    // 2.3 Login by email, uppercase.
    await acc.ctx.clearCookies();
    await acc.page.goto("/login");
    await fillLogin(acc.page, cred.email.toUpperCase(), cred.password);
    await acc.page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(headerAccount(acc.page, cred.username)).toBeVisible({ timeout: 20000 });

    // 2.4 Weak password rejected server-side with WEAK_PASSWORD copy.
    await acc.ctx.clearCookies();
    await acc.page.goto("/login");
    await acc.page.getByRole("tab", { name: "注册" }).click();
    const weak = mkCred("qaw");
    await acc.page.getByLabel("用户名", { exact: true }).fill(weak.username);
    await acc.page.getByLabel("邮箱", { exact: true }).fill(weak.email);
    await acc.page.getByLabel("密码", { exact: true }).fill("password123");
    await acc.page.getByLabel("确认密码", { exact: true }).fill("password123");
    await acc.page.getByRole("button", { name: "创建账号" }).click();
    await expect(acc.page.getByText(/过于常见/).first()).toBeVisible({ timeout: 15000 });

    // 2.5 Duplicate username.
    const dupU = mkCred("qad");
    await acc.page.getByLabel("用户名", { exact: true }).fill(cred.username);
    await acc.page.getByLabel("邮箱", { exact: true }).fill(dupU.email);
    await acc.page.getByLabel("密码", { exact: true }).fill(dupU.password);
    await acc.page.getByLabel("确认密码", { exact: true }).fill(dupU.password);
    await acc.page.getByRole("button", { name: "创建账号" }).click();
    await expect(acc.page.getByText(/这个用户名已被占用/).first()).toBeVisible({ timeout: 15000 });

    // 2.6 Duplicate email.
    const dupE = mkCred("qae");
    await acc.page.getByLabel("用户名", { exact: true }).fill(dupE.username);
    await acc.page.getByLabel("邮箱", { exact: true }).fill(cred.email);
    await acc.page.getByLabel("密码", { exact: true }).fill(dupE.password);
    await acc.page.getByLabel("确认密码", { exact: true }).fill(dupE.password);
    await acc.page.getByRole("button", { name: "创建账号" }).click();
    await expect(acc.page.getByText(/这个邮箱已经注册过了/).first()).toBeVisible({ timeout: 15000 });

    // 2.7 Two mismatched passwords are caught client-side (no server call).
    const mis = mkCred("qam");
    await acc.page.getByLabel("用户名", { exact: true }).fill(mis.username);
    await acc.page.getByLabel("邮箱", { exact: true }).fill(mis.email);
    await acc.page.getByLabel("密码", { exact: true }).fill(mis.password);
    await acc.page.getByLabel("确认密码", { exact: true }).fill(mis.password + "x");
    await acc.page.getByRole("button", { name: "创建账号" }).click();
    await expect(acc.page.getByText("两次输入的密码不一致。").first()).toBeVisible({ timeout: 10000 });

    await acc.ctx.close();
  });
});

// ===========================================================================
// 3. 账号页展示 + 响应式
// ===========================================================================
test.describe("账号 · 档案页", () => {
  test("用户名/邮箱/注册日期/统计(0)/空作品；390 与 1440 无横向溢出且无应用错误", async ({
    browser,
  }) => {
    const acc = await newClient(browser, "QA-Auth-C");
    const cred = mkCred("qa");
    await registerViaUI(acc.page, cred);
    const errors = collectErrors(acc.page);

    await acc.page.goto("/account");
    await expect(acc.page.getByRole("heading", { name: "我的档案" })).toBeVisible({
      timeout: 15000,
    });
    await expect(headerAccount(acc.page, cred.username)).toBeVisible();
    await expect(acc.page.getByText(cred.email).first()).toBeVisible();
    await expect(acc.page.getByText(/加入于/).first()).toBeVisible();
    await expect(acc.page.getByText("还没有作品", { exact: false })).toBeVisible();

    // Stats start at zero (verify via /me so it's exact).
    const me = await acc.page.request.get(origin(acc.page) + "/api/auth/me");
    const body = await me.json();
    expect(body.stats.gamesPlayed).toBe(0);
    expect(body.stats.gamesWon).toBe(0);
    expect(body.stats.totalScore).toBe(0);
    expect(body.stats.dailyPassed).toBe(0);

    // Responsive: no horizontal overflow at both widths.
    await acc.page.setViewportSize({ width: 390, height: 844 });
    await acc.page.waitForTimeout(250);
    await assertNoHScroll(acc.page, "账号页 390×844");
    await acc.page.setViewportSize({ width: 1440, height: 900 });
    await acc.page.waitForTimeout(250);
    await assertNoHScroll(acc.page, "账号页 1440×900");

    expect(errors, errors.join("\n")).toEqual([]);
    await acc.ctx.close();
  });
});

// ===========================================================================
// 4. 每日题归属跨设备
// ===========================================================================
test.describe("账号 · 每日题跨设备", () => {
  test("A 完成今日题 → B 新上下文登录同账号后显示已通过/解锁参考答案", async ({ browser }) => {
    test.setTimeout(120_000);
    const acc = await newClient(browser, "QA-Auth-D1");
    const cred = mkCred("qa");
    await registerViaUI(acc.page, cred);

    await acc.page.goto("/daily");
    const h1 = acc.page.getByRole("heading", { level: 1 });
    await expect(h1).toContainText("今日题目", { timeout: 20000 });
    const title = (await h1.innerText()).replace(/^.*今日题目[:：]\s*/, "").trim();
    const problem = loadProblems().find((p) => p.title === title);
    expect(problem, `daily.json 中找不到今日题目「${title}」`).toBeTruthy();

    const textBtn = acc.page.getByRole("button", { name: "文本", exact: true });
    if ((await textBtn.getAttribute("aria-pressed")) !== "true") await textBtn.click();
    await acc.page.getByLabel("龟语代码编辑器").fill(problem!.commands);
    await acc.page.getByRole("button", { name: /提交答案/ }).click();
    await expect(acc.page.getByText("完成").first()).toBeVisible({ timeout: 25000 });

    // Context B: brand-new browser context (no localStorage clientId), login same account.
    const b = await newClient(browser, "QA-Auth-D2");
    await loginViaUI(b.page, cred.username, cred.password);
    await expect(headerAccount(b.page, cred.username)).toBeVisible({ timeout: 20000 });

    await b.page.goto("/daily");
    await expect(b.page.getByRole("heading", { level: 1 })).toContainText("今日题目", {
      timeout: 20000,
    });
    // Passed state is resolved by userID (not the fresh clientId).
    await expect(b.page.getByText(/你已通过/).first()).toBeVisible({ timeout: 20000 });
    // Reference answer is unlocked.
    await b.page.getByText(/展开/).first().click();
    await expect(b.page.locator("pre").first()).toContainText("落笔", { timeout: 10000 });

    await acc.ctx.close();
    await b.ctx.close();
  });
});

// ===========================================================================
// 4b. 作品墙归属（登录账号完成一轮 → /account 最近作品出现）
// ===========================================================================
test.describe("账号 · 作品归属", () => {
  test("登录账号完成一轮对局 → /account 最近作品出现该作品", async ({ browser }) => {
    test.setTimeout(150_000);
    const acc = await newClient(browser, "QA-Auth-W1");
    const cred = mkCred("qa");
    const accCap = new WsCapture();
    const guest = await newClient(browser, "QA-Auth-W2");
    const guestCap = new WsCapture();
    // Attach captures before any navigation so the initial WS frames are kept.
    accCap.attach(acc.page);
    guestCap.attach(guest.page);

    await registerViaUI(acc.page, cred);
    const code = await createRoomViaUI(acc.page, cred.username);
    await joinRoomViaUI(guest.page, code, "画伴" + uniq().slice(0, 4));
    await expect(acc.page.getByText(/画伴/).first()).toBeVisible({ timeout: 15000 });
    await startGame(acc.page);
    await waitRoomReady(acc.page);
    await waitRoomReady(guest.page);

    let roles = await resolveRoles(acc.page, guest.page);
    let guard = 0;
    // Guarantee the account is the drawer: with 2 players the drawer alternates
    // each round, so finish round 1 if the guest happens to draw first.
    while (roles.drawer !== acc.page && guard < 2) {
      const cap = roles.drawer === guest.page ? guestCap : accCap;
      await cap.waitForState((s) => s.phase === "drawing" && !!s.round?.word, 20000);
      const w: string = cap.latest().round.word;
      await drawProgram(roles.drawer, "落笔\n前进 60");
      await waitForStrokes(roles.guesser, 1);
      await roles.guesser.waitForTimeout(400);
      await guess(roles.guesser, w);
      await accCap.waitForState((s) => s.phase === "round_end", 25000);
      await acc.page.getByRole("button", { name: /下一轮/ }).click();
      await accCap.waitForState((s) => s.phase === "drawing" && s.round?.number === 2, 20000);
      roles = await resolveRoles(acc.page, guest.page);
      guard++;
    }
    expect(roles.drawer, "第二轮后应轮到账号作为程序员").toBe(acc.page);

    await accCap.waitForState((s) => s.phase === "drawing" && !!s.round?.word, 20000);
    const word: string = accCap.latest().round.word;
    await drawProgram(acc.page, "落笔\n前进 80\n右转 90\n前进 80");
    await waitForStrokes(acc.page, 1);
    await guest.page.waitForTimeout(400);
    await guess(guest.page, word);
    await accCap.waitForState((s) => s.phase === "round_end", 25000);

    // The saved gallery item is attributed to the drawer's account.
    await acc.page.goto("/account");
    await expect(acc.page.getByRole("heading", { name: "我的档案" })).toBeVisible({
      timeout: 15000,
    });
    await expect(acc.page.getByText(word).first()).toBeVisible({ timeout: 15000 });

    await acc.ctx.close();
    await guest.ctx.close();
  });
});

// ===========================================================================
// 5. 修改密码与会话撤销
// ===========================================================================
test.describe("账号 · 修改密码与会话", () => {
  test("改密码撤销其他会话；会话列表可撤销单个/其他全部；当前设备退出", async ({ browser }) => {
    test.setTimeout(120_000);
    const a = await newClient(browser, "QA-Device-A");
    const cred = mkCred("qa");
    await registerViaUI(a.page, cred);

    const newPassword = "Np9!" + Math.random().toString(36).slice(2, 12) + "Tq";

    // Two more devices.
    const b = await newClient(browser, "QA-Device-B");
    await loginViaUI(b.page, cred.username, cred.password);
    await expect(headerAccount(b.page, cred.username)).toBeVisible({ timeout: 20000 });
    const c = await newClient(browser, "QA-Device-C");
    await loginViaUI(c.page, cred.username, cred.password);
    await expect(headerAccount(c.page, cred.username)).toBeVisible({ timeout: 20000 });

    // A sees 3 sessions.
    await a.page.goto("/account");
    await expect(a.page.getByText("登录设备")).toBeVisible({ timeout: 15000 });
    await expect(a.page.getByText("本设备").first()).toBeVisible({ timeout: 15000 });
    await expect
      .poll(async () => a.page.getByRole("button", { name: "撤销", exact: true }).count(), {
        timeout: 15000,
      })
      .toBeGreaterThanOrEqual(2);

    // 5.1 Wrong current password → error; correct → success (revokes others).
    await a.page.getByLabel("当前密码", { exact: true }).fill("Wrong-Current-000");
    await a.page.getByLabel("新密码", { exact: true }).fill(newPassword);
    await a.page.getByLabel("确认新密码", { exact: true }).fill(newPassword);
    await a.page.getByRole("button", { name: "更新密码" }).click();
    await expect(a.page.getByText("当前密码不正确").first()).toBeVisible({ timeout: 15000 });

    await a.page.getByLabel("当前密码", { exact: true }).fill(cred.password);
    await a.page.getByRole("button", { name: "更新密码" }).click();
    await expect(a.page.getByText(/密码已更新/)).toBeVisible({ timeout: 15000 });

    // B and C are logged out; A stays.
    await b.page.goto("/account");
    await expect(b.page).toHaveURL(/\/login$/, { timeout: 20000 });
    await c.page.goto("/account");
    await expect(c.page).toHaveURL(/\/login$/, { timeout: 20000 });
    await a.page.goto("/account");
    await expect(a.page.getByRole("heading", { name: "我的档案" })).toBeVisible({
      timeout: 15000,
    });

    // Re-login B and C with the new password to test single/other revocation.
    await loginViaUI(b.page, cred.username, newPassword);
    await expect(headerAccount(b.page, cred.username)).toBeVisible({ timeout: 20000 });
    await loginViaUI(c.page, cred.username, newPassword);
    await expect(headerAccount(c.page, cred.username)).toBeVisible({ timeout: 20000 });

    await a.page.goto("/account");
    await expect
      .poll(async () => a.page.getByRole("button", { name: "撤销", exact: true }).count(), {
        timeout: 15000,
      })
      .toBeGreaterThanOrEqual(2);

    // 5.2 Revoke a single non-current session.
    await a.page.getByRole("button", { name: "撤销", exact: true }).first().click();
    await expect(a.page.getByText(/该设备已退出登录/)).toBeVisible({ timeout: 15000 });

    // 5.3 Revoke all other sessions.
    const revokeOthers = a.page.getByRole("button", { name: /退出其他所有设备/ });
    await expect(revokeOthers).toBeEnabled({ timeout: 15000 });
    await revokeOthers.click();
    await expect(a.page.getByText(/已退出 \d+ 台其他设备|没有其他在线设备/)).toBeVisible({
      timeout: 15000,
    });

    // 5.4 Current device logout → back to guest header.
    await a.page.getByRole("button", { name: /退出此设备/ }).click();
    await expect(a.page.getByRole("link", { name: /登录.*注册/ })).toBeVisible({ timeout: 20000 });

    await a.ctx.close();
    await b.ctx.close();
    await c.ctx.close();
  });
});

// ===========================================================================
// 6. TOTP 双重验证
// ===========================================================================
test.describe("账号 · TOTP 双重验证", () => {
  test("启用→错误码失败→正确码登录→恢复码登录→恢复码一次性→关闭 2FA", async ({ browser }) => {
    test.setTimeout(150_000);
    const acc = await newClient(browser, "QA-Auth-2FA");
    const cred = mkCred("qa");
    await registerViaUI(acc.page, cred);

    // 6.1 Generate secret.
    await acc.page.goto("/account");
    await expect(acc.page.getByRole("heading", { name: "我的档案" })).toBeVisible({
      timeout: 15000,
    });
    await acc.page.getByRole("button", { name: /生成密钥/ }).click();
    const secretLoc = acc.page.locator("code.break-all").first();
    await expect(secretLoc).toBeVisible({ timeout: 15000 });
    const secret = (await secretLoc.innerText()).trim();
    expect(secret.length).toBeGreaterThan(15);

    // 6.2 Enable with a freshly computed code.
    await acc.page.getByLabel("验证器中的 6 位验证码").fill(totpNow(secret));
    await acc.page.getByRole("button", { name: /启用双重验证/ }).click();

    const recoveryDialog = acc.page.getByRole("dialog", { name: "保存你的恢复码" });
    await expect(recoveryDialog).toBeVisible({ timeout: 15000 });
    const codes = (await recoveryDialog.locator("code").allInnerTexts())
      .map((s) => s.trim())
      .filter(Boolean);
    expect(codes.length, "应展示 10 个恢复码").toBe(10);
    const recovery1 = codes[0];
    const recovery2 = codes[1];
    expect(recovery1).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    await recoveryDialog.getByRole("checkbox").check();
    await recoveryDialog.getByRole("button", { name: "完成" }).click();
    await expect(acc.page.getByText("已开启双重验证")).toBeVisible({ timeout: 15000 });

    // 6.3 Logout, then password login → 2FA challenge; wrong code fails.
    await logoutViaAccount(acc.page);
    await loginViaUI(acc.page, cred.username, cred.password);
    await expect(acc.page.getByText("两步验证")).toBeVisible({ timeout: 20000 });
    await acc.page.getByLabel("验证码或恢复码").fill(wrongTotp(secret));
    await acc.page.getByRole("button", { name: /验证并登录/ }).click();
    await expect(acc.page.getByText(/验证码不正确/).first()).toBeVisible({ timeout: 15000 });

    // Correct code succeeds.
    await acc.page.getByLabel("验证码或恢复码").fill(totpNow(secret));
    await acc.page.getByRole("button", { name: /验证并登录/ }).click();
    await expect(headerAccount(acc.page, cred.username)).toBeVisible({ timeout: 20000 });

    // 6.4 Login again and use a recovery code.
    await logoutViaAccount(acc.page);
    await loginViaUI(acc.page, cred.username, cred.password);
    await expect(acc.page.getByText("两步验证")).toBeVisible({ timeout: 20000 });
    await acc.page.getByLabel("验证码或恢复码").fill(recovery1);
    await acc.page.getByRole("button", { name: /验证并登录/ }).click();
    await expect(headerAccount(acc.page, cred.username)).toBeVisible({ timeout: 20000 });

    // 6.5 Reusing the same recovery code fails (single-use).
    await logoutViaAccount(acc.page);
    await loginViaUI(acc.page, cred.username, cred.password);
    await expect(acc.page.getByText("两步验证")).toBeVisible({ timeout: 20000 });
    await acc.page.getByLabel("验证码或恢复码").fill(recovery1);
    await acc.page.getByRole("button", { name: /验证并登录/ }).click();
    await expect(acc.page.getByText(/验证码不正确/).first()).toBeVisible({ timeout: 15000 });

    // 6.6 Log back in with the other recovery code, then disable 2FA (password + code).
    await acc.page.getByLabel("验证码或恢复码").fill(recovery2);
    await acc.page.getByRole("button", { name: /验证并登录/ }).click();
    await expect(headerAccount(acc.page, cred.username)).toBeVisible({ timeout: 20000 });

    await acc.page.goto("/account");
    await acc.page.getByRole("button", { name: /关闭双重验证/ }).click();
    const disableDialog = acc.page.getByRole("dialog", { name: "关闭双重验证" });
    await expect(disableDialog).toBeVisible({ timeout: 15000 });
    await disableDialog.getByLabel("当前密码", { exact: true }).fill(cred.password);
    await disableDialog.getByLabel("验证码或恢复码").fill(totpNow(secret));
    await disableDialog.getByRole("button", { name: "确认关闭" }).click();
    await expect(acc.page.getByText("双重验证已关闭")).toBeVisible({ timeout: 15000 });
    await expect(acc.page.getByText("未开启双重验证")).toBeVisible({ timeout: 15000 });

    await acc.ctx.close();
  });
});

// ===========================================================================
// 7. 忘记密码（无 SMTP）
// ===========================================================================
test.describe("账号 · 忘记密码（无 SMTP）", () => {
  test("任意邮箱通用成功+未配置邮件说明；bogus token 显示无效/过期与返回入口", async ({
    browser,
  }) => {
    const acc = await newClient(browser, "QA-Auth-Forgot");
    await acc.page.goto("/login");
    await acc.page.getByRole("button", { name: /忘记密码/ }).click();
    await acc.page.getByLabel("注册邮箱", { exact: true }).fill("nobody-" + uniq() + "@example.com");
    await acc.page.getByRole("button", { name: /发送重置链接/ }).click();

    // Generic success copy (never reveals whether the account exists).
    await expect(acc.page.getByText(/如果该邮箱已注册/)).toBeVisible({ timeout: 15000 });
    // No SMTP configured → explicit hint.
    await expect(acc.page.getByText(/尚未配置邮件服务/)).toBeVisible({ timeout: 15000 });

    // A bogus reset token surfaces invalid/expired + a way back.
    await acc.page.goto("/reset-password?token=bogus-token-123");
    await acc.page.getByLabel("新密码", { exact: true }).fill("ValidNewPass-123");
    await acc.page.getByLabel("确认新密码", { exact: true }).fill("ValidNewPass-123");
    await acc.page.getByRole("button", { name: "重置密码", exact: true }).click();
    await expect(acc.page.getByText(/无效或已过期/)).toBeVisible({ timeout: 15000 });
    await expect(acc.page.getByRole("link", { name: /返回登录/ })).toBeVisible({ timeout: 10000 });

    await acc.ctx.close();
  });
});

// ===========================================================================
// 8. 删除账号
// ===========================================================================
test.describe("账号 · 删除账号", () => {
  test("错误密码报错；成功后清登录态回首页；账号无法再登录；旧会话失效", async ({ browser }) => {
    const acc = await newClient(browser, "QA-Auth-Del");
    const cred = mkCred("qa");
    await registerViaUI(acc.page, cred);

    await acc.page.goto("/account");
    await acc.page.getByRole("button", { name: /删除账号/ }).click();
    const dialog = acc.page.getByRole("dialog", { name: "删除账号" });
    await expect(dialog).toBeVisible({ timeout: 15000 });

    // Wrong password → error.
    await dialog.getByLabel("当前密码", { exact: true }).fill("Wrong-Pass-0000");
    await dialog.getByLabel(/输入「删除」以确认/).fill("删除");
    await dialog.getByRole("button", { name: "永久删除" }).click();
    await expect(dialog.getByText("当前密码不正确").first()).toBeVisible({ timeout: 15000 });

    // Correct password → deleted, back home, guest header.
    await dialog.getByLabel("当前密码", { exact: true }).fill(cred.password);
    await dialog.getByRole("button", { name: "永久删除" }).click();
    await expect(acc.page.getByRole("link", { name: /登录.*注册/ })).toBeVisible({
      timeout: 20000,
    });

    // Old session is gone.
    const me = await acc.page.request.get(origin(acc.page) + "/api/auth/me");
    expect((await me.json()).user).toBeNull();

    // Cannot log in anymore.
    await acc.ctx.clearCookies();
    await acc.page.goto("/login");
    await fillLogin(acc.page, cred.username, cred.password);
    await acc.page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(acc.page.getByRole("alert").first()).toContainText("用户名或密码不正确", {
      timeout: 15000,
    });

    await acc.ctx.close();
  });
});

// ===========================================================================
// 9. 安全细节网络断言
// ===========================================================================
test.describe("账号 · 安全细节", () => {
  test("Cookie 属性 / no-store / 安全响应头 / CSRF / 密码不入 storage", async ({ browser }) => {
    const acc = await newClient(browser, "QA-Auth-Sec");
    const cred = mkCred("qa");
    await registerViaUI(acc.page, cred);

    // 9.1 Session cookie attributes.
    const cookies = await acc.ctx.cookies();
    const sess = cookies.find((c) => c.name === "td_session");
    expect(sess, "应存在 td_session Cookie").toBeTruthy();
    expect(sess!.httpOnly).toBe(true);
    expect(sess!.sameSite).toBe("Lax");
    expect(sess!.path).toBe("/");

    const base = origin(acc.page);

    // 9.2 /api/auth/me → Cache-Control: no-store.
    const me = await acc.page.request.get(base + "/api/auth/me");
    expect((me.headers()["cache-control"] || "").toLowerCase()).toContain("no-store");

    // 9.3 /api/auth/config → no-store + security headers.
    const cfg = await acc.page.request.get(base + "/api/auth/config");
    const h = cfg.headers();
    expect((h["cache-control"] || "").toLowerCase()).toContain("no-store");
    expect(h["content-security-policy"] || "").toContain("default-src 'self'");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["x-frame-options"]).toBe("DENY");

    // 9.4 CSRF: protected POST without X-Requested-With → 403 CSRF_FAILED.
    const csrf = await acc.page.request.post(base + "/api/account/sessions/revoke-others");
    expect(csrf.status()).toBe(403);
    expect((await csrf.json()).error.code).toBe("CSRF_FAILED");

    // 9.5 The plaintext password is nowhere in web storage.
    const dump = await acc.page.evaluate(() => {
      const dumpStore = (s: Storage) => {
        const o: Record<string, string> = {};
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i);
          if (k) o[k] = s.getItem(k) ?? "";
        }
        return o;
      };
      return JSON.stringify({ local: dumpStore(localStorage), session: dumpStore(sessionStorage) });
    });
    expect(dump).not.toContain(cred.password);

    await acc.ctx.close();
  });
});
