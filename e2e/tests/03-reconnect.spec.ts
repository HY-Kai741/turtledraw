import { test, expect, Browser } from "@playwright/test";
import {
  createRoomViaUI,
  joinRoomViaUI,
  startGame,
  waitRoomReady,
} from "./_helpers";

const uniq = () => Math.floor(Math.random() * 1e6).toString(36);

test.describe("断线重连（刷新恢复）", () => {
  test("大厅刷新恢复身份与房间", async ({ page }) => {
    const nick = `大厅龟${uniq()}`;
    const code = await createRoomViaUI(page, nick);
    await expect(page.getByText(nick).first()).toBeVisible();

    await page.reload();
    // Still in the same lobby (identity restored from sessionStorage), not home.
    await expect(page).toHaveURL(new RegExp(`/lobby/${code}$`), { timeout: 20000 });
    await expect(page.getByText(nick).first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("入座画师")).toBeVisible();
  });

  test("游戏室刷新自动恢复身份与房间状态", async ({ browser }: { browser: Browser }) => {
    const tag = uniq();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();

    const code = await createRoomViaUI(hostPage, `主${tag}`);
    await joinRoomViaUI(guestPage, code, `客${tag}`);
    await expect(hostPage.getByText(`客${tag}`).first()).toBeVisible({ timeout: 15000 });
    await startGame(hostPage);
    await waitRoomReady(hostPage);
    await waitRoomReady(guestPage);

    // Reload the guest room page: it must re-identify and recover the room,
    // not bounce to home.
    await guestPage.reload();
    await expect(guestPage).toHaveURL(new RegExp(`/room/${code}$`), { timeout: 20000 });
    await waitRoomReady(guestPage);
    // Still shows a live room (either drawer or guesser panel).
    const hasDrawer = (await guestPage.getByText("你的秘密词").count()) > 0;
    const hasGuessUi = (await guestPage.locator("#guess-input").count()) > 0;
    expect(hasDrawer || hasGuessUi).toBeTruthy();

    // Host can also reload repeatedly.
    await hostPage.reload();
    await expect(hostPage).toHaveURL(new RegExp(`/room/${code}$`), { timeout: 20000 });
    await waitRoomReady(hostPage);

    await hostCtx.close();
    await guestCtx.close();
  });
});
