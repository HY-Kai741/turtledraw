import { test, expect, Browser } from "@playwright/test";
import {
  collectErrors,
  createRoomViaUI,
  joinRoomViaUI,
} from "./_helpers";

const uniq = () => Math.floor(Math.random() * 1e6).toString(36);

test.describe("首页与大厅", () => {
  test("创建房间 → 大厅；第二人用房间码加入 → 双方可见；房主改设置另一侧同步；第三人加入；不存在房间码报错", async ({
    browser,
  }: {
    browser: Browser;
  }) => {
    const tag = uniq();
    const hostNick = `房主${tag}`;
    const guestNick = `客人${tag}`;
    const thirdNick = `路人${tag}`;

    // --- Host context ---
    const hostCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const homeErrors = collectErrors(hostPage);

    // Home loads clean and shows the creation entry point.
    await hostPage.goto("/");
    await expect(hostPage.getByRole("heading", { level: 1 })).toContainText("让乌龟替你画");
    await expect(hostPage.getByRole("button", { name: /创建房间/ })).toBeVisible();

    const code = await createRoomViaUI(hostPage, hostNick);
    expect(code).toMatch(/^[A-Z0-9]{5}$/);

    // Host sees itself as host badge in lobby.
    await expect(hostPage.getByText("入座画师")).toBeVisible();
    await expect(hostPage.getByText(hostNick).first()).toBeVisible();
    await expect(hostPage.getByText("房主").first()).toBeVisible();

    // --- Guest context joins via code ---
    const guestCtx = await browser.newContext();
    const guestPage = await guestCtx.newPage();
    await joinRoomViaUI(guestPage, code, guestNick);

    // Both sides see two seats.
    await expect(hostPage.getByText(guestNick).first()).toBeVisible({ timeout: 15000 });
    await expect(guestPage.getByText(hostNick).first()).toBeVisible({ timeout: 15000 });
    await expect(hostPage.getByText(/2 \/ 8 已入座/)).toBeVisible();

    // --- Host changes a setting; guest side syncs ---
    // Default roundSeconds = 90; one +15 step → 105.
    await hostPage.getByRole("button", { name: "回合时长增加" }).click();
    await expect(guestPage.getByText("105 秒").first()).toBeVisible({ timeout: 15000 });

    // Refresh the guest lobby → setting persists (server-authoritative).
    await guestPage.reload();
    await expect(guestPage.getByText(hostNick).first()).toBeVisible({ timeout: 15000 });
    await expect(guestPage.getByText("105 秒").first()).toBeVisible({ timeout: 15000 });

    // --- Third player joins ---
    const thirdCtx = await browser.newContext();
    const thirdPage = await thirdCtx.newPage();
    await joinRoomViaUI(thirdPage, code, thirdNick);
    await expect(hostPage.getByText(thirdNick).first()).toBeVisible({ timeout: 15000 });
    await expect(hostPage.getByText(/3 \/ 8 已入座/)).toBeVisible();

    // --- Nonexistent room code → visible error on join form ---
    const errCtx = await browser.newContext();
    const errPage = await errCtx.newPage();
    await errPage.goto("/");
    await errPage.getByRole("button", { name: /加入房间/ }).click();
    await errPage.getByPlaceholder("比如：小龟").fill(`迷路${tag}`);
    await errPage.getByPlaceholder("K7M2Q").fill("ZZZZZ");
    await errPage.getByRole("button", { name: "入座", exact: true }).click();
    const alert = errPage.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 15000 });
    await expect(alert).toContainText("房间不存在");

    // No uncaught console errors on the host home→lobby path.
    expect(homeErrors, homeErrors.join("\n")).toEqual([]);

    await hostCtx.close();
    await guestCtx.close();
    await thirdCtx.close();
    await errCtx.close();
  });
});
