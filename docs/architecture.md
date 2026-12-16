# 龟画 TurtleDraw — 技术架构与协作约定

> 版本：v1.0 实施基线（2026-12-16）
> 目标：一个人用 AI 多智能体即可完成并自托管的多人「用代码画画」你画我猜 + 每日编程绘图题。

## 1. 产品范围（v1.0）

- 2–8 人房间，房主创建房间、分享房间码，好友输入昵称加入。
- 每轮一名「程序员」拿到秘密词，只能写龟语指令（卡片模式或文本模式）让乌龟画画；其余玩家在倒计时内猜词。
- 服务端权威：回合状态机、计时、提示、计分、断线重连、房间设置。
- 每日一题（单人）：给出目标图形、可用指令与参考指令数，用最少指令复现目标，服务端按路径重合度判定。
- 作品墙：每轮结束自动保存作品（指令 + 路径），可回放、导出 SVG/PNG、生成不剧透分享文案。
- 完整中文界面 + 中英文指令别名；桌面端与手机端均可用；单二进制 + SQLite，无 Redis，无任何 AI 依赖。

## 2. 技术栈

| 层 | 技术 |
|---|---|
| 后端 | Go 1.24，`net/http`，`github.com/gorilla/websocket`，`modernc.org/sqlite`（纯 Go，免 CGO），标准库 `log/slog` |
| 前端 | React 19 + TypeScript + Vite + Tailwind CSS 3.4 + React Router + Zustand + Motion + lucide-react + `@fontsource/lora` / `@fontsource/inter` |
| 画布 | SVG 渲染 strokes（服务端计算路径，前端只做逐笔动画与导出） |
| 部署 | 多阶段 Dockerfile（node 构建前端 → Go 构建 → 运行镜像），`docker-compose.yml`，SQLite 数据卷 |
| 测试 | Go 单元/集成测试；前端 `tsc` + `vite build`；Playwright 端到端（第二阶段 QA worker） |

## 3. 仓库结构

```
/
  design.md                 视觉风格参考（只读，不改）
  docs/
    architecture.md         本文件
    protocol.md             REST + WebSocket 协议、游戏规则、计分
    turtle-language.md      龟语语法、语义、限制、输出格式
    ui-brief.md             页面清单、视觉规范落地、组件与艺术组件接口
    tasks/                  各 worker 的任务书（归档）
  server/                   Go 后端（backend worker 独占）
    go.mod
    cmd/turtledraw/main.go
    internal/...
  web/                      前端（frontend worker 独占，art worker 只写 web/src/art 与 favicon）
    package.json / vite.config.ts / tailwind.config.js / postcss.config.js / tsconfig*.json / index.html
    src/art/                Art worker 独占：SceneBackdrop / TurtleMascot / LogoMark
    src/...                 页面、组件、store、api
    public/
  e2e/                      Playwright 端到端（QA worker）
  Dockerfile / docker-compose.yml
  README.md
```

**并行编辑纪律**：每个 worker 只修改自己拥有的路径；不要改别人的文件。需要跨模块改动时在完成报告中提出，由协调者处理。

## 4. 运行方式

- 后端开发：`cd server && go run ./cmd/turtledraw`（默认 `ADDR=:8080`，`DATA_DIR=./data`，`WEB_DIR=../web/dist`）。API 与 WS 在 `:8080`。
- 前端开发：`cd web && npm run dev`（Vite `:5173`，代理 `/api` 与 `/ws` 到 `http://localhost:8080`，ws 开启）。
- 生产：`cd web && npm run build` 后启动后端；后端静态托管 `WEB_DIR`，非 `/api`、`/ws` 的 GET 请求回退 `index.html`。未构建前端时后端仍能独立启动并通过 API 测试。
- 环境变量：`ADDR`（默认 `:8080`）、`DATA_DIR`（默认 `./data`）、`WEB_DIR`（默认 `../web/dist`）、`GAME_TICK_MS`（可选，测试用，默认 250）。

## 5. 关键设计原则

1. **服务端权威**：解释器、计分、计时、每日判定全部在 Go 侧；客户端只渲染服务端返回的 `strokes` 和状态快照。
2. **单一解释器**：龟语只在 Go 实现一份，避免前后端两套语义漂移。前端可做轻量错误预检（括号/未知指令提示），但以服务端结果为准。
3. **确定性**：无随机性影响判定（随机只用于选词、洗牌回合顺序）；相同指令得到相同路径。
4. **可测试**：房间状态机纯逻辑与计时器解耦（可注入时钟/短时长）；每日判定纯函数；数据库可用临时目录。
5. **隐私**：无账号、无第三方分析、无外部字体/脚本请求（字体本地打包）；昵称仅存内存/展示。
6. **视觉**：严格按 `docs/ui-brief.md` 落地 `design.md` 的视觉小说风；不要引入与设计稿冲突的风格。

## 6. 验收命令（协调者与 QA 使用）

```bash
cd server && go vet ./... && go test ./...
cd web && npm ci && npm run build
# 启动后端 + 前端 dist 后：
npx playwright test   # e2e/（QA 阶段）
```

## 7. 里程碑

1. **M1 并行实现**：backend（协议 + 解释器 + 房间 + 每日 + 作品墙）、frontend（全页面 + 设计系统）、art（场景插画 + 吉祥物 + logo）。
2. **M2 集成联调**：前后端按协议对接；修契约偏差；启动真实服务用浏览器/双客户端走通完整对局与每日题。
3. **M3 QA 与加固**：Playwright 端到端、移动端视口、无障碍/键盘焦点/减少动效、Docker 构建、README。
4. **M4 发布**：提交记录、最终验收报告。
