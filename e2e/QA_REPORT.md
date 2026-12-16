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
