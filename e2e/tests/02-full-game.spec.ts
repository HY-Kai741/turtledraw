import { test, expect, Browser } from "@playwright/test";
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

const PROGRAM = "落笔\n前进 80\n右转 90\n前进 80";

test.describe("完整对局（2 人）", () => {
  test("开局 → 画 → 猜错 → 猜中 → round_end → 第 2 轮 → game_over → 再来一局", async ({
    browser,
  }: {
    browser: Browser;
  }) => {
    test.setTimeout(150_000);
    const tag = uniq();
    const hostNick = `画师甲${tag}`;
    const guestNick = `画师乙${tag}`;

    const hostCtx = await browser.newContext();
    const guestCtx = await browser.newContext();
    const hostPage = await hostCtx.newPage();
    const guestPage = await guestCtx.newPage();

    // Attach WS captures BEFORE any navigation.
    const hostCap = new WsCapture().attach(hostPage);
    const guestCap = new WsCapture().attach(guestPage);
    const capFor = (p: typeof hostPage) => (p === hostPage ? hostCap : guestCap);

    const code = await createRoomViaUI(hostPage, hostNick);
    await joinRoomViaUI(guestPage, code, guestNick);
    await expect(hostPage.getByText(guestNick).first()).toBeVisible({ timeout: 15000 });

    // ---- Start the game ----
    await startGame(hostPage);
    await waitRoomReady(hostPage);
    await waitRoomReady(guestPage);

    // ---- Round 1: resolve roles ----
    const r1 = await resolveRoles(hostPage, guestPage);
    const drawer1Cap = capFor(r1.drawer);

    // Privacy: while drawing, the guesser must never receive the secret word.
    await drawer1Cap.waitForState((s) => s.phase === "drawing" && !!s.round?.word);
    const word1: string = drawer1Cap.latest().round.word;
    expect(word1.length).toBeGreaterThan(0);

    const guesserLatest = guestCap === capFor(r1.guesser) ? guestCap.latest() : hostCap.latest();
    void guesserLatest;
    // Find the guesser's current drawing snapshot.
    const gCap = capFor(r1.guesser);
    const gState = await gCap.waitForState((s) => s.phase === "drawing");
    expect(gState.round.word, "猜词者在 drawing 阶段不应拿到秘密词").toBeNull();
    // No raw frame received by the guesser so far may contain the word.
    expect(
      gCap.raw.some((f) => f.includes(word1)),
      "猜词者的 WebSocket 帧不应包含秘密词",
    ).toBe(false);
    // The guesser's visible text must not reveal the word either.
    expect(await r1.guesser.locator("body").innerText()).not.toContain(word1);

    // ---- Drawer draws; both canvases get strokes ----
    await drawProgram(r1.drawer, PROGRAM);
    await waitForStrokes(r1.drawer, 1);
    await waitForStrokes(r1.guesser, 1);

    await r1.guesser.screenshot({ path: "screenshots/02-guesser-round1.png" });

    // ---- Wrong guess shows in the error stream ----
    const wrong = `不对${tag}`;
    await guess(r1.guesser, wrong);
    await expect(r1.guesser.getByText(wrong).first()).toBeVisible({ timeout: 15000 });
    await r1.guesser.waitForTimeout(700); // stay under the 2/sec guess rate limit

    // ---- Correct guess ends the round ----
    await guess(r1.guesser, word1);
    await expect(r1.guesser.getByText("猜中了").first()).toBeVisible({ timeout: 15000 });

    const endState1 = await hostCap.waitForState((s) => s.phase === "round_end");
    expect(endState1.lastRound.reason).toBe("all_guessed");
    expect(endState1.lastRound.word).toBe(word1);
    const d1 = endState1.lastRound.deltas as { playerId: string; delta: number }[];
    const positive = d1.filter((x) => x.delta > 0).length;
    expect(positive, "应有猜中者与程序员的得分").toBeGreaterThanOrEqual(2);

    // Overlay shows the answer + score deltas on both clients.
    await expect(hostPage.getByText("答案是").first()).toBeVisible({ timeout: 15000 });
    await expect(guestPage.getByText("答案是").first()).toBeVisible({ timeout: 15000 });
    await expect(hostPage.getByText(word1).first()).toBeVisible();

    // ---- Host advances to round 2 ----
    await hostPage.getByRole("button", { name: /下一轮/ }).click();
    await hostCap.waitForState((s) => s.phase === "drawing" && s.round?.number === 2);

    const r2 = await resolveRoles(hostPage, guestPage);
    const drawer2Cap = capFor(r2.drawer);
    await drawer2Cap.waitForState((s) => s.phase === "drawing" && s.round?.number === 2 && !!s.round?.word);
    const word2: string = drawer2Cap.latest().round.word;
    expect(word2.length).toBeGreaterThan(0);

    await drawProgram(r2.drawer, "落笔\n画圆 90");
    await waitForStrokes(r2.drawer, 1);
    await waitForStrokes(r2.guesser, 1);

    await r2.guesser.waitForTimeout(300);
    await guess(r2.guesser, word2);
    await hostCap.waitForState((s) => s.phase === "round_end", 25000);

    // Host ends the last round → game over.
    await hostPage.getByRole("button", { name: /下一轮/ }).click();
    const over = await hostCap.waitForState((s) => s.phase === "game_over", 25000);

    await expect(hostPage.getByText("本局终章").first()).toBeVisible({ timeout: 15000 });
    await expect(guestPage.getByText("本局终章").first()).toBeVisible({ timeout: 15000 });
    await expect(hostPage.getByText("冠军").first()).toBeVisible();
    await expect(hostPage.getByRole("button", { name: /再来一局/ })).toBeVisible();
    // Everyone's cumulative score is present in the final state.
    expect(over.players.some((p: any) => p.score > 0)).toBe(true);

    await hostPage.screenshot({ path: "screenshots/02-game-over.png" });

    // ---- Play again → back to lobby with zeroed scores ----
    await hostPage.getByRole("button", { name: /再来一局/ }).click();
    await hostPage.waitForURL(new RegExp(`/lobby/${code}$`), { timeout: 20000 });
    await expect(guestPage).toHaveURL(new RegExp(`/lobby/${code}$`), { timeout: 20000 });
    const lobbyState = await hostCap.waitForState((s) => s.phase === "lobby", 20000);
    expect(lobbyState.players.every((p: any) => p.score === 0)).toBe(true);
    await expect(hostPage.getByText(hostNick).first()).toBeVisible();

    await hostCtx.close();
    await guestCtx.close();
  });
});
