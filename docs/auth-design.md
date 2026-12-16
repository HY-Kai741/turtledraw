# 账号体系与安全设计（Auth v1）

> 状态：实施基线（2026-12-16）。本文件与 `docs/protocol.md` 同等约束力；冲突处以本文件为准。
> 目标：为自托管小规模场景提供「说得清、测得到」的账号安全；游客模式保持可用；不引入外部身份服务、不发任何第三方请求。

## 1. 范围

**提供**：用户名 + 邮箱 + 密码注册/登录（用户名或邮箱均可登录）、服务端不透明会话 Cookie、Argon2id 密码哈希、登录限速与账号锁定、可选 TOTP 双重验证（含一次性恢复码）、密码修改、登录设备列表与撤销、安全日志、可选 SMTP 密码重置、账号注销（数据匿名化保留作品）、账号关联的对局战绩 / 每日记录 / 作品归属。

**不提供（明确记录）**：邮箱验证与邮箱变更、OAuth 第三方登录、多设备推送、管理员后台、用户间好友/私信、JWT、多实例共享会话。默认不启用邮件时，忘记密码需管理员通过 CLI 处理（提供 `turtledraw reset-password <username>` 子命令，直接写新哈希并撤销该用户全部会话，操作需确认）。

## 2. 密码与凭据

- **Argon2id**（`golang.org/x/crypto/argon2`，`IDKey`）：每用户 16 字节随机盐（`crypto/rand`），输出 32 字节；默认参数 `m=19456 KiB, t=2, p=1`（OWASP 最小值），编码 `$argon2id$v=19$m=19456,t=2,p=1$<b64salt>$<b64hash>`；校验用 `subtle.ConstantTimeCompare`；登录成功时若参数低于当前标准则重算升级。
- **口令策略**：长度 10–128 个字符（按 rune 计）；不得全是同一字符；不得包含用户名（不区分大小写）；不得命中内置常见弱口令表（≥200 条，比对小写形式，如 `password123`、`1234567890`、`qwertyuiop`、`letmein123`、`iloveyou1` 等；可实现为小写集合）。不做「必须含大写/符号」的机械规则；错误码 `WEAK_PASSWORD` + 中文原因。确认密码只在前端校验。
- **用户名**：3–20 个字符（rune），只允许 Unicode 字母、数字、`_`、`-`（含中文），不含空白/控制字符；`username_lower`（Unicode 小写）唯一。展示保留原大小写。
- **邮箱**：`net/mail.ParseAddress` 且地址等于输入（或提取 Address），≤254 字符；首尾去空白、整体小写作为 `email_lower` 唯一键；响应中返回规范化后的邮箱。
- **防枚举**：登录时用户不存在也要对一个固定 dummy Argon2id 哈希执行一次校验（耗时一致）；登录失败统一 `401 INVALID_CREDENTIALS`，不区分「无此用户/密码错」；忘记密码始终 `202 {ok:true}`；注册因 UX 允许返回 `USERNAME_TAKEN` / `EMAIL_TAKEN`（并受限速保护）。
- **不记录**任何明文密码、会话 token、TOTP secret、恢复码到日志或审计表。

## 3. 会话与 Cookie

- 登录成功生成 32 字节随机 token（`crypto/rand`，base64url 无填充）；**数据库只存 SHA-256(token)**；前端拿到的是 `td_session=<token>` Cookie：
  `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`（30 天）；当请求为 HTTPS（`r.TLS != nil`，或 `TRUST_PROXY=1` 且 `X-Forwarded-Proto=https`）或 `COOKIE_SECURE=true` 时加 `Secure`；`COOKIE_SECURE=false` 可强制关闭（仅本地调试）。
- 服务端 `sessions` 表：`id`（公开会话 ID，随机 12 字节 hex，用于列表/撤销）、`token_hash`、`user_id`、`created_at`、`last_seen_at`、`expires_at`、`ip`、`user_agent`（截断 255 字符）、`revoked_at`。每次认证校验 `revoked_at IS NULL AND expires_at > now`；`last_seen_at` 最多每 60 秒更新一次。
- **轮换/撤销**：登录签发新会话；修改密码撤销该用户除当前会话外的全部会话；重置密码撤销全部会话；2FA 启用/关闭/恢复码使用后撤销该用户其他会话（保留当前）；注销/撤销当前会话清除 Cookie；退出登录删除当前会话。
- 会话 Cookie 仅用于 `/api/auth/*`、`/api/account/*`、`/api/daily*`、创建/加入房间时识别用户身份；**WS 房间连接仍只认 `playerId + token`**，不因 Cookie 变化提权。
- **CSRF 防护**：所有 `/api/auth/*` 与 `/api/account/*` 的 `POST`/`DELETE` 必须带请求头 `X-Requested-With: turtledraw`，否则 `403 CSRF_FAILED`；若请求带 `Origin` 头，其 origin 必须等于请求的 scheme+Host（`TRUST_PROXY=1` 时按 `X-Forwarded-Proto`/`X-Forwarded-Host`）或 `PUBLIC_BASE_URL` 的 origin，否则 `403 CSRF_FAILED`。前端 `api.ts` 对所有请求统一加 `X-Requested-With: turtledraw` 并 `credentials: "same-origin"`。
- **响应头**：`Cache-Control: no-store` 用于所有 `/api/auth/*`、`/api/account/*`；全站响应加 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`、`Permissions-Policy: camera=(), microphone=(), geolocation=()`，以及 `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`。仅当 HTTPS 时附加 `Strict-Transport-Security: max-age=31536000; includeSubDomains`（`COOKIE_SECURE=true` 或 TLS/可信代理 https）。

## 4. 限速与锁定（服务端内存实现，单实例）

按真实客户端 IP 限速：默认取 `RemoteAddr` 的 host；仅当 `TRUST_PROXY=1` 时取 `X-Forwarded-For` 最左值（须配置可信反代）。返回 `429` + `Retry-After` 秒 + `{error:{code:"RATE_LIMITED",message}}`。

| 动作 | 规则 | 失败错误码 |
|---|---|---|
| 注册 | 5 次 / 小时 / IP | `RATE_LIMITED` |
| 登录（IP） | 20 次 / 5 分钟 / IP | `RATE_LIMITED` |
| 登录（标识） | 同一规范化标识连续失败 8 次 → 锁定 15 分钟（不存在标识同样计数/锁定，防枚举）；成功清零 | `ACCOUNT_LOCKED`（429 + Retry-After） |
| 2FA 挑战 | 每个挑战最多 5 次尝试；5 分钟过期；成功后作废 | `INVALID_2FA_CODE`；超限/过期 `CHALLENGE_EXPIRED`（401） |
| 忘记密码 | 5 次 / 15 分钟 / IP | 仍返回 202（不泄露），内部丢弃发送 |
| 重置密码 | 10 次 / 15 分钟 / IP | `RATE_LIMITED` |
| 修改密码 / 2FA 校验类敏感操作 | 连续失败 5 次 → 15 分钟限速（按 userID） | `RATE_LIMITED` |
| 每日题提交（匿名） | 30 次 / 分钟 / IP | `RATE_LIMITED` |
| 建房 / 加入（匿名） | 60 次 / 分钟 / IP | `RATE_LIMITED` |

实现：互斥锁保护的内存计数桶（滑动窗口/固定窗口均可），带惰性清理防止无限增长；测试可注入时钟。每日题提交与建房/加入此前无限速，补齐以限制匿名写放大与内存占用（`daily_attempts` 另保留最近的失败记录上限，通过记录不裁剪）。

## 5. TOTP 双重验证

- 算法：RFC 6238 TOTP，HMAC-SHA1，6 位，周期 30 秒，校验窗口 ±1 步（允许多 1 个前/后码）；secret 为 20 字节随机数，base32（无填充）大写。
- **静态加密**：secret 用 AES-256-GCM 加密后存库（`v1:<base64(nonce|ciphertext)>`，AAD 用 `totp`）。密钥来自 `APP_KEY`（base64 32 字节）或自动生成并写入 `DATA_DIR/app.key`（权限 0600）。生成失败必须报错而不是退化为明文。
- 启用流程：`setup` 生成 pending secret（10 分钟有效，加密存 `totp_pending`，不下发数据库），返回 `secret` 与 `otpauthUri`（`otpauth://totp/TurtleDraw:<username>?secret=<S>&issuer=TurtleDraw&algorithm=SHA1&digits=6&period=30`）；`enable {code}` 校验通过后置 `totp_enabled=1`、把 pending 移入 `users.totp_secret_enc`、删除 pending、生成 **10 个恢复码**（每码 8 位，字母表 `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`，格式 `XXXX-XXXX`；仅此一次返回明文；DB 只存 `SHA-256(normalized)`，normalize = 去 `-` 后转大写），记录审计。
- 登录流程：密码正确且已启用 2FA → 不建会话，生成随机 `challengeToken`（32 字节 base64url，DB 只存 SHA-256，5 分钟过期，最多 5 次尝试，绑定 user_id），返回 `{twoFactorRequired:true, challengeToken}`。`POST /api/auth/login/2fa {challengeToken, code}`：`code` 可为 6 位 TOTP 或恢复码（不区分大小写/可有连字符）；恢复码成功即标记 `used_at`（单次有效）；成功后消费挑战并签发会话。
- 关闭流程：需同时提供当前密码 + 有效 TOTP 或未使用恢复码；关闭后清除 secret、pending、恢复码，撤销其他会话。
- 恢复码用尽后可关闭 2FA 重新生成，或（未启用时）无需恢复码。

## 6. 密码重置与邮件（可选）

环境变量：`SMTP_HOST`、`SMTP_PORT`（默认 `587`）、`SMTP_USERNAME`、`SMTP_PASSWORD`、`SMTP_FROM`（如 `TurtleDraw <no-reply@example.com>`）、`PUBLIC_BASE_URL`（默认 `http://localhost:8080`，用于拼重置链接）、`SMTP_TLS=starttls|tls|none`（默认 `starttls`；`none` 仅本地测试）。未设置 `SMTP_HOST` 时 `smtpEnabled=false`。
- `POST /api/auth/forgot {email}`：始终 `202 {ok:true}`（不泄露账号是否存在）；限速内且 SMTP 已配置且邮箱命中：使旧 token 失效，生成 32 字节随机 token，DB 存 SHA-256，30 分钟过期、单次使用；邮件正文为纯文本，链接 `${PUBLIC_BASE_URL}/reset-password?token=<urlencoded token>`，15 分钟内有效。邮件发送失败只记错误日志（不含 token），不改响应。
- `POST /api/auth/reset {token,newPassword}`：校验口令策略；查找未使用且未过期的 token；失败 `400 RESET_TOKEN_INVALID`；成功更新 Argon2id 哈希、撤销该用户全部会话、标记 token 已用并作废旧 token、写审计；`200 {ok:true}`。不在响应中自动登录，前端跳转登录页。
- 邮件抽象为 `Mailer` 接口，测试用内存 fake。

## 7. 数据表（SQLite，启动时自动迁移；已有表用 `PRAGMA table_info` 检查后 `ALTER TABLE` 追加）

```sql
users(id TEXT PRIMARY KEY, username TEXT NOT NULL, username_lower TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL, email_lower TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      totp_enabled INTEGER NOT NULL DEFAULT 0, totp_secret_enc TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
sessions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
         created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
         ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', revoked_at INTEGER);
login_challenges(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
                 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, consumed_at INTEGER);
totp_pending(user_id TEXT PRIMARY KEY, secret_enc TEXT NOT NULL, expires_at INTEGER NOT NULL);
recovery_codes(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, code_hash TEXT NOT NULL, used_at INTEGER);
password_resets(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
auth_audit(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL DEFAULT '', event TEXT NOT NULL,
           ip TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
game_results(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, room_code TEXT NOT NULL, score INTEGER NOT NULL,
             rank INTEGER NOT NULL, player_count INTEGER NOT NULL, created_at INTEGER NOT NULL);
-- 追加列
ALTER TABLE daily_attempts ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE gallery ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
```

索引：`sessions(user_id)`、`sessions(token_hash)`、`recovery_codes(user_id)`、`password_resets(user_id)`、`auth_audit(user_id, created_at DESC)`、`game_results(user_id)`、`daily_attempts(day, user_id)`、`gallery(user_id, created_at DESC)`。`users` 删除时手动级联删除 sessions/login_challenges/totp_pending/recovery_codes/password_resets/game_results；`daily_attempts` 与 `gallery` 的 `user_id` 置空串（作品/记录保留并匿名化），并同时将 `gallery.drawer_name` 置空串——否则默认昵称=用户名的作品仍会在公开作品墙暴露已删除账号的用户名；前端对空署名显示「匿名」。

## 8. REST 协议

公共约定：JSON camelCase；错误 `{error:{code,message}}`；需要登录的端点未认证 → `401 UNAUTHORIZED`「请先登录」（例外：`GET /api/auth/me` 对游客返回 `200` 且 `user:null`，用于前端静默识别登录态）；需要 CSRF 的端点缺头/Origin 不匹配 → `403 CSRF_FAILED`。所有认证响应带 `Cache-Control: no-store`。

```ts
interface User { id: string; username: string; email: string; twoFactorEnabled: boolean; createdAt: number; }
interface AccountStats { gamesPlayed: number; gamesWon: number; totalScore: number; dailyPassed: number; bestDailyStars: number; }
interface SessionInfo { id: string; createdAt: number; lastSeenAt: number; ip: string; userAgent: string; current: boolean; }
interface AuditEvent { event: string; createdAt: number; ip: string; userAgent: string; }
```

| 方法/路径 | 认证 | 请求 | 成功响应 | 主要错误 |
|---|---|---|---|---|
| `GET /api/auth/config` | 否 | — | `{registrationEnabled, smtpEnabled, passwordMinLength:10}` | — |
| `POST /api/auth/register` | 否+CSRF | `{username,email,password}` | `201 {user}` + Set-Cookie | `INVALID_INPUT` 400、`WEAK_PASSWORD` 400、`USERNAME_TAKEN` 409、`EMAIL_TAKEN` 409、`RATE_LIMITED` 429、`REGISTRATION_DISABLED` 403 |
| `POST /api/auth/login` | 否+CSRF | `{identifier,password}` | `200 {user}` + Cookie，或 `200 {twoFactorRequired:true, challengeToken}` | `INVALID_CREDENTIALS` 401、`ACCOUNT_LOCKED` 429、`RATE_LIMITED` 429 |
| `POST /api/auth/login/2fa` | 否+CSRF | `{challengeToken,code}` | `200 {user}` + Cookie | `INVALID_2FA_CODE` 401、`CHALLENGE_EXPIRED` 401、`RATE_LIMITED` 429 |
| `POST /api/auth/logout` | 可选+CSRF | — | `204` + 清 Cookie | `CSRF_FAILED` |
| `POST /api/auth/forgot` | 否+CSRF | `{email}` | `202 {ok:true}`（始终） | `CSRF_FAILED`（超限也 202） |
| `POST /api/auth/reset` | 否+CSRF | `{token,newPassword}` | `200 {ok:true}` | `RESET_TOKEN_INVALID` 400、`WEAK_PASSWORD` 400、`RATE_LIMITED` 429 |
| `GET /api/auth/me` | 可选 | — | 已登录：`{user, stats, recentWorks}`（recentWorks 最多 6 条 `GalleryItem`）；**游客：`200 {user:null, stats:null, recentWorks:[]}`**（避免游客每次加载产生 401 控制台噪声；其余 `/api/account/*` 端点未登录仍返回 401） | 仅服务端错误 |
| `GET /api/account/sessions` | 是 | — | `{sessions: SessionInfo[]}` | `UNAUTHORIZED` |
| `DELETE /api/account/sessions/{id}` | 是+CSRF | — | `204`（撤销当前会话时清 Cookie） | `NOT_FOUND` 404 |
| `POST /api/account/sessions/revoke-others` | 是+CSRF | — | `{revoked:number}` | — |
| `POST /api/account/password` | 是+CSRF | `{currentPassword,newPassword}` | `{ok:true}`（保留当前会话，撤销其他） | `INVALID_CURRENT_PASSWORD` 400、`WEAK_PASSWORD` 400、`RATE_LIMITED` 429 |
| `GET /api/account/audit?limit=20` | 是 | `limit` 1–50 默认 20 | `{events: AuditEvent[]}` 新→旧 | — |
| `POST /api/account/2fa/setup` | 是+CSRF | — | `{secret, otpauthUri, expiresAt}` | `ALREADY_ENABLED` 409 |
| `POST /api/account/2fa/enable` | 是+CSRF | `{code}` | `{recoveryCodes: string[]}`（10 个，`XXXX-XXXX`） | `INVALID_2FA_CODE` 400、`NO_PENDING_2FA` 400 |
| `POST /api/account/2fa/disable` | 是+CSRF | `{password, code}` | `204` | `INVALID_CURRENT_PASSWORD` 400、`INVALID_2FA_CODE` 400、`TWO_FACTOR_NOT_ENABLED` 409 |
| `POST /api/account/delete` | 是+CSRF | `{password, code?}` | `204` + 清 Cookie | `INVALID_CURRENT_PASSWORD` 400、`INVALID_2FA_CODE` 400 |

审计事件名（前端映射中文）：`register`、`login`、`login_failed`、`logout`、`password_change`、`password_reset_request`、`password_reset`、`two_factor_enabled`、`two_factor_disabled`、`recovery_code_used`、`session_revoked`、`sessions_revoked_others`、`account_deleted`。`login_failed` 可记录但 `user_id` 为空；审计 `meta` 不存敏感信息（最多存计数/原因码）。

### 与现有功能的衔接

- **创建/加入房间**：`POST /api/rooms` 与 `/join` 若带有效会话 Cookie，后端把该用户 `userID` 绑定到房间玩家（请求体不变；昵称仍由前端预填为用户名，可改）。游戏结束（`game_over`）时为每个绑定 `userID` 的玩家写入一条 `game_results`（同一局每用户只写一次；`rank` 从 1 开始，按分数降序、同分按加入房间顺序；`score` 为最终总分；`playerCount` 为开局人数）。房间内存模型不得暴露 `userID` 给其他客户端（`PlayerView` 不加字段）。
- **每日一题**：`GET /api/daily`、`GET /api/daily/solution`、`POST /api/daily/submit` 若带有效会话 Cookie，则 `youPassed`/`yourBest`/答案解锁/统计身份以 `userID` 为准并写入 `daily_attempts.user_id`；游客仍用 `clientId`。`POST /api/daily/submit` 仍需 `X-Requested-With`？**不强制**（保持原协议与旧测试兼容），但前端统一带。`DailyStats.passes` = 当日通过的不同身份数：`COUNT(DISTINCT CASE WHEN user_id != '' THEN 'u:'||user_id ELSE 'c:'||client_id END)`；`bestCommands` 不变。
- **作品墙**：`round_end` 保存 gallery 时记录程序员 `user_id`（内部字段，`GalleryItem` JSON 不新增字段）；`/api/auth/me` 的 `recentWorks` 查询该用户作品（新→旧，最多 6 条，完整 `GalleryItem`）。
- **账号删除**：`gallery.user_id` 与 `daily_attempts.user_id` 置空串，保留内容与统计。

## 9. 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `ALLOW_REGISTRATION` | `true` | `false` 关闭注册（管理员仍可用 CLI 重置密码） |
| `COOKIE_SECURE` | `auto` | `auto` / `true` / `false`；`auto` 按 TLS 或可信代理的 `X-Forwarded-Proto=https` |
| `TRUST_PROXY` | `0` | `1` 时信任 `X-Forwarded-For` 最左值、`X-Forwarded-Proto`、`X-Forwarded-Host` |
| `PUBLIC_BASE_URL` | `http://localhost:8080` | 重置密码链接与 Origin 校验基准 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USERNAME` / `SMTP_PASSWORD` / `SMTP_FROM` | 空 / 587 | 配置后启用邮件重置；`SMTP_FROM` 必填才视为启用 |
| `SMTP_TLS` | `starttls` | `starttls` / `tls` / `none` |
| `APP_KEY` | 空 | base64 编码 32 字节；空则用/生成 `DATA_DIR/app.key`（0600） |
| `SESSION_TTL_DAYS` | `30` | 会话有效天数（1–90） |

CLI：`turtledraw reset-password <username>`（读取新密码交互式或 `--password-stdin`；不落日志；重置哈希、撤销全部会话、写审计、输出成功信息）；`turtledraw hash-password` 可选不做。

## 10. 测试要求（后端）

- Argon2id 哈希/校验/篡改失败/升级；口令策略表驱动；用户名/邮箱规范化与唯一冲突；注册登录（用户名/邮箱、大小写）、错误统一、dummy 校验耗时路径不 panic。
- 会话：签发/校验/过期/撤销/Cookie 属性（HttpOnly/SameSite/Path/Max-Age/Secure 判定）、`last_seen_at` 节流、修改密码撤销其他会话、重置撤销全部、退出。
- 限速/锁定：IP 限速、标识连续失败 8 次锁定与 15 分钟解锁（可注入时钟）、成功清零、2FA 挑战 5 次上限与过期。
- 2FA：RFC 6238 测试向量、±1 窗口、setup/enable/disable、secret 加密往返与不同密钥不可解、10 个恢复码仅一次有效、登录挑战流程、错误密码/码不泄露。
- 重置：fake mailer 捕获链接/token 只存哈希、过期/重复使用失败、SMTP 未配置仍 202、邮件失败不影响响应。
- CSRF：缺头/Origin 不匹配 403；Origin 匹配通过；安全响应头存在、auth 响应 no-store。
- 账号衔接：登录用户每日题跨设备通过状态与 solution 解锁；房间带 userID 时 game_over 写战绩且不泄露给 PlayerView；recentWorks 归属；删除账号后作品/每日记录保留且 user_id 清空、会话全部失效。
- `go vet ./...`、`go test ./... -count=1` 全绿；原有测试全部保持通过（必要时更新构造签名）。
