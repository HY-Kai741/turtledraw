# Security Reviewer Worker — 账号体系独立安全审查（只读）

你是「龟画 TurtleDraw」账号体系的独立安全审查者。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区，HEAD `01a9f97`）。你**不得修改产品代码**；只允许创建 `docs/reviews/review-2-auth.md`。不要运行 git 提交；不要杀进程。QA worker 正在并行做 E2E 与修复（可能小幅改 web/server），你以当前代码为准，并在报告开头记录审查的 commit/文件时间；如 QA 改动与你发现冲突，在报告里注明。

先完整阅读：`docs/auth-design.md`（安全基线）、`docs/protocol.md`、`server/internal/auth/**`、`server/internal/httpapi/{auth_handlers,middleware,server}.go`、`server/internal/store/store.go`、`server/internal/game/{manager,room,ws}.go` 相关部分、`server/cmd/turtledraw/main.go`、`web/src/{store/auth.ts,lib/api.ts,pages/LoginPage.tsx,pages/AccountPage.tsx,pages/ResetPasswordPage.tsx,components/layout/SiteHeader.tsx}`、`Dockerfile`、`docker-compose.yml`、`README.md`、`docs/tasks/auth-backend-worker.md`。可以运行只读/本地命令：`go test ./...`、`npm test`、`npm run build`、在**独立端口**（如 `:18093`）用临时数据目录启动服务做 curl 探测（结束后停止并清理临时目录）。不要改动或污染测试数据。

## 审查目标（按真实攻击面，不堆砌假设性防御）

1. **口令与会话**：Argon2id 参数/盐/编码/常量时间比较/升级逻辑；dummy 哈希是否真的走相同工作；口令策略与弱口令表；用户名/邮箱规范化（Unicode/大小写/空白/控制字符/超长）；Cookie 属性（HttpOnly/SameSite/Path/Max-Age/Secure 判定、`COOKIE_SECURE=false` 风险）、会话固定/轮换、过期/撤销、`last_seen` 节流、并发撤销、注销/改密/重置/2FA 变更/删除账号后的会话失效是否完整。
2. **认证/注册/重置**：账号枚举（注册/登录/忘记/重置的响应差异、时序差异、限速触发差异）；登录限速绕过（XFF 信任边界、IPv6、并发竞态、不同标识变换、大小写/空白）；锁定是否可被用于拒绝服务/绕过；重置 token 熵/哈希存储/过期/单次/旧 token 失效/邮件注入/邮件失败行为；CLI reset-password 安全（回显、参数泄露、权限）；`ALLOW_REGISTRATION=false` 是否真的关闭所有入口。
3. **CSRF/Origin/CSP/响应头**：缺头/错 Origin/无 Origin/null Origin/大小写/端口/反代 Host/`TRUST_PROXY` 配置下的校验是否可绕过；静态与 API 响应头是否一致；CSP 是否可被绕过（inline script/style、base-uri、object-src）或破坏功能；`Cache-Control: no-store` 覆盖范围。
4. **TOTP 与恢复码**：RFC 6238 实现与窗口（重放窗口内同一码是否可重复使用、步长/漂移/时钟）；secret 生成熵、AES-GCM nonce 唯一性、AAD、密钥文件权限/自动生成/环境变量校验、并发 setup/confirm；恢复码熵/规范化/哈希/单次/并发双花；挑战 token 熵/哈希/过期/尝试次数/bypass（并发、重放、跨用户）；启用/关闭需要密码与验证码的校验顺序；错误响应是否泄露状态；限速。
5. **授权与数据隔离**：`/api/account/*` 鉴权覆盖是否遗漏；会话 id 撤销越权（他人 session id）；每日题 userID/clientId 关联的身份伪造/串号（例如登录用户改 clientId 能否看他人答案/污染统计；未登录用户传 user_id？）；房间创建/加入读取 Cookie userID 的伪造/重复写战绩/跨用户战绩归属；PlayerView/WS 是否泄露 userID/邮箱；`/api/auth/me` 返回字段是否越界；删除账号后数据残留/他人数据影响；SQL 注入检查（所有动态 SQL 是否参数化，ORDER BY/列名拼接）。
6. **前端安全**：XSS（用户名/邮箱/审计 UA/恢复码/错误消息是否可能被注入到 React 之外；是否有 `dangerouslySetInnerHTML`/`innerHTML`/`eval`）；敏感信息存储（localStorage/sessionStorage/console/URL）；开放重定向（`location.state.from`、reset 链接）；CSRF 头是否所有变更请求都带；2FA/恢复码展示与重复提交；错误处理是否泄露服务端细节。
7. **运维与部署**：环境变量默认安全（`TRUST_PROXY`/`COOKIE_SECURE`/`PUBLIC_BASE_URL`/`APP_KEY`/`SMTP_TLS=none`）；`DATA_DIR/app.key` 权限与初始化；启动日志是否打印秘密；Docker 非 root、compose 命名卷、健康检查；README 的安全宣称是否准确（是否夸大，例如"安全"承诺、TLS 要求、邮件未配置说明）；审计日志是否记录敏感信息；依赖（`go.mod`/`package.json`）是否有明显未维护/可疑依赖。
8. **测试质量**：安全相关测试是否只测了 happy path；是否存在 flaky/无效断言或测试绕过真实逻辑；关键失败路径（限速、锁定、token 复用、CSRF、越权、并发恢复码）是否有测试。

## 输出要求

写 `docs/reviews/review-2-auth.md`（中文）：
- 审查范围/方法/commit/运行的命令与结果；是否有 QA 并行改动影响。
- 结论摘要：阻断发布项数量、是否可发布、最优先修复顺序。
- 发现列表按 CLAUDE.md 分级：**必须修复**（正确性/可信安全风险/契约违反/构建失败）、**建议修复**、**可选优化**；每条写：文件:行、问题、具体攻击/失效场景（步骤/请求）、依据（规范条款或通用安全原则）、建议修法（最小）。不要列无边界的"再加一层防御"。
- 已确认安全的不变量（简短，带代码/测试依据）。
- 若发现需要真实复现的漏洞，可给出可复制的最小 curl（用本地测试账号，不写入真实数据；审查结束清理临时数据）。
最终回复只给摘要、阻断项/建议项数量与最重要的 1–3 个发现。
