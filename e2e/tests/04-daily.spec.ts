import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

interface RawProblem {
  title: string;
  hint: string;
  allowed: string[];
  maxCommands: number;
  commands: string;
}

function loadProblems(): RawProblem[] {
  const p = path.resolve(process.cwd(), "../server/internal/content/daily.json");
  return JSON.parse(fs.readFileSync(p, "utf8")) as RawProblem[];
}

test.describe("每日一题", () => {
  test("加载 → 错误程序未通过且不泄露 → 参考指令提交通过 → 星级/参考答案/统计 → 刷新仍 youPassed", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push("pageerror: " + String(e)));

    await page.goto("/daily");
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toContainText("今日题目", { timeout: 20000 });

    // Resolve today's problem from the page title + bundled bank, so the test
    // works regardless of the machine's UTC+8 date.
    const title = (await h1.innerText()).replace(/^.*今日题目[:：]\s*/, "").trim();
    const problem = loadProblems().find((p) => p.title === title);
    expect(problem, `daily.json 中找不到今日题目「${title}」`).toBeTruthy();

    // Before passing, the reference answer must not be visible.
    await expect(page.getByText("参考答案").first()).toHaveCount(0);

    // Switch the editor into text mode.
    const textBtn = page.getByRole("button", { name: "文本", exact: true });
    if ((await textBtn.getAttribute("aria-pressed")) !== "true") await textBtn.click();
    const editor = page.getByLabel("龟语代码编辑器");

    // 1) Wrong program → 未通过, no answer leaked.
    await editor.fill("前进 1");
    await page.getByRole("button", { name: /提交答案/ }).click();
    await expect(page.getByText("未通过").first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("参考答案").first()).toHaveCount(0);

    // 2) Empty program → submit disabled.
    await page.getByRole("button", { name: "清空", exact: true }).click();
    await expect(page.getByRole("button", { name: /提交答案/ })).toBeDisabled();

    // 3) Submit the reference solution → pass with stars + stats.
    await editor.fill(problem!.commands);
    await page.getByRole("button", { name: /提交答案/ }).click();
    await expect(page.getByText("完成").first()).toBeVisible({ timeout: 25000 });
    await expect(page.getByText(/★/).first()).toBeVisible();
    await expect(page.getByText("相似度").first()).toBeVisible();

    // "N 人通过" / "今日 N 次尝试" pills should reflect this attempt.
    await expect(page.getByText(/人通过/)).toBeVisible();
    const passesText = await page.getByText(/人通过/).first().innerText();
    const passNum = Number((passesText.match(/(\d+)/) || [])[1]);
    expect(passNum).toBeGreaterThanOrEqual(1);

    // Reference answer is now viewable.
    const solToggle = page.getByText(/查看参考答案|展开/).first();
    if ((await solToggle.count()) > 0) await solToggle.click();
    await expect(page.locator("pre").first()).toContainText("落笔", { timeout: 10000 });

    // 4) Reload → same clientId keeps youPassed; solution stays available.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("今日题目", {
      timeout: 20000,
    });
    await expect(page.getByText(/你已通过/).first()).toBeVisible({ timeout: 15000 });

    expect(errors, errors.join("\n")).toEqual([]);
  });
});
