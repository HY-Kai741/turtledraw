import { test, expect } from "@playwright/test";

// Minimal smoke: the built frontend is served and the home page renders.
test("首页可加载且无控制台错误（smoke）", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("让乌龟替你画");
  await expect(page.getByRole("button", { name: /创建房间/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /每日一题/ })).toBeVisible();

  expect(errors, `控制台错误：${errors.join("\n")}`).toEqual([]);
});
