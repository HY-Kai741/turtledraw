# 前端实现报告 — 龟画 TurtleDraw v1.0

范围：仅 `web/**`（未改动 `web/src/art/**`、`web/public/favicon.svg`、`server/**`、`docs/**`、`design.md`、根配置；未执行 git 提交）。

## 已实现

### 页面
- `/` 首页：harbor 场景、序章对话、4 个选项、创建/加入房间内联表单（?room=CODE 自动预填加入）、玩法 Modal。
- `/lobby/:code` 大厅：玩家位/空位、在线状态、房主徽章、房主可编辑设置（回合时长/指令上限/词库/快捷图形/换词次数/自定义词库）并即时 `set_settings`，非房主只读；房间码与邀请链接复制、开始/离开、错误与加载态；phase 变化自动跳转游戏室。
- `/room/:code` 游戏室：HUD（轮次/计时进度/分数，drawer 高亮、已猜中勾选）、画纸（逐笔动画、runId 重播、淡网格、乌龟落点）、程序员面板（秘密词/换词/卡片+文本编辑器/运行/清空/跳过）、猜词面板（线索/自动聚焦/IME 不误提交/猜错抖动/错误猜测流/猜中锁定）、round_end 覆盖层（答案/得分增减/房主下一轮/6s 倒计时）、game_over 覆盖层（排名、最后作品、再来一局/返回/分享）、断线重连横幅、房间不存在处理、移动端单列布局。
- `/daily` 每日一题：目标淡墨底图 + 我的笔画，对照/只看我的/只看目标切换，允许指令 chips，复用编辑器，本地运行预览，提交、结果卡（星级/相似度/覆盖率/精确率/中性建议）、参考答案折叠、分享、当日统计；空/加载/错误态齐全。
- `/gallery` 作品墙：网格卡片（纸面缩略图）、分页加载更多、详情 Modal（回放/源代码/复制指令/SVG/PNG 下载/分享）、空/骨架/错误重试。
- `*` 404。

### 组件与基础设施
- 设计系统：`src/index.css` 令牌（design.md 全套变量）、字体本地引入（fontsource）、`.dialogue-panel/.nameplate/.choice-btn(.primary/.ghost/.danger)/.l-corners/.pill/.glass/.paper`、扫光 700ms、active 右移 8px、`prefers-reduced-motion` 全局降级。
- UI：DialoguePanel、Nameplate、ChoiceButton、Button、Pill/StatPill、InfoCard/SlotCard、SceneStage、Modal（焦点陷阱/ESC/遮罩）、Toast（aria-live）、Stepper、TurtleCanvas、TurtleEditor（卡片/文本双模式 + 轻量解析/序列化 + 撤销/重做 + 清空 + 指令计数 + 服务端错误行号 + 每日 allowed 过滤 + 宏开关）。
- 网络：`lib/api.ts`（全部 REST、ApiError、超时）、`lib/ws.ts`（连接/指数退避 0.5→4s×6/队列/状态分发/心跳）、`lib/types.ts`（严格按 protocol.md）、`lib/format.ts`（时间/分享文案/SVG/PNG(2x)/复制降级）、`lib/storage.ts`（sessionStorage 身份、clientId、草稿）、`lib/turtle.ts`（解析器/序列化）、`lib/interp.ts`（仅每日题本地预览用解释器）。
- 状态：`store/room.ts`（Zustand：房间快照、身份、连接态、serverOffset、私发 guess 结果；倒计时用 `endsAt-(Date.now()+offset)`；runId 触发重播）。

## 关键取舍
- 卡片/文本以 `source` 为唯一事实来源；文本→卡片仅当完全可解析时切换，含注释/未知语法则保留文本并 Toast 提示，不丢内容。
- 每日题无服务端 run 接口，故 `lib/interp.ts` 提供**仅预览**的轻量解释器，提交判定仍以服务端为准（已在 UI/报告注明）。
- 邀请链接指向 `/?room=CODE`，陌生人可在首页预填加入，避免落地到无身份的死链。

## 验证（真实结果）
- `cd web && npm run build` → `tsc --noEmit && vite build`：**通过，无 TS 错误**，`✓ built`（约 9.7s；index js ≈339KB / gzip≈105KB，css≈50KB）。
- 浏览器实测（Chrome DevTools + 自建一次性 mock 后端，已删除）：
  - 首页 1440×900 与窄屏（Chrome 最小宽约 500px）无横向滚动；场景/对话框/名牌/选项正常。
  - 每日题：错误态、目标底图、卡片编辑、本地运行预览、提交通过→星级/相似度/参考答案、统计刷新，全部正常，控制台无报错。
  - 作品墙：网格、详情 Modal、回放画布、按钮组正常。
  - 游戏室：程序员（增卡/运行/错误行号内联提示）、猜词者（自动聚焦/回车提交/错误流高亮）、round_end 覆盖层、game_over 覆盖层、大厅玩家位/设置，均正常渲染。

## 艺术组件
已按契约接入 `SceneBackdrop`（harbor/studio/dawn + dim）、`TurtleMascot`（idle/happy/thinking/oops）、`LogoMark`。art worker 文件按预期出现，未改动。

## 未验证 / 已知限制
- 未与真实后端联调：仓库 `server/` 目前只有 turtle/content/daily 包，无房间 HTTP/WS 服务，故房间/大厅用一次性 mock 验证 UI 与状态流。
- 真实 360px 未逐像素验证（浏览器最小窗口宽限制约 500px），但布局为单列、无固定宽度溢出源。
- 剪贴板权限、SVG/PNG 下载文件在真实浏览器的落盘、移动端键盘遮挡等未做端到端验证（实现遵循标准 API）。
- 每日题本地预览解释器为近似实现，极端宏/嵌套与服务器可能存在细微差异，最终以服务端判定为准。
