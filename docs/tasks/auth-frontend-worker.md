# Auth Frontend Worker — 登录、注册、账号安全页

你是「龟画 TurtleDraw」账号体系的前端实现工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区）。你只能修改 `web/src/**`，**但不得修改**：`web/src/lib/interp.ts`、`web/src/lib/interp.test.ts`（若存在）、`web/package.json`、`web/package-lock.json`、`web/vitest.config.ts`（由发布 worker 并行修改），也不要改 `server/**`、`e2e/**`、`docs/**`、`design.md`、根目录文件；不要运行 git 提交。不要新增 npm 依赖（不引入二维码库；TOTP 用密钥文本 + otpauth URI 复制即可）。

先完整阅读：`design.md`（视觉基准）、`docs/ui-brief.md`（设计系统/组件/brief 页面规范）、`docs/auth-design.md`（**接口、字段、错误码、流程的唯一规范**；后端由另一 worker 并行实现，按契约对接）、`docs/protocol.md`，以及现有 `web/src/{App.tsx,lib/api.ts,lib/types.ts,store/room.ts,components/layout/SiteHeader.tsx,pages/HomePage.tsx,pages/DailyPage.tsx}` 与 `components/ui/*`（复用 DialoguePanel / Nameplate / ChoiceButton / InfoCard / Modal / Toast / SceneStage / Button 等，不要重造）。注意现有 `types.ts` 已有 `AuthResponse` 是房间身份，新账号类型请用 `User`/`AccountStats`/`SessionInfo`/`AuditEvent`/`AuthMeResponse` 等避免命名冲突。

## 必须实现

1. **网络层**（`lib/api.ts`、`lib/types.ts`）：
   - `request` 统一加 `X-Requested-With: turtledraw` 与 `credentials: "same-origin"`；支持 `DELETE` 方法；解析错误码/状态与 `Retry-After`（若响应头存在，放入 `ApiError.retryAfterSec` 可选字段）。
   - 补齐 `docs/auth-design.md` §8 全部方法与类型：`getAuthConfig`、`register`、`login`（返回 `{user}` 或 `{twoFactorRequired, challengeToken}` 的联合类型）、`login2fa`、`logout`、`forgotPassword`、`resetPassword`、`getMe`、`getSessions`、`revokeSession`、`revokeOtherSessions`、`changePassword`、`getAudit`、`setup2fa`、`enable2fa`、`disable2fa`、`deleteAccount`。保持现有所有 API 方法兼容。
   - `getMe` 收到 401 视为未登录（由 store 处理，不抛全局错误）。
2. **认证状态**（新 `store/auth.ts`，Zustand）：`user: User | null`、`status: "loading" | "ready" | "error"`、`stats/recentWorks`、`load()`（挂载时 `GET /api/auth/me`；401→未登录；网络错误→视为未登录但保留可重试提示）、`setAuth/refresh/logout/clear`。在 `App.tsx` 根部初始化一次（`useEffect`）。所有页面/头部共享。
3. **头部与入口**（`SiteHeader.tsx` 等）：
   - 未登录：右侧链接/按钮「登录 / 注册」→ `/login`（保留当前页作为 `state.from`）。
   - 已登录：显示用户胶囊（首字头像 + `@username`，链接到 `/account`）；移动端也要可见且不溢出。不要破坏现有 `right/onHelp` 用法与各页面布局。
   - `HomePage` 创建/加入房间表单：若已登录且昵称为空，默认填入 `user.username`（仍可编辑）；未登录行为不变。
4. **`/login` 页面**（`pages/LoginPage.tsx`，路由 `/login`）：视觉小说风（`SceneStage variant="harbor"`，Lora 标题、DialoguePanel 阿龟提示、深色玻璃表单卡片、ChoiceButton/Button 交互，遵循 design.md 的色板/圆角/细描边/L 形角线，不出现粗边框、纯黑、像素风）。功能：
   - 标签切换「登录 / 注册」。
   - 登录：identifier（用户名或邮箱）+ password（可切换显示）、提交 → 成功 `refresh` 后跳转 `location.state.from` 或 `/`；返回 `twoFactorRequired` 时切到 2FA 步骤（提示打开验证器输入 6 位码或恢复码，输入框 `autocomplete="one-time-code"`，提交 `login2fa`，支持「返回重新输入密码」）；错误按 `code` 给出友好中文（`INVALID_CREDENTIALS`、`ACCOUNT_LOCKED` 显示剩余等待（Retry-After）、`RATE_LIMITED`、`CHALLENGE_EXPIRED`、`INVALID_2FA_CODE` 等），不泄露账号是否存在。
   - 注册：username、email、password、confirm；前端校验与服务端一致（用户名 3–20、邮箱格式、密码 ≥10 且两次一致；确认密码不发送）；提交 → 自动登录并跳转；显示 `USERNAME_TAKEN`/`EMAIL_TAKEN`/`WEAK_PASSWORD` 等错误于对应字段或表单顶部；若 `config.registrationEnabled=false` 隐藏/禁用注册并说明。
   - 忘记密码：邮箱输入，提交后始终显示「如果该邮箱已注册，我们已发送重置链接」；若 `config.smtpEnabled=false` 额外提示「本站尚未配置邮件服务，请联系管理员重置」。
   - 加载中禁用按钮/防重复提交；输入框有 `<label>`/`id`/`name` 与 `autocomplete`（username/email/current-password/new-password/one-time-code），键盘 Enter 可提交，错误用 `role="alert"`；已登录访问 `/login` 直接跳 `/account`。
5. **`/reset-password` 页面**（`pages/ResetPasswordPage.tsx`）：读取 `?token=`；新密码 + 确认；提交 `resetPassword`；成功显示完成状态与「去登录」；缺 token/失败（`RESET_TOKEN_INVALID`）显示可读错误与重新申请入口；同样视觉与无障碍标准。
6. **`/account` 页面**（`pages/AccountPage.tsx`，受保护；未登录加载完成后跳 `/login` 并带 `state.from`）：
   - 顶部 `SiteHeader`；标题（Lora，如「我的档案」）+ DialoguePanel 阿龟叙事（显示用户名/加入天数等真实信息，不编造）。
   - 档案卡：头像首字、`@username`、邮箱、加入日期、2FA 状态 Pill；统计四/五项（对局场次、胜场、总得分、每日通过天数、最佳星级），来自 `GET /api/auth/me`；最近作品（最多 6 个，迷你 SVG 预览即可复用现有 TurtleCanvas 或简单渲染 strokes，链接到 `/gallery`；空状态文案）。
   - **修改密码**表单：当前密码、新密码、确认 → `changePassword`；成功提示「已更新，其他设备已退出登录」并刷新 sessions；错误友好处理（`INVALID_CURRENT_PASSWORD`、`WEAK_PASSWORD`、`RATE_LIMITED`）。
   - **双重验证（TOTP）**：
     - 未启用：按钮「生成密钥」→ `setup2fa` → 展示密钥（等宽、可复制）、`otpauthUri`（可复制/可折叠）与说明「在验证器 App 中添加后输入 6 位码」；输入 6 位码 → `enable2fa` → 展示 10 个恢复码（要求勾选/确认已保存后才可关闭弹层，提供复制全部/下载 txt）并刷新 me；错误 `INVALID_2FA_CODE`/`NO_PENDING_2FA` 处理；可重新生成（未启用状态下）。
     - 已启用：状态显示已开启；按钮「关闭双重验证」→ Modal 需要当前密码 + 6 位验证码或恢复码 → `disable2fa` → 刷新。
   - **登录设备**：`getSessions` 列表（当前设备徽标、IP、UA 简短、创建/最近活动时间格式化），非当前会话可「撤销」；「退出其他所有设备」→ `revokeOtherSessions` 并刷新/提示；撤销当前会话后按未登录处理。
   - **安全日志**：`getAudit` 最近事件，按 `event` 映射中文标签/图标（如 登录成功、登录失败、修改密码、开启/关闭双重验证、使用恢复码、撤销会话、注销账号等），空/错误状态。
   - **危险区域**：Modal 删除账号：需当前密码 +（若开启 2FA）验证码或恢复码 + 输入确认文字（如「删除」或用户名）；成功清除本地认证状态并跳首页；错误提示清楚。
   - **退出登录**：调用 `logout` 清状态并跳 `/`。
   - 所有异步操作有 loading/禁用/成功 Toast/错误反馈；页面在 390×844 无横向溢出，桌面 1120 宽度两列/分组排版优雅；键盘可操作、focus-visible、Modal 复用现有焦点陷阱。
7. **路由**：`App.tsx` 增加 `/login`、`/reset-password`、`/account`；未知路由保持 404；不要破坏 `/lobby`/`/room` 重连逻辑与 E2E 既有选择器文案（如首页「创建房间」「加入房间」，大厅「开始游戏」等）。
8. **安全细节**：不把 token/密码写 localStorage/sessionStorage/console；删除账号隐藏字段不残留；密码框 `type=password` 且 `autocomplete` 正确；错误信息不拼接 HTML；只有 `api.ts` 发请求。
9. **验证**：`cd web && npm run build`（tsc --noEmit + vite build）必须通过。后端可能尚未就绪：可先使用 types/契约静态校验；若后端已可在 `:8080` 启动则用浏览器快速自测注册/登录/账号页；最终报告如实说明联调情况。不要修改 `web/src/lib/interp.ts` 与 `package.json`。

最终报告：实现页面/文件、关键交互与安全处理、构建结果（真实输出摘要）、未联调/已知问题。不要修改范围外文件。
