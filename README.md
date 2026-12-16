# 龟画 TurtleDraw

> 让乌龟替你画。—— 一个自托管、多人「用代码画画」的猜词游戏 + 每日编程绘图题。

玩家用一套简单的「龟语」指令（如 `落笔 / 前进 80 / 右转 90`）让乌龟在画纸上作画，其他人在倒计时内猜出画的是什么。还有单人每日一题：给出目标图形，用尽量少的指令复现它，服务端按路径重合度判定。

**视觉风格一句话**：夜海观测站里的绘图室 —— 视觉小说式的深色对话框（85% 夜板岩 + 模糊）、衬线叙事字体与无衬线 UI 标签分工、克制的角落 L 形线装饰。

## 功能

- **2–8 人房间**：房主创建房间、分享 5 位房间码 / 邀请链接，好友输入昵称加入。
- **回合制你画我猜**：每位玩家轮流当「程序员」，拿到秘密词，只能用龟语指令作画；其余玩家倒计时内猜词。计分含速度奖励，全部猜中立即结束。
- **服务端权威**：回合状态机、计时、提示（40% 给类别+字数，70% 给首字 `_`）、计分、断线重连全部由 Go 后端驱动。
- **龟语解释器（唯一实现）**：中英文指令别名、`重复` 循环、宏（画圆 / 画矩形 / 画多边形 / 画星形），带完整的中文报错与行号。
- **卡片 + 文本双模式编辑器**：同一份指令源，卡片点选与文本编写互通，撤销/重做、指令计数、服务端错误行号提示。
- **每日一题**：目标淡墨底图 + 你的笔画对照，提交后给出星级、相似度、覆盖率与参考答案（通过后才解锁）。
- **作品墙**：每轮结束自动保存作品（指令 + 笔画），可回放、查看源码、复制指令、导出 SVG/PNG。
- **响应式 + 无障碍**：桌面与手机均可用；键盘可达、`prefers-reduced-motion` 降级。
- **可选账号体系**：用户名/邮箱 + 密码登录（Argon2id）、服务端会话 Cookie、可选 TOTP 双重验证与恢复码、登录限速与安全日志；游客模式不受影响。
- **单二进制 + SQLite**：纯 Go SQLite（免 CGO），无 Redis、无任何 AI 依赖。

## 快速开始

### 方式一：Docker Compose（推荐，一条命令）

```bash
docker compose up --build
# 打开 http://localhost:8080
```

数据持久化在 Docker **命名卷** `turtle-data`（映射到容器内 `/data`，存 SQLite）。镜像以非 root 用户（uid 10001）运行；命名卷首次创建时会继承镜像内 `/data` 的属主，因此在 Linux 上开箱即用，**无需** `chown`。

> 若目录名不是 ASCII（例如中文目录），`docker compose` 无法自动推导项目名，请显式指定：
> `docker compose -p turtledraw up --build`，此时卷名为 `turtledraw_turtle-data`。

备份与恢复（用一次性 alpine 容器挂载命名卷；`<项目名>` 为 compose 项目名，即 `docker volume ls` 里 `<项目名>_turtle-data` 的前缀）：

```bash
# 备份到当前目录 turtle-data-backup.tar.gz
docker run --rm -v <项目名>_turtle-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/turtle-data-backup.tar.gz -C /data .

# 从备份恢复（会先清空卷内数据）
docker run --rm -v <项目名>_turtle-data:/data -v "$PWD":/backup alpine \
  sh -c "rm -rf /data/* && tar xzf /backup/turtle-data-backup.tar.gz -C /data"
```

也可对正在运行的栈用 `docker compose cp turtledraw:/data ./data-backup` 直接拷出目录（备份前建议先停服）。

**改用宿主机目录（bind mount）**：把 `docker-compose.yml` 中的 `turtle-data:/data` 改成 `./data:/data`，并先修正宿主机目录属主（仅此方式需要）：

```bash
sudo chown -R 10001:10001 ./data
```

### 方式二：本地开发

前置：Go 1.24+、Node 20+（已在 Node 24 上验证）。

```bash
# 1) 构建前端
cd web
npm ci
npm run build          # 产物在 web/dist

# 2) 启动后端（同时托管前端静态文件）
cd ../server
go run ./cmd/turtledraw
# 打开 http://localhost:8080
```

前端热更新开发（可选，另开一个终端）：

```bash
cd web
npm run dev            # Vite :5173，代理 /api 与 /ws 到 :8080
```

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `ADDR` | `:8080` | HTTP 监听地址（API、WebSocket、静态资源同一端口） |
| `DATA_DIR` | `./data` | SQLite 数据库与数据目录（不存在会自动创建） |
| `WEB_DIR` | `../web/dist` | 前端静态资源目录；不存在时只提供 API |
| `GAME_TICK_MS` | `250` | 服务端游戏时钟步进（毫秒），主要供测试调快 |

## 账号与安全（可选；游客模式仍可用）

默认游客可用：昵称仅用于本局展示，身份靠浏览器 `sessionStorage` 中的 `playerId + token` 重连。登录账号后，对局战绩、每日题记录与作品归属会关联到账号并支持跨设备；账号为**可选**功能，不阻碍游客直接游玩。

- **注册 / 登录**：用户名 + 邮箱 + 密码；用户名或邮箱均可登录（不区分大小写）；进入房间时昵称默认预填用户名、仍可修改。`ALLOW_REGISTRATION=false` 可关闭注册（管理员仍可用 CLI 重置密码）。
- **密码**：Argon2id 哈希（OWASP 默认 `m=19456,t=2,p=1`），每用户 16 字节随机盐；口令 10–128 字符、不得全为同一字符、不得包含用户名、不得命中内置常见弱口令表；登录成功时若哈希参数低于当前标准则自动升级。
- **会话 Cookie**：服务端不透明的 32 字节随机 token，数据库仅存 `SHA-256(token)`；Cookie 名 `td_session`，`HttpOnly; SameSite=Lax; Path=/`，默认 30 天（`SESSION_TTL_DAYS`）。当请求为 HTTPS（或 `TRUST_PROXY=1` 且 `X-Forwarded-Proto=https`）时自动附加 `Secure`。
- **TOTP 双重验证（可选）**：RFC 6238（HMAC-SHA1、6 位、30 秒、±1 步）；secret 用 AES-256-GCM 加密后存库（密钥来自 `APP_KEY`，否则自动生成 `DATA_DIR/app.key`，权限 0600）；启用时发放 10 个一次性恢复码。
- **限速与锁定**：注册 5 次/时/IP、登录 20 次/5 分/IP、同一标识连续失败 8 次锁定 15 分钟（含不存在的标识，防枚举）、2FA 挑战 5 次上限、重置 10 次/15 分/IP；超限返回 `429 RATE_LIMITED` 并带 `Retry-After`。未登录的每日题提交（30 次/分/IP）与建房/加入（60 次/分/IP）同样按 IP 限速；`daily_attempts` 只保留最近的失败记录以防无限增长（通过记录始终保留）。
- **CSRF 与响应头**：`/api/auth/*`、`/api/account/*` 的写请求需带 `X-Requested-With: turtledraw` 且 `Origin` 合法，否则 `403 CSRF_FAILED`；认证类响应 `Cache-Control: no-store`；全站附 `X-Content-Type-Options`、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy` 与严格 `CSP`，HTTPS 下附 `HSTS`。
- **密码重置（可选 SMTP）**：配置 SMTP 后，`POST /api/auth/forgot` 发送一次性重置链接（30 分钟有效、库内仅存哈希、始终返回 `202` 不泄露账号是否存在）；邮件在后台异步发送以避免时序枚举；未配置 SMTP 时可用管理员 CLI 处理。
- **账户注销**：作品与每日记录保留，但 `gallery.drawer_name` 会一并清空、匿名化（前端显示「匿名」），账号本身及其会话、战绩全部删除。
- **CLI**：`turtledraw reset-password <username>`（交互式读入或 `--password-stdin`；不写入日志；重置哈希、撤销该用户全部会话、写审计）。

### 账号相关环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `ALLOW_REGISTRATION` | `true` | `false` 关闭注册（管理员仍可用 CLI 重置密码） |
| `COOKIE_SECURE` | `auto` | `auto` / `true` / `false`；`auto` 按 TLS 或可信代理的 `X-Forwarded-Proto=https` 判定 |
| `TRUST_PROXY` | `0` | `1` 时信任 `X-Forwarded-For` 最左值、`X-Forwarded-Proto`、`X-Forwarded-Host` |
| `PUBLIC_BASE_URL` | `http://localhost:8080` | 拼重置链接与 Origin 校验的基准 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USERNAME` / `SMTP_PASSWORD` / `SMTP_FROM` | 空 / `587` | 配置后启用邮件重置；`SMTP_FROM` 必填才视为启用 |
| `SMTP_TLS` | `starttls` | `starttls` / `tls` / `none` |
| `APP_KEY` | 空 | base64 编码的 32 字节密钥；空则使用/生成 `DATA_DIR/app.key`（权限 0600） |
| `SESSION_TTL_DAYS` | `30` | 会话有效天数（1–90） |

> **部署建议**：生产环境请在反向代理上启用 HTTPS，并让应用识别到 HTTPS（直连 TLS，或设置 `TRUST_PROXY=1` 且代理传递 `X-Forwarded-Proto: https`）——这样会话 Cookie 会自动带上 `Secure` 并下发 `HSTS`。`TRUST_PROXY` 只应在你确实掌控代理、能覆盖客户端请求头时开启，否则不要信任 `X-Forwarded-*`。

## 怎么玩

1. 首页「创建房间」填昵称开局；把房间码或邀请链接发给朋友，输入昵称「加入房间」入座。
2. 房主在大厅可改设置（回合时长 30–180 秒、指令上限 10–80、词库、是否允许快捷图形、换词次数、自定义词库），≥2 人在线后「开始游戏」。
3. 轮到你当程序员时，右侧看到「你的秘密词」，用 **卡片** 点选或 **文本** 敲龟语，点「运行」，所有人看到同一张画布。想换词可用「换词」（每回合有限次数）。
4. 其他人看画猜词，猜错进入错误流，猜中后等待其他人或回合结束。
5. 回合结束展示答案与每人得分；房主可「下一轮」，玩家全部当过一次程序员后进入「本局终章」，房主可「再来一局」。

**指令小抄**（完整语法见 [`docs/turtle-language.md`](docs/turtle-language.md)）：

```
落笔  / 抬笔
前进 80  后退 40  左转 90  右转 45
颜色 #6366f1  粗细 5
重复 4 {
  前进 80
  右转 90
}
画圆 60   画矩形 120 80   画多边形 5 80   画星形 80
# 英文别名同样可用：pendown / fd / rt / color …
```

## 每日一题与作品墙

- **每日一题** `/daily`：每天（UTC+8）一题，给出目标图形与提示，用允许的指令复现它。提交后服务端按路径重合度（`coverage ≥ 0.90 且 precision ≥ 0.85`）判定是否通过并给出 1–3 星；通过后才展示参考答案。同一浏览器的进度按本地 `clientId` 记录，刷新后仍显示「已通过」。
- **作品墙** `/gallery`：每轮正常结束（超时 / 全员猜中）且画布非空时自动保存一条作品，保留最近 200 条。点卡片可看回放、源代码、复制指令、导出 SVG/PNG。

## 架构与目录

```
/
  design.md                 视觉风格参考（只读基准）
  docs/
    architecture.md         技术架构与协作约定
    protocol.md             REST + WebSocket 协议、规则、计分
    turtle-language.md      龟语语法、语义、限制
    ui-brief.md             页面清单与视觉规范落地
    reviews/                独立审查记录
  server/                   Go 后端
    cmd/turtledraw/         入口（HTTP API + WS + 静态托管 + 游戏时钟）
    internal/
      turtle/               龟语词法/语法/求值（唯一解释器）
      content/              内置词库与每日题库（go:embed）
      game/                 房间状态机、Manager、WebSocket
      daily/                每日题路径判定（纯函数）
      store/                SQLite（作品墙 + 每日记录）
      httpapi/              REST 路由与静态资源回退
  web/                      React 18 + TS + Vite 前端
    src/art/                场景插画 / 吉祥物 / Logo（纯 SVG）
    src/components/         UI 组件（对话框、编辑器、画布等）
    src/pages/              首页/大厅/游戏室/每日题/作品墙
    src/lib/                api / ws / types / turtle / format 等
  e2e/                      Playwright 端到端测试与 QA 报告
  Dockerfile / docker-compose.yml
```

- 后端：Go 1.24、`net/http`、`gorilla/websocket`、`modernc.org/sqlite`（纯 Go）、`log/slog`。
- 前端：React 18 + TypeScript + Vite + Tailwind CSS + React Router + Zustand + Motion + lucide-react，字体经 `@fontsource` 本地打包（无 Google Fonts 外链）。

## 测试

```bash
# 后端单元 / 集成测试
cd server && go vet ./... && go test ./... -count=1

# 前端类型检查 + 构建
cd web && npm ci && npm run build

# 前端单元测试（Vitest：每日题本地预览解释器与服务端宏语义对齐）
cd web && npm test

# 端到端（Playwright，需先启动后端服务）
cd e2e
npm ci
BASE_URL=http://localhost:8080 npx playwright test     # 或 npm test
npm run report                                         # 查看 HTML 报告
```

Playwright 默认使用本机已安装的 Chrome（`channel: "chrome"`）；也可用 `PW_CHANNEL=msedge` 切到 Edge。

## 文档

- 协议与规则：[`docs/protocol.md`](docs/protocol.md)
- 龟语语法：[`docs/turtle-language.md`](docs/turtle-language.md)
- 前端设计落地：[`docs/ui-brief.md`](docs/ui-brief.md)
- 技术架构：[`docs/architecture.md`](docs/architecture.md)
- 视觉风格基准：[`design.md`](design.md)

## 已知限制

- **账号为可选**：游客模式无需登录，昵称仅存内存与展示，身份通过浏览器 `sessionStorage` 保存的 `playerId + token` 重连；登录后战绩/每日记录/作品归属账号，详见「账号与安全」。
- **邮箱验证未实现**：不发送邮箱验证邮件；账号邮箱仅用于登录与（可选）密码重置。
- **房间在内存中**：服务重启后房间全部丢失（进行中的对局会中断）；作品墙与每日记录存 SQLite，重启后仍在。
- **SQLite 单文件存储**：单连接串行写入，适合自托管小规模；不是分布式多实例方案。
- **前端字体本地打包**：不请求外部字体/脚本，无第三方统计。
- **无外部 AI / 分析**：画作与判定完全由本地解释器与算法完成。
- **Docker Compose 数据卷**：默认使用 Docker 命名卷 `turtle-data`，Linux 下开箱即用、无需 `chown`；仅当你改用宿主机 bind mount（`./data:/data`）时才需要 `sudo chown -R 10001:10001 ./data`（镜像以非 root uid 10001 运行）。

## 致谢与许可

- 交互与视觉参考了视觉小说（ADV）界面范式；吉祥物「阿龟」为原创 SVG。
- 本项目以 [MIT License](LICENSE) 开源（Copyright © 2026 TurtleDraw contributors）。
