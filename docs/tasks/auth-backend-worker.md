# Auth Backend Worker — 账号体系与安全（Go）

你是「龟画 TurtleDraw」账号体系的后端实现工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区）。你只能修改 `server/**`（可新增 `server/internal/auth/**`、`server/internal/mail/**` 等）；不要改 `web/**`、`e2e/**`、`Dockerfile`、`README.md`、`docs/**`（`docs/auth-design.md` 是规范，只读）；不要运行 git 提交。

先完整阅读 `docs/auth-design.md`（**逐条遵守**，字段、Cookie、错误码、限速、表结构、审计、衔接逻辑都必须一致），并读 `docs/protocol.md`、现有 `server/internal/httpapi/server.go`、`server/internal/store/store.go`、`server/internal/game/{manager,room,ws,types}.go`、`server/cmd/turtledraw/main.go`、现有测试。保持既有功能与测试全部通过（可更新测试辅助签名，但不得削弱断言）。

## 必须实现

1. **`internal/auth`**（或等价拆分）：
   - Argon2id（`golang.org/x/crypto/argon2`；依赖下载用 `GOPROXY=https://goproxy.cn,direct go get golang.org/x/crypto@<兼容 Go 1.24 的版本>`），参数可注入（测试降低开销，默认 m=19456,t=2,p=1），编码/校验/升级；口令策略（10–128、非单字符重复、不含用户名、常见弱口令表 ≥200 条小写）；用户名/邮箱规范化与校验；dummy 校验防时序枚举。
   - 会话：32 字节随机 token，仅存 SHA-256；`td_session` Cookie 属性严格按规范（Secure auto/true/false、HttpOnly、SameSite=Lax、Path=/、Max-Age、TTL 可配）；服务端会话列表/撤销/轮换；`last_seen_at` 节流。
   - 限速与锁定：内存实现（可注入时钟），按规范表执行 IP 与标识/用户维度限制、`Retry-After`、惰性清理；测试覆盖锁定/解锁/成功清零。
   - TOTP：RFC 6238（HMAC-SHA1/6 位/30s/±1）；20 字节 base32 secret；AES-256-GCM 加密静态存储（`APP_KEY` base64 32 字节，否则生成/读取 `DATA_DIR/app.key` 权限 0600，AAD=`totp`，前缀 `v1:`）；setup → pending 10 分钟；enable 校验后生成 10 个恢复码（`XXXX-XXXX`，字母表按规范，DB 只存规范化 SHA-256，明文仅返回一次）；disable 需密码 + 有效 TOTP 或恢复码；登录挑战 5 分钟、5 次尝试、成功消费；恢复码单次使用并记审计。
   - 密码重置：`Mailer` 接口 + SMTP 实现（net/smtp，`SMTP_TLS=starttls|tls|none`，默认 starttls；未配置/发送失败的处理按规范；邮件正文纯文本、链接用 `PUBLIC_BASE_URL`）；token 32 字节随机、只存哈希、30 分钟、单次；始终 202 防枚举；重置成功撤销全部会话并作废旧 token。
   - 审计：按规范事件名写入 `auth_audit`；不记录密码、TOTP secret、恢复码；`meta` 仅非敏感原因码/计数。
2. **`internal/store`**：新表 + 索引 + 迁移（`PRAGMA table_info` 检查 `daily_attempts.user_id`、`gallery.user_id` 后 `ALTER TABLE`；兼容旧库）；全部 CRUD/查询按规范；`game_results` 写入与统计；`DailyStats.passes` 按身份去重规则；`ClientDaily/HasPassed/DailyStats` 支持 userID 优先（userID 为空回退 clientID）；gallery 保存/查询 user_id 与 `recentWorks`；删除用户事务（级联删表、user_id 置空、审计 `account_deleted` 在删除前/后正确保留）。
3. **`internal/httpapi`**：
   - 实现 `docs/auth-design.md` §8 全部端点，路径/方法/状态码/错误码/JSON 字段严格一致；CSRF 中间件（`X-Requested-With: turtledraw` + Origin 校验，适用于 auth/account 所有 POST/DELETE；`/api/auth/logout` 也要）；安全响应头与 CSP 全站生效；auth/account 响应 `Cache-Control: no-store`；`GET /api/auth/me` 的 `recentWorks` 最多 6 条；`/api/auth/config`；`DELETE /api/account/sessions/{id}` 当前会话时清 Cookie；错误消息中文可读；请求体限 1MB；`limit` 校验。
   - 现有路由衔接：`POST /api/rooms`、`/join` 读取有效会话 Cookie → 传 userID 给 `game`（不改变请求/响应结构、不在 `PlayerView` 暴露 userID）；`/api/daily*` 读取会话 Cookie 优先 userID；`POST /api/daily/submit` 保持不强制 CSRF 头（向后兼容）；`/api/gallery` 不新增公开字段。`/api/auth/me` 需要返回 `stats`（gamesPlayed/gamesWon/totalScore/dailyPassed/bestDailyStars——口径：gamesWon=rank 1 的次数；dailyPassed=不重复日期通过次数；bestDailyStars=通过记录最大星级，无则 0）。
   - 静态托管与 `/ws` 不受影响；错误响应保持 `{error:{code,message}}`；401/403/429 语义正确。
4. **`internal/game`**：
   - `CreateRoom/JoinRoom` 接受可选 `userID`（新增方法或扩展签名并更新调用/测试）；玩家在 `round_end`→下一轮/`game_over` 保留；`game_over` 时为本局每个有 `userID` 的玩家写一条 `game_results`（每局每用户一次；rank 排序按规范；score 为最终总分；playerCount 为开局人数）；`play_again` 后新一局重新计；房间销毁/删除账号后不再写。`PlayerView` 等公开快照绝不含 userID。
   - 确保新逻辑不改变既有计分/状态机行为与测试。
5. **`cmd/turtledraw`**：
   - 读取并校验新环境变量（`ALLOW_REGISTRATION`、`COOKIE_SECURE`、`TRUST_PROXY`、`PUBLIC_BASE_URL`、`SMTP_*`、`APP_KEY`、`SESSION_TTL_DAYS`）；启动日志不打印秘密；`DATA_DIR/app.key` 权限 0600。
   - CLI 子命令 `turtledraw reset-password <username>`（支持 `--password-stdin` 或交互式读两次；策略校验；更新哈希+撤销全部会话+审计；不输出/记录密码；成功退出码 0，失败非 0 并给中文错误）。保持无参数时正常启动服务的原行为。
6. **测试（必须充分，安全相关不能只测 happy path）**：
   - 新增 `internal/auth/**` 单测：Argon2id 编解码/错误口令/升级；口令策略表驱动；规范化/唯一冲突；dummy 路径；TOTP RFC 向量/窗口/恢复码单次；AES-GCM 往返/错误密钥；限速/锁定/解锁（注入时钟）；会话过期/撤销/last_seen 节流；重置 token 过期/重复/邮件模板；CSRF/Security headers。
   - `httpapi` 集成测试（httptest，含 Cookie jar 或手动解析 Set-Cookie）：注册→me→logout→login（用户名/邮箱、大小写）；重复注册；弱口令；错误密码统一且触发锁；2FA setup→enable→logout→login 返回 challenge→TOTP 登录（用同一 secret 生成 TOTP）与恢复码登录、恢复码复用失败；修改密码后旧会话失效当前保留；会话列表/撤销/撤销其他；reset 流程（fake Mailer 捕获 token）后旧会话失效；删除账号后会话 401、gallery/daily 保留匿名、game_results 清空；CSRF 缺头 403、Origin 不匹配 403；安全头/CSP/no-store；登录用户每日题跨 clientId 通过并解锁答案；登录用户创建/加入房间后 game_over 写战绩且 WS 帧不含 userID；EMAIL/USERNAME 枚举差异最小化。
   - 原有所有测试保持通过。
   
   依赖与 Go 版本限制：Go 1.24，`modernc.org/sqlite v1.34.5` 不要升级（更高版本需 Go 1.26）。网络慢时用 `GOPROXY=https://goproxy.cn,direct`。

## 交付验收

运行并贴真实输出：
```bash
cd server
go get golang.org/x/crypto@<兼容版本> && go mod tidy   # GOPROXY=https://goproxy.cn,direct
go vet ./...
go test ./... -count=1
go build -o bin/turtledraw.exe ./cmd/turtledraw
```
用临时端口/数据目录启动二进制，curl 验证：`/api/auth/config`、register（带 `X-Requested-With: turtledraw`，保存 Cookie）→ `/api/auth/me` → logout → login；无 CSRF 头 403；`/api/health` 正常；检查关键安全响应头。完成后停止进程并清理临时目录（不要提交 `bin/`、`data/`）。

最终报告：实现结构、依赖版本、运行的命令与结果、任何对规范的偏离/澄清、已知限制。不要修改范围外文件。
