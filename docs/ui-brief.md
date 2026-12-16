# 前端设计落地说明（视觉小说风）

> 风格唯一基准：`/design.md`（只读）。本文件把它翻译成「龟画 TurtleDraw」的具体界面，不新增与 design.md 冲突的视觉语言。
> 主题：**夜海观测站里的绘图室**。玩家像在读一本会动的视觉小说：场景是夜海与月光，阿龟是叙述者与向导，画纸是舞台中心，面板、名牌、选项按钮全部按 design.md 实现。

## 1. 设计原则

- **场景是主角，对话框压底**：全屏（或区块）夜海插画做背景；对话框 85% 夜板岩 + 20px 模糊，固定在底部 24px，最大宽度 960px，不遮住舞台中心（画纸）。
- **衬线与无衬线分工**：叙事、标题、章名用 Lora（中文回退 Noto Serif SC / Songti SC / STSong / SimSun 系）；按钮、标签、数值、表单用 Inter（中文回退 Noto Sans SC / PingFang SC / Microsoft YaHei）。正文行高 1.8。
- **装饰克制**：只在面板角落放 24px 的 L 形 1px 靛蓝线；描边 ≤1px；不用粗边框、像素风、等宽正文、RGB 重影、纯黑背景。
- **动画有意味**：选项 hover 700ms 高光扫过 + 上浮 2px；按下右移 8px；对话框 hover 描边升 40% 上浮 2px；尊重 `prefers-reduced-motion`（关闭扫光、星星闪烁、画布动画时长降为 0 或极短）。
- **颜色**：Night Slate `#1a202c`、Mist `#f7fafc`、Indigo `#6366f1`、Heart Pink `#ec4899`、Trust Green `#10b981`、Magenta `#d948bb`（全屏最多一处）。边框 `rgba(99,102,241,.2)`；hover 40–60%。禁止大面积纯黑 `#000`；背景用夜海渐变（深靛蓝 → 紫蓝 → 海面微光）。

## 2. 设计令牌（Tailwind + CSS 变量）

在 `web/src/index.css` 定义 `:root` 变量（照搬 design.md Quick Start），并在 `tailwind.config.js` 扩展：

- colors: `night: "#1a202c"`, `mist: "#f7fafc"`, `indigo: { DEFAULT: "#6366f1", deep: "#4f46e5" }`, `heart: "#ec4899"`, `trust: "#10b981"`, `magenta: "#d948bb"`；
- fontFamily: `serif: ['Lora', '"Noto Serif SC"', '"Songti SC"', '"STSong"', 'Georgia', 'serif']`, `sans: ['Inter', '"Noto Sans SC"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif']`；
- boxShadow: `dialogue: '0 8px 32px rgba(0,0,0,.5)'`, `nameplate: '0 4px 10px rgba(99,102,241,.3)'`, `card: '0 6px 20px rgba(0,0,0,.3)'`；
- borderRadius: cards 12px, buttons 8px, nameplates 6px, pills 999px；
- 字体通过 `@fontsource/lora/400.css`、`500.css`、`@fontsource/inter/400.css`、`500.css`、`700.css` 本地打包，不请求 Google Fonts。

## 3. 核心组件（`web/src/components/ui`）

- **DialoguePanel**：`rgba(26,32,44,.85)` + `backdrop-blur(20px)` + 12px 圆角 + 1px `rgba(99,102,241,.2)` 描边 + padding 32px（顶部留 40px 给名牌）+ `shadow-dialogue`；左上角两条 24px L 形 1px 靛蓝 40% 线；hover 描边 40% 上浮 2px。可带 `nameplate`、`children`、`actions`、`compact`。
- **Nameplate**：压在对话框左上角、上移 16px；`linear-gradient(90deg,#6366f1,#4f46e5)`；白字 13px/700、字距 .08em、padding 6px 24px；圆角仅左上/右上/右下 6px；`shadow-nameplate`。宽度随内容。
- **ChoiceButton**：夜板岩 60% + 8px 模糊 + 8px 圆角 + 1px 靛蓝 30% 描边；左对齐 18px 无衬线；padding 16px 32px；全宽；hover 填充靛蓝 20%、描边 60%、上浮 2px，并有白色 5% 高光 700ms 从左扫到右；active 右移 8px 并回落；支持 `icon`、`description`、`variant="primary"|"ghost"|"danger"`、disabled；键盘 focus-visible 2px 靛蓝环。主按钮可用靛蓝渐变底（白字）但保持细描边与 hover 扫光。
- **InfoCard / SlotCard**：参考 Save Slot：雾白 70% 或深色玻璃版本（暗场景上用 `rgba(26,32,44,.72)` + 12px 圆角 + 16px 内边距 + 1px 靛蓝 20% 描边，hover 提亮/上浮）；左侧 16:9 缩略图，右侧 15px 标题 + 12px 时间戳。空状态用虚线边框 + 说明文字。
- **SceneStage**：承载 `SceneBackdrop` 的全屏舞台容器；内容区 `max-width:1120px; margin:auto`；桌面端主舞台最小高度约 `calc(100vh - 180px)`，移动端自然流式。
- **Pill / StatPill**：圆角 999px、深色玻璃、Inter 数值；用于房间码、计时、得分、指令数。
- **Modal**：深色玻璃面板 12px 圆角、细描边、遮罩 `rgba(15,23,42,.65)` + blur；ESC 关闭、焦点陷阱、`role="dialog"`。
- **Toast**：右上或底部居中，深色玻璃 + 左侧 3px 色条（trust/pink/indigo），自动消失，`aria-live="polite"`。

## 4. 页面

### 4.1 `/` 首页（序章）

- 背景：`SceneBackdrop variant="harbor"`（夜海、月亮、灯塔与远方观测站剪影、海面倒影、大穹顶龟影 8% 不透明度）。
- 顶栏：`LogoMark` + 衬线标题「龟画」+ 小号字距标签 `TURTLE DRAW`；右侧导航（每日一题 / 作品墙 / 玩法）。
- 中部留白给场景；可放 Display 标题（Lora 44px）：**「让乌龟替你画。」** + 一句副标题（18px serif，1.8）。
- 底部 DialoguePanel（max-w 960，居中，bottom 24px）：名牌「阿龟」，叙事文本（16px Lora，1.8）介绍玩法：写几行指令 → 乌龟画画 → 朋友来猜。
- 对话框下方（仍在 960 宽度内）纵向排列 ChoiceButton：
  1. 创建房间（primary，副标：2–8 人，开一局）
  2. 加入房间（点击展开昵称 + 房间码表单）
  3. 每日一题（独立挑战）
  4. 作品墙
- 首屏在 1440×900 与 390×844 都不出现横向滚动；移动端对话框不 fixed 遮挡内容（可 `position: sticky` 或在文档流末尾）。

### 4.2 `/lobby/:code` 大厅

- 背景 `variant="studio"`；顶栏 Logo + 房间码 Pill（大号、可点击复制，带「复制邀请链接」按钮）。
- 桌面两列：左列 2/3「入座画师」列表（SlotCard：头像色块/首字、昵称、房主徽章、在线小圆点 trust green / 离线灰、状态），最多 8 位，空位显示虚线卡「等待画师入座」；右列 1/3 设置 InfoCard（房主可编辑：回合时长、指令上限、词库 classic/easy/geek、允许快捷图形、换词次数、自定义词库 textarea；非房主只读展示）。
- 底部（或左侧下方）DialoguePanel：阿龟说当前状态（等待人数 / 满员 / 自己是房主可开始）。房主看到 ChoiceButton「开始游戏」（未满 2 人禁用并说明原因）；其他人看到「等待房主开始…」+「离开房间」。移动端单列。
- 房主设置修改即时发送 `set_settings`；错误用 Toast。

### 4.3 `/room/:code` 游戏室

- 背景 `variant="studio"`，但整体压暗以便画纸突出；桌面布局：
  - **顶部 HUD 条**：Logo + 房间码 · 第 X / N 轮 · 中央计时（大号 Inter 数字 + 细环形或线性进度，最后 10 秒变 heart pink 并轻微脉冲，reduced-motion 时不动）· 右侧当前分数横向排列（头像点 + 昵称 + 分数，程序员用 indigo 名牌高亮，已猜中用 trust green 勾）。
  - **左上/中上 舞台**：画纸卡片（雾白 `#f7fafc` 纸面、圆角 12px、细靛蓝描边、shadow-card、纸张纹理可用极淡点阵）。SVG viewBox `0 0 1000 1000`；画布上展示服务端 strokes，逐笔动画绘制（总时长约 1.2–2.4s，按路径长度自适应；`runId` 改变时重播；reduced-motion 直接显示）。可显示淡网格与乌龟当前位置/朝向小指示（不抢眼）。画纸下方一行小字：指令数 · 字数提示。
  - **程序员面板（右侧或画纸下方，桌面右列 400–460px）**：
    - 顶部「你的秘密词」卡片：单词大号 Lora 32px + 类别 + 难度星；「换一个词（剩 N 次）」按钮（若有次数）。
    - 模式切换：`卡片` / `文本`（两模式共享同一份指令源：切到文本显示生成的源代码；文本合法时切回卡片尽量解析为卡片，解析失败给出提示并保留文本）。
    - 卡片模式：步骤列表（序号、指令图标+下拉、数字步进/滑块、颜色色板、删除/上移/下移）；底部「添加指令」区六个主按钮：前进/后退/左转/右转/抬笔/落笔，再加 颜色/粗细/重复。`重复` 以块形式展示（「重复 N 次」容器，内部可添加指令，嵌套最多 3 层；UI 可用缩进列表实现）。快捷图形按钮（画圆/画矩形/画多边形/画星形）在 `allowMacros` 时显示。
    - 文本模式：等宽编辑器（CodeMirror 或带行号的 textarea + 轻量高亮；等宽字体仅用于代码区，正文仍衬线/无衬线，不违反 design.md 的正文限制），行号、错误行标记、语法小抄折叠面板。
    - 操作栏：`运行`（主按钮，运行中禁用）、`清空`、`撤销`/`重做`（卡片模式本地操作栈）；显示「已用 N / 上限 条指令」；服务端返回错误时在编辑器下方以 heart pink 文本提示行号与中文原因，不覆盖画布。
    - 卡片模式与文本模式的同步要求见第 5 节。
  - **猜词者面板（右列）**：
    - 顶部提示条：字数与类别提示（`round.hint`，无则「等待线索…」）；倒计时中可用。
    - 猜词输入框 + 发送按钮（自动聚焦桌面端；移动端点击聚焦；猜错清空并抖动 200ms，猜中禁用并显示 trust green「猜中了！」）。错误猜测流（昵称：猜测）滚动区，最多显示最近 20 条；自己猜错的条目高亮。
    - 已猜中等待其他玩家时显示友好提示。
  - **round_end 覆盖层**：仍在游戏场景上，底部 DialoguePanel（名牌「阿龟」）展示：本轮答案、猜中者名单、每人得分增减（+25 等）、程序员得分；画纸仍显示作品；房主有「下一轮」按钮，其他人看到 6 秒倒计时自动继续；`skipped` 时文案「本轮被房主跳过」。
  - **game_over 覆盖层/面板**：标题「本局终章」；按分数排序的 SlotCard 列表（前三名用 indigo/pink/trust 点缀，冠军加 Nameplate 式标签）；按钮「再来一局」（房主）/「返回首页」；展示最后一张作品；分享文案复制。
  - **移动端（<900px）**：画纸在顶部占满宽度（正方形），其下为秘密词/提示 + 面板（程序员编辑器或猜词区），HUD 压缩成一行（轮次、计时、房间码、分数抽屉按钮）；避免键盘弹出遮挡输入；画布不被底部面板遮住。
- 断线：显示顶部细横幅「连接断开，正在重连…」；重连成功后恢复状态（sessionStorage 存 `{code, playerId, token, nickname}`）；被踢/房间不存在给出提示并回首页。
- 首位加入的玩家需要看到空状态（等待房主开始的叙事文本）。

### 4.4 `/daily` 每日一题

- 背景 `variant="dawn"`（可用 harbor 变体或晨曦色调，仍属 design.md 色系）。
- 顶部：日期 + 标题（Lora 32/44）+ 阿龟叙事提示（DialoguePanel 或 InfoCard），par / 上限 / 已尝试人数等 Pill。
- 桌面两列：左列画纸（正方形，目标图形以 25% 不透明度墨色虚线/淡色作为底图，玩家 strokes 用靛蓝/粉色覆盖；切换「对照 / 只看我的 / 只看目标」）；右列：允许指令 chips、编辑器（复用游戏室的编辑器组件，卡片/文本切换、运行/清空/撤销）、`提交答案` 按钮。
- 提交结果卡（InfoCard）：通过时 trust green 印章「完成」+ 星级 + 指令数 vs par；未通过时显示相似度/覆盖率/精确率与一句建议（「再对齐一下屋顶的斜边」类中性文案，由前端按数值生成）；通过后展示参考答案（可折叠）与「复制分享文案」；当日统计（尝试次数 / 通过人数 / 最少指令）。
- 未通过可继续修改重交；加载/错误/空状态齐全；切换日期不需要（只做今天）。

### 4.5 `/gallery` 作品墙

- 标题「作品墙」+ 副标题；两列（移动端单列）SaveSlot 风格卡片网格：SVG 缩略图（16:9 或正方形浅色纸面）、词、作者、指令数、日期；空状态虚线卡 + 引导去玩一局；加载骨架；错误重试。
- 点击卡片打开详情 Modal：大画布回放（按 strokes 逐笔重播）、源代码文本、复制指令、下载 SVG/PNG（前端把 strokes 转 SVG 并光栅化）、分享按钮。
- 分页/「加载更多」（total 与 offset）。

## 5. 编辑器两种模式同步（重要）

- 统一状态：`source: string`（龟语文本）为唯一事实来源，`mode: "cards" | "text"` 仅影响展示。
- 文本 → 卡片：前端实现**轻量解析器**（只用于展示，不负责语义）：解析 `落笔/抬笔/前进/后退/左转/右转/颜色/粗细/重复 n { ... }/画圆/画矩形/画多边形/画星形` 及英文别名；能解析成语句树就切卡片展示；遇到未知语法、注释或无法表示的结构，切换时保留文本模式并 Toast 提示「这段指令暂时只能以文本编辑」，不丢内容。
- 卡片 → 文本：根据卡片树生成规范化的中文龟语（2 空格缩进），覆盖 `source`。
- 执行以服务端结果为准；本地仅做括号配对/空程序提示。
- 卡片模式快捷操作应保证手机可用（按钮 ≥44px，步进按钮而不是只能拖动滑块）。

## 6. 前端状态与数据

- `web/src/lib/api.ts`：REST 封装（`getMeta`, `createRoom`, `joinRoom`, `getRoom`, `getDaily`, `submitDaily`, `getGallery`, `getGalleryItem`）；错误统一抛 `ApiError{code,message}`。
- `web/src/lib/ws.ts`：WebSocket 客户端（指数退避重连 0.5s→4s，上限 6 次；页面隐藏不主动断；`onState`/`onGuessResult`/`onError`/`onKicked` 回调；发送队列）。服务端 `state` 消息自带 `serverTime`，前端估算时钟偏移用于倒计时/提示。
- `web/src/store/room.ts`（Zustand）：房间状态、连接状态、玩家身份（`playerId`、`token`、`nickname`）、`serverOffset`、最近一次 `guess_result`；`sessionStorage` 持久化重连信息。
- `web/src/lib/format.ts`：时间、数字、日期、分享文案。
- 路由：`/`、`/lobby/:code`、`/room/:code`、`/daily`、`/gallery`、`*` 404。创建/加入成功后跳转；刷新 `/lobby`、`/room` 通过 sessionStorage 重连，缺失身份时提示并返回首页。
- 所有网络/WS 错误都有可见反馈（Toast/横幅/重试按钮），不能白屏。

## 7. 艺术组件接口（Art worker 交付，Frontend worker 直接 import）

目录 `web/src/art/`（只由 art worker 修改）：

```ts
// SceneBackdrop.tsx
export type SceneVariant = "harbor" | "studio" | "dawn";
export function SceneBackdrop(props: {
  variant?: SceneVariant;   // 默认 "harbor"
  dim?: boolean;            // true 时叠加更深的夜色遮罩，用于游戏室
  className?: string;
}): JSX.Element;            // 绝对定位 inset-0，-z-10，aria-hidden，pointer-events-none

// TurtleMascot.tsx
export type TurtleMood = "idle" | "happy" | "thinking" | "oops";
export function TurtleMascot(props: {
  mood?: TurtleMood;        // 默认 "idle"
  size?: number;            // 默认 160
  className?: string;
}): JSX.Element;

// LogoMark.tsx
export function LogoMark(props: { size?: number; className?: string }): JSX.Element;
```

- 全部纯 SVG/内联样式/React，不引第三方图片、不发网络请求；配色取自 design.md；插画允许渐变天空、星点、月亮、远山/海面、灯塔/观测站剪影、半透明穹顶龟影（8% 不透明度）；动画仅用 CSS 且遵循 `prefers-reduced-motion`。
- `web/public/favicon.svg` 与 LogoMark 一致。
- `web/src/art/README.md` 说明每个组件的用法和色彩/动效约定。

## 8. 无障碍与质量清单

- 所有交互元素可 Tab 到达、有 `:focus-visible` 样式；Modal 焦点陷阱与 ESC；语义化按钮/输入框标签。
- 计时器变化用 `aria-live="off"` 避免刷屏；猜词结果/错误用 `aria-live="polite"`。
- 颜色不是唯一信息载体（已猜中同时有勾选图标/文案；在线状态有文字提示可选）。
- 对比度：正文 mist on night slate 达标；浅色纸面上的 ink 墨色。
- `prefers-reduced-motion: reduce` 时关闭扫光/星空动画/画布逐笔（直接终态）。
- 360px 宽无横向滚动；桌面 1280/1440 布局稳定；不出现面板遮住画布中心。
- `npm run build` 必须通过（`tsc -b && vite build`），无 TypeScript 错误、无未使用变量导致的失败。
