import { test, expect, Browser } from "@playwright/test";
import * as fs from "fs";
import {
  WsCapture,
  createRoomViaUI,
  joinRoomViaUI,
  startGame,
  waitRoomReady,
  resolveRoles,
  drawProgram,
  waitForStrokes,
  guess,
} from "./_helpers";

const uniq = () => Math.floor(Math.random() * 1e6).toString(36);
const PROGRAM = "落笔\n前进 70\n右转 90\n前进 70";

test.describe("作品墙", () => {
  test("完成一轮对局后出现卡片；详情回放/源代码/下载 SVG/复制指令；分页计数合理", async ({
    browser,
  }: {
    browser: Browser;
  }) => {
    test.setTimeout(120_000);
    const tag = uniq();
    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();
    const hostCap = new WsCapture().attach(hostPage);
    const guestCap = new WsCapture().attach(guestPage);
    const capFor = (p: typeof hostPage) => (p === hostPage ? hostCap : guestCap);

    const code = await createRoomViaUI(hostPage, `藏家${tag}`);
    await joinRoomViaUI(guestPage, code, `看客${tag}`);
    await expect(hostPage.getByText(`看客${tag}`).first()).toBeVisible({ timeout: 15000 });
    await startGame(hostPage);
    await waitRoomReady(hostPage);
    await waitRoomReady(guestPage);

    const r = await resolveRoles(hostPage, guestPage);
    const dCap = capFor(r.drawer);
    await dCap.waitForState((s) => s.phase === "drawing" && !!s.round?.word);
    const word: string = dCap.latest().round.word;

    await drawProgram(r.drawer, PROGRAM);
    await waitForStrokes(r.drawer, 1);
    await r.guesser.waitForTimeout(400);
    await guess(r.guesser, word);
    // Round ends (all guessed) → gallery item saved server-side.
    await hostCap.waitForState((s) => s.phase === "round_end", 25000);

    // Open the gallery in a fresh page.
    const galCtx = await browser.newContext();
    const galPage = await galCtx.newPage();
    await galPage.goto("/gallery");
    await expect(galPage.getByRole("heading", { level: 1 })).toContainText("作品墙", {
      timeout: 20000,
    });

    const cards = galPage.getByRole("button").filter({ hasText: "条指令" });
    await expect(cards.first()).toBeVisible({ timeout: 20000 });
    // The freshly drawn word appears among the cards.
    await expect(galPage.getByText(word).first()).toBeVisible();

    // "已展示 X / Y 件" counter is present and sane.
    const counter = galPage.getByText(/已展示 \d+ \/ \d+ 件/);
    await expect(counter).toBeVisible();
    const counterText = await counter.innerText();
    const m = counterText.match(/已展示 (\d+) \/ (\d+) 件/)!;
    expect(Number(m[1])).toBeGreaterThanOrEqual(1);
    expect(Number(m[2])).toBeGreaterThanOrEqual(Number(m[1]));

    // Open the newest card's detail modal.
    await cards.first().click();
    const dialog = galPage.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(dialog.getByText("作者")).toBeVisible();
    // Replay canvas inside the modal has strokes.
    await expect
      .poll(async () => dialog.locator('svg path').count(), { timeout: 15000 })
      .toBeGreaterThan(0);

    // Source code toggle shows the drawer's program.
    await dialog.getByText(/查看源代码/).click();
    await expect(dialog.locator("pre")).toContainText("落笔", { timeout: 10000 });

    // Copy commands reports a result via toast (success or graceful fallback).
    await dialog.getByRole("button", { name: /复制指令/ }).click();
    await expect(galPage.getByText(/指令已复制|复制失败/).first()).toBeVisible({ timeout: 10000 });

    // Download SVG and verify the file actually contains an <svg>.
    const [download] = await Promise.all([
      galPage.waitForEvent("download", { timeout: 15000 }),
      dialog.getByRole("button", { name: /^SVG$/ }).click(),
    ]);
    const dlPath = await download.path();
    expect(dlPath).toBeTruthy();
    const svg = fs.readFileSync(dlPath!, "utf8");
    expect(svg).toContain("<svg");
    expect(svg.length).toBeGreaterThan(50);

    await galCtx.close();
    await hostCtx.close();
    await guestCtx.close();
  });
});
