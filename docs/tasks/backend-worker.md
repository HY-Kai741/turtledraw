# Backend Worker — 龟画 TurtleDraw v1.0 后端

你是「龟画 TurtleDraw」项目的后端实现工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区，非 worktree）。你只能修改 `server/**`；不要改 `web/**`、`docs/**`、`design.md`、根目录配置，也不要运行 git 提交（协调者负责提交）。

先完整阅读：
- `docs/architecture.md`
- `docs/protocol.md`（**逐字遵守** REST/WS 字段、状态机、计分、提示、错误码、每日判定公式）
- `docs/turtle-language.md`（**逐字遵守** 语法、宏语义、限制、错误结构、计数规则）

## 目标

交付一个可直接运行、可自托管、测试通过的 Go 后端（Go 1.24，已安装）。无任何 AI/LLM 依赖。

技术：`net/http`；`github.com/gorilla/websocket`；`modernc.org/sqlite`（纯 Go）；标准库 `log/slog`。`server/go.mod` 模块名用 `turtledraw`。若 `go get` 网络失败，重试一次并在报告中说明。

目录建议（可微调）：`server/cmd/turtledraw/main.go`、`server/internal/turtle`（解析器/解释器/采样判定）、`server/internal/content`（词库+每日题，`//go:embed` JSON）、`server/internal/game`（RoomManager/房间/状态机/计分/WS hub）、`server/internal/store`（SQLite）、`server/internal/httpapi`（REST+WS+静态托管）。

## 必须实现

1. **龟语解释器**（`internal/turtle`）：中英文关键字与别名、`#` 注释、`;`/换行分隔、`重复 n { ... }` 嵌套、宏（circle/rect/polygon/star，语义严格按文档）、命名色与 hex、限制与错误（面向玩家的中文消息 + line/column + code）、输出 `strokes/commandCount/stepCount/warnings`（坐标四舍五入 2 位）。允许列表（每日题）与 `maxCommands`/宏开关由调用方传入。导出可复用的 `Parse/Eval`、`Stroke`、`Error` 类型，以及路径采样函数（供每日判定）。
2. **每日判定**（`internal/turtle` 或 `internal/daily`）：严格按 `protocol.md` 采样（步长约 6 单位，含端点）、τ=22、coverage/precision/similarity/通过阈值/星级；纯函数、可单测。
3. **内容**：`internal/content` 内置 3 个词库：`classic` ≥60 词、`easy` ≥30 词、`geek` ≥30 词（`{text, category, difficulty(1-3), aliases[]}`，中文词为主、可带英文别名，去重，长度 1–12 rune）；每日题库 ≥12 题（`{title,hint,allowed[],maxCommands,commands}`），每题参考指令必须用本解释器验证：符合 allowed、commandCount ≤ maxCommands、等 par、对自身判定 coverage=precision=1 且通过。建议覆盖几何/图形：小房子、帆船、星星、树、箭头、鱼、火箭、猫脸、雨伞、王冠、沙漏、风筝等（坐标在 1000×1000 画布内，位置醒目、笔画清晰、适合描摹）。日期→下标：UTC+8 日起 2026-01-01 差值对题库长度取模。
4. **房间与状态机**（`internal/game`）：
   - `RoomManager` 并发安全；房间码 5 位（`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`）；昵称校验/重名后缀；token 随机；最多 8 人、至少 2 人开局；开局洗牌 drawOrder；每回合选词（排除本局已用；第 1 轮优先难度 ≤2；支持自定义词库非空替代与 `mulligans`）；回合内所有客户端操作按 protocol.md 校验权限/阶段。
   - 计时与提示：每 tick（`GAME_TICK_MS`，默认 250ms）推进 timeout、40%/70% 提示、round_end 6s 自动 advance；提示变化才广播。时间常量与超时/断线宽限（60s）在测试中可注入缩短（例如 `game.Options`），但对外默认值必须符合协议。
   - 计分严格按公式；`skipped` 不计分；`lastRound.deltas` 包含所有玩家（未得分 delta 0）；`ROOM_IN_PROGRESS` 仅大厅可 join；被踢/离开/掉线/在线<2/房主转移/程序员离开按 protocol.md 第 4 节处理；`play_again` 回 lobby 清分并保留玩家/设置（已断开玩家移除）。
   - WS 个性化快照：非程序员在 drawing 阶段绝不能收到 `word`；`hint` 不得提前泄露答案；round_end/game_over 公开 word；`run_program` 失败只回 `error` 不改画布；成功递增 `runId`；`guesses` 只存错误猜测（最近 30 条）；`guess_result` 私发；`error` 私发；`kicked` 后关闭。相同 playerId 新连接替换旧连接。猜词/运行限频按协议。
   - 每次 `round_end` 且非 skipped、strokes 非空、首次时写入 gallery（保留最近 200 条）。
5. **REST 与 WS**（`internal/httpapi`）：全部端点按 `protocol.md`；JSON 字段 camelCase、时间戳毫秒；统一错误格式；请求体大小限制；`/api/health`；`/api/meta`；每日 GET/提交/参考答案（未通过 403 `SOLUTION_LOCKED`，不得泄露答案）；作品墙分页/详情；静态托管 `WEB_DIR`（默认 `../web/dist`，存在则服务文件并对非 `/api`、`/ws` GET 回退 `index.html`；不存在也能正常启动仅提供 API）；优雅关闭。
6. **持久化**（`internal/store`）：SQLite `DATA_DIR`（默认 `./data`），自动建目录/建表；gallery、daily_attempts 及统计查询（attempts/passes/bestCommands/youPassed/yourBest；passes 为不同 client）。
7. **可观测与整洁**：`log/slog` 结构化日志（启动、房间创建/开始/结束、WS 错误、HTTP 5xx；不要打印 token）；合理拆分，无死代码；注释解释不变量。
8. **测试（必须充分，不能只测 happy path）**：
   - `internal/turtle`：中英文别名/注释/分号、宏几何结果（圆半径、矩形闭合、多边形、星形）、嵌套重复、步数/指令数、所有错误 code、边界限制、采样/判定（自身通过、偏移/噪声不通过、空图）。
   - `internal/game`：状态机全流程（至少 2–3 人完整多轮）、选词排除、换词不清计时、提示阈值与不泄露 word、计分公式、跳过、全员猜中、超时、断线重连/宽限、房主转移、程序员离开、人数不足、play_again、设置校验、并发安全（`go test -race` 若可用）。
   - `internal/httpapi`：REST 集成测试（httptest）+ 真实 WebSocket 双/三客户端集成测试（创建→加入→设置→开局→运行→猜错/猜对→round_end→next→game_over→gallery 写入；非程序员消息不含 word 断言；错误场景）。
   - `internal/content`：词库结构、无重复、每日题自检（参考解可执行且判定通过、par/allowed/maxCommands 一致）。
   - `internal/store`：临时目录持久化与统计查询。
   
   为使测试快速，通过 `game.Options`/内部构造缩短时长（不要为测试放宽对外协议范围）。

## 交付与验收

完成前自行运行并贴出真实输出：
```bash
cd server
go vet ./...
go test ./... -count=1
go build -o bin/turtledraw.exe ./cmd/turtledraw   # 或 ./bin/turtledraw
```
再启动二进制（例如 `ADDR=:18080 DATA_DIR=./tmpdata WEB_DIR=./nope`）用 `curl http://localhost:18080/api/health` 与 `/api/meta` 冒烟，完成后停止进程并清理临时数据目录（不要提交 `server/bin`、`server/tmpdata`）。

最终报告（简洁）：实现结构、词库/每日题数量、运行的命令与结果、协议中你做的任何必要澄清/偏差、未完成项或已知问题。不要修改任务范围外的文件。
