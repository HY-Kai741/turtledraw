# Release Fixes Worker — Linux Compose、断连终态 E2E、预览解释器对齐

你是「龟画 TurtleDraw」的发布修复工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区）。你只能修改：`web/src/lib/interp.ts`、新增 `web/src/lib/interp.test.ts`、`web/vitest.config.ts`、`web/package.json`（与 `package-lock.json`，仅可加 vitest 相关脚本/依赖）、`e2e/**`、`Dockerfile`、`docker-compose.yml`（及同一目的的小型脚本/文件）、`README.md`。**不要修改**：`server/**`、`web/src` 其它文件（账号前端/后端由其他 worker 并行实现，可能随时变动）、`docs/**`；不要运行 git 提交；不要杀不是自己启动的进程（18088 可能被占用，建议用 18089/18090 独立端口与 `server/tmp-fixes-data` 数据目录，结束后清理）。

先读 `README.md`、`e2e/QA_REPORT.md`、`e2e/playwright.config.ts`、`e2e/tests/07-edge.spec.ts`、`web/src/lib/interp.ts`、`web/src/lib/turtle.ts`（parseToCards）、`server/internal/turtle/eval.go`（宏语义基准）、`web/src/lib/ws.ts`、`web/src/store/room.ts`、`web/src/pages/RoomPage.tsx`（S2 终态浮层实现）、`Dockerfile`、`docker-compose.yml`、`docs/auth-design.md` 第 9 节（README 要补账号环境变量/安全说明，只写文档，不改服务端）。

## 任务 1：Linux 下 Docker Compose 数据目录权限问题

现状：`docker-compose.yml` 用 `./data:/data` bind mount，而镜像以非 root（uid 10001）运行，Linux 宿主机 `./data` 属主为 root/当前用户时会写入失败。
要求（保持非 root 运行，不降低安全性）：
- 将 `docker-compose.yml` 默认数据卷改为 **Docker 命名卷**（如 `turtle-data:/data`，顶层 `volumes: turtle-data:`）；命名卷首次创建时会继承镜像内 `/data` 的属主，Linux 下开箱即用、无需 chown。保留 `restart: unless-stopped`、端口 8080、健康检查、`GOPROXY` 构建参数示例等。
- `README.md` 更新：说明默认命名卷位置、备份/恢复（`docker run --rm -v <project>_turtle-data:/data -v "$PWD":/backup alpine tar ...` 或 `docker compose cp` 可行方式，确保命令准确）、如何改为宿主机 bind mount 以及此时需 `sudo chown -R 10001:10001 ./data`；修正原「Linux 可能需要 chown」的表述为「默认命名卷不需要；仅改用 bind mount 时需要」。
- 校验：`docker compose config` 无错误（若 Docker 可用），如可行 `docker compose up -d --build`（或沿用 QA 的 `GOPROXY` 构建参数）在 18098 端口验证 `/api/health`、首页、重启容器后数据卷保留，再 `docker compose down`（保留/清理测试卷）；若环境不允许，如实报告只做了配置校验。
- 不改 Dockerfile 的非 root 用户与健康检查（除必要修正外尽量少动）。

## 任务 2：为「重连耗尽 / 终止关闭」浮层补独立 E2E

现状：`e2e/07-edge.spec.ts` 只测了短暂停服的「正在重连」横幅；S2 的终态浮层没有专门断言。
要求：
- 新增 `e2e/tests/08-terminal.spec.ts`（并在需要时小改 `_helpers.ts` / `playwright.config.ts`，保持现有 14 项全部通过），至少覆盖：
  1. **重连耗尽**：进入游戏室后停止服务并保持停止，超过客户端重连窗口（阅读 `web/src/lib/ws.ts` 的 maxAttempts/退避计算，必要时给测试留足 `expect` 超时），断言页面出现终态浮层（文案含「连接已断开」之类真实文本），并有可点击的「重新连接」「返回首页」；重新启动服务后点击「重新连接」或「返回首页」行为符合实现（优先断言幂等恢复或回首页成功）。
  2. **终止关闭 4401/4404**：选其一（例如：在游戏室里把 sessionStorage 中房间身份 token 改坏后刷新，或停止服务后重启再让重连拿到 4404）→ 页面给出可见提示并回到首页/错误入口（按 `RoomPage.tsx` 现有实现断言真实文案）。
  - 测试需自己管理专用端口服务进程（参考 `07-edge` 启动/停止方式，用 `:18090` + 独立数据目录，避免与其它 spec 冲突；测试结束必须清理自己启动的进程；若用固定 helper 启动，确保首个 spec 运行前服务已就绪）。
  - 运行 `cd e2e && npx playwright test` 全部用例并贴真实结果（14 + 新增全绿）。

## 任务 3：每日题本地预览解释器与服务端宏语义对齐

现状：`web/src/lib/interp.ts` 的 `star` 是 5 个外点连成的五角星，`polygon` 会移动/旋转乌龟状态且不精确闭合；服务端 `server/internal/turtle/eval.go` 的 `macroStar` 是 10 个内外交替点（内半径 `r*0.381966`，起点角度 `-π/2`，步进 `π/5`，闭合回首点），`macroPolygon` 结束后不改变位置/朝向且 `pts[n]=pts[0]` 精确闭合；`rect/circle` 已核对可保持一致，请逐项复核（含 `addMacro` 先 flush 当前笔迹、宏段四舍五入 2 位、警告边界、宏不受笔状态影响）。
要求：
- 修改 `web/src/lib/interp.ts` 使所有宏、笔迹收尾/连续性、坐标取整与服务端行为一致（以 `server/internal/turtle/eval.go` 为准）；不要改变与服务端已一致的其它语义。
- 新增 Vitest 单测 `web/src/lib/interp.test.ts`（配置 `web/vitest.config.ts`，在 `web/package.json` 加 `"test": "vitest run"` 与 devDependency `vitest`，`npm install` 更新 lock；测试环境 node，tsconfig 仍能通过 `tsc --noEmit`）。用例至少覆盖：
  - `画星形 80` 的点列/数量与期望值一致（可按服务端公式计算期望，坐标保留 2 位）；
  - `画多边形 5 80` 精确闭合、结束不改变位置/朝向（后接 `前进 50` 时起点仍是初始点沿原方向前进）；
  - 宏前落笔半截线段被收尾为独立 stroke、宏不受抬笔影响、`画圆`/`画矩形` 几何与服务端一致；
  - 与真值向量的误差 ≤0.01。为得到权威期望，可临时在 `server` 跑一个一次性 Go 程序/测试打印 `turtle.Eval` JSON，再删除临时文件（不要改 server 正式代码/测试）。
- 运行 `cd web && npm test && npm run build` 真实通过（若账号前端 worker 同时在改其它文件导致短暂 tsc 报错，只针对你的文件确认并在报告说明，稍后重试）。
- 更新 `README.md`：在测试命令补 `cd web && npm test`；顺手新增「账号与安全」章节（根据 `docs/auth-design.md` 第 1、2、3、9 节写清功能、Cookie 会话/Argon2id/TOTP/限速/CSRF、环境变量表、`turtledraw reset-password <username>`、`PUBLIC_BASE_URL`/`SMTP_*`/`TRUST_PROXY`/`COOKIE_SECURE`/`ALLOW_REGISTRATION`/`APP_KEY`/`SESSION_TTL_DAYS`，以及"需在反代启用 HTTPS 时自动 Secure Cookie"的部署建议；不要编造未实现功能）。

## 交付

报告：三项任务各自的改动文件、运行的命令与真实结果（compose 校验/构建、Playwright 通过数、Vitest 通过数、npm run build）、未验证项（如本机无法验证真实 Linux 宿主机挂载，则说明依据：命名卷由 Docker 以镜像目录属主初始化）。不要提交 git，不要修改范围外文件。
