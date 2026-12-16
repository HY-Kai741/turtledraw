import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import {
  ArrowUp,
  ArrowDown,
  RotateCcw,
  RotateCw,
  PenLine,
  PenOff,
  Palette,
  SlidersHorizontal,
  Repeat,
  Circle as CircleIcon,
  Square,
  Hexagon,
  Star,
  Undo2,
  Redo2,
  Play,
  Trash2,
  Plus,
  ChevronUp,
  ChevronDown,
  Code2,
  LayoutList,
  AlertCircle,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useToast } from "./Toast";
import { Stepper } from "./Stepper";
import {
  CARD_META,
  COLOR_SWATCHES,
  countCommands,
  makeCard,
  parseToCards,
  serializeCards,
  validateTextLocal,
  type CardKind,
  type CardNode,
} from "@/lib/turtle";

export interface EditorError {
  message: string;
  line?: number;
}

export interface TurtleEditorProps {
  value: string;
  onChange: (next: string) => void;
  onRun: (source: string) => void;
  running?: boolean;
  disabled?: boolean;
  maxCommands: number;
  allowMacros?: boolean;
  /** Daily allowed program names; when set, disallowed add-buttons are hidden. */
  allowed?: string[] | null;
  /** Server-reported executed command count (optional). */
  commandCount?: number | null;
  error?: EditorError | null;
  /** Called when the user clicks 清空 (parent should also clear the canvas). */
  onClear?: () => void;
  helperText?: string;
  className?: string;
  compact?: boolean;
}

const MOVE_KINDS: CardKind[] = ["forward", "back", "left", "right", "pendown", "penup"];
const MACRO_KINDS: CardKind[] = ["circle", "rect", "polygon", "star"];

function iconFor(kind: CardKind, size = 16) {
  switch (kind) {
    case "pendown":
      return <PenLine size={size} />;
    case "penup":
      return <PenOff size={size} />;
    case "forward":
      return <ArrowUp size={size} />;
    case "back":
      return <ArrowDown size={size} />;
    case "left":
      return <RotateCcw size={size} />;
    case "right":
      return <RotateCw size={size} />;
    case "color":
      return <Palette size={size} />;
    case "width":
      return <SlidersHorizontal size={size} />;
    case "repeat":
      return <Repeat size={size} />;
    case "circle":
      return <CircleIcon size={size} />;
    case "rect":
      return <Square size={size} />;
    case "polygon":
      return <Hexagon size={size} />;
    case "star":
      return <Star size={size} />;
  }
}

/** Deep-map a card tree, applying fn to every node (returning a new node). */
function mapCards(cards: CardNode[], fn: (c: CardNode) => CardNode): CardNode[] {
  return cards.map((c) => {
    const next = fn(c);
    if (next.children) return { ...next, children: mapCards(next.children, fn) };
    return next;
  });
}

function removeCard(cards: CardNode[], id: string): CardNode[] {
  return cards
    .filter((c) => c.id !== id)
    .map((c) => (c.children ? { ...c, children: removeCard(c.children, id) } : c));
}

function updateCard(cards: CardNode[], id: string, patch: Partial<CardNode>): CardNode[] {
  return mapCards(cards, (c) => (c.id === id ? { ...c, ...patch } : c));
}

function findListAndIndex(
  cards: CardNode[],
  id: string,
): { list: CardNode[]; index: number; depth: number } | null {
  return search(cards, id, 0);
}
function search(
  list: CardNode[],
  id: string,
  depth: number,
): { list: CardNode[]; index: number; depth: number } | null {
  for (let i = 0; i < list.length; i++) {
    if (list[i].id === id) return { list, index: i, depth };
    if (list[i].children) {
      const found = search(list[i].children!, id, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function moveWithin(cards: CardNode[], id: string, dir: -1 | 1): CardNode[] {
  const info = findListAndIndex(cards, id);
  if (!info) return cards;
  const target = info.index + dir;
  if (target < 0 || target >= info.list.length) return cards;
  // Swap using a rebuilt tree: identify by id and swap in sibling array.
  return swapSiblings(cards, info.list[info.index].id, info.list[target].id);
}
function swapSiblings(cards: CardNode[], idA: string, idB: string): CardNode[] {
  let changed = false;
  const recurse = (list: CardNode[]): CardNode[] => {
    const ai = list.findIndex((c) => c.id === idA);
    const bi = list.findIndex((c) => c.id === idB);
    if (ai >= 0 && bi >= 0) {
      const copy = list.slice();
      const tmp = copy[ai];
      copy[ai] = copy[bi];
      copy[bi] = tmp;
      changed = true;
      return copy;
    }
    return list.map((c) => (c.children ? { ...c, children: recurse(c.children) } : c));
  };
  const out = recurse(cards);
  return changed ? out : cards;
}

function countDepth(cards: CardNode[], id: string): number {
  const info = findListAndIndex(cards, id);
  return info?.depth ?? 0;
}

export function TurtleEditor({
  value,
  onChange,
  onRun,
  running,
  disabled,
  maxCommands,
  allowMacros = true,
  allowed = null,
  commandCount = null,
  error,
  onClear,
  helperText,
  className,
  compact,
}: TurtleEditorProps) {
  const { toast } = useToast();
  const initialParse = useMemo(() => parseToCards(value), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [mode, setMode] = useState<"cards" | "text">(initialParse.ok ? "cards" : "text");
  const [cards, setCards] = useState<CardNode[]>(initialParse.ok ? initialParse.cards : []);
  const [history, setHistory] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const lastValue = useRef(value);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const [cheatOpen, setCheatOpen] = useState(false);

  // Sync external value changes into the local card tree.
  useEffect(() => {
    if (value === lastValue.current) return;
    lastValue.current = value;
    if (mode === "cards") {
      const parsed = parseToCards(value);
      if (parsed.ok) setCards(parsed.cards);
    }
  }, [value, mode]);

  const commit = useCallback(
    (next: string, opts: { record?: boolean } = {}) => {
      if (next === value) return;
      if (opts.record !== false) {
        setHistory((h) => [...h.slice(-119), value]);
        setFuture([]);
      }
      lastValue.current = next;
      onChange(next);
    },
    [onChange, value],
  );

  const applyCards = useCallback(
    (nextCards: CardNode[]) => {
      setCards(nextCards);
      commit(serializeCards(nextCards));
    },
    [commit],
  );

  const undo = useCallback(() => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory(history.slice(0, -1));
    setFuture([value, ...future].slice(0, 120));
    lastValue.current = prev;
    onChange(prev);
    if (mode === "cards") {
      const parsed = parseToCards(prev);
      if (parsed.ok) setCards(parsed.cards);
    }
  }, [history, future, mode, onChange, value]);

  const redo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture(future.slice(1));
    setHistory([...history.slice(-119), value]);
    lastValue.current = next;
    onChange(next);
    if (mode === "cards") {
      const parsed = parseToCards(next);
      if (parsed.ok) setCards(parsed.cards);
    }
  }, [history, future, mode, onChange, value]);

  const switchMode = (next: "cards" | "text") => {
    if (next === mode) return;
    if (next === "cards") {
      const parsed = parseToCards(value);
      if (!parsed.ok) {
        toast(`这段指令暂时只能以文本编辑：${parsed.message}（第 ${parsed.line} 行）`, "error");
        return;
      }
      setCards(parsed.cards);
      setMode("cards");
    } else {
      setMode("text");
    }
  };

  const addCard = (kind: CardKind, repeatId?: string) => {
    const card = makeCard(kind);
    if (repeatId) {
      const depth = countDepth(cards, repeatId);
      if (depth >= 2) {
        toast("重复最多嵌套 3 层", "error");
        return;
      }
      const next = mapCards(cards, (c) =>
        c.id === repeatId ? { ...c, children: [...(c.children ?? []), card] } : c,
      );
      applyCards(next);
    } else {
      applyCards([...cards, card]);
    }
  };

  const parsedCount = useMemo(() => {
    const p = parseToCards(value);
    return p.ok ? countCommands(p.cards) : null;
  }, [value]);

  const used = commandCount ?? parsedCount;
  const overLimit = used !== null && used > maxCommands;

  const isAllowed = (kind: CardKind): boolean => {
    if (!allowed) return true;
    return allowed.includes(CARD_META[kind].program);
  };

  const canShowMacro = allowMacros && MACRO_KINDS.some((k) => isAllowed(k));

  const runProgram = () => {
    if (disabled || running) return;
    const validation = validateTextLocal(value);
    if (validation.empty) {
      toast("先写几行指令，再让乌龟开始画。", "error");
      return;
    }
    if (!validation.balanced) {
      toast(`${validation.message ?? "括号不配对"}（第 ${validation.line ?? "?"} 行）`, "error");
      return;
    }
    if (overLimit) {
      toast(`指令数超过上限（${used} / ${maxCommands}），请精简程序。`, "error");
      return;
    }
    onRun(value);
  };

  const clear = () => {
    if (disabled) return;
    commit("");
    setCards([]);
    onClear?.();
  };

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      {/* Toolbar: mode + counts + undo/redo */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-md border border-indigo/25 bg-night/50">
          <button
            type="button"
            onClick={() => switchMode("cards")}
            aria-pressed={mode === "cards"}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 text-[13px] transition",
              mode === "cards" ? "bg-indigo/30 text-mist" : "text-mist/55 hover:text-mist",
            )}
          >
            <LayoutList size={14} /> 卡片
          </button>
          <button
            type="button"
            onClick={() => switchMode("text")}
            aria-pressed={mode === "text"}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 text-[13px] transition",
              mode === "text" ? "bg-indigo/30 text-mist" : "text-mist/55 hover:text-mist",
            )}
          >
            <Code2 size={14} /> 文本
          </button>
        </div>

        <span
          className={cn(
            "pill",
            overLimit ? "!border-heart/50 !text-pink-200" : "",
          )}
          aria-live="polite"
        >
          已用 {used ?? "—"} / 上限 {maxCommands} 条
        </span>

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={undo}
            disabled={disabled || history.length === 0}
            aria-label="撤销"
            className="btn btn-icon btn-sm"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={disabled || future.length === 0}
            aria-label="重做"
            className="btn btn-icon btn-sm"
          >
            <Redo2 size={15} />
          </button>
        </div>
      </div>

      {helperText && <p className="text-[12px] leading-relaxed text-mist/45">{helperText}</p>}

      {/* Body */}
      {mode === "cards" ? (
        <div className="flex flex-col gap-2">
          {cards.length === 0 ? (
            <div className="rounded-card border border-dashed border-indigo/25 bg-night/30 px-4 py-6 text-center font-serif text-[14px] text-mist/45">
              从下面的按钮开始，给乌龟下第一道指令。
            </div>
          ) : (
            <CardList
              cards={cards}
              depth={0}
              disabled={disabled}
              isAllowed={isAllowed}
              onChangeAmount={(id, patch) => applyCards(updateCard(cards, id, patch))}
              onDelete={(id) => applyCards(removeCard(cards, id))}
              onMove={(id, dir) => applyCards(moveWithin(cards, id, dir))}
              onAddChild={(repeatId, kind) => addCard(kind, repeatId)}
            />
          )}

          {/* Add bar */}
          <div className="mt-1 rounded-card border border-indigo/15 bg-night/30 p-2.5">
            <div className="mb-2 flex items-center gap-1.5 px-1 text-[11px] uppercase tracking-label text-mist/40">
              <Plus size={12} /> 添加指令
            </div>
            <div className="flex flex-wrap gap-1.5">
              {MOVE_KINDS.filter((k) => isAllowed(k)).map((kind) => (
                <AddButton key={kind} kind={kind} disabled={disabled} onClick={() => addCard(kind)} />
              ))}
              {isAllowed("color") && (
                <AddButton kind="color" disabled={disabled} onClick={() => addCard("color")} />
              )}
              {isAllowed("width") && (
                <AddButton kind="width" disabled={disabled} onClick={() => addCard("width")} />
              )}
              {isAllowed("repeat") && (
                <AddButton kind="repeat" disabled={disabled} onClick={() => addCard("repeat")} />
              )}
            </div>
            {canShowMacro && (
              <div className="mt-1.5 flex flex-wrap gap-1.5 border-t border-indigo/10 pt-2">
                <span className="self-center pr-1 text-[11px] text-mist/35">快捷图形</span>
                {MACRO_KINDS.filter((k) => isAllowed(k)).map((kind) => (
                  <AddButton key={kind} kind={kind} disabled={disabled} onClick={() => addCard(kind)} />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <TextMode
          value={value}
          disabled={disabled}
          error={error}
          textareaRef={textareaRef}
          gutterRef={gutterRef}
          cheatOpen={cheatOpen}
          onToggleCheat={() => setCheatOpen((v) => !v)}
          onChange={(next) => commit(next)}
        />
      )}

      {/* Error display */}
      {error && (
        <div
          className="flex items-start gap-2 rounded-md border border-heart/30 bg-heart/10 px-3 py-2 text-[13px] leading-snug text-pink-200"
          role="alert"
          aria-live="polite"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" />
          <span>
            {error.line != null && <span className="font-bold">第 {error.line} 行：</span>}
            {error.message}
          </span>
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={runProgram}
          disabled={disabled || running}
          className="choice-btn primary !w-auto !px-5 !py-2.5 text-[15px]"
        >
          <Play size={15} /> {running ? "运行中…" : "运行"}
        </button>
        <button
          type="button"
          onClick={clear}
          disabled={disabled || running}
          className="btn btn-sm"
        >
          <Trash2 size={14} /> 清空
        </button>
        {validationHint(value, overLimit, maxCommands)}
      </div>
    </div>
  );
}

function validationHint(value: string, overLimit: boolean, maxCommands: number) {
  const v = validateTextLocal(value);
  if (v.empty) return <span className="text-[12px] text-mist/40">空程序，运行无效果</span>;
  if (!v.balanced) return <span className="text-[12px] text-pink-300">{v.message}</span>;
  if (overLimit)
    return (
      <span className="inline-flex items-center gap-1 text-[12px] text-pink-300">
        <AlertCircle size={13} /> 超过 {maxCommands} 条上限
      </span>
    );
  return null;
}

// ---------------- Add button ----------------

function AddButton({
  kind,
  disabled,
  onClick,
}: {
  kind: CardKind;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-indigo/25 bg-night/50 px-2.5 py-2 text-[13px] text-mist/85 transition hover:border-indigo/55 hover:bg-indigo/20 disabled:opacity-40"
    >
      {iconFor(kind, 15)}
      {CARD_META[kind].label}
    </button>
  );
}

// ---------------- Card list (recursive) ----------------

interface CardListProps {
  cards: CardNode[];
  depth: number;
  disabled?: boolean;
  isAllowed: (k: CardKind) => boolean;
  onChangeAmount: (id: string, patch: Partial<CardNode>) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onAddChild: (repeatId: string, kind: CardKind) => void;
}

function CardList({
  cards,
  depth,
  disabled,
  isAllowed,
  onChangeAmount,
  onDelete,
  onMove,
  onAddChild,
}: CardListProps) {
  return (
    <ol className={cn("flex flex-col gap-1.5", depth > 0 && "border-l border-indigo/20 pl-3")}>
      {cards.map((card, i) => (
        <li key={card.id}>
          <CardRow
            card={card}
            index={i}
            count={cards.length}
            depth={depth}
            disabled={disabled}
            isAllowed={isAllowed}
            onChangeAmount={onChangeAmount}
            onDelete={onDelete}
            onMove={onMove}
          />
          {card.kind === "repeat" && (
            <div className="mt-1.5">
              {(card.children ?? []).length === 0 ? (
                <div className="ml-3 rounded-md border border-dashed border-indigo/20 px-3 py-2 text-[12px] text-mist/40">
                  重复块还是空的
                </div>
              ) : (
                <CardList
                  cards={card.children ?? []}
                  depth={depth + 1}
                  disabled={disabled}
                  isAllowed={isAllowed}
                  onChangeAmount={onChangeAmount}
                  onDelete={onDelete}
                  onMove={onMove}
                  onAddChild={onAddChild}
                />
              )}
              {depth < 2 && (
                <div className="ml-3 mt-1.5 flex flex-wrap items-center gap-1">
                  <span className="pr-1 text-[11px] text-mist/35">块内添加</span>
                  {(["forward", "back", "left", "right", "pendown", "penup"] as CardKind[])
                    .filter((k) => isAllowed(k))
                    .map((k) => (
                      <button
                        key={k}
                        type="button"
                        disabled={disabled}
                        onClick={() => onAddChild(card.id, k)}
                        className="rounded border border-indigo/20 px-1.5 py-1 text-[11px] text-mist/70 transition hover:bg-indigo/20 disabled:opacity-40"
                        title={CARD_META[k].label}
                      >
                        {iconFor(k, 12)}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

function CardRow({
  card,
  index,
  count,
  depth,
  disabled,
  onChangeAmount,
  onDelete,
  onMove,
}: {
  card: CardNode;
  index: number;
  count: number;
  depth: number;
  disabled?: boolean;
  isAllowed: (k: CardKind) => boolean;
  onChangeAmount: (id: string, patch: Partial<CardNode>) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  const meta = CARD_META[card.kind];
  return (
    <div className="rounded-md border border-indigo/20 bg-night/45 px-2.5 py-2">
      <div className="flex items-center gap-2">
        <span className="w-5 shrink-0 text-right font-sans text-[12px] tabular-nums text-mist/35">
          {index + 1}
        </span>
        <span className="flex shrink-0 items-center gap-1 text-indigo-300">
          {iconFor(card.kind, 15)}
        </span>
        <span className="shrink-0 font-sans text-[13px] font-bold text-mist/85">{meta.label}</span>

        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {(card.kind === "forward" || card.kind === "back") && (
            <Stepper
              value={card.amount ?? 0}
              min={-5000}
              max={5000}
              step={10}
              disabled={disabled}
              ariaLabel="距离"
              onChange={(v) => onChangeAmount(card.id, { amount: v })}
            />
          )}
          {(card.kind === "left" || card.kind === "right") && (
            <Stepper
              value={card.amount ?? 0}
              min={-3600}
              max={3600}
              step={15}
              disabled={disabled}
              ariaLabel="角度"
              onChange={(v) => onChangeAmount(card.id, { amount: v })}
            />
          )}
          {card.kind === "width" && (
            <Stepper
              value={card.amount ?? 4}
              min={1}
              max={24}
              step={1}
              disabled={disabled}
              ariaLabel="线宽"
              onChange={(v) => onChangeAmount(card.id, { amount: v })}
            />
          )}
          {card.kind === "repeat" && (
            <span className="inline-flex items-center gap-1.5">
              <Stepper
                value={card.times ?? 1}
                min={1}
                max={30}
                step={1}
                disabled={disabled}
                ariaLabel="重复次数"
                onChange={(v) => onChangeAmount(card.id, { times: Math.round(v) })}
              />
              <span className="text-[12px] text-mist/45">次</span>
            </span>
          )}
          {card.kind === "circle" && (
            <Stepper
              value={card.amount ?? 60}
              min={1}
              max={5000}
              step={5}
              disabled={disabled}
              ariaLabel="半径"
              onChange={(v) => onChangeAmount(card.id, { amount: v })}
            />
          )}
          {card.kind === "star" && (
            <Stepper
              value={card.amount ?? 80}
              min={1}
              max={5000}
              step={5}
              disabled={disabled}
              ariaLabel="半径"
              onChange={(v) => onChangeAmount(card.id, { amount: v })}
            />
          )}
          {card.kind === "rect" && (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-mist/40">宽</span>
              <Stepper
                value={card.amount ?? 120}
                min={1}
                max={5000}
                step={10}
                disabled={disabled}
                ariaLabel="宽"
                onChange={(v) => onChangeAmount(card.id, { amount: v })}
              />
              <span className="text-[11px] text-mist/40">高</span>
              <Stepper
                value={card.amount2 ?? 80}
                min={1}
                max={5000}
                step={10}
                disabled={disabled}
                ariaLabel="高"
                onChange={(v) => onChangeAmount(card.id, { amount2: v })}
              />
            </span>
          )}
          {card.kind === "polygon" && (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-mist/40">边数</span>
              <Stepper
                value={card.amount ?? 5}
                min={3}
                max={12}
                step={1}
                disabled={disabled}
                ariaLabel="边数"
                onChange={(v) => onChangeAmount(card.id, { amount: Math.round(v) })}
              />
              <span className="text-[11px] text-mist/40">边长</span>
              <Stepper
                value={card.amount2 ?? 80}
                min={1}
                max={5000}
                step={10}
                disabled={disabled}
                ariaLabel="边长"
                onChange={(v) => onChangeAmount(card.id, { amount2: v })}
              />
            </span>
          )}
          {card.kind === "color" && <ColorPicker value={card.color ?? "#1a202c"} disabled={disabled} onChange={(hex) => onChangeAmount(card.id, { color: hex })} />}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="上移"
            disabled={disabled || index === 0}
            onClick={() => onMove(card.id, -1)}
            className="rounded p-1 text-mist/50 transition hover:bg-white/10 hover:text-mist disabled:opacity-25"
          >
            <ChevronUp size={15} />
          </button>
          <button
            type="button"
            aria-label="下移"
            disabled={disabled || index === count - 1}
            onClick={() => onMove(card.id, 1)}
            className="rounded p-1 text-mist/50 transition hover:bg-white/10 hover:text-mist disabled:opacity-25"
          >
            <ChevronDown size={15} />
          </button>
          <button
            type="button"
            aria-label="删除"
            disabled={disabled}
            onClick={() => onDelete(card.id)}
            className="rounded p-1 text-pink-300/70 transition hover:bg-heart/15 hover:text-pink-200 disabled:opacity-25"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
      {card.kind === "repeat" && depth > 0 && <span className="sr-only">嵌套重复块</span>}
    </div>
  );
}

function ColorPicker({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  onChange: (hex: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {COLOR_SWATCHES.map((sw) => (
        <button
          key={sw.hex}
          type="button"
          disabled={disabled}
          onClick={() => onChange(sw.hex)}
          aria-label={`颜色 ${sw.label}`}
          title={sw.label}
          className={cn(
            "h-6 w-6 rounded-full border transition",
            value.toLowerCase() === sw.hex.toLowerCase()
              ? "border-white ring-2 ring-indigo-300/70"
              : "border-white/20 hover:scale-110",
          )}
          style={{ backgroundColor: sw.hex }}
        />
      ))}
      <input
        type="color"
        aria-label="自定义颜色"
        disabled={disabled}
        value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#1a202c"}
        onChange={(e) => onChange(e.target.value.toLowerCase())}
        className="h-6 w-7 cursor-pointer rounded border border-white/20 bg-transparent"
      />
    </div>
  );
}

// ---------------- Text mode ----------------

function TextMode({
  value,
  disabled,
  error,
  textareaRef,
  gutterRef,
  cheatOpen,
  onToggleCheat,
  onChange,
}: {
  value: string;
  disabled?: boolean;
  error?: EditorError | null;
  textareaRef: MutableRefObject<HTMLTextAreaElement | null>;
  gutterRef: MutableRefObject<HTMLDivElement | null>;
  cheatOpen: boolean;
  onToggleCheat: () => void;
  onChange: (next: string) => void;
}) {
  const lines = value.split("\n");

  const syncScroll = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="relative flex overflow-hidden rounded-card border border-indigo/25 bg-[rgba(12,16,26,0.85)]">
        <div
          ref={gutterRef}
          aria-hidden
          className="thin-scroll max-h-[340px] overflow-hidden border-r border-indigo/15 bg-black/20 px-2 py-3 text-right font-mono text-[13px] leading-[1.6] text-mist/30"
        >
          {lines.map((_, i) => (
            <div
              key={i}
              className={cn(error?.line === i + 1 && "text-pink-300")}
            >
              {i + 1}
            </div>
          ))}
        </div>
        <textarea
          ref={textareaRef}
          value={value}
          disabled={disabled}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
          placeholder={"落笔\n颜色 #6366f1\n重复 4 {\n  前进 80\n  右转 90\n}"}
          className="thin-scroll h-[340px] w-full resize-none bg-transparent px-3 py-3 font-mono text-[13px] leading-[1.6] text-mist/90 outline-none placeholder:text-mist/25"
          aria-label="龟语代码编辑器"
        />
      </div>

      <button
        type="button"
        onClick={onToggleCheat}
        className="inline-flex w-fit items-center gap-1 text-[12px] text-indigo-200/80 hover:text-indigo-200"
        aria-expanded={cheatOpen}
      >
        <ChevronRight size={13} className={cn("transition", cheatOpen && "rotate-90")} />
        语法小抄
      </button>
      {cheatOpen && (
        <div className="rounded-md border border-indigo/20 bg-night/40 p-3 font-mono text-[12px] leading-relaxed text-mist/65">
          <div>落笔 / 抬笔　前进 n　后退 n　左转 a　右转 a</div>
          <div>颜色 #6366f1　粗细 n　重复 n {"{ ... }"}</div>
          <div>画圆 r　画矩形 w h　画多边形 n len　画星形 r</div>
          <div className="mt-1 text-mist/40">英文别名（pendown/fd/rt/color…）同样可用；# 之后为注释。</div>
        </div>
      )}
    </div>
  );
}
