# QA Auth Worker — 账号体系端到端与联调修复

你是「龟画 TurtleDraw」账号体系的 QA 工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区，HEAD `01a9f97`）。允许修改：`e2e/**`、`web/src/**`、`server/**`、`README.md`、`docs/**`（仅补 QA 报告/必要规范澄清）；不要运行 git 提交；不要杀不是自己启动的进程（用独立端口 `:18091`、数据目录 `server/tmp-qa-auth-data`，清理自己的进程与数据；18088 等端口可能被占用）。有独立安全审查 worker 并行只读审查，你只做 QA 与修复。

先读：`docs/auth-design.md`（规范，已包含 `/api/auth/me` 游客 200 的更新）、`docs/protocol.md`、`docs/ui-brief.md`、`design.md`、`e2e/QA_REPORT.md`、`e2e/playwright.config.ts`、`e2e/tests/_helpers.ts`、`web/src/pages/{LoginPage,ResetPasswordPage,AccountPage}.tsx`、`web/src/store/auth.ts`、`web/src/lib/api.ts`、`server/internal/httpapi/{auth_handlers,middleware,server}.go`、`server/internal/auth/*` 足够理解选择器与流程。

## 背景（协调者已做）
- 后端/前端/发布三 worker 已完成并整合；协调者本地跑过：`go test ./...`、`npm test`（vitest 6/6）、`npm run build` 全绿；E2E 在整合版上 15/16 通过，唯一失败为 `04-daily`：用户本机 Chrome 注入的 Kaspersky 扩展脚本触发 CSP violation，被测试的「无控制台错误」断言捕获（`http://gc.kis.v2.scr.kaspersky-labs.com/... violates script-src 'self'`）。这是测试环境扩展噪声，不是应用 bug（也证明 CSP 生效）——请在测试侧稳健处理：优先在 `playwright.config.ts` 的 `use.launchOptions.args` 加 `--disable-extensions` / `--disable-component-extensions-with-background-pages` 等；若仍出现，则在收集 console error 的 helper 中仅忽略明确来自第三方浏览器扩展/`chrome-extension://`/已知扩展域名的 CSP 注入消息，**不得忽略应用自身的 console error / CSP violation / 4xx/5xx**，并在 helper 注释说明。修后在干净启动下跑全套 E2E。

## 任务 1：真实浏览器联调与账号 E2E（新增 `e2e/tests/09-auth.spec.ts` 或拆分）

用独立端口 `:18091` 启动当前构建（`cd server && go build -o bin/turtledraw.exe ./cmd/turtledraw`；`ADDR=:18091 DATA_DIR=./tmp-qa-auth-data WEB_DIR=../web/dist GAME_TICK_MS=100 ./bin/turtledraw.exe`；前端先 `npm run build`）。服务未配置 SMTP（默认）。浏览器用现有 Playwright 配置（Chrome）。必须真实跑通并断言：

1. **注册与登录态**：首页点击「登录 / 注册」→ `/login` → 切「注册」→ 填唯一用户名/邮箱/密码 → 成功自动登录并跳转；头部出现 `@username`；刷新后仍登录（`/api/auth/me`）；退出登录后头部恢复「登录 / 注册」，`/account` 访问被重定向到 `/login`。
2. **登录方式与错误**：错误密码显示统一的中文错误且不泄露账号是否存在；用户名登录与邮箱登录（含大小写）均成功；弱口令注册被拒并显示 `WEAK_PASSWORD` 文案；重复用户名/邮箱被拒；2 次密码不一致前端拦截。
3. **账号页**：`/account` 展示用户名、邮箱、注册日期、统计（初始为 0）、空作品状态；支持 390×844 与 1440×900 无横向溢出，控制台无应用错误。
4. **每日题归属跨设备**：上下文 A 注册并完成今日每日题（可复用 `04-daily` 的取题思路：从页面 + `server/internal/content/daily.json` 计算今日题；模拟提交或 UI 填参考指令）；上下文 B（新浏览器上下文，无 localStorage clientId）用同一账号登录 → `/daily` 显示已通过/解锁参考答案（`youPassed` 按 userID）。作品墙归属：完成一轮对局后 `/account` 最近作品出现该作品（可结合已有 full-game helper 或直接 API+UI 混合验证，但账号与页面真实渲染必须走浏览器）。
5. **修改密码与会话撤销**：上下文 A、B 同时登录同一账号；A 修改密码（错误当前密码先报错，再正确修改）→ B 的受保护请求/刷新后变为未登录；A 仍登录；会话列表显示设备，能「退出其他所有设备」、能撤销单个非当前会话；当前设备退出后回登录态。
6. **TOTP 双重验证**：在 `/account`「生成密钥」→ 读出页面上的 secret/otpauth（若页面只显示一次，用 DOM 读取）→ 用 Node `crypto` 按 RFC 6238（HMAC-SHA1/6 位/30s）生成当前码 → 页面输入启用 → 页面展示 10 个恢复码（记录至少 2 个）→ 退出登录 → 用密码登录 → 出现 2FA 步骤 → 输入错误码报错 → 输入正确 TOTP 码成功登录并在 `/account` 显示 2FA 已启用 → 退出 → 用恢复码登录成功；再用同一恢复码应失败；在 `/account` 用密码 + 验证码关闭 2FA 成功。
7. **忘记密码（无 SMTP）**：`/login` 忘记密码输入任意邮箱 → 始终显示通用成功提示，同时因 `smtpEnabled=false` 给出「未配置邮件服务」说明；不暴露账号是否存在。`/reset-password?token=bogus` 显示无效/过期与返回入口。
8. **删除账号**：在 `/account` 危险区域弹窗，需当前密码（如有 2FA 再填码）与确认；错误密码报错，成功删除后清除登录态并回首页；该账号无法再登录；旧会话不可用。
9. **安全细节网络断言**（可在 Playwright 中通过 `page.request`/context cookies 检查）：注册后 Cookie `td_session` 为 `httpOnly`、`sameSite` Lax、`path=/`；`/api/auth/me`、`/api/auth/config` 响应含 `Cache-Control: no-store`；响应头含 CSP / `X-Content-Type-Options: nosniff` / `X-Frame-Options: DENY`；POST `/api/account/sessions/revoke-others` 不带 `X-Requested-With` 直接 API 调用返回 403。密码明文不出现在 `localStorage`/`sessionStorage`。
10. **既有功能回归**：原有 16 项 E2E 全部保持通过（含无控制台错误、完整对局、每日题、作品墙、响应式、终态浮层）。注意修复 04-daily 的扩展噪声问题（见背景），不得削弱其他断言。

## 任务 2：发现并修复（最小、成比例）

- 上述流程中遇到的真实 UI/UX/协议 bug（如错误文案、焦点、重复提交、2FA 步骤状态残留、React 警告导致 console error、`/account` 移动端溢出、Tab 焦点、刷新竞态等）直接修复并重跑；涉及后端逻辑的补后端测试；涉及规范偏差同步 `docs/auth-design.md` 并说明。不要做大重构；不要降低安全要求（例如不得为通过测试放宽 CSRF/Cookie/限速）。
- 若发现 `README.md` 账号章节与实际实现不一致（环境变量、CLI、行为），一并修正。

## 验证与交付

全部执行并贴真实结果：
```bash
cd server && go vet ./... && go test ./... -count=1
cd web && npm test && npm run build
# 独立端口启动构建后的服务后：
cd e2e && npx playwright test        # 期望：原有 16 + 新增全部通过
```
写 `e2e/QA_REPORT.md` 追加「账号体系 QA」章节：新增用例清单与结果、发现并修复的问题（文件+说明）、未验证项（如 SMTP 实际发信、真实 Linux 宿主 docker 等）、测试环境扩展噪声处理方式。最终报告简洁汇总改动文件与结果。不要提交 git。
