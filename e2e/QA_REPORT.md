# 龟画 TurtleDraw — QA 与发布报告

> 执行者：QA / 发布 Worker　日期：2026-12-16
> 范围：`e2e/**`、`web/**`、`server/**`、`Dockerfile`、`docker-compose.yml`、`.dockerignore`、`README.md`
> 未修改 `design.md` 与 `docs/specs` 既有规范；未执行 git 提交。

## 1. 环境与端口

| 项 | 值 |
|---|---|
| 独立服务端口 | `:18088`（不占用协调者可能使用的 `:8080`） |
| 数据目录 | `server/tmp-e2e-data`（每次回归前清空，SQLite） |
| 静态目录 | `web/dist`（`npm run build` 产物） |
| 游戏时钟 | `GAME_TICK_MS=100`（加速回合推进；默认 250） |
| 浏览器 | 本机 Chrome（Playwright `channel: "chrome"`，headless），未下载浏览器 |
| Playwright | 1.66.0 |
| Go / Node | Go 1.24.5 / Node 24.21.0 |

启动方式（QA 实测）：

```bash
cd server && go build -o bin/turtledraw.exe ./cmd/turtledraw
cd server && ADDR=:18088 DATA_DIR=./tmp-e2e-data WEB_DIR=../web/dist GAME_TICK_MS=100 ./bin/turtledraw.exe
```

E2E 运行：`cd e2e && npx playwright test`（`workers=1`，串行/独立房间码避免互相干扰）。

## 2. 用例清单与结果

### 2.1 后端

`cd server && go test ./... -count=1` → **全部通过**（6 个包 ok；含本次新增的单字词提示与幽灵房间测试）。

### 2.2 Playwright 端到端（14 项，全部通过，2.6m）

| # | 文件 | 覆盖点 | 结果 |
|---|---|---|---|
| 1 | `_smoke` | 首页加载、无控制台错误 | ✅ |
| 2 | `01-home-lobby` | 创建房间→大厅；第二人用码加入→双方可见；房主改设置另一侧同步+刷新持久；第三人加入；不存在房间码可见错误 | ✅ |
| 3 | `02-full-game` | 开局→进入游戏室；猜词者页面/WS 帧不含秘密词；卡片/文本运行→双方画布出现 path；先猜错（错误流出）再猜中→round_end 显示答案与得分；下一轮角色互换→再次猜中→game_over 结算含冠军/分数→房主「再来一局」回大厅且分数清零 | ✅ |
| 4 | `03-reconnect` | 大厅刷新恢复身份与房间；游戏室刷新自动恢复身份与房间状态 | ✅ |
| 5 | `04-daily` | 从页面标题+`daily.json` 取今日题；错误程序→未通过且不泄露答案；空程序→提交禁用；参考指令提交→完成/星级/相似度/参考答案/统计；刷新后 youPassed 仍为 true | ✅ |
| 6 | `05-gallery` | 完成一轮后作品墙出现卡片；详情 Modal 回放/源代码/复制指令（Toast）；下载 SVG 文件含 `<svg`；分页计数合理 | ✅ |
| 7 | `06-responsive` | 首页/大厅/每日/作品墙在 390×844 与 1440×900 无横向溢出、Tab 可达；游戏室（猜词者+程序员）两视口无溢出且关键控件可见；移动端「开始游戏」在首屏内；`prefers-reduced-motion` 首页可用无报错 | ✅ |
| 8 | `07-edge` | 满员加入→`ROOM_FULL`；进行中加入→`ROOM_IN_PROGRESS`；不存在房间 API 404 且访问 `/lobby|/room/ZZZZZ` 回首页；WS 断开时顶部出现「连接断开，正在重连」提示（短暂停服后拉起） | ✅ |

> 无 skipped。断言失败信息均包含中文上下文（如「猜词者的 WebSocket 帧不应包含秘密词」）。

## 3. 发现并修复的问题（逐项）

### M1（阻塞，已修复）单字词 70% 提示泄露答案
- 文件：`server/internal/game/room.go`（`computeHintLocked`、`maskWord`）。
- 问题：`maskWord` 对长度 1 的词返回整词，70% 阶段 `round.hint` 直接广播答案（22 个内置单字词 + 自定义单字词可触发）。
- 修复：`computeHintLocked` 仅在词长 >1 时于 70% 下发首字，单字词回落到 40% 的「N 个字 · 类别」提示；`maskWord` 对 `len<=1` 返回空作防御。
- 测试：`game_test.go` 新增/更新
  - `TestSingleCharHintNeverLeaksWord`（单元：强制「山」，断言 hint 不含答案且为「1 个字」提示，且 `maskWord("山")==" "`）
  - `TestSingleCharHintBroadcastNeverLeaks`（集成：经 `snapshot+broadcast`，断言猜词者收到 80% state 的 `round.hint` 不含「猫」）
  - `TestHintThresholdsAndWordHidden` 增加单字分支断言。

### S1（建议，已修复）房间内 WS 错误行号被丢弃
- 文件：`web/src/lib/types.ts`、`web/src/lib/ws.ts`、`web/src/store/room.ts`、`web/src/pages/RoomPage.tsx`。
- 修复：`ServerMessage.error` 增加 `line/column`；`ws.ts` 的 `onError` 透传；store 转发；`RoomPage.onError` 优先使用服务端 `line`，编辑器行号高亮恢复（保留原正则兜底）。

### S2（建议，已修复）终止关闭/重连耗尽无可见反馈
- 文件：`web/src/lib/ws.ts`、`web/src/store/room.ts`、`web/src/pages/RoomPage.tsx`。
- 修复：新增 `onTerminal(code)`（4401/4404/4409 或重连耗尽 `-1`）；`RoomPage` 对 4401/4404 提示并回首页，对重连耗尽显示「连接已断开」浮层，提供「重新连接 / 返回首页」。

### S3（建议，已修复）幽灵房间无回收
- 文件：`server/internal/game/manager.go`（新增 `Options.CreateGrace`、`armCreateTimerLocked`、`expireUnconnected`）、`ws.go`（连接时停表）、`room.go`（`player.createTimer` 字段）。
- 修复：REST 创建/加入后 60s（默认）内未建立 WS 的玩家（及其空房间）自动回收。
- 测试：`TestGhostRoomReclaimedWhenNeverConnectsWS`、`TestGhostGraceDoesNotReclaimConnectedPlayer`。

### 布局（已修复）移动端大厅「开始游戏」被 8 个槽位挤出首屏
- 文件：`web/src/pages/LobbyPage.tsx`。
- 修复：手机端新增固定底部操作栏（房主「开始游戏」/ 访客「等待房主开始…」），桌面端保留原对话框按钮（`hidden lg:block` 与 `lg:hidden` 互斥，避免重复可访问名）；主区加 `pb-28` 预留空间。E2E 断言 390×844 下该按钮在首屏内。
- 顺带：非房主设置面板不再重复显示数值（`hint` 仅在可编辑时给出）。

### 发布件（新增）
- `Dockerfile`（多阶段 node:24-alpine → golang:1.24-alpine → alpine:3.20；非 root `turtle` 用户；`HEALTHCHECK` 用 wget 打 `/api/health`）。
- `docker-compose.yml`（单服务 `turtledraw`，端口 8080，卷 `./data:/data`，`restart: unless-stopped`）。
- `.dockerignore`（node_modules、dist、bin、data、e2e 产物、.git 等）。
- `README.md`（中文：定位、视觉一句话、功能、两种快速开始、环境变量、玩法与指令小抄、每日题/作品墙、架构目录、测试命令、文档链接、已知限制、许可建议）。

## 4. 未修复 / 已知问题

- **S2 浮层**仅经代码实现与 `npm run build` 验证，未做专门 E2E（重连横幅已 E2E 覆盖；终止浮层未单独断言）。
- **S3 回收窗口**：CreateGrace（默认 60s）内幽灵玩家仍短暂计入在线；窗口后回收。未加房间总数硬上限（以回收替代）。
- **O1 每日题本地预览**解释器与服务端在 `star/polygon` 宏语义上有细微差异；当前所有每日题 `allowed` 仅含基础指令，无用户可见影响（未改）。
- **O2** Stepper 触控目标 36px，低于 brief 建议的 ≥44px（未改，可选）。
- **O3** 作品墙缩略图截断前 60 条笔迹（详情回放完整，未改，可选）。
- **无账号**；房间在内存，服务重启丢失进行中对局（作品墙/每日记录在 SQLite 持久）。
- **Docker Compose** 使用 `./data:/data` bind mount，Linux 下非 root（uid 10001）可能需 `sudo chown -R 10001:10001 ./data`。

## 5. 截图

- `e2e/screenshots/02-guesser-round1.png` — 游戏室猜词者视角（计时/线索「2 个字 · 物品」/猜词输入/错误流/指令数 4，未泄露答案）。
- `e2e/screenshots/02-game-over.png` — 本局终章结算面板（排名/冠军/分数）。

## 6. Docker 状态

**构建成功并可运行。**

- 命令：`docker build --build-arg GOPROXY=https://goproxy.cn,direct -t turtledraw:local .` → **exit 0**，镜像 `turtledraw:local`（约 52.9MB）。
- 说明：首次使用默认 Go 代理构建时，容器内 `go mod download` 在本网络下过慢；Dockerfile 已支持 `ARG GOPROXY`，改用国内镜像后成功（基础层缓存复用后重建仅需数十秒）。不改默认值，普通环境仍用官方源。
- 运行验证（`docker run -d -p 18099:8080 turtledraw:local`）：
  - `GET /api/health` → `{"ok":true}`
  - `GET /` → `<title>龟画 TurtleDraw</title>`
  - `GET /api/daily?clientId=qa_probe` 与 `GET /api/gallery` 正常返回
  - 容器内 `id` → `uid=10001(turtle)`（非 root）
  - 验证后已 `docker rm -f` 停止并删除测试容器。
- 未能验证：compose 的 `./data:/data` bind mount 在真实 Linux 宿主下的权限（本机为 Docker Desktop，匿名卷按镜像属主初始化正常）；如遇权限问题见 §4。

## 7. 改动文件清单

后端：
- `server/internal/game/room.go`（M1 提示修复；`player.createTimer`）
- `server/internal/game/manager.go`（S3 CreateGrace/回收）
- `server/internal/game/ws.go`（S3 连接时停表）
- `server/internal/game/game_test.go`（M1/S3 测试）

前端：
- `web/src/lib/types.ts`、`web/src/lib/ws.ts`、`web/src/store/room.ts`、`web/src/pages/RoomPage.tsx`（S1/S2）
- `web/src/pages/LobbyPage.tsx`（移动端操作栏、设置去重）

发布件：
- `Dockerfile`（多阶段；支持 `ARG GOPROXY`）、`docker-compose.yml`、`.dockerignore`、`README.md`
- `.gitignore`（新增忽略 QA 临时数据/日志）

E2E：
- `e2e/package.json`、`e2e/playwright.config.ts`
- `e2e/tests/_helpers.ts`、`_smoke.spec.ts`、`01`–`07` 各 spec
- `e2e/screenshots/*.png`、`e2e/QA_REPORT.md`

---

# 账号体系 QA（Auth v1）

> 执行者：QA Auth Worker　日期：2026-12-16
> 依据：`docs/auth-design.md`、并行安全审查 `docs/reviews/review-2-auth.md`
> 范围：`e2e/**`、`web/src/**`、`server/**`、`README.md`、`docs/**`。未执行 git 提交。

## A1. 环境与端口

| 项 | 值 |
|---|---|
| 独立服务端口 | `:18091`（与既有报告 `:18088` 隔离，避免占用协调者端口） |
| 数据目录 | `server/tmp-qa-auth-data`（每次回归前清空；结束后删除） |
| 静态目录 | `web/dist`（本次重新 `npm run build`） |
| 游戏时钟 | `GAME_TICK_MS=100` |
| 服务环境 | `TRUST_PROXY=1`（见 A4 说明） |
| 浏览器 | 本机 Chrome（Playwright `channel: chrome`，headless，已禁用扩展） |

启动与运行：

```bash
cd server && go build -o bin/turtledraw.exe ./cmd/turtledraw
cd server && ADDR=:18091 DATA_DIR=./tmp-qa-auth-data WEB_DIR=../web/dist GAME_TICK_MS=100 TRUST_PROXY=1 ./bin/turtledraw.exe
cd e2e && BASE_URL=http://localhost:18091 QA_PORT=18091 QA_DATA_DIR=./tmp-qa-auth-data TRUST_PROXY=1 npx playwright test
```

## A2. 验证结果（全部真实执行）

| 命令 | 结果 |
|---|---|
| `cd server && go vet ./...` | 通过（无输出） |
| `cd server && go test ./... -count=1` | 全部通过（auth 5.05s / content / daily / game 3.36s / httpapi 6.75s / store 5.26s / turtle） |
| `cd web && npm test` | vitest **6/6** 通过 |
| `cd web && npm run build` | 通过（`✓ built`，index.js 394.95 kB / gzip 118.91 kB） |
| `cd e2e && npx playwright test` | **26 passed（5.7m）**：既有 16 + 新增 10 全部通过 |

新增用例清单（`e2e/tests/09-auth.spec.ts`，10 项）：

| # | 用例 | 结果 |
|---|---|---|
| 1 | 注册→自动登录→头部 `@username`→刷新仍登录（`/api/auth/me`）→退出→`/account` 重定向 `/login` | ✅ |
| 2 | 错误密码与非存在账号统一中文错误（不泄露）；用户名/邮箱（含大写）登录；弱口令 `WEAK_PASSWORD` 文案；重复用户名/邮箱被拒；两次密码不一致前端拦截 | ✅ |
| 3 | `/account` 展示用户名/邮箱/注册日期/统计初值 0/空作品；390×844 与 1440×900 无横向溢出；控制台无应用错误 | ✅ |
| 4 | 每日题跨设备：上下文 A 完成今日题 → 新上下文 B（无 localStorage clientId）登录同账号 → `/daily` 显示「你已通过」并解锁参考答案（按 userID） | ✅ |
| 5 | 作品归属：登录账号完成一轮对局（必要时打到第 2 轮保证其为程序员）→ `/account` 最近作品出现该作品 | ✅ |
| 6 | 改密码：错误当前密码报错→正确后其他设备（B/C）被登出、A 仍登录；会话列表显示设备、可撤销单个非当前会话、可「退出其他所有设备」、当前设备退出回游客 | ✅ |
| 7 | TOTP：生成密钥→Node crypto RFC6238 生成码→启用→展示 10 个恢复码→密码登录触发 2FA→错误码失败→正确码登录→恢复码登录→同一恢复码二次失败→密码+验证码关闭 2FA | ✅ |
| 8 | 忘记密码（无 SMTP）：任意邮箱通用成功提示 + 「未配置邮件服务」说明；`/reset-password?token=bogus` 提交后显示无效/过期与返回入口 | ✅ |
| 9 | 删除账号：错误密码报错；成功删除后清登录态回首页、旧会话失效（`/me user=null`）、账号无法再登录 | ✅ |
| 10 | 安全细节：`td_session` = HttpOnly / SameSite=Lax / Path=/；`/api/auth/me`、`/api/auth/config` 带 `Cache-Control: no-store`；含 CSP / `X-Content-Type-Options: nosniff` / `X-Frame-Options: DENY`；无 `X-Requested-With` 的 `POST /api/account/sessions/revoke-others` → `403 CSRF_FAILED`；明文密码不在 localStorage/sessionStorage | ✅ |

## A3. 发现并修复的问题

### A3.1 测试环境扩展噪声（任务背景）——已修
- 现象：本机 Chrome 注入的 Kaspersky 扩展脚本在严格 CSP 下触发 `violates script-src 'self'`，被 `04-daily` 的「无控制台错误」断言捕获（非应用 bug，也证明 CSP 生效）。
- 修复（测试侧，不削弱断言）：
  - `e2e/playwright.config.ts`：`use.launchOptions.args` 增加 `--disable-extensions`、`--disable-component-extensions-with-background-pages`、`--disable-default-apps`。
  - `e2e/tests/_helpers.ts`：`collectErrors`/新增 `isExtensionNoise` 仅过滤**明确来自第三方扩展**的噪声（`chrome-extension://`、Kaspersky/`gc.kis.` 等域名）与浏览器导航取消类网络噪声（`net::ERR_FAILED`/`ERR_ABORTED`，无 URL）；**应用自身 JS 异常、CSP 违规、4xx/5xx（会以 “responded with a status of NNN” 形式出现）不在忽略范围**，helper 内有注释说明。
  - `e2e/tests/04-daily.spec.ts`：改用共享 `collectErrors`。

### A3.2 测试稳健性调整（非产品缺陷）
- `09-auth.spec.ts`：错误文案在「表单级 alert + 字段级 error」会同时出现两处，断言统一用 `.first()` 消除 Playwright strict-mode 歧义。
- 每个浏览器上下文使用随机且唯一的 `X-Forwarded-For` 模拟独立客户端 IP（见 A4），避免多用例共用同一 IP 触发注册 5 次/时 的真实限速。

### A3.3 安全审查（review-2-auth）修复项 —— 已实现并补测试
| 编号 | 问题 | 修复 | 测试 |
|---|---|---|---|
| **M1（阻塞）** | 注销仅清 `gallery.user_id`，`drawer_name`（默认=用户名）仍在公开作品墙暴露 | `store.DeleteUser` 同时 `UPDATE gallery SET user_id='', drawer_name=''`；`web/src/pages/GalleryPage.tsx` 对空署名显示「匿名」（卡片副标题/分享文案/详情一致） | `TestAuthDeleteAccountAnonymizes` 断言 `drawer_name` 已清空；docs/README 同步 |
| S1 | 恢复码 Find+Mark 存在并发双花 | `MarkRecoveryCodeUsed` 返回 `RowsAffected`，`verifySecondFactor` 仅 `rows==1` 视为成功 | `TestMarkRecoveryCodeUsedSingleUse`（第二次返回 0） |
| S2 | 重置 token 并发双花 | `MarkPasswordResetUsed` 返回 `RowsAffected`；`Reset` 在改密**之前**原子消费 token，`rows!=1 → RESET_TOKEN_INVALID` | `TestMarkPasswordResetUsedSingleUse` + 既有顺序复用测试 |
| S3 | `forgot` 同步发信可致时序枚举 | 邮件改后台 goroutine 发送；新增 `Service.WaitMails()` 供测试等待 | `TestForgotMailIsAsync`（Send 阻塞时 `Forgot` 仍立即返回）+ 重置流程测试 `WaitMails` |
| S4 | 匿名每日提交/建房无限速、`daily_attempts` 无界 | `POST /api/daily/submit` 30/分/IP、`/api/rooms`、`/join` 60/分/IP（复用 Limiter，429+Retry-After）；`AddDailyAttempt` 保留最近 5000 条**失败**记录（通过记录不裁剪） | `TestDailySubmitRateLimited`（第 31 次 429）+ `TestDailyAttemptPruneFailed` |
| S5 | 同一账号多座位同局写多条战绩 | `writeResultsLocked` 按 `userID` 去重，保留最佳名次 | `TestSameUserMultipleSeatsWritesOneResult`（两座只 1 条、取 rank1） |
| S6 | 数据目录/SQLite 文件权限过宽 | `Open` 用 `0700` 建目录，并对 `turtledraw.db`/`-wal`/`-shm` best-effort `chmod 0600`（Windows no-op） | 由 `go test ./internal/store` 覆盖启动路径；权限位实测受 Windows 限制 |

> 说明：S4 的房间限速取 60/分/IP（审查示例为 20/分），原因是单机/CI 场景下 60 秒内合法建房/加入（含回归用例）可能接近 20；60/分仍把持续滥用限制在约 1 次/秒。

## A4. 为何使用 `TRUST_PROXY=1`
E2E 需要在一小时内注册 >5 个测试账号（注册限速 5 次/时/IP），单机所有请求本会共享 `127.0.0.1` 同一桶。为使各场景互不干扰而不**改动任何应用限速**，测试侧让服务以「可信代理后」运行，并给每个浏览器上下文分配唯一 `X-Forwarded-For`（模拟多客户端）；单个场景内部的多次尝试仍共享同一桶，遵守真实限速。此设置仅存在于 QA 运行环境，不影响产品默认配置（`TRUST_PROXY` 默认 0）。

## A5. 未验证 / 已知限制
- **SMTP 真实发信**：默认未配置 SMTP，仅验证「未配置」分支（202 + 前端「未配置邮件服务」提示）；异步发信逻辑用阻塞 fakeMailer 的单元测试证明，未对真实 SMTP 服务器端到端发信。
- **M1 的 UI「匿名」展示**：数据库层匿名化由 Go 测试覆盖，前端 `authorName()` 渲染「匿名」经代码与构建验证；未专门构造「删除账号后再看作品墙仍显示匿名」的完整浏览器用例（需先成局产出作品再删除，成本高）。
- **真实 Linux 宿主 Docker 卷权限**：S6 的 `chmod` 在 Windows 为 no-op，未在真实 Linux 多用户主机验证；容器内为非 root（uid 10001），风险有限。
- **可选优化 O1–O6**（审查 §5）：未处理（TOTP 重放、WS CheckOrigin、CSP connect-src 收敛、锁定可用性文档、2FA 开启校验密码/死代码、重置 token 残留 URL），均非阻塞。

## A6. 本轮改动文件清单
- 后端：`server/internal/store/store.go`（M1 匿名化；S1/S2 行数返回；S4 失败记录裁剪；S6 权限）、`server/internal/auth/service.go`（S1/S2 原子消费、S3 异步发信 + `WaitMails`、S4 `AllowIP`）、`server/internal/auth/ratelimit.go`（S4 阈值）、`server/internal/httpapi/server.go`（S4 限速）、`server/internal/game/room.go`（S5 去重）
- 后端测试：`server/internal/store/store_test.go`、`server/internal/auth/service_test.go`、`server/internal/game/game_test.go`、`server/internal/httpapi/auth_integration_test.go`
- 前端：`web/src/pages/GalleryPage.tsx`（空署名显示「匿名」）
- E2E：`e2e/playwright.config.ts`、`e2e/tests/_helpers.ts`、`e2e/tests/04-daily.spec.ts`、`e2e/tests/07-edge.spec.ts`（端口/数据目录参数化）、新增 `e2e/tests/09-auth.spec.ts`
- 文档：`docs/auth-design.md`（§7 匿名化补充、§4 限速补充）、`README.md`（限速/异步邮件/注销匿名化一致性）、本报告
