# Art Worker — 龟画 TurtleDraw 视觉资产与场景插画

你是「龟画 TurtleDraw」项目的视觉/插画工程师。工作目录：`D:\Agent\Work\项目\自研`（Orca 当前工作区）。你只能创建/修改：
- `web/src/art/**`
- `web/public/favicon.svg`
不要改其它任何文件，不要运行 git 提交。

先完整阅读 `design.md`（**唯一风格基准**）与 `docs/ui-brief.md` 第 7 节（组件接口）与第 1–2 节（主题与色彩）。主题：**夜海观测站里的绘图室**，视觉小说风格。

## 交付（接口必须逐字一致）

1. `web/src/art/SceneBackdrop.tsx`
```ts
export type SceneVariant = "harbor" | "studio" | "dawn";
export function SceneBackdrop(props: { variant?: SceneVariant; dim?: boolean; className?: string }): JSX.Element;
```
   - 根元素绝对定位 `inset-0`、`aria-hidden="true"`、`pointer-events-none`，位于内容下方（由调用方容器控制层叠；组件自身给 `z-0` 或样式内联，并在 README 说明）。
   - 三套场景均为纯 SVG/内联 CSS 渐变绘制，无外部图片/字体/网络请求：
     - `harbor`（首页）：深靛蓝到紫蓝的夜空渐变（禁止纯黑）、月亮与柔光、星点（少量 CSS 闪烁，遵循 reduced-motion）、远山/灯塔/观测站剪影、海面与月光倒影、前景暗色礁石/窗框；底部放置一个**半透明穹顶龟影**（宽约 160px、约 120% 高的圆顶形轮廓，不透明度 8%，不抢主体）。
     - `studio`（大厅/游戏室）：夜晚室内绘图室——大窗望见海与月、窗外灯塔光、桌面/画架剪影、暖色台灯微光（琥珀/靛蓝）、书架或星图卷轴剪影、穹顶龟影 8%；整体比 harbor 更暗，适合叠放画纸与面板。`dim` 时再叠加一层深靛蓝遮罩（约 25–35%）。
     - `dawn`（每日一题）：同一观测站的黎明前——深蓝到低饱和紫粉/琥珀的渐变、残月/启明星、海面微光、远山与灯塔剪影；保持暗色主题，不要变成亮色页面。
   - 画面层次丰富但克制：不要扁平几何块堆砌、不要霓虹赛博、不要写实照片、不要 RGB 分离/像素风/粗边框；用渐变、清晰剪影、细线、柔和辉光与少量噪点/纹理。
   - 移动端优先保证不出现横向溢出（`preserveAspectRatio="xMidYMid slice"` 或等效），性能良好（纯 SVG，元素数量适中，避免几千个节点）。
2. `web/src/art/TurtleMascot.tsx`
```ts
export type TurtleMood = "idle" | "happy" | "thinking" | "oops";
export function TurtleMascot(props: { mood?: TurtleMood; size?: number; className?: string }): JSX.Element;
```
   - 向导「阿龟」：圆顶龟壳、柔和墨色/靛蓝渐变、头部与四肢剪影、眼睛有表情差分（idle 平静、happy 弯眼、thinking 望向上方带小问号/星点、oops 冒汗/歪头）；可带一支羽毛笔/画笔或小眼镜作为识别特征；配色取自 design.md（靛蓝/雾白/粉/绿点缀），与暗色场景协调；默认 160px，`size` 控制宽高，`className` 可加动画（如 `animate-float` 若 README 说明需由调用方提供；组件自身不做无限动画，或用内联样式遵循 `prefers-reduced-motion`）。
3. `web/src/art/LogoMark.tsx`
```ts
export function LogoMark(props: { size?: number; className?: string }): JSX.Element;
```
   - 龟壳 + 画笔/钢笔尖的简洁标志，可识别、在小尺寸（24–48px）清晰；主色靛蓝 `#6366f1` + 雾白线条，点缀 heart pink。
4. `web/public/favicon.svg`：与 LogoMark 同构的方形小图标（viewBox 64×64，深色圆角底 + 标志）。
5. `web/src/art/README.md`：每个组件的 props、使用的场景元素/色彩、层级建议（例如放在 `relative isolate` 容器中作为第一层）、reduced-motion 处理、如何在小屏保持构图。

## 质量要求

- 所有组件纯 SVG/React + 内联样式或 Tailwind 类，不依赖图片文件或额外 npm 包（只 import React 类型即可）。
- 可用性：`SceneBackdrop` 不能让页面文字不可读（主体内容由调用方加面板，但你应保证中心区域不过亮/不过花）；剪影与渐变有足够对比度。
- 动效：星点/月光/灯光的 CSS 动画幅度小、周期长（8–20s），用 `@media (prefers-reduced-motion: reduce)` 关闭；不要无限闪屏。
- 可访问性：装饰性 SVG `aria-hidden="true"`、`focusable="false"`；Mascot 与 Logo 默认 `role="img"` 并带 `aria-label`（如「阿龟」「龟画」），允许通过 `className` 覆盖尺寸。
- 代码结构清晰：把共用渐变/星点/剪影拆成组件内小组件；不要一个 1500 行的巨型 return。请为不同场景写清晰的坐标布局（viewBox 建议 `0 0 1440 900` 或 `0 0 1600 900`，`preserveAspectRatio="xMidYMid slice"`）。

## 验证

- 如果 `web/node_modules` 就绪：`cd web && npx tsc --noEmit`（仅会检查你的文件与全项目；若其它并行文件尚不完整导致报错，请只确认 art 目录无错误，并在报告中如实说明）。
- 也可以把 SVG 逻辑导出到临时 HTML 预览（放到 `web/tmp-art-preview.html` 后删除，不要提交）或靠静态审阅；如无浏览器工具不要假装看过渲染结果——在报告中说明哪些经过编译检查、哪些只是设计推演。

最终报告：文件清单、场景构图说明、色彩/动效约定、执行的验证与结果、未验证项。
