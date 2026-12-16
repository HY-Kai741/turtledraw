# Reviewer Worker — 独立代码与体验审查（只读）

你是「龟画 TurtleDraw」项目的独立审查者。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区）。你**不得修改任何产品代码**；只允许创建 `docs/reviews/review-1.md`。不要运行 git 提交，不要杀进程。另有 QA worker 正在并行做端到端测试并修复问题——你只报告，不改动，避免冲突。

先读：`docs/specs` 没有，实际为 `docs/architecture.md`、`docs/protocol.md`、`docs/turtle-language.md`、`docs/ui-brief.md`、`design.md`、`web/FRONTEND_REPORT.md`；然后通读 `server/**` 与 `web/src/**` 的关键实现（不要只看测试）。可运行只读命令（`go test`、`npm run build`、`grep`、curl 本地 8080 已启动的服务等）。

按 CLAUDE.md 的审查分级输出：**必须修复**（正确性/可信安全风险/接口契约违反/构建失败/违反强制规范）、**建议修复**（可读性/可维护性/真实但非阻塞的 UX 问题）、**可选优化**（明确标注可选，不阻塞）。不要为了挑刺而堆砌，也不要放过真问题。每条给出：文件:行、问题、具体失效场景/复现步骤、依据（对应文档条款）、建议修法。

重点审查：
1. **正确性**：龟语解释器（宏几何/笔状态/重复/步数限制/错误定位/浮点输出、每日 allowed 绕过如别名/宏/嵌套/空程序）、每日判定（采样、阈值、边界、空 strokes、奖励星、统计口径、答案泄露：未通过 clientId 不得拿到 solution，参考答案是否会通过错误信息/日志泄露）、计分公式与顺序、提示阶段与字数/首字泄露（drawing 阶段非程序员状态里是否有 word 或可推断信息；hint 计算）。
2. **并发与生命周期**：RoomManager 锁与广播顺序、gorilla websocket 并发写（是否每个连接单写者）、慢客户端阻塞、房间 ticker 退出/泄漏、计时器与手动 next_round/skip/leave 竞态、断线宽限、同 playerId 顶号、主机转移、人数不足、play_again、被踢后旧连接/旧 token、内存无限增长（房间/昵称/guesses/gallery 上限）、重启后的 SQLite 数据一致性、数据库错误处理。
3. **协议契约**：`docs/protocol.md` 每个端点/消息字段与实现逐一核对（状态码、错误 code、默认值、校验边界、`roundEndsAt`、`round.word` 可见性、`canvas.runId`、`lastRound.deltas`、`gallery` 保存条件、每日 solution 锁定、静态回退是否误吃 /api）。
4. **前端**：REST/WS 类型与协议一致性、重连与 sessionStorage、服务端时钟偏移、`runId` 重播、卡片↔文本同步是否丢内容/崩溃（未知指令、嵌套重复、注释、英文别名、颜色）、每日提交/参考答案显示、SVG/PNG 导出、复制降级、竞态（快速重复点击运行/猜词/下一轮）、XSS（用户昵称/猜词/自定义词库是否始终按文本渲染，无 dangerouslySetInnerHTML）、超大输入、错误/空/加载态。
5. **设计落地**（对照 design.md 与 ui-brief）：色彩/字体/圆角/描边/阴影/对话框不遮画布/名牌/L 形角线/扫光动效/禁止项（纯黑、粗边框、像素风正文）/移动端 360–390 宽度溢出与可达性/键盘焦点/Modal 焦点陷阱与 ESC/aria-live/reduced-motion/对比度。
6. **测试与可维护性**：测试是否覆盖失败路径；有无脆弱或虚假测试；重复逻辑、死代码、明显过度设计；README 与实际是否一致（若已存在）。区分"真实缺陷"和"风格偏好"。

交付 `docs/reviews/review-1.md`：审查范围与方法（读了哪些文件/跑了什么命令）、结论摘要（是否可进入发布/阻塞项数）、按等级列出的发现、已确认没问题的关键不变量（简短）、给协调者的修复优先级建议。最终回复只给摘要与阻塞项数量。
