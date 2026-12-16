# Frontend Worker — 龟画 TurtleDraw v1.0 前端

你是「龟画 TurtleDraw」项目的前端实现工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区）。你只能修改 `web/**`，**例外：不得修改 `web/src/art/**` 与 `web/public/favicon.svg`**（由 art worker 并行创建）；不要改 `server/**`、`docs/**`、`design.md`、根目录配置；不要运行 git 提交。

先完整阅读：
- `design.md`（**视觉唯一基准，只读**）
- `docs/ui-brief.md`（页面、组件、视觉、交互、响应式、艺术组件接口——按此实现）
- `docs/protocol.md`（REST/WS 字段与规则，TypeScript 类型和请求/消息必须逐字段匹配）
- `docs/turtle-language.md`（卡片/文本编辑器语法、错误结构）

前端工程已在 `web/` 初始化：`package.json`、`tsconfig.json`、`vite.config.ts`（`/api`、`/ws` 代理到 8080）、`tailwind.config.js`、`postcss.config.js`、`index.html`；依赖（React 18、React Router 6、Zustand、Motion、lucide-react、`@fontsource/lora`、`@fontsource/inter`、Tailwind 3.4、clsx、tailwind-merge）已写入 `package.json`，`npm install` 可能已完成或正在运行（如缺 node_modules，先 `cd web && npm install --no-audit --no-fund`；不要随意增删依赖，确需新增先说明理由并尽量少）。

## 目标

按 `docs/ui-brief.md` 完整实现所有页面与交互，达到可玩、好看、移动端可用、键盘可达，严格沿用 design.md 的视觉小说风（夜海场景、85% 模糊对话框、渐变名牌、L 形角线、扫光选项按钮、Lora/Inter 分工、8px 间距、细描边）。不使用任何 AI 能力，不引入外部图片/字体/分析脚本。

**艺术组件**（并行由 art worker 写入 `web/src/art/`，接口固定）：
- `import { SceneBackdrop } from "@/art/SceneBackdrop"`（variant `"harbor" | "studio" | "dawn"`，`dim?`，`className?`）
- `import { TurtleMascot } from "@/art/TurtleMascot"`（mood `"idle" | "happy" | "thinking" | "oops"`，`size?`，`className?`）
- `import { LogoMark } from "@/art/LogoMark"`（`size?`，`className?`）
请直接按此契约使用；如开始时文件尚未出现，继续写其它代码，最后再检查并按接口使用，不要自己创建或改动 art 文件。

## 必须实现（按 ui-brief 全部章节）

1. **设计系统与组件**（`src/index.css`、`src/components/ui/*`）：CSS 变量与 Tailwind 令牌、字体本地引入、DialoguePanel、Nameplate、ChoiceButton（hover 扫光 700ms、active 右移 8px、focus-visible、disabled）、InfoCard/SlotCard、Modal（焦点陷阱/ESC/遮罩）、Toast、Pill/StatPill、TurtleCanvas（SVG 渲染 strokes、逐笔动画、reduced-motion、可选淡网格）、TurtleEditor（卡片/文本双模式 + 轻量解析器同步 + 撤销/重做 + 清空 + 运行回调 + 指令计数 + 错误显示）。
2. **页面**：`/` 首页（场景 + 序章对话 + 4 个选项 + 加入房间表单）、`/lobby/:code` 大厅（玩家位、空位、设置编辑/只读、邀请复制、开始/离开、错误状态）、`/room/:code` 游戏室（HUD、画纸、程序员面板含秘密词/换词/编辑器、猜词面板含提示/输入/猜测流/已猜中、round_end 覆盖层与 6s 自动倒计时/房主下一轮、game_over 结算/再来一局/返回首页、断线重连横幅、被踢/房间不存在处理、移动端布局）、`/daily` 每日一题（目标对照切换、编辑器、提交、结果卡/星级/参考解/分享、统计）、`/gallery` 作品墙（网格、加载更多、详情 Modal 回放、复制指令、下载 SVG/PNG、分享）、404。首次进入的玩法说明 Modal 与必要空/加载/错误态。
3. **网络层**：`src/lib/api.ts`（全部 REST、ApiError、超时/错误）、`src/lib/ws.ts`（连接、重连退避、消息分发、队列、onState/onGuessResult/onError/onKicked）、`src/lib/types.ts`（按 protocol.md 完整类型）、`src/lib/format.ts`（分享文案、时间、SVG/PNG 导出、复制）。`sessionStorage` 保存 `{code, playerId, token, nickname}`，刷新大厅/房间自动恢复；缺失身份回首页并提示。
4. **状态**：`src/store/room.ts`（Zustand）管理房间快照、身份、连接状态、serverTime 偏移、私发猜词结果等；倒计时用 `endsAt - (Date.now() + offset)`；`runId` 变化触发画布重播；`round_end` 依据 `roundEndsAt` 显示自动继续倒计时。
5. **编辑器**：龟语卡片解析/序列化（未知语法保留文本模式并提示，不丢内容）；卡片操作栈；文本模式显示行号与错误行；快捷图形按钮受 `settings.allowMacros` 与每日 `allowed` 控制；错误提示用服务端 `error.message` + 行号；每日题禁用指令时卡片模式不显示对应按钮。
6. **细节与质量**：
   - 猜词输入在 `drawing` 阶段自动聚焦（桌面）；输入法组合期间 Enter 不提交；空输入不发送；猜错抖动；`guess_result` 正确后锁定。
   - 复制用 `navigator.clipboard` 并有不支持时的降级（选中/提示）。
   - SVG 导出：把 strokes 转成 1000×1000 viewBox 的 SVG（纸面背景 + 路径），PNG 用 canvas 光栅化（2x）；不依赖后端。
   - 分享文案不包含答案文字（每日题可包含标题与指令数/星级；对局包含轮次/得分/彩蛋式描述）。
   - 所有页面 `<title>` 合理（可只用主标题）；`lang="zh-CN"`；`prefers-reduced-motion` 全局处理；360px 宽无横向滚动；对话框不遮画纸中心。
   - 不出现 `any` 泛滥/TS 错误；不残留调试 console。
7. **验收自测**：`cd web && npm run build` 必须通过（tsc --noEmit + vite build）。若后端尚未就绪无法联调，至少确保构建通过、路由可渲染（可 `npm run dev` + 浏览器或 curl 检查首页 200）；最终报告中如实说明未联调项。

## 最终报告

简洁列出：实现页面/组件、关键设计取舍、运行命令与真实结果（build 输出摘要）、艺术组件是否已接入、未验证项/已知问题。不要修改范围外文件。
