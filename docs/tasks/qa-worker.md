# QA & Release Worker — 联调、Playwright 端到端、部署与 README

你是「龟画 TurtleDraw」的 QA / 发布工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区）。你可以在 `e2e/**`、`web/**`、`server/**`、`Dockerfile`、`docker-compose.yml`、`.dockerignore`、`README.md` 内工作；不要改 `design.md` 与 `docs/specs` 既有规范（发现规范与实现冲突时以更合理的用户体验为准做小修并记录），不要运行 git 提交。不要杀掉不是你启动的进程（当前 8080 可能已被协调者占用）。

先读：`design.md`、`docs/architecture.md`、`docs/protocol.md`、`docs/turtle-language.md`、`docs/ui-brief.md`、`web/FRONTEND_REPORT.md`。后端测试与前端构建已通过；协调者已手工验证：创建房间、第二人加入、开局、写龟语运行、猜中、round_end 正常。你的任务是系统性找问题并补齐发布件。

## 1. 独立环境启动

用独立端口与数据目录，例如：
```bash
cd server && go build -o bin/turtledraw.exe ./cmd/turtledraw
cd server && ADDR=:18088 DATA_DIR=./tmp-e2e-data WEB_DIR=../web/dist ./bin/turtledraw.exe
```
（前端已 `npm run build` 到 `web/dist`；如改了前端记得重建。`GAME_TICK_MS` 可选默认 250。）Playwright 用 `channel: "chrome"` 或 `"msedge"`（本机有 Chrome/Edge，避免下载浏览器；若必须下载先试 `npx playwright install chromium` 并在报告说明）。`e2e/` 单独 `package.json`（`@playwright/test`、`typescript` 即可），脚本 `test`、`report`。

## 2. Playwright 端到端（必须真实跑通，留证据）

编写并运行覆盖以下流程的测试（可拆多个 spec，串行/独立房间码避免干扰；用唯一昵称）：

1. **首页与加入表单**：首页加载无控制台错误；创建房间（昵称）→ `/lobby/:code`；第二浏览器上下文用房间码加入 → 两人在大厅可见；房主修改设置（时长/指令上限等）另一侧同步（或刷新后仍在）；第三人加入成功；不存在房间码给出可见错误。
2. **完整对局（2 人）**：房主开始 → 进入 `/room/:code`；确认非程序员页面 HTML/状态中不出现秘密词（可用页面文本 + 请求/WS 帧粗验，至少断言猜词者看到「线索」而非词本身）；程序员用卡片模式添加指令 → 运行 → 双方画布出现路径（`svg path` 或 stroke 数量增加）；猜词者先提交错误猜测（错误流出现），再提交正确猜测（直接读 `server/internal/content/daily.json` 不合适；对局词可从程序员页面 DOM 读取，测试脚本读取后填入猜词者页面）→ round_end 出现答案与得分 → 等自动进入第 2 轮或点「下一轮」→ 第 2 位当程序员（用小段文本或卡片运行，猜词者直接猜中）→ game_over 出现结算与冠军/分数 → 房主「再来一局」回大厅（分数清零）。
3. **断线重连**：游戏室内刷新页面（同 context）→ 自动恢复身份与房间状态；大厅页刷新同样恢复。
4. **每日一题**：打开 `/daily`；读取页面目标/或从 `server/internal/content/daily.json` 计算今日题（日期按 UTC+8），将参考指令填入文本编辑器并提交 → 通过、星级、参考答案显示、今日统计合理；再提交错误程序/空程序 → 显示错误或未通过且不泄露答案；刷新后 `youPassed` 仍为 true（同一 clientId）。
5. **作品墙**：完成上面一轮对局后，`/gallery` 出现作品卡片；打开详情 Modal 有回放/源代码；点击下载 SVG 触发下载且文件非空（可读 download 内容断言 `<svg`）；复制指令按钮不报错；分页/空状态合理。
6. **响应式与可访问性**：至少对首页、大厅、游戏室（猜词者与程序员）、每日题、作品墙在 `390×844` 与 `1440×900` 下检查无横向溢出（`scrollWidth <= clientWidth + 1`），关键按钮可点击，无被裁切的关键内容；键盘 Tab 可到达主要操作；`prefers-reduced-motion` 下无阻断；检查控制台错误/页面异常（忽略仅表单 id/name 的无障碍提示可修则修）。
7. **边界**：加入满员/游戏进行中的房间返回明确提示；WS 断开时顶部重连提示出现（可短暂停服或模拟离线）；刷新不存在房间回到友好错误页。

将截图保存到 `e2e/screenshots/`（可少量关键图，体积控制；该目录可不提交，最终由协调者决定），端到端断言失败信息要可读。

## 3. 找 bug 并修复（最小、成比例）

对实测发现的问题直接修复（前后端均可），每处修复后重跑相关测试 + `cd server && go test ./...` + `cd web && npm run build` + Playwright。重点关注：
- 布局：大厅 8 个槽位在小屏/大屏是否过长导致「开始游戏」不可见或首屏体验差（可优化槽位高度或把关键操作放显眼位置，但不要破坏 design.md 风格）；首页对话框高度、游戏室首屏画布是否被裁切；移动端键盘/按钮可达。
- 交互：猜词输入法 Enter、错误猜测清空、已猜中锁定、自动轮次倒计时、复制失败降级、SVG/PNG 导出。
- 状态：刷新/重连竞态、被踢/房间不存在、房主离开、lastRound 展示、game_over 后 play_again。
- 若发现纯后端逻辑 bug，优先补后端测试再修；修协议语义时同步更新 `docs/protocol.md` 并说明。
不要做与上述无关的大重构。

## 4. 发布件

- `Dockerfile`（多阶段：node:24-alpine 构建 `web` → golang:1.24-alpine 构建 `server` → 精简运行镜像；WORKDIR /app；拷贝二进制与 web/dist；ENV ADDR=:8080 DATA_DIR=/data WEB_DIR=/app/web/dist；VOLUME /data；EXPOSE 8080；非 root 用户；healthcheck 可用 wget/同二进制？alpine 有 wget）。
- `docker-compose.yml`（单服务 `turtledraw`，端口 8080，卷 `./data:/data`，restart unless-stopped）。
- `.dockerignore`（node_modules、dist、data、bin、.git、e2e 产物等）。
- 尝试 `docker build -t turtledraw:local .`；如果 Docker daemon 不可用或网络拉镜像失败，如实记录，不要假装成功。能构建则运行容器访问 `/api/health` 与首页再停止清理。
- `README.md`（中文）：项目是什么、视觉风格一句话、功能列表、快速开始（Docker Compose 与本地开发两种）、环境变量、操作玩法（卡片/文本、指令小抄链接 docs）、每日题与作品墙说明、架构与目录、测试命令（Go/前端/E2E）、协议/龟语/UI 文档链接、已知限制（无账号、内存房间重启丢失、SQLite 作品/每日记录、无外部字体/统计）、致谢/许可建议（可留待用户决定，不写死许可证文件）。不要夸大已实现内容。

## 5. 交付与报告

运行并记录真实结果：
- `cd server && go test ./... -count=1`
- `cd web && npm run build`
- `cd e2e && npm test`（贴通过数量/耗时；如有 skipped 说明原因）
- Docker 构建结果（成功或失败原因）。
写 `e2e/QA_REPORT.md`：环境与端口、用例清单与结果、发现并修复的 bug 清单（文件+一句话）、未修复/已知问题、截图路径、Docker 状态。最终回复简洁总结并列出改动文件。不要提交 git。
