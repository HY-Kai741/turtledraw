import { test, expect, Browser, Page } from "@playwright/test";
import {
  createRoomViaUI,
  joinRoomViaUI,
  startGame,
  waitRoomReady,
  resolveRoles,
} from "./_helpers";

const uniq = () => Math.floor(Math.random() * 1e6).toString(36);
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

async function assertNoHScroll(page: Page, label: string) {
  const res = await page.evaluate(() => ({
    se: document.documentElement.scrollWidth,
    ce: document.documentElement.clientWidth,
    sb: document.body.scrollWidth,
  }));
  expect(
    res.se,
    `${label}: document 横向溢出 (scrollWidth=${res.se} > clientWidth=${res.ce})`,
  ).toBeLessThanOrEqual(res.ce + 1);
  expect(res.sb, `${label}: body 横向溢出 (${res.sb} > ${res.ce})`).toBeLessThanOrEqual(
    res.ce + 1,
  );
}

test.describe("响应式与可访问性", () => {
  test("首页/大厅/每日/作品墙 在 390×844 与 1440×900 无横向溢出", async ({
    browser,
  }: {
    browser: Browser;
  }) => {
    for (const vp of [PHONE, DESKTOP]) {
      const ctx = await browser.newContext({ viewport: vp });
      const page = await ctx.newPage();
      const tag = uniq();

      await page.goto("/");
      await expect(page.getByRole("button", { name: /创建房间/ })).toBeVisible();
      await assertNoHScroll(page, `首页 ${vp.width}`);

      // Keyboard reaches an interactive control.
      let reachable = false;
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press("Tab");
        const tagName = await page.evaluate(() => document.activeElement?.tagName || "");
        if (["BUTTON", "A", "INPUT", "TEXTAREA", "SELECT"].includes(tagName)) {
          reachable = true;
          break;
        }
      }
      expect(reachable, "首页应可通过 Tab 到达主要操作").toBeTruthy();

      // Lobby at this viewport.
      await createRoomViaUI(page, `视口${tag}${vp.width}`);
      await expect(page.getByText("入座画师")).toBeVisible();
      const startBtn = page.getByRole("button", { name: /开始游戏/ });
      await expect(startBtn).toBeVisible();
      await assertNoHScroll(page, `大厅 ${vp.width}`);

      // On mobile the action bar is pinned so 开始游戏 is reachable without
      // scrolling past all 8 seats.
      if (vp.width === 390) {
        const box = await startBtn.boundingBox();
        expect(box).toBeTruthy();
        expect(box!.y, "开始游戏应在手机首屏内").toBeLessThan(vp.height);
        expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 2);
      }

      await page.goto("/daily");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("今日题目", {
        timeout: 20000,
      });
      await assertNoHScroll(page, `每日题 ${vp.width}`);

      await page.goto("/gallery");
      await expect(page.getByRole("heading", { level: 1 })).toContainText("作品墙", {
        timeout: 20000,
      });
      await assertNoHScroll(page, `作品墙 ${vp.width}`);

      await ctx.close();
    }
  });

  test("游戏室（猜词者与程序员）在移动与桌面均无横向溢出且关键控件可见", async ({
    browser,
  }: {
    browser: Browser;
  }) => {
    const tag = uniq();
    const hostCtx = await browser.newContext({ viewport: PHONE });
    const guestCtx = await browser.newContext({ viewport: PHONE });
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();

    const code = await createRoomViaUI(hostPage, `小屏主${tag}`);
    await joinRoomViaUI(guestPage, code, `小屏客${tag}`);
    await expect(hostPage.getByText(`小屏客${tag}`).first()).toBeVisible({ timeout: 15000 });
    await startGame(hostPage);
    await waitRoomReady(hostPage);
    await waitRoomReady(guestPage);

    const { drawer, guesser } = await resolveRoles(hostPage, guestPage);

    // Mobile: no overflow, key controls present.
    await assertNoHScroll(drawer, "游戏室-程序员 390");
    await assertNoHScroll(guesser, "游戏室-猜词者 390");
    await expect(drawer.getByRole("button", { name: /^运行/ })).toBeVisible();
    await expect(guesser.locator("#guess-input")).toBeVisible();

    // Desktop: resize both and re-check.
    await drawer.setViewportSize(DESKTOP);
    await guesser.setViewportSize(DESKTOP);
    await drawer.waitForTimeout(300);
    await assertNoHScroll(drawer, "游戏室-程序员 1440");
    await assertNoHScroll(guesser, "游戏室-猜词者 1440");

    await hostCtx.close();
    await guestCtx.close();
  });

  test("prefers-reduced-motion 下首页可用、无控制台错误", async ({ browser }: { browser: Browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce", viewport: PHONE });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("让乌龟替你画");
    await expect(page.getByRole("button", { name: /创建房间/ })).toBeVisible();
    // The primary entry still works under reduced motion.
    await page.getByRole("button", { name: /创建房间/ }).click();
    await expect(page.getByPlaceholder("比如：小龟")).toBeVisible();
    await assertNoHScroll(page, "reduced-motion 首页");
    expect(errors, errors.join("\n")).toEqual([]);

    await ctx.close();
  });
});
