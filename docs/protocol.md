# 协议与游戏规则（REST + WebSocket）

> 所有 JSON 字段使用 camelCase。时间戳为服务端 Unix 毫秒。API 前缀 `/api`。WS 路径 `/ws`。
> 成功响应直接返回资源 JSON；失败返回 HTTP 4xx/5xx + `{ "error": { "code": "ROOM_NOT_FOUND", "message": "房间不存在" } }`。

## 1. 规则总览

- 房间 2–8 人；房主为创建者，可改设置、开始游戏、跳过回合、踢人（仅大厅）。
- 一局游戏 = 每位玩家各当一次程序员，回合顺序开局时随机并固定；`totalRounds = 玩家人数`。
- 回合阶段（`phase`）：`lobby` → `drawing` → `round_end`（自动 6 秒或房主点「下一轮」）→ 下一轮 `drawing` … → `game_over`。
- 每回合时长默认 90 秒（房间设置 30–180）。程序员拿到词后开始计时，可在 `drawing` 期间反复运行/清空程序；每次运行结果同步给所有人（所有人看到最新画布）。
- 猜词者提交猜词：服务端规范化后与当前词或别名比对。错误猜测广播到 `guesses` 列表；正确猜测只通知本人与更新 `correctCount` / 锁定状态。全部猜中则立即结束回合（`all_guessed`）。
- 时间到结束（`timeout`）；房主跳过（`skipped`，本轮不计分）。
- 计时结束由服务端驱动。客户端根据 `serverTime` 与 `endsAt` 自行倒计时。
- 提示：用时达到 40% 时显示「提示：N 个字 · 类别」；达到 70% 时再显示首字（其余用 `_`，如 `火 _`）。提示变化时服务端广播新状态。

### 计分

- 猜词者：按该回合正确猜中顺序（0 起始）`base = max(30, 100 - 20*rank)`；`speedBonus = floor(剩余秒数)`（最小 0）；本轮得分 = `base + speedBonus`。
- 程序员：`correctCount == 0` → 0；否则 `25 + 15 * correctCount`。
- `skipped` 回合全员 +0；`timeout` / `all_guessed` 正常结算。
- 平局不特殊处理；最终按总分降序，同分按加入房间先后。

### 设置（仅大厅可改，房主）

```ts
interface RoomSettings {
  roundSeconds: number;   // 30–180，默认 90
  maxCommands: number;    // 10–80，默认 40
  allowMacros: boolean;   // 默认 true；false 时禁用 circle/rect/polygon/star
  wordPack: "classic" | "easy" | "geek"; // 默认 classic
  mulligans: number;      // 0–2，每回合程序员可换词次数，默认 1
  customWords: string[];  // 0–50 个，每项 1–12 字符；非空时替代内置词库
}
```

## 2. REST

### `GET /api/health` → `{ "ok": true }`

### `GET /api/meta`
```json
{
  "version": "1.0.0",
  "limits": { "minPlayers": 2, "maxPlayers": 8 },
  "defaults": { "roundSeconds": 90, "maxCommands": 40, "allowMacros": true, "wordPack": "classic", "mulligans": 1, "customWords": [] },
  "wordPacks": [
    { "id": "classic", "name": "经典混合", "description": "简单到困难都有", "count": 60 },
    { "id": "easy", "name": "轻松上手", "description": "一看就会画", "count": 30 },
    { "id": "geek", "name": "程序员梗", "description": "懂的都懂", "count": 30 }
  ]
}
```

### `POST /api/rooms`
请求 `{ "nickname": "阿龟" }`（昵称 trim 后 1–16 个字符，去除控制字符；重名自动加后缀，如 `阿龟2`）。
响应 `201`：
```json
{ "code": "K7M2Q", "playerId": "p_xxx", "token": "hex-secret", "state": { /* RoomState（程序员视角，lobby 无 word） */ }, "serverTime": 1760000000000 }
```
- 房间码：5 位大写字母数字，去掉易混淆字符（`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`）。
- `token` 仅用于 WS 连接/重连，不进 `state`。

### `POST /api/rooms/{code}/join`
请求 `{ "nickname": "小龟" }`。仅大厅可加入；满员 409 `ROOM_FULL`；游戏进行中 409 `ROOM_IN_PROGRESS`（断线重连必须用原 `playerId + token` 走 WS）。响应同创建：`{ code, playerId, token, state, serverTime }`，201。

### `GET /api/rooms/{code}` → `{ "code": "K7M2Q", "phase": "lobby", "playerCount": 3, "joinable": true }`；不存在 404。

### 每日一题

`GET /api/daily?date=YYYY-MM-DD&clientId=xxx`
- `date` 省略为服务器当天（固定 UTC+8，Asia/Shanghai）；`clientId` 为客户端生成的随机 ID（localStorage），用于查询当日是否已通过及最佳成绩。
- 响应：
```json
{
  "date": "2026-12-16",
  "index": 12,
  "title": "小房子",
  "hint": "先画一个正方形，再加一个三角形屋顶和一扇门。",
  "allowed": ["pendown","penup","forward","back","left","right","color","width","repeat"],
  "maxCommands": 60,
  "par": 14,
  "target": { "strokes": [ /* Stroke[] */ ], "commandCount": 14 },
  "solution": null,
  "today": { "attempts": 12, "passes": 5, "bestCommands": 12, "youPassed": false, "yourBest": null }
}
```
- `solution` 字段：仅当该 `clientId` 当日已有通过记录时返回 `{ "commands": "落笔\n..." }`，否则为 `null`（**不得泄露参考答案**）。另外 `GET /api/daily/solution?date=&clientId=`：已通过返回 `{commands}`，否则 403 `SOLUTION_LOCKED`。
- `target.strokes` 不包含颜色/线宽语义（判定忽略颜色粗细），`target.commandCount = par`。

`POST /api/daily/submit`
请求 `{ "date": "2026-12-16", "clientId": "c_xxx", "commands": "落笔\n..." }`
- 服务端用当日 `allowed`、`maxCommands` 解析执行；解析/执行错误返回 `200`：
```json
{ "ok": false, "error": { "code": "UNSUPPORTED_COMMAND", "message": "...", "line": 2, "column": 1 } }
```
- 成功执行：
```json
{
  "ok": true, "pass": true, "stars": 2, "similarity": 93.4,
  "coverage": 0.97, "precision": 0.91, "commandCount": 16, "par": 14,
  "bestCommands": 16, "solution": null
}
```
- 未通过时 `pass=false, stars=0, solution=null`；通过后若本次是首次通过，`solution` 返回参考答案 `{commands}`（已通过过的也返回）。同时更新 `today` 统计。
- 判定（纯函数）：将目标与玩家 strokes 展平为折线采样点：每段按约 6 逻辑单位步长采样并含端点。容差 `τ = 22`。`coverage` = 目标点中到玩家点集最近距离 ≤ τ 的比例；`precision` = 玩家点中到目标点集最近距离 ≤ τ 的比例。`similarity = round(100 * (0.6*coverage + 0.4*precision), 1)`。通过条件：`coverage ≥ 0.90 && precision ≥ 0.85 && commandCount ≤ maxCommands`。星级：通过且 `commandCount ≤ par` → 3；通过且 `commandCount ≤ ceil(par*1.5)` → 2；通过 → 1；未通过 → 0。空 strokes → 不通过。
- 存储：`daily_attempts(day, client_id, commands, pass, stars, similarity, coverage, precision, command_count, created_at)`；`today.attempts` = 当日尝试次数（全部），`passes` = 当日通过的不同 client 数，`bestCommands` = 当日通过者中最少指令数。同一 `clientId` 多次提交都记录尝试，`yourBest` = 其通过记录中最少指令数。

### 作品墙

- `GET /api/gallery?limit=24&offset=0` → `{ "items": [GalleryItem], "total": 123 }`，按 `createdAt` 倒序；`limit` 1–50，默认 24；只返回 `id, word, category, drawerName, commandCount, createdAt, strokes`（不含 commands 以减少体积，可含 `commands`? **包含 commands** 方便直接回放/复制，v1 数据量小直接全返）。
```ts
interface GalleryItem {
  id: string; word: string; category: string; drawerName: string;
  commands: string; strokes: Stroke[]; commandCount: number; createdAt: number;
}
```
- `GET /api/gallery/{id}` → `GalleryItem`；404 `NOT_FOUND`。
- 服务端在每次 `round_end`（`timeout` / `all_guessed`）且画布 `strokes` 非空时保存一条作品，`drawerName` 为程序员昵称；同一回合只存一次。保留最近 200 条，超出删除最旧。
- 分享文案由前端根据结果生成（不含答案文字，避免剧透）。

## 3. WebSocket

连接：`ws://<host>/ws?room=K7M2Q&player=p_xxx&token=hex-secret`
- 连接成功后服务端立即发送一条 `state` 消息（personalized）。
- 相同 `playerId` 新连接会顶掉旧连接；`token` 不匹配 → 关闭码 `4401`；房间不存在 → `4404`；房间已满（新玩家）→ `4409`。
- 客户端断线后服务端保留座位 60 秒（`players[].connected=false`）；超时后在大厅移除，游戏中移除玩家并处理（见状态机）。同一浏览器可用 `sessionStorage` 保存 `{code, playerId, token, nickname}` 以重连。
- 消息大小上限 64 KB；猜词频率上限 2 次/秒，超限返回 `error` `RATE_LIMITED`。

### 客户端 → 服务端

| `type` | 载荷 | 权限/阶段 | 说明 |
|---|---|---|---|
| `set_settings` | `{ settings: Partial<RoomSettings> }` | 房主，lobby | 服务端逐字段校验并合并；非法返回 `error` `INVALID_SETTINGS` |
| `start_game` | `{}` | 房主，lobby，且 ≥2 名在线玩家 | 开始游戏 |
| `run_program` | `{ source: string }` | 当前回合程序员，drawing | 解析执行；成功/失败都更新 `canvas` 并广播（失败保留上一次有效画布？**否**：失败时仅向程序员返回 `error`，画布不变；成功时替换画布） |
| `clear_canvas` | `{}` | 程序员，drawing | 清空画布（`strokes=[]`, `commandCount=0`, `warnings=[]`）并广播 |
| `guess` | `{ text: string }` | 非程序员，drawing，未猜中 | 规范化比对；广播状态 + 私发 `guess_result` |
| `reroll_word` | `{}` | 程序员，drawing，有剩余次数 | 换一个不同词，清空画布，重置提示，广播状态 |
| `skip_round` | `{}` | 房主，drawing | 立即以 `skipped` 结束本轮（不计分） |
| `next_round` | `{}` | 房主，round_end | 跳过 6 秒自动等待，进入下一阶段 |
| `play_again` | `{}` | 房主，game_over | 清空分数回到 lobby（保留玩家与设置） |
| `kick_player` | `{ playerId }` | 房主，lobby | 移除玩家并通知其被移除（发送 `kicked` 后关闭） |
| `leave_room` | `{}` | 任意，非 drawing 程序员?（任何阶段均可） | 主动离开房间；若是程序员则本轮按 `skipped` 结束；房主离开则转移房主 |

### 服务端 → 客户端

| `type` | 载荷 | 说明 |
|---|---|---|
| `state` | `{ state: RoomState, serverTime: number }` | 完整个性化快照；所有变更后广播给每个连接 |
| `guess_result` | `{ correct: boolean, text: string }` | 仅发给猜词者本人（正确时 `state` 中已更新 `hasGuessed`、`correctCount`） |
| `kicked` | `{ reason: string }` | 被房主移除，随后服务端关闭连接 |
| `error` | `{ code: string, message: string }` | 仅发给触发者；不改变状态 |
| `pong` | `{ t: number }` | 响应 `{type:"ping", t}`（可选保活） |

### RoomState（个性化）

```ts
type Phase = "lobby" | "drawing" | "round_end" | "game_over";

interface PlayerView {
  id: string; nickname: string; score: number; connected: boolean;
  isHost: boolean; isDrawer: boolean; hasGuessed: boolean;
}

interface CanvasView {
  strokes: Stroke[];
  commandCount: number;
  runId: number;          // 每次成功运行/清空递增，用于触发前端重绘动画
  updatedAt: number;      // 服务端 ms
  warnings: string[];
}

interface GuessView { id: string; playerId: string; nickname: string; text: string; at: number; }

interface RoundView {
  number: number;         // 1..totalRounds
  totalRounds: number;
  drawerId: string;
  drawerNickname: string;
  startedAt: number;      // ms
  endsAt: number;         // ms；round_end 时为 0
  wordLength: number;     // 字符数（rune）
  wordCategory: string;
  wordDifficulty: 1 | 2 | 3;
  word: string | null;    // 仅：当前程序员、或 phase=round_end/game_over 时所有人可见
  hint: string | null;    // drawing 且达到 40%/70% 时的提示文本；未到为 null
  mulligansLeft: number;  // 仅程序员有意义，其他人也可见（可忽略）
  guesses: GuessView[];   // 错误猜测（最多保留最近 30 条）
  correctCount: number;
  canvas: CanvasView;
}

interface LastRoundView {
  roundNumber: number;
  word: string;
  reason: "timeout" | "all_guessed" | "skipped";
  drawerId: string;
  correctGuesserIds: string[];
  deltas: { playerId: string; delta: number }[];
}

interface RoomState {
  code: string;
  phase: Phase;
  hostId: string;
  settings: RoomSettings;
  players: PlayerView[];          // 按加入顺序
  round: RoundView | null;        // lobby 为 null
  lastRound: LastRoundView | null;
  roundEndsAt: number | null;     // round_end 阶段自动进入下一轮的 ms 时间戳
  roundNumber: number;            // 已开始/完成的回合数；lobby=0
  totalRounds: number;            // = 开局时玩家数；lobby/game_over=开局时人数（未开局=当前人数）
}
```

补充约束：
- `drawing` 阶段：非程序员的 `round.word` 必须为 `null`，且 `hint` 不得包含任何未揭示字符（40% 提示只含类别与字数；70% 提示为首字 + `_`）。程序员视角 `word` 始终为真实词。
- `round_end` / `game_over`：`round.word` 可公开；`lastRound` 保留上一轮结果用于结算面板（`game_over` 时仍显示最后一轮，前端可展示）。
- `round_end` 时 `round.endsAt = 0`，`roundEndsAt = now + 6000`（服务器毫秒）。到点自动进入下一轮 `drawing` 或 `game_over`（最后一轮）。
- `game_over` 时 `round` 仍为最后一轮（`word` 公开，`endsAt=0`），`roundEndsAt=null`。
- `players[].hasGuessed`：本回合已正确猜中（程序员恒 false）。
- 大厅准备：不设 ready 状态，房主直接开始（≥2 在线）。

## 4. 状态机与边界

- 开始游戏：洗牌在线玩家生成 `drawOrder`；`roundNumber=1`；选词（排除本局已用词；第 1 轮优先难度 ≤2，后续随机）；`phase=drawing`；`startedAt=now`，`endsAt=now+roundSeconds*1000`；清空画布/猜测/提示。
- 回合结束（`endRound(reason)`）：计算得分（`skipped` 不计分）、写入 `lastRound`、`phase=round_end`、`roundEndsAt=now+6000`、若画布非空且应保存则存作品、广播。
- `advance()`：`roundNumber < totalRounds` → 取 `drawOrder[roundNumber]`（0 起始索引）为下一轮程序员，重置回合并进入 `drawing`；否则 `phase=game_over`。
- 自动推进：服务端每 250ms（`GAME_TICK_MS` 可覆盖）检查房间：`drawing` 到 `endsAt` → endRound(`timeout`)；`round_end` 到 `roundEndsAt` → advance；同时推进提示阶段（40%/70% 变化时广播）。
- 玩家离开/掉线：大厅中立即移除并转交房主；游戏中（`drawing`）若程序员离开 → `endRound("skipped")`；若普通玩家离开不结束本轮；若在线人数 < 2 → 立即 `game_over`（将当前 `drawing` 按 `skipped` 处理后进入 `game_over`）。`round_end` 期间在线 <2 → 进入 `game_over`。房主离开转给下一位在线玩家；无人在线则销毁房间。
- `kick_player` 仅大厅；不能踢自己。被踢者收到 `kicked`，连接关闭，token 失效。
- 猜词规范化：`strings.ToLower(strings.TrimSpace(s))`，去除空白与常见中英文标点（`，。！？、,.!?~` 等）；与词条 `text` 及其 `aliases` 同样规范化后全等匹配。空/超过 32 字符的猜词忽略并返回 `error`。
- 换词：仅程序员、`drawing`、`mulligansLeft>0`；选一个与当前不同的词；`mulligansLeft--`；清空画布、猜测、`correctCount`、提示；`startedAt=now`、`endsAt` 重置？**不重置计时**（保持回合总时长不变），仅清空内容。若 40%/70% 阈值已过，广播时按已用时间重新计算 hint。

## 5. 持久化（SQLite）

- `gallery(id TEXT PRIMARY KEY, word TEXT, category TEXT, drawer_name TEXT, commands TEXT, strokes TEXT, command_count INTEGER, created_at INTEGER)`
- `daily_attempts(id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT, client_id TEXT, commands TEXT, passed INTEGER, stars INTEGER, similarity REAL, coverage REAL, precision REAL, command_count INTEGER, created_at INTEGER)`
- 索引：`daily_attempts(day, client_id)`；`gallery(created_at DESC)`。
- 启动时自动建表；`DATA_DIR` 不存在则创建；纯 Go SQLite（WAL 可选）。

## 6. 内容文件

- 后端内置词库与每日题库（可放 `server/internal/content/*.json` 并 `//go:embed`，或 Go 常量）。单词条：`{ "text": "火箭", "category": "物品", "difficulty": 2, "aliases": ["rocket"] }`。
- 每日题库：至少 12 题，字段 `{ "title", "hint", "allowed": [...], "maxCommands", "commands" }`；参考指令必须能被解释器执行、符合 allowed、`commandCount <= maxCommands`、且对自身判定通过。日期 → 题库下标：`(daysSince(2026-01-01, date) % len + len) % len`（按 UTC+8 日期计算）。
