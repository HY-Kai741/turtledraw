# 账号体系独立安全审查（review-2-auth）

> 审查者：Security Reviewer Worker（只读，未修改任何产品代码）
> 日期：2026-12-16 21:23–21:30（+0800）
> 分支：main，HEAD `01a9f97e2dddd897c49963d9dc78e361f100b7e3`（提交时间 2026-12-16 21:22:52 +0800，`feat: add secure accounts ...`）
> 结论：**未发现可被未授权直接利用的高危缺陷；发现 1 项"必须修复"（注销后作品未真正匿名化，违反自身隐私承诺），建议修复 6 项、可选优化 6 项。修复 M1 后可发布。**

---

## 1. 审查范围、方法与并行情况

### 1.1 阅读的文件（通读，非仅测试）
- 安全基线/协议：`docs/auth-design.md`、`docs/protocol.md`、上一轮 `docs/reviews/review-1.md`。
- 后端（`server/`）：`internal/auth/{password,session,totp,cipher,recovery,mail,normalize,service,ratelimit,weakpasswords,errors}.go` 及全部 `*_test.go`；`internal/httpapi/{auth_handlers,middleware,server}.go` 与 `auth_integration_test.go`、`integration_test.go`；`internal/store/store.go`；`internal/game/{manager,room,ws}.go`；`cmd/turtledraw/main.go`。
- 前端（`web/src/`）：`lib/{api,authErrors,storage,ws}.ts`、`store/auth.ts`、`pages/{LoginPage,AccountPage,ResetPasswordPage,HomePage}.tsx`、`components/layout/SiteHeader.tsx`、`index.html`。
- 部署/文档：`Dockerfile`、`docker-compose.yml`、`README.md`、`.gitignore`、`server/go.mod`、`web/package.json`。

### 1.2 运行的命令（只读 / 本地）
- `git log -1`、`git status`（见 §1.3）。
- `cd server && go vet ./...` → 无输出（通过）。
- `cd server && go test ./... -count=1` → 全部 `ok`：auth 5.483s / content / daily / game / httpapi 6.947s / store / turtle。
- `cd web && npm run build`（`tsc --noEmit && vite build`）→ **通过**，`✓ built in 9.56s`（index.js 394.89 kB / gzip 118.91 kB）。
- `cd web && npm test`（vitest）→ `6 passed`。
- 在**独立端口 `:18093` 与 `:18094`** 用**临时数据目录**启动服务做 curl 探测（探测完毕已停止进程并删除临时目录，未污染任何真实数据）：

| 探测项 | 结果 |
|---|---|
| `GET /api/health`、`/api/auth/config` 响应头 | 均含 CSP、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: same-origin`、`Permissions-Policy`；`/api/auth/config` 含 `Cache-Control: no-store`。无 HSTS（HTTP 直连）。 |
| 注册（带 `X-Requested-With`+正确 Origin） | `201` + `Set-Cookie: td_session=…; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`（HTTP 下**无 `Secure`**，符合 auto 预期）。邮箱被规范化为小写。 |
| 注册缺 CSRF 头 / Origin 不匹配 / Origin=null | 分别 `403 CSRF_FAILED`（三种情况都拒绝；`null` 字面量被拒）。 |
| 注册"有头、无 Origin" | `201`（同一站点 + 自定义头下放行；见 §6 的 CSRF 说明）。 |
| 重复用户名 | `409 USERNAME_TAKEN`（与设计一致，注册允许枚举）。 |
| 游客 `GET /api/auth/me` | `200 {"user":null,"stats":null,"recentWorks":[]}`。 |
| 无 Cookie 访问 `/api/account/sessions`、`/api/account/audit`、`DELETE /api/account/sessions/{id}` | 均 `401`。 |
| 登录：已存在用户错密码 vs 不存在用户 | 统一 `401 INVALID_CREDENTIALS` + 相同文案；6 轮交错计时约 0.10s 对 0.10s（噪声内无明显差异，dummy 校验生效）。 |
| `ALLOW_REGISTRATION=false` | `/api/auth/config` 返回 `registrationEnabled:false`；注册返回 `403 REGISTRATION_DISABLED`（确实关闭入口）。 |
| `TRUST_PROXY=false` 时伪造 `X-Forwarded-Proto: https` | 未下发 HSTS（说明未信任该头，配置边界正确）。 |

### 1.3 QA 并行改动的影响
- 审查期间 **QA worker 正在并行修改 e2e**（`git status` 可见 `e2e/playwright.config.ts`、`e2e/tests/*`、`e2e/screenshots/*` 已改动，并新增 `server/tmp-qa-auth-data/`、`server/tmp-qa-auth-server.log`）。
- 截至上述命令执行时，**`server/` 与 `web/` 的产品源码尚未被 QA 改动**（HEAD 仍 `01a9f97`，未提交）；本报告基于该快照。若 QA 后续改动了 `server/internal/auth/**`、`httpapi/**`、`web/src/store|lib|pages`，请以其最新代码复核本报告的"必须修复/建议修复"。

---

## 2. 结论摘要

- **可发布性**：核心安全不变量（Argon2id、会话哈希存储与 Cookie 属性、CSRF、响应头/CSP、限速与锁定、TOTP/恢复码、越权隔离、SQL 参数化、前端无 XSS 汇聚点、构建与测试）整体扎实，`go vet`/`go test`/`npm build`/`npm test` 全绿。
- **阻断发布项（必须修复）**：**1** —— 账号注销仅清 `gallery.user_id`，未清 `drawer_name`；因前端默认把昵称预填为用户名，删除后其用户名仍公开出现在作品墙，与"作品以匿名形式保留"的承诺不符（隐私/契约问题，非远程可利用）。
- **建议修复**：6（恢复码并发双花、重置 token 并发双花、忘记密码同步发信时序枚举、未鉴权无限速的每日提交/建房可致存储与内存耗尽、同账号占多座刷战绩、数据目录/DB 文件权限未收紧）。
- **可选优化**：6（TOTP 无重放防护、WS `CheckOrigin` 恒真、CSP `connect-src ws:` 过宽、锁定 DoS/反代单桶、开启 2FA 不校验密码+死代码、重置页 token 落在 URL）。
- **建议修复顺序**：M1（注销匿名化）→ S1/S2（并发单次性，改动小）→ S4（限速/裁剪，防 DoS）→ S3（异步发信）→ S6（文件权限）→ S5 → 其余可选。

---

## 3. 必须修复（阻塞发布）

### M1　账号注销未匿名化 `gallery.drawer_name`，公开作品墙仍显示用户名
- **文件**：`server/internal/store/store.go:747-752`（`DeleteUser` 仅 `UPDATE gallery SET user_id=''`）；`server/internal/httpapi/server.go:401-430`（`GET /api/gallery` 公开、返回 `drawerName`）；`server/internal/store/store.go:18-29`（`GalleryItem.DrawerName` 对外序列化）；`web/src/pages/HomePage.tsx:40-44`（登录后昵称默认为 `username`）。
- **问题**：`docs/auth-design.md §7` 明确"`daily_attempts` 与 `gallery` 的 `user_id` 置空串（作品/记录保留并**匿名化**）"，`README.md`「危险区域/注销」亦称"你的作品与每日记录会以**匿名形式**保留"。但实现的匿名化只清了外键 `user_id`，`drawer_name`（作品署名）原样保留，且该字段经公开的 `/api/gallery` 与 `/api/gallery/{id}` 返回；而前端在登录状态下把昵称预填为用户名（`HomePage.tsx:42`），因此绝大多数用户的 `drawer_name` 等于其账号用户名。
- **失效/攻击场景（步骤）**：
  1. 用户 `alice` 注册，昵称采用默认（=用户名 `alice`）开房并玩到 `round_end`，作品被 `SaveGallery` 写入（`drawer_name="alice"`）。
  2. 用户执行"删除账号"（`POST /api/account/delete`，凭密码）。
  3. `DeleteUser` 清空该行 `user_id` 但保留 `drawer_name="alice"`。
  4. 任何访客 `GET /api/gallery`，仍能看到 `drawerName:"alice"` 的作品 —— 账号已删，用户名仍公开可检索。
- **依据**：违反 `docs/auth-design.md §7` 与 `README.md` 的匿名化承诺（契约违反）；隐私合规（删除后个人信息应不可再关联到该用户）。
- **建议修法（最小）**：`DeleteUser` 事务中追加 `UPDATE gallery SET drawer_name='' WHERE user_id=?`（或统一置为固定占位如 `匿名`），与 `user_id` 一并处理；前端/接口对空 `drawerName` 显示"匿名"即可。若产品坚持保留署名，则应把文档与 UI 文案改为"署名会保留"，避免虚假承诺。二者择一，必须与承诺一致。
- **备注**：此为隐私/契约问题，不构成未授权远程利用，但属于"必须修复"级别（对外承诺与实际行为不一致）。

---

## 4. 建议修复（真实但非阻塞）

### S1　恢复码"单次有效"在并发下可被双花（TOCTOU）
- **文件**：`server/internal/auth/service.go:373-394`（`verifySecondFactor`：先 `FindUnusedRecoveryCode`、成功后 `MarkRecoveryCodeUsed`）；`server/internal/store/store.go:1022-1026`（`MarkRecoveryCodeUsed` 只返回 error，**忽略 `RowsAffected`**）。
- **问题**：可用性检查（Find）与"标记已用"（Mark）是两条独立语句；`Mark` 的 `UPDATE ... WHERE used_at IS NULL` 即使影响 0 行也返回 `nil`，调用方据此判定成功。两个并发请求可都读到"未使用"，都返回 `true`。
- **失效/攻击场景**：持有密码 + 一枚恢复码的攻击者，用同一密码发起两次登录各获得一个 `challengeToken`，然后**并发**用同一恢复码提交 `/api/auth/login/2fa`，两条请求都可能签发出会话（同理可作用于 `disable2fa`）。顺序复用已被正确拦截（`auth_integration_test.go:338-347` 覆盖），仅窄并发窗口可绕过。
- **依据**：`docs/auth-design.md §5/§10`「恢复码……仅一次有效」「10 个恢复码仅一次有效」。
- **建议修法**：让 `MarkRecoveryCodeUsed` 返回受影响行数，`verifySecondFactor` 仅在 `rows==1` 时认为成功（`Find` 与 `Mark` 可合并为一条 `UPDATE ... RETURNING`/带 `used_at IS NULL` 的条件更新并检查影响行数）。**说明**：因 SQLite `SetMaxOpenConns(1)` 串行执行但两次查询之间仍可交错，此竞态真实存在；本项经代码审查确认，未做并发实测（避免向仓库写入测试文件）。

### S2　密码重置 token 并发下可被双花
- **文件**：`server/internal/auth/service.go:756-794`（`Reset`）；`server/internal/store/store.go:1067-1070`（`MarkPasswordResetUsed` 同样忽略影响行数）。
- **问题**：`GetPasswordResetByTokenHash` → 改密 → `MarkPasswordResetUsed` → `DeletePasswordResetsByUser` 之间存在竞态；两个并发请求拿着同一 token 都可先通过 Get 的校验并各自设置密码。
- **失效场景**：若 token 一度泄露并被他人抢先（或与受害者并发），可能出现"双方都改密成功"的未定义归属。顺序复用已被 `auth_integration_test.go:526-530` 覆盖。
- **依据**：`docs/auth-design.md §6`「单次使用」。
- **建议修法**：同 S1 —— `MarkPasswordResetUsed` 校验 `RowsAffected==1`，或在一条条件更新里完成"消费"，失败即返回 `RESET_TOKEN_INVALID`。

### S3　`forgot` 同步发送邮件导致基于时序的邮箱枚举（仅 SMTP 已配置时）
- **文件**：`server/internal/auth/service.go:712-753`（`Forgot` 在请求路径内同步 `Mailer.Send`）；`server/internal/auth/mail.go:83-97`。
- **问题**：`Forgot` 始终返回 `202` 以避免枚举（语义正确），但当邮箱存在且 SMTP 已配置时会**内联同步**建立 SMTP 连接并投递邮件（可能数百毫秒），邮箱不存在时立即返回。响应耗时差异可被用于判定邮箱是否注册；同时慢邮件会拖住该请求。
- **失效场景**：攻击者对若干候选邮箱各发一次 `POST /api/auth/forgot`，测量 `time_total`，显著较慢者即为已注册邮箱（受 5 次/15 分/IP 限速，但换 IP/低速率仍可做时间聚合）。
- **依据**：`docs/auth-design.md §2/§6`「忘记密码始终 202，不泄露账号是否存在」——仅靠状态码一致仍有时序侧信道。
- **建议修法**：将 `Mailer.Send` 放到后台 goroutine（或异步队列）执行，使响应时间与邮箱存在性无关；发送失败仅记日志（已如此）。

### S4　未鉴权且无限速的 `POST /api/daily/submit` 与 `POST /api/rooms` 可致存储/内存耗尽
- **文件**：`server/internal/httpapi/server.go:312-374`（`handleDailySubmit` 无鉴权、无限速，每次 `AddDailyAttempt` 插一行）；`server/internal/store/store.go:471-481`（`daily_attempts` 无裁剪，只有 `gallery` 保留 200）；`server/internal/httpapi/server.go:179-194`（`handleCreateRoom` 无限速）。
- **问题**：`daily_attempts` 既无保留上限也无清理，任意匿名请求只要提交一段可被解释器接受（不要求通过判定）的指令，就会追加一行（`handleDailySubmit` 在 `turtle.Eval` 成功后才 `AddDailyAttempt`，解析失败不入库）→ SQLite 可持续膨胀；房间虽在 60s 未连 WS 时被回收（`manager.go:281-305`，此即 review-1 S3 的修复），但无限速的建房/提交仍可制造持续内存与写放大。
- **失效场景**：脚本循环 `POST /api/daily/submit`（无需登录）以极小命令刷入无限行，或高频 `POST /api/rooms` 制造大量并发房间；长期可耗尽磁盘/内存，属匿名 DoS。
- **依据**：`CLAUDE.md §9`「明确资源上限/容量规划」；`docs/auth-design.md §4` 已对登录/注册/重置限速，但每日提交与建房缺失。
- **建议修法**：为 `POST /api/daily/submit`、`POST /api/rooms`、`/join` 加按 IP 的限速（可复用 `Limiter`），并给 `daily_attempts` 增加保留上限（如按天/总量裁剪，或仅保留"通过"与每日最佳）。

### S5　同一账号可占多个座位，导致同局写多条 `game_results`（刷战绩/胜场）
- **文件**：`server/internal/game/room.go:443-483`（`writeResultsLocked` 按"每个玩家"逐条写，未按 `userID` 去重）；`server/internal/game/manager.go:131-201`（`CreateRoom`/`JoinRoom` 不限制同一 `userID` 多次入座）。
- **问题**：`docs/auth-design.md §8` 要求"同一局每用户只写一次"。但登录用户用同一 Cookie 开房后，可在另一标签页以同一账号再加入自己的房间（两个 `player` 都绑定同一 `userID`）；`game_over` 时两行都写入（rank 1 与 2），`GameStats` 的 `GamesPlayed`/`GamesWon` 被虚增——用户可轻易刷高"胜场"。
- **失效场景**：单账号、两个浏览器标签即可在一局里拿到 2 条战绩与 1 次"胜利"，反复可刷。当前无排行榜，仅污染个人统计，故列为建议。
- **建议修法**：`writeResultsLocked` 以 `userID` 去重（同用户只取该局最高名次一条）；或在 `JoinRoom`/`CreateRoom` 拒绝同一 `userID` 已在该房间。

### S6　数据目录与 SQLite 文件权限未收紧（多用户主机场景）
- **文件**：`server/internal/store/store.go:272-306`（`os.MkdirAll(dataDir, 0o755)`，DB/WAL 文件沿用默认 umask，通常 0644）；`server/internal/auth/cipher.go:90-111`（`app.key` 已 0600，正确）。
- **问题**：仅 `app.key` 收紧为 0600；`turtledraw.db` 及 `-wal/-shm` 未显式 `chmod 0600`，目录为 0755。DB 内含有 Argon2id 密码哈希、邮箱、会话/挑战/重置的哈希、审计 IP/UA。在**多用户 Linux 主机**或宽松的 bind mount 上，其他本地用户可读取 DB（离线爆破密码哈希、读取邮箱与审计）。Docker 命名卷单用户场景影响很小。
- **依据**：`CLAUDE.md §9`「密钥和个人信息远离…」「文件权限」；`docs/auth-design.md §5` 仅规定 `app.key` 0600，未覆盖 DB。
- **建议修法**：`Open` 时对 `dataDir` 用 `0700`，并对 `turtledraw.db` 及 WAL/SHM 执行 `chmod 0600`（Windows 上为 no-op，可忽略）；容器内以 uid 10001 运行，风险有限但建议一并处理。

---

## 5. 可选优化（明确可选，不阻塞）

- **O1　TOTP 无重放防护**：`ValidateTOTP`（`totp.go:69-87`）允许 ±1 步窗口内同一码用于不同挑战；持密码者可在 90s 内用同一 TOTP 多次登录（每次新挑战）。属 TOTP 固有特性、受密码前置，风险有限。可选：记录用户最近通过的步进并拒绝更早/相同的 counter。
- **O2　WS `CheckOrigin` 恒返回 true**：`ws.go:15-19`。WS 认证依赖 URL 中的 `playerId+token`（非 Cookie），跨站无 token 无法利用；但 `token` 置于查询串可能进入代理访问日志。可选：按 Origin 白名单校验，或将 token 改为连接后的首帧鉴权。
- **O3　CSP `connect-src` 过宽**：`middleware.go:23-26` 的 `connect-src 'self' ws: wss:` 中 `ws:`/`wss:` 为 scheme-only，等价放行任意主机的 WebSocket。可选：收敛为 `connect-src 'self'`（同源 WS 已由 `'self'` 覆盖；若前端连同一 host 的 `wss:`，可显式写具体 host）。
- **O4　锁定/限速的可用性权衡**：`service.go:253-297` 按"规范化标识"计失败并锁定 15 分钟——知道用户名即可让目标持续被锁（登录 DoS），这是标识锁定的固有代价；且登录 IP 限速 20/5 分**按 `clientIP`**，若部署在反代后却未设 `TRUST_PROXY=1`，全员会共享代理 IP 的单桶（全站被限流）。README 已提示 `TRUST_PROXY` 需配合可信代理，但未点明"限速会塌陷为单桶"。可选：文档补充；或对锁定采用 (IP,标识) 复合键降低误伤。
- **O5　开关 2FA 的加固与清理**：`Enable2FA`（`service.go:600-635`）仅校验 TOTP、不要求当前密码（开启动作本身安全，但会话被盗时可被攻击者绑定自己的验证器、把真用户挡在门外）；`requireUser`（`middleware.go:160-171`）为**死代码**（无调用）；`Login2FA` 失败与密码正确但 2FA 未完成不写 `login_failed` 审计。可选：开启 2FA 时要求密码；删除死代码；补齐 2FA 失败审计。
- **O6　重置 token 落在 URL**：`ResetPasswordPage.tsx` 从 `?token=` 读取；token 会进入浏览器历史/可能的 Referer。`Referrer-Policy: same-origin` 已限制跨域 Referer 泄露，且重置页无第三方资源，风险较低。可选：重置成功后 `history.replaceState` 清掉 query。

---

## 6. 已确认安全的不变量（简短，带依据）

- **口令哈希**：Argon2id，每用户 16B 随机盐、32B 输出、PHC 编码 `$argon2id$v=19$m=19456,t=2,p=1$…`；`subtle.ConstantTimeCompare` 校验；登录成功参数偏低则重算升级（`password.go:47-87,118-151`；`password_test.go` 覆盖往返/篡改/版本/升级；实测注册用户名规范化、邮箱小写）。
- **防枚举（登录）**：不存在标识也执行一次 dummy Argon2id 校验，登录失败统一 `401 INVALID_CREDENTIALS`（`service.go:269-290`、`password.go:156-160`；HTTP 交错计时约等；`auth_integration_test.go:235-247` 断言文案一致）。
- **会话**：32B 随机 token，DB 仅存 `SHA-256(token)`；Cookie `td_session` = `Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`，HTTPS/可信代理或 `COOKIE_SECURE=true` 时加 `Secure`（`session.go:17-73`；实测 Set-Cookie 属性；`session_test.go`）。校验 `revoked_at IS NULL AND expires_at>now`；`last_seen_at` 60s 节流（`service.go:136-164`；`service_test.go:86-122`）。登录/2FA 完成均签发**新**会话（会话固定防护）；改密撤销其他会话、重置撤销全部（`service.go:530-562,756-794`；`auth_integration_test.go:350-378,486-531`）。
- **CSRF**：所有 `/api/auth/*`、`/api/account/*` 写请求要求 `X-Requested-With: turtledraw`；若带 `Origin` 必须等于 PUBLIC_BASE_URL origin 或请求 scheme+Host（`middleware.go:40-76`；实测缺头/错 Origin/`Origin: null` 均 403）。"无 Origin + 有自定义头"放行是安全的：跨站表单无法设置自定义头、跨站 fetch 会因无 CORS 预检失败，且 `SameSite=Lax` 不随跨站 POST 发送 Cookie（三重缓解）。
- **响应头/缓存**：全站 `nosniff`/`X-Frame-Options: DENY`/`Referrer-Policy: same-origin`/`Permissions-Policy`/严格 CSP（`script-src 'self'`、`object-src 'none'`、`base-uri 'self'`、`frame-ancestors 'none'`）；`/api/auth/*`、`/api/account/*` 加 `Cache-Control: no-store`；HSTS 仅 HTTPS（`middleware.go:16-36`；实测）。静态资源经同一 `withSecurity` 包装（`server.go:92`）。
- **信任边界**：`TRUST_PROXY=false` 时 `clientIP` 取 `RemoteAddr`、`cookieSecure` 忽略 `X-Forwarded-Proto`（`middleware.go:93-124`；实测伪造 XFP 未下发 HSTS）。
- **TOTP/2FA**：RFC 6238（HMAC-SHA1/6 位/30s/±1 步）与 RFC 测试向量吻合（`totp_test.go`）；secret 20B、AES-256-GCM 存储，随机 nonce + AAD `totp`，`v1:` 前缀（`cipher.go`）；`app.key` 0600 且生成失败即报错（不退化明文，`cipher.go:79-112`）；启用发放 10 枚恢复码仅存 `SHA-256`，登录挑战仅存哈希、5 分钟过期、5 次上限（`service.go:315-394`；`auth_integration_test.go:269-348`）。
- **越权隔离**：撤销他人 session id → `NOT_FOUND`（`service.go:495-512` 校验 `target.UserID==user.ID`）；所有 `/api/account/*` 内部均 `Authenticate`，未登录 `401`（实测）；WS `PlayerView`/快照**不含** `userId`/邮箱（`room.go:190-265`；`auth_integration_test.go:631-698` 断言不泄露）;`/api/auth/me` 仅返回本人 email。
- **每日题身份**：登录后以 `userID` 为准并覆盖 `clientID`，游客无法继承他人"已通过/参考答案"（`store.go:509-560`；`auth_integration_test.go:593-629` 实测游客不继承）。
- **账号删除级联**：删除 sessions/challenges/totp_pending/recovery_codes/password_resets/game_results，`daily_attempts`/`gallery.user_id` 置空，审计保留（`store.go:729-757`；`auth_integration_test.go:547-591`）——**唯一缺口见 M1（drawer_name）**。
- **SQL 注入**：全部语句参数化；`ensureColumn` 的 `fmt.Sprintf` 仅拼接固定表名/列名常量；`ORDER BY`/列名均为常量，无用户输入进入 SQL（全仓检索确认）。
- **前端**：全仓无 `dangerouslySetInnerHTML`/`innerHTML`/`eval`/`new Function`；用户名、昵称、审计 UA/IP、错误消息均以 React 文本节点转义渲染；会话 token 只存于 HttpOnly Cookie，`localStorage` 仅存 `clientId`/草稿/房间重连身份（不含密码/会话）；`api.ts` 所有请求统一带 `X-Requested-With` 且 `credentials:"same-origin"`。
- **注册关闭**：`ALLOW_REGISTRATION=false` 时 `Register` 返回 `403 REGISTRATION_DISABLED`，`/api/auth/config` 同步反映（实测）。
- **构建与测试**：`go vet`/`go test`/`npm build`/`npm test` 全绿（见 §1.2）。
- **上一轮遗留已修复**：review-1 M1（单字词 70% 提示泄露答案）已在 `room.go:551-583`（`maskWord`/`computeHintLocked` 对 `len<=1` 不给首字）修复；review-1 S3（幽灵房间）已由 `manager.go:281-305` 的 `CreateGrace` 回收修复。

---

## 7. 最小复现（本地测试账号，勿用于真实数据）

> 以下针对 M1，需一个可完成一局以生成作品的环境。用临时 DATA_DIR 起服务（示例 `:18093`），账号密码用一次性测试值。

```bash
B=http://127.0.0.1:18093
# 1) 注册（用户名即之后默认昵称）
curl -s -X POST "$B/api/auth/register" -H 'Content-Type: application/json' \
  -H 'X-Requested-With: turtledraw' -H "Origin: $B" \
  --data '{"username":"alice","email":"alice@example.com","password":"test-password-123"}'
# 2) 用该 Cookie 以昵称 "alice" 开房并玩到 round_end 生成一条 gallery 作品
#    （或用同一账号的 WS 流程；drawer_name 会记为 "alice"）
# 3) 删除账号（凭密码）
curl -s -X POST "$B/api/account/delete" -H 'Content-Type: application/json' \
  -H 'X-Requested-With: turtledraw' -H "Cookie: td_session=<token>" \
  --data '{"password":"test-password-123"}'
# 4) 公开作品墙仍含 drawerName="alice"
curl -s "$B/api/gallery?limit=50" | grep -o '"drawerName":"[^"]*"'
# 预期（缺陷存在时）：仍能检索到 "drawerName":"alice"
# 修复后预期：drawerName 为空/“匿名”
```

说明：S1/S2（并发双花）无稳定一次性 curl 复现脚本（需并发竞态 + 已持有恢复码/重置 token），已在正文以代码路径说明；S3（时序枚举）需 SMTP 已配置环境，以测量 `time_total` 差异观察。

---

## 8. 给协调者的处置建议

1. **M1 必须先修**：`DeleteUser` 增加 `UPDATE gallery SET drawer_name='' WHERE user_id=?`（或在删除流程统一匿名化署名），并确保 `/api/gallery` 对空署名显示"匿名"。修复后即可认为本审查通过发布门。
2. **S1/S2 顺手修**（数行）：让"消费一次性凭据"的 UPDATE 校验 `RowsAffected`，消除并发双花竞态。
3. **S4 发布前加固**：为匿名提交/建房加限速并给 `daily_attempts` 加裁剪，避免匿名 DoS 与无界增长。
4. S3、S5、S6 可视排期处理；O1–O6 记录待办，不阻塞。
5. 与 QA 协作：若 QA 已在 `server/`、`web/` 落改，请以最新代码复核 M1 与 S1–S6 的现状。
