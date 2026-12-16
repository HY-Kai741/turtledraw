# `web/src/art` — 视觉资产（Art worker 交付）

风格唯一基准：仓库根目录 `design.md`；界面落地说明：`docs/ui-brief.md`（第 1–2、7 节）。
主题：**夜海观测站里的绘图室**，视觉小说风（暗色、克制的装饰、衬线叙事 / 无衬线 UI）。

所有组件为**纯 SVG + React + 内联样式 / Tailwind 类**，不依赖任何图片文件、字体或网络请求。
仅从 `react` 导入类型与 hooks。

---

## 1. 组件一览

```ts
// SceneBackdrop.tsx
export type SceneVariant = "harbor" | "studio" | "dawn";
export function SceneBackdrop(props: {
  variant?: SceneVariant; // 默认 "harbor"
  dim?: boolean;          // 默认 false，true 时叠加约 30% 深靛蓝遮罩（游戏室压暗画纸）
  className?: string;
}): JSX.Element;

// TurtleMascot.tsx
export type TurtleMood = "idle" | "happy" | "thinking" | "oops";
export function TurtleMascot(props: {
  mood?: TurtleMood; // 默认 "idle"
  size?: number;     // 默认 160（同时作用于宽高，正方形）
  className?: string;
}): JSX.Element;

// LogoMark.tsx
export function LogoMark(props: { size?: number; className?: string }): JSX.Element;
```

`TurtleMascot` / `LogoMark` 默认 `role="img"` 并带中文 `aria-label`（「阿龟」「龟画」）。
可用 `className` 覆盖尺寸（CSS 类优先级高于 SVG 的 `width`/`height` 呈现属性），例如 `className="h-10 w-10"` 覆盖 `size`。

---

## 2. 布局与层级（重要）

`SceneBackdrop` 的根节点是：

```
position: absolute; inset: 0; z-index: 0; overflow: hidden; pointer-events: none;
```

它是**占满父容器的第一层背景**。推荐的调用方式：

```tsx
<section className="relative isolate min-h-[85vh] overflow-hidden">
  <SceneBackdrop variant="harbor" />
  {/* 内容层：显式抬到背景之上 */}
  <div className="relative z-10 mx-auto max-w-[1120px] px-6">…</div>
</section>
```

- `relative`：让 `absolute inset-0` 有一个定位参照。
- `isolate`：建立独立层叠上下文，避免背景的 `z-0` 与页面其它元素互相干扰。
- 内容层请用 `relative z-10`（或更高）。放在文档流里的普通块在层叠顺序上低于已定位的 `z-0` 背景，因此**内容必须显式定位并抬高层级**，否则会被背景盖住。
- 游戏室需要压暗画纸时用 `<SceneBackdrop variant="studio" dim />`；`dim` 只是额外盖一层 `rgba(11,19,48,0.30)`，不影响布局。

---

## 3. 场景构图

`viewBox="0 0 1440 900"`，`preserveAspectRatio="xMidYMid slice"`（等比铺满、裁切，任何屏宽都不产生横向溢出）。所有渐变、星点、剪影均为内联 SVG。

### `harbor`（首页 / 序章）
- 夜空：深靛蓝 `#0a1130 → #131a44 → #232158 → #352e6c → #43397a` 纵向渐变，**无纯黑**。
- 月亮（右上，雾白径向渐变）+ 大范围柔光；约 64 颗确定性星点（少量缓慢闪烁）。
- 两重远山剪影；海面渐变 + 月光倒影光柱与横向粼光。
- 右侧灯塔（暖色光束）+ 远处观测站穹顶剪影。
- 前景左右暗色礁石；底部中央一尊**半透明穹顶龟影（约 8% 不透明度）**，宽约 244（viewBox 单位），不抢主体。
- 画面中心相对更暗，方便压上标题与对话框。

### `studio`（大厅 / 游戏室）
- 比 `harbor` 更暗的室内：`#06091a → #0b1130 → #101734` 墙面 + 更暗地面。
- 右侧大窗望见海与月、窗外远处灯塔光束；窗棂为细暗色分隔。
- 左侧书架剪影（低饱和书脊点缀）+ 悬挂的星图卷轴剪影（极淡网格与星座点）。
- 桌面 / 画架 / 纸堆剪影；一盏暖色台灯（琥珀微光，`td-lamp` 缓慢呼吸）+ 靛蓝环境光。
- 穹顶龟影 8%；整体更暗，适合叠放画纸与面板。`dim` 时再压深一层。

### `dawn`（每日一题）
- 同一观测站的黎明前：`#0e1634 → #20214a → #3f3560 → #5e4666 → #7a5566`（低饱和紫粉）+ 地平线暖色辉光，**保持暗色，不做成亮色页面**。
- 残月（遮罩出的弯月）+ 启明星（十字柔光）。
- 海面微光 / 倒影、远山与灯塔剪影；星点比 `harbor` 更少更淡。
- 穹顶龟影 8%。

---

## 4. 色彩约定（取自 design.md）

| 用途 | 值 |
|---|---|
| 夜板岩 / 面板底色 | `#1a202c` |
| 雾白（月亮、星点、纸面） | `#f7fafc` |
| 叙事靛蓝（主色 / 光晕 / 龟壳） | `#6366f1`（深靛 `#4f46e5`） |
| 心粉（龟腮红、钢笔尖气孔、关键点缀） | `#ec4899` |
| 信任绿（阿龟壳上的印记） | `#10b981` |
| 灯塔 / 台灯暖光 | 暖琥珀 `#ffe3b0` / `#ffcf8a`（低不透明度，仅作点缀） |

- 禁止大面积纯黑，最深处用 `#04060f` 级别的近黑并带暗角。
- 灯塔暖光、台灯琥珀光只做小面积点缀，不改变整体暗蓝基调。

---

## 5. 动效与 `prefers-reduced-motion`

`SceneBackdrop` 内联一段 `<style>`，仅三个小动画，全部**幅度小、周期长（9–16s）**：

- `td-twinkle`：星点透明度在基值与 30% 之间缓慢起伏；
- `td-glow`：月亮柔光 / 灯塔灯 / 启明星的轻微缩放（≤1.05）；
- `td-lamp`：台灯微光呼吸（≤1.03）。

当系统设置 `prefers-reduced-motion: reduce` 时，上述动画**全部关闭**（`animation: none !important`），场景停留在静态终态。

`TurtleMascot` 自身**不含无限动画**；需要「漂浮」时由调用方提供类，例如：

```tsx
<TurtleMascot mood="happy" className="animate-float" />
```

并在调用方样式里自行用 `@media (prefers-reduced-motion: reduce)` 关闭该动画（组件不替调用方定义无限动画）。

---

## 6. 小屏与可访问性

- 场景通过 `preserveAspectRatio="xMidYMid slice"` 铺满容器并裁切，**360px 宽也不会横向滚动**；根节点 `overflow-hidden` 兜底。
- 背景装饰 SVG：`aria-hidden="true"`、`focusable="false"`、`role="presentation"`，且 `pointer-events-none`，不拦截交互、不进入无障碍树。
- `TurtleMascot` / `LogoMark`：`role="img"` + `aria-label`，是有意义的图像。
- 剪影/渐变保留足够对比；主体文字由调用方的面板（夜板岩 85% + 模糊）承载，场景中心刻意保持偏暗，避免文字不可读。

---

## 7. 文件清单

- `web/src/art/SceneBackdrop.tsx` — 三套场景背景
- `web/src/art/TurtleMascot.tsx` — 向导阿龟（4 种表情）
- `web/src/art/LogoMark.tsx` — 龟壳 + 钢笔尖标志
- `web/src/art/README.md` — 本文件
- `web/public/favicon.svg` — 与 `LogoMark` 同构的方形图标（深色圆角底 + 标志）
