# 独立代码与体验审查 — 龟画 TurtleDraw v1.0（review-1）

> 审查者：Reviewer Worker（只读，未修改任何产品代码）
> 日期：2026-12-16
> 分支：main（HEAD `b11161b`）
> 结论：**存在 1 项必须修复的玩法正确性缺陷（答案泄露），修复后可进入发布**；其余为建议/可选。阻塞项 = 1。

---

## 1. 审查范围与方法

### 1.1 阅读的文件
- 文档：`docs/architecture.md`、`docs/protocol.md`、`docs/turtle-language.md`、`docs/ui-brief.md`、`design.md`、`web/FRONTEND_REPORT.md`。
- 后端（通读，非仅测试）：`server/internal/turtle/{lexer,parser,eval,error,sample}.go`、`server/internal/daily/judge.go`、`server/internal/game/{types,room,manager,ws}.go`、`server/internal/httpapi/server.go`、`server/internal/store/store.go`、`server/internal/content/content.go`、`server/cmd/turtledraw/main.go`、`server/internal/content/daily.json` 与三套词库。
- 前端（通读关键实现）：`web/src/lib/{types,api,ws,storage,format,turtle,interp}.ts`、`web/src/store/room.ts`、`web/src/pages/{Home,Lobby,Room,Daily,Gallery}.tsx`、`web/src/components/ui/{TurtleEditor,TurtleCanvas,Modal,DialoguePanel,ChoiceButton,Nameplate,SceneStage,InfoCard,Stepper,Toast}.tsx`、`web/src/components/layout/SiteHeader.tsx`、`web/src/App.tsx`、`web/src/index.css`、`web/tailwind.config.js`。

### 1.2 运行的命令（只读）
- `cd server && go vet ./...` → 无输出（通过）。
- `cd server && go test ./...` → 6 个包全部 `ok`。
- `cd web && npm run build`（`tsc --noEmit && vite build`）→ **通过**，`✓ built in 8.31s`（index.js ≈339KB / gzip≈105KB）。
- 对本地已启动的 `:8080` 服务只读探测：
  - `GET /api/health`、`GET /api/meta`、`GET /api/daily?date=2026-12-16&clientId=c_probe` 正常。
  - `GET /api/daily/solution?...&clientId=c_never_passed` → `403 SOLUTION_LOCKED`（已验证不泄露）。
  - `POST /api/daily/submit`（英文别名，形状不符）→ `{ok:true,pass:false,similarity:41.4,...,solution:null}`；禁用指令 → `{ok:false,error:{code:"UNSUPPORTED_COMMAND",...}}`（无泄露）。
  - `/api/unknown` → 404；`/room/ABCDE` → 返回 `index.html`（静态回退不误吃 `/api`）。
- 数据核对：`words_classic/easy/geek` 计数 60/30/30，与 `/api/meta` 一致；用 Node 统计词长分布（见 M1）。

> 注：用 curl 直接提交含中文的 `commands` 时，Git Bash 会破坏 UTF-8（服务端回 `无法识别的字符「�」`），此为测试环境编码问题，非产品缺陷；改用英文别名验证通过。未做真实浏览器双客户端对局（QA worker 负责 e2e），未逐像素核对移动端视口。

---

## 2. 结论摘要

- **可发布性**：核心协议、解释器、判定、计分、并发写入、XSS、构建与设计落地整体质量较高，绝大部分关键不变量成立。**唯一阻塞项是一处答案泄露**（M1），修复成本极低，修复后即可进入发布。
- **阻塞项（必须修复）：1**
- **建议修复：3**
- **可选优化：5**
- 发布清单缺口：`README.md` / `Dockerfile` / `docker-compose.yml` 缺失（见 S4），`e2e/` 目前仅有 `package.json`（QA 进行中）。

---

## 3. 必须修复（阻塞发布）

### M1　70% 提示会向所有猜词者完全泄露「单字答案」
- **文件**：`server/internal/game/room.go:505-516`（`maskWord`）、`:490-503`（`computeHintLocked`）；提示下发点 `:247-250`（`snapshotLocked`）。
- **问题**：`maskWord(w)` 对长度 1 的词返回 `rs[0]`，即整词本身。回合进行到 70% 时，`computeHintLocked` 返回该值，`snapshot` 把它作为 `round.hint` 广播给**所有**玩家（包括猜词者）。
- **具体失效场景 / 复现**：房间选到 1 字词（如「山」），`roundSeconds=90`，到第 63 秒后，任意猜测者收到的 `state.round.hint === "山"`——答案原样暴露，游戏失去意义。40% 阶段已给出「1 个字 · 类别」，叠加 70% 直接点名。
- **影响面（真实存在，非边缘）**：内置词库单字词共 **22 个**——classic 8（山/鱼/猫/狗/鸟/蛇/桥/塔）、easy 12（圆/点/云/雨/树/花/门/窗/书/笔/球/鱼）、geek 2（虫/栈）。且第 1 轮优先选 `difficulty ≤ 2`，单字词多为 difficulty 1，命中率高；自定义词库允许 1–12 字，同样可触发。
- **依据**：`docs/protocol.md` §3 补充约束「drawing 阶段……`hint` 不得包含任何未揭示字符（40% 提示只含类别与字数；70% 提示为首字 + `_`）」——单字词下「首字 + 无剩余 `_`」等价整词，违反该约束与猜词玩法。
- **建议修法**（任一，最小改动即可）：
  1. `maskWord` 对 `len(rs) <= 1` 永远不返回真实字符（返回占位 `_` 或不给首字提示）；或
  2. `computeHintLocked` 在 70% 阶段对单字词仅维持「N 个字 · 类别」，不下发首字；
  3. 词库与自定义词校验中排除单字词（`len([]rune)==1` 拒绝），从源头规避。
  推荐 1+2 组合：单字词不泄露，且不影响 2 字及以上既有体验。

---

## 4. 建议修复（真实但非阻塞）

### S1　房间内「服务端错误行号」被前端丢弃，编辑器行号高亮失效
- **文件**：`web/src/lib/ws.ts:115-116`（`case "error"` 只传 `code,message`）、`web/src/lib/types.ts:192-197`（`ServerMessage` 的 `error` 无 `line/column`）；服务端其实已下发行号：`server/internal/game/types.go:161-167`（`errorMsg{Line,Column}`）与 `ws.go:321-324`（`p.sock.error(terr.Code, terr.Message, terr.Line, terr.Column)`）。
- **问题**：龟语错误消息文本本身**不含**「第 N 行」（`server/internal/turtle/*.go` 的 `errf` 消息均不带行号，行号在独立字段）。而 `RoomPage.tsx:77` 的 `onError` 用正则 `/第\s*(\d+)\s*行/` 从 message 里抠行号，必然抠不到。
- **失效场景 / 复现**：程序员在游戏室运行 `右转`（缺参数），服务端回 `{code:"PARSE_ERROR",message:"这里需要一个数字",line:1,column:3}`；前端 `editorError.line` 恒为 `undefined`，错误条不显示「第 1 行：」，编辑器行号槽也不高亮。`docs/ui-brief.md` §4.3 要求「服务端返回错误时……提示行号」。
- **对比**：每日题走 REST，`DailyPage.tsx` 直接用 `res.error.line`，行号正常。故仅房间（WS）路径失效。
- **建议修法**：`ServerMessage` 的 `error` 增加 `line?,column?`，`ws.ts` 的 `onError` 透传，`RoomPage` 直接使用（保留原正则作为兜底）。

### S2　WS 终止性关闭（4401/4404/4409）与重连耗尽未给出反馈，房间页可能「冻结」
- **文件**：`web/src/lib/ws.ts:76-90`（`onclose` 对终止码只置 `manualClose` 并 `onConnState("closed")`）、`:123-134`（重连耗尽也只 `closed`）；`RoomPage.tsx:214-218`（横幅只在 `connState==="reconnecting"` 时显示）。
- **问题**：连接以 4401/4404/4409 关闭，或 6 次重连全部失败后，`connState==="closed"`，但 `RoomPage` 既无「已断开」提示，也不回首页/给重试入口，用户停留在一副过期的房间画面。
- **失效场景 / 复现**：对局中网络中断超过重连窗口（或房间在其离线宽限后被销毁、token 失效）→ 客户端停止重连，页面无任何变化。`docs/ui-brief.md` §4.3 要求「被踢/房间不存在给出提示并回首页」「所有网络/WS 错误都有可见反馈……不能白屏」。
- **建议修法**：`RoomSocket`/store 增加终止回调（携带 close code）；`RoomPage` 在 `closed` 且非主动离开时展示横幅并提供「重新进入/返回首页」，4404/4401 直接提示并回首页。

### S3　房间无回收机制：REST 创建后从不建立 WS 的「幽灵房间」永驻内存
- **文件**：`server/internal/game/manager.go:110-140`（`CreateRoom` 直接把 creator 设为 `connected:true`，`sock=nil`）、`server/internal/game/ws.go:174-197`（宽限计时器只在真正断开后启动）、`manager.go:194-205`（tick 只在到达计时点时处理，不清理空置房间）。
- **问题**：房间只会在「玩家列表清空」时被删除（`room.go:549-553`）。但通过 `POST /api/rooms` 创建、却从未打开 `/ws` 的玩家，`connected=true` 且没有任何断开事件，因此永远不会进入宽限、也永不被移除——房间与玩家常驻，内存无上限、无空闲超时、无房间数量上限。
- **失效场景 / 复现**：脚本循环 `POST /api/rooms`（无需再连 WS）即可无限占用内存；且这类幽灵玩家计入 `connectedCount`，可能让房主在只有自己真在线时也能 `start_game`，随后该「猜词者」永不出手，回合只能超时。
- **影响**：内存/资源增长（与审查要点「房间/…上限」相符），属可用性/健壮性风险。
- **建议修法**：REST 创建即登记短时过期（如 60s 内未建立 WS 则回收该 player/room）；或为 Manager 增加空闲房间清理与房间总数上限。改动小、收益明确。

### S4　发布清单缺口：README / Dockerfile / docker-compose.yml 缺失
- **文件**：仓库根目录（不存在）。
- **问题**：`docs/architecture.md` §3 明确列出 `Dockerfile`、`docker-compose.yml`、`README.md` 为仓库结构，§2/§4 将「多阶段 Dockerfile + compose + SQLite 卷」作为部署方式，M3/M4 包含 Docker 构建与 README；`web/FRONTEND_REPORT.md` 也据实标注未做真实联调。当前三者均缺失，`e2e/` 仅 `package.json`（QA 进行中）。
- **说明**：不影响 `go run ./cmd/turtledraw` + `web/dist` 的本机运行（已验证可启动），但影响「可复现构建 / 一键部署 / 新人上手」等发布质量项（CLAUDE.md §9）。
- **建议修法**：补齐 README（运行/测试/部署/环境变量）、多阶段 Dockerfile、compose（含 SQLite 数据卷）；e2e 由 QA 收尾后补入。

---

## 5. 可选优化（明确可选，不阻塞）

- **O1　每日题本地预览解释器与服务端语义存在偏差（当前被 allowed 掩盖）**：`web/src/lib/interp.ts:176-188` 的 `star` 用 5 个外接点连成五角星（无内半径），服务端 `eval.go:219-233` 是 10 点内外交替（内半径 0.381966r）；`interp.ts:155-175` 的 `polygon` 结束后 `st.x/st.y/st.h = px/py/ph`（服务端宏不改变位置/朝向）。因所有每日题的 `allowed` 仅含 `pendown/penup/forward/left/right`，目前**无用户可见影响**；但若将来允许星形/多边形，预览将与判定结果不一致。可选：对齐两端语义，或在报告/UI 明确「预览仅示意」。（`FRONTEND_REPORT.md` 已声明为近似实现。）
- **O2　步进按钮触控目标 36px，低于 brief 的 ≥44px**：`web/src/components/ui/Stepper.tsx:40,56,61` 为 `h-9 w-9`（36px）。`docs/ui-brief.md` §5 要求「按钮 ≥44px」。移动端可用性可再提升。可选。
- **O3　作品墙缩略图截断前 60 条笔迹**：`web/src/pages/GalleryPage.tsx:150` `item.strokes.slice(0, 60)`。含 `重复` 的程序可能生成 >60 条笔迹，缩略图会缺笔（详情回放完整）。可选。
- **O4　少量协议契约细节**：（a）`/api/unknown` 返回 `text/plain` 404，而非 `protocol.md` §0 约定的 `{error:{code,message}}` JSON（未知路径边界）；(b) `protocol.md` 提到 WS 满员 `4409`，但玩家经 REST 入房时已校验满员，WS 只服务已知 `playerId`，故 4409 实际不可达。均为文档/边界层面，可选。
- **O5　昵称超长静默截断 vs 文案「最多 16 个字符」**：`server/internal/game/manager.go:244-252` 对 >16 rune 直接截断而非报错，但 `httpapi/server.go:191` 的错误文案写着「不能为空且最多 16 个字符」，`protocol.md` §2 亦写「1–16 个字符」。行为与文案/契约不完全一致（截断 vs 拒绝），可选统一。另 `handleDailySubmit`（`httpapi/server.go:285-313`）在 `clientId` 缺省时仍记录尝试，会把空 `clientId` 计入当日「通过人数」统计，可选加最小校验。

---

## 6. 已确认没问题的关键不变量（简短）

- **解释器**：别名→规范名映射完整；`allowed` 校验对**别名/嵌套重复块内语句/每日题**均逐条生效，未发现绕过；`commandCount`（含嵌套，重复头算 1）与 `stepCount`（重复按迭代累计，宏算 1）口径与 `turtle-language.md` §5 一致；数值/线宽/重复次数/嵌套深度/源码长度/步数上限均按文档校验；宏（circle/rect/polygon/star）几何与「不改变笔状态/位置/朝向」语义正确；坐标输出四舍五入 2 位。`go test` 全绿。
- **每日判定**：采样步长 6、`τ=22`、`similarity=round(100*(0.6cov+0.4prec),1)`、通过阈值 `cov≥0.90 && prec≥0.85 && commandCount≤max`、星级分档（par / ceil(1.5·par)）与文档逐条一致；空 strokes 必不通过；启动时对参考解自检（cov=prec=1 且 par≤max）会拦截坏数据。
- **答案保密**：`GET /api/daily` 的 `solution` 仅在 `clientId` 当日已通过时返回；`GET /api/daily/solution` 未通过 → **403 SOLUTION_LOCKED（已实测）**；`POST /api/daily/submit` 未通过 → `solution:null`（已实测）；`round.word` 仅在 drawing 阶段对程序员可见、round_end/game_over 才公开，非程序员 drawing 阶段为 `null`（代码确认）。唯一泄露点是 M1 的 1 字词提示。
- **计分与流程**：猜词者 `max(30,100-20·rank)+floor(剩余秒)`、程序员 `25+15·correctCount`、`skipped` 全 0、`timeout/all_guessed` 正常结算、同分按加入先后（`players` 顺序）——均与 `protocol.md` §1 一致；`round_end` 自动 6s 推进、`roundEndsAt`/`endsAt` 语义、`advance` 越界转 `game_over` 正确。
- **并发与 WS 生命周期**：所有房间操作在 `Manager.mu` 下串行；每个连接**单一 writer goroutine**（`writePump`）+ 带缓冲队列，广播非阻塞（慢客户端丢消息不阻塞他人）；同 `playerId` 新连接顶掉旧连接、旧连接断开不会误伤新连接（`onDisconnect` 校验 `p.sock != c`）；token 不匹配 → 4401（代码确认）；消息读限 64KB、猜词限速 2/秒。
- **前端安全与正确性**：全仓无 `dangerouslySetInnerHTML`/`innerHTML`/`eval`，昵称、猜词、自定义词库、源代码均以 React 文本节点渲染（XSS 安全）；`runId` 变更触发画布重播、`serverOffset` 由 `state.serverTime` 校准倒计时；卡片↔文本以 `source` 为单一事实来源，遇注释/未知语法保留文本并提示（不丢内容）；Modal 具备焦点陷阱/ESC/遮罩关闭/`aria-modal`，`prefers-reduced-motion` 全局降级；SVG 导出颜色来自服务端归一化 hex（无注入面）。
- **设计与素材落地**：颜色令牌、Lora/Inter 分工、行高 1.8、圆角 12/8/6、对话框 85% 夜板岩+20px 模糊+L 形角线、名牌三角圆角、选项 700ms 扫光/上浮/右移、无纯黑背景、字体本地打包（fontsource，无外链）——均与 `design.md` / `ui-brief.md` 一致。
- **仓库卫生**：`.gitignore` 正确忽略 `node_modules/ web/dist/ server/bin/ data/ *.db*`；`git ls-files` 未包含任何二进制/DB/dist（85 个受跟踪文件）。

---

## 7. 给协调者的修复优先级建议

1. **先修 M1（必须，~10 行内）**：单字词 70% 提示泄露答案。建议 `maskWord`/`computeHintLocked` 对 `len(runes)<=1` 不返回真实字符，并在词库校验层可选地拒绝单字词。此项解决后即可判定「可发布」。
2. **随后修 S1、S2**：均为前端小改动，直接对应 `ui-brief.md` 明示的要求（错误行号、断线/房间消失提示），能显著改善对局中的可诊断性与体验。
3. **S3、S4 作为发布前清单项**：S3 是健壮性加固（房间回收/上限），S4 是部署与文档交付补齐（README/Dockerfile/compose），建议在 M3/M4 一并完成。
4. O1–O5 可记录进待办，不阻塞。

> 说明：QA worker 正在并行做端到端与修复，本文件仅记录审查结论，未改动任何产品代码；如 QA 已修复某些项，请以其最新代码为准复核。
