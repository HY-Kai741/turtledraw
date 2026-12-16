// Lightweight TurtleScript helpers for the card/text editor.
// This is NOT a semantic interpreter — it only converts between card trees and
// canonical Chinese source, and reports whether the text can be shown as cards.
// Execution is always authoritative on the server.

export type CardKind =
  | "pendown"
  | "penup"
  | "forward"
  | "back"
  | "left"
  | "right"
  | "color"
  | "width"
  | "repeat"
  | "circle"
  | "rect"
  | "polygon"
  | "star";

export interface CardNode {
  id: string;
  kind: CardKind;
  /** numeric argument(s) */
  amount?: number;
  amount2?: number;
  color?: string;
  times?: number;
  children?: CardNode[];
}

let idSeq = 0;
export function newId(): string {
  idSeq += 1;
  return `c${Date.now().toString(36)}${idSeq.toString(36)}`;
}

export const NAMED_COLORS: Record<string, string> = {
  ink: "#1a202c",
  墨: "#1a202c",
  indigo: "#6366f1",
  靛: "#6366f1",
  pink: "#ec4899",
  粉: "#ec4899",
  green: "#10b981",
  绿: "#10b981",
  amber: "#d97706",
  黄: "#d97706",
  violet: "#8b5cf6",
  紫: "#8b5cf6",
  red: "#dc2626",
  红: "#dc2626",
  gray: "#64748b",
  灰: "#64748b",
  white: "#ffffff",
  白: "#ffffff",
};

export const COLOR_SWATCHES = [
  { hex: "#1a202c", label: "墨" },
  { hex: "#6366f1", label: "靛" },
  { hex: "#ec4899", label: "粉" },
  { hex: "#10b981", label: "绿" },
  { hex: "#d97706", label: "黄" },
  { hex: "#8b5cf6", label: "紫" },
  { hex: "#dc2626", label: "红" },
  { hex: "#64748b", label: "灰" },
  { hex: "#ffffff", label: "白" },
];

/** Keyword aliases: canonical English name -> Chinese + english aliases. */
const KEYWORDS: { kind: CardKind; words: string[] }[] = [
  { kind: "pendown", words: ["落笔", "pendown", "down"] },
  { kind: "penup", words: ["抬笔", "penup", "up"] },
  { kind: "forward", words: ["前进", "forward", "fd"] },
  { kind: "back", words: ["后退", "back", "backward", "bk"] },
  { kind: "left", words: ["左转", "left", "lt"] },
  { kind: "right", words: ["右转", "right", "rt"] },
  { kind: "color", words: ["颜色", "color", "colour"] },
  { kind: "width", words: ["粗细", "width", "penwidth"] },
  { kind: "repeat", words: ["重复", "repeat"] },
  { kind: "circle", words: ["画圆", "circle"] },
  { kind: "rect", words: ["画矩形", "rect"] },
  { kind: "polygon", words: ["画多边形", "polygon"] },
  { kind: "star", words: ["画星形", "star"] },
];

const WORD_TO_KIND = new Map<string, CardKind>();
for (const entry of KEYWORDS) {
  for (const w of entry.words) WORD_TO_KIND.set(w.toLowerCase(), entry.kind);
}

/** Canonical program-name (used for daily allowed lists). */
export const KIND_TO_PROGRAM_NAME: Record<CardKind, string> = {
  pendown: "pendown",
  penup: "penup",
  forward: "forward",
  back: "back",
  left: "left",
  right: "right",
  color: "color",
  width: "width",
  repeat: "repeat",
  circle: "circle",
  rect: "rect",
  polygon: "polygon",
  star: "star",
};

export interface KindMeta {
  label: string;
  icon: string;
  group: "pen" | "move" | "turn" | "style" | "repeat" | "macro";
  program: string;
}

export const CARD_META: Record<CardKind, KindMeta> = {
  pendown: { label: "落笔", icon: "pen", group: "pen", program: "pendown" },
  penup: { label: "抬笔", icon: "pen", group: "pen", program: "penup" },
  forward: { label: "前进", icon: "arrow-up", group: "move", program: "forward" },
  back: { label: "后退", icon: "arrow-down", group: "move", program: "back" },
  left: { label: "左转", icon: "rotate-ccw", group: "turn", program: "left" },
  right: { label: "右转", icon: "rotate-cw", group: "turn", program: "right" },
  color: { label: "颜色", icon: "palette", group: "style", program: "color" },
  width: { label: "粗细", icon: "line", group: "style", program: "width" },
  repeat: { label: "重复", icon: "repeat", group: "repeat", program: "repeat" },
  circle: { label: "画圆", icon: "circle", group: "macro", program: "circle" },
  rect: { label: "画矩形", icon: "square", group: "macro", program: "rect" },
  polygon: { label: "画多边形", icon: "hexagon", group: "macro", program: "polygon" },
  star: { label: "画星形", icon: "star", group: "macro", program: "star" },
};

export function makeCard(kind: CardKind): CardNode {
  const base: CardNode = { id: newId(), kind };
  switch (kind) {
    case "forward":
    case "back":
      base.amount = 100;
      break;
    case "left":
    case "right":
      base.amount = 90;
      break;
    case "width":
      base.amount = 4;
      break;
    case "color":
      base.color = "#1a202c";
      break;
    case "repeat":
      base.times = 4;
      base.children = [];
      break;
    case "circle":
      base.amount = 60;
      break;
    case "rect":
      base.amount = 120;
      base.amount2 = 80;
      break;
    case "polygon":
      base.amount = 5;
      base.amount2 = 80;
      break;
    case "star":
      base.amount = 80;
      break;
    default:
      break;
  }
  return base;
}

// ---------------- Tokenizer ----------------

interface Token {
  kind: "word" | "number" | "color" | "lbrace" | "rbrace" | "semi";
  value: string;
  line: number;
}

class ParseFailure extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
    this.name = "ParseFailure";
  }
}

function isHexChar(c: string): boolean {
  return /[0-9a-fA-F]/.test(c);
}
function isWordChar(c: string): boolean {
  // letters (incl. CJK), underscore
  return /[A-Za-z_一-鿿㐀-䶿]/.test(c);
}
function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let line = 1;
  let i = 0;
  const n = src.length;

  while (i < n) {
    const c = src[i];
    if (c === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") {
      i += 1;
      continue;
    }
    if (c === ";") {
      tokens.push({ kind: "semi", value: ";", line });
      i += 1;
      continue;
    }
    if (c === "{") {
      tokens.push({ kind: "lbrace", value: "{", line });
      i += 1;
      continue;
    }
    if (c === "}") {
      tokens.push({ kind: "rbrace", value: "}", line });
      i += 1;
      continue;
    }
    if (c === "#") {
      // color literal or comment
      let j = i + 1;
      while (j < n && isHexChar(src[j])) j += 1;
      const hex = src.slice(i + 1, j);
      // A color token must be exactly 3 or 6 hex digits and not followed by a word char.
      if ((hex.length === 3 || hex.length === 6) && !(j < n && isWordChar(src[j]))) {
        tokens.push({ kind: "color", value: `#${hex}`, line });
        i = j;
        continue;
      }
      // otherwise comment to end of line
      while (i < n && src[i] !== "\n") i += 1;
      continue;
    }
    if (isDigit(c) || (c === "-" && isDigit(src[i + 1]))) {
      let j = i + 1;
      while (j < n && (isDigit(src[j]) || src[j] === ".")) j += 1;
      tokens.push({ kind: "number", value: src.slice(i, j), line });
      i = j;
      continue;
    }
    if (isWordChar(c)) {
      let j = i + 1;
      while (j < n && (isWordChar(src[j]) || isDigit(src[j]))) j += 1;
      tokens.push({ kind: "word", value: src.slice(i, j), line });
      i = j;
      continue;
    }
    throw new ParseFailure(`无法识别的字符「${c}」`, line);
  }
  return tokens;
}

// ---------------- Parser ----------------

class Parser {
  private tokens: Token[];
  private pos = 0;
  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }
  private next(): Token | undefined {
    return this.tokens[this.pos++];
  }
  private skipSemis(): void {
    while (this.peek() && this.peek()!.kind === "semi") this.pos += 1;
  }

  parseProgram(stopAtBrace: boolean): CardNode[] {
    const out: CardNode[] = [];
    for (;;) {
      this.skipSemis();
      const tok = this.peek();
      if (!tok) {
        if (stopAtBrace) throw new ParseFailure("缺少右花括号「}」", this.tokens.at(-1)?.line ?? 1);
        return out;
      }
      if (tok.kind === "rbrace") {
        if (stopAtBrace) return out;
        throw new ParseFailure("多余的右花括号「}」", tok.line);
      }
      out.push(this.parseStatement());
    }
  }

  private expectNumber(what: string): number {
    this.skipSemis();
    const tok = this.next();
    if (!tok || tok.kind !== "number") {
      throw new ParseFailure(`${what} 后面需要一个数字`, tok?.line ?? this.peek()?.line ?? 1);
    }
    const v = Number(tok.value);
    if (Number.isNaN(v)) throw new ParseFailure(`${what} 的数字无效`, tok.line);
    return v;
  }

  private parseStatement(): CardNode {
    this.skipSemis();
    const tok = this.next();
    if (!tok || tok.kind !== "word") {
      throw new ParseFailure("这里需要一个指令", tok?.line ?? 1);
    }
    const kind = WORD_TO_KIND.get(tok.value.toLowerCase());
    if (!kind) {
      throw new ParseFailure(`未知指令「${tok.value}」`, tok.line);
    }
    const card: CardNode = { id: newId(), kind };

    switch (kind) {
      case "pendown":
      case "penup":
        return card;
      case "forward":
      case "back":
      case "left":
      case "right":
        card.amount = this.expectNumber(CARD_META[kind].label);
        return card;
      case "width":
        card.amount = this.expectNumber("粗细");
        return card;
      case "color": {
        this.skipSemis();
        const arg = this.next();
        if (!arg || (arg.kind !== "color" && arg.kind !== "word")) {
          throw new ParseFailure("颜色 后面需要一个颜色值", arg?.line ?? tok.line);
        }
        if (arg.kind === "color") {
          card.color = arg.value.toLowerCase();
        } else {
          const mapped = NAMED_COLORS[arg.value.toLowerCase()];
          if (!mapped) throw new ParseFailure(`未知颜色「${arg.value}」`, arg.line);
          card.color = mapped;
        }
        return card;
      }
      case "circle":
        card.amount = this.expectNumber("画圆");
        return card;
      case "star":
        card.amount = this.expectNumber("画星形");
        return card;
      case "rect":
        card.amount = this.expectNumber("画矩形");
        card.amount2 = this.expectNumber("画矩形");
        return card;
      case "polygon":
        card.amount = this.expectNumber("画多边形");
        card.amount2 = this.expectNumber("画多边形");
        return card;
      case "repeat": {
        card.times = this.expectNumber("重复");
        this.skipSemis();
        const brace = this.next();
        if (!brace || brace.kind !== "lbrace") {
          throw new ParseFailure("重复 后面需要用 { } 包住要重复的指令", brace?.line ?? tok.line);
        }
        card.children = this.parseProgram(true);
        this.skipSemis();
        const close = this.next();
        if (!close || close.kind !== "rbrace") {
          throw new ParseFailure("缺少右花括号「}」", close?.line ?? tok.line);
        }
        return card;
      }
    }
    return card;
  }
}

export type ParseResult =
  | { ok: true; cards: CardNode[] }
  | { ok: false; message: string; line: number };

/** Try to parse text into a card tree. Comments / unknown syntax fail (keep text). */
export function parseToCards(source: string): ParseResult {
  // Comments cannot be represented as cards — detect upfront and bail cleanly.
  if (hasComment(source)) {
    return { ok: false, message: "这段指令包含注释，暂时只能以文本编辑", line: 1 };
  }
  try {
    const tokens = tokenize(source);
    if (tokens.filter((t) => t.kind !== "semi").length === 0) {
      return { ok: true, cards: [] };
    }
    const parser = new Parser(tokens);
    const cards = parser.parseProgram(false);
    return { ok: true, cards };
  } catch (err) {
    if (err instanceof ParseFailure) {
      return { ok: false, message: err.message, line: err.line };
    }
    return { ok: false, message: "无法解析这段指令", line: 1 };
  }
}

function hasComment(src: string): boolean {
  let line = 1;
  let col = 0;
  let inLineComment = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\n") {
      line += 1;
      col = 0;
      inLineComment = false;
      continue;
    }
    col += 1;
    if (inLineComment) continue;
    if (c === "#") {
      let j = i + 1;
      while (j < src.length && /[0-9a-fA-F]/.test(src[j])) j += 1;
      const hexlen = j - i - 1;
      const followedByWord = j < src.length && /[A-Za-z0-9_一-鿿]/.test(src[j]);
      if ((hexlen === 3 || hexlen === 6) && !followedByWord) {
        i = j - 1;
        continue;
      }
      // it's a comment
      return true;
    }
    void line;
    void col;
  }
  return false;
}

// ---------------- Serializer ----------------

function indent(level: number): string {
  return "  ".repeat(level);
}

export function serializeCards(cards: CardNode[], level = 0): string {
  const lines: string[] = [];
  for (const card of cards) {
    lines.push(indent(level) + serializeOne(card, level));
  }
  return lines.join("\n");
}

function serializeOne(card: CardNode, level: number): string {
  const meta = CARD_META[card.kind];
  switch (card.kind) {
    case "pendown":
    case "penup":
      return meta.label;
    case "forward":
    case "back":
    case "left":
    case "right":
    case "width":
      return `${meta.label} ${fmtNum(card.amount ?? 0)}`;
    case "color":
      return `${meta.label} ${card.color ?? "#1a202c"}`;
    case "circle":
      return `画圆 ${fmtNum(card.amount ?? 0)}`;
    case "star":
      return `画星形 ${fmtNum(card.amount ?? 0)}`;
    case "rect":
      return `画矩形 ${fmtNum(card.amount ?? 0)} ${fmtNum(card.amount2 ?? 0)}`;
    case "polygon":
      return `画多边形 ${fmtNum(card.amount ?? 0)} ${fmtNum(card.amount2 ?? 0)}`;
    case "repeat": {
      const times = Math.max(1, Math.round(card.times ?? 1));
      const inner = serializeCards(card.children ?? [], level + 1);
      return `重复 ${times} {\n${inner}\n${indent(level)}}`;
    }
  }
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

// ---------------- Counting / validation / formatting ----------------

export function countCommands(cards: CardNode[]): number {
  let total = 0;
  for (const card of cards) {
    total += 1;
    if (card.kind === "repeat") total += countCommands(card.children ?? []);
  }
  return total;
}

export function cardSummary(card: CardNode): string {
  return serializeOne(card, 0).replace(/\n[\s\S]*/, " … }");
}

export interface TextValidation {
  empty: boolean;
  balanced: boolean;
  message?: string;
  line?: number;
}

/** Local-only sanity check (server remains authoritative). */
export function validateTextLocal(source: string): TextValidation {
  // strip comments for statement emptiness check (crude but ok)
  const stripped = source
    .split("\n")
    .map((l) => l.replace(/(^|[^#0-9a-fA-F])#.*$/, "$1"))
    .join("\n");
  const meaningful = stripped.replace(/[;{}\s]/g, "");
  const empty = meaningful.length === 0;

  let depth = 0;
  let line = 1;
  for (const c of source) {
    if (c === "\n") line += 1;
    else if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth < 0) {
        return { empty, balanced: false, message: "多余的右花括号「}」", line };
      }
    }
  }
  if (depth > 0) {
    return { empty, balanced: false, message: "缺少右花括号「}」", line };
  }
  return { empty, balanced: true };
}

export function cloneCards(cards: CardNode[]): CardNode[] {
  return cards.map((c) => ({
    ...c,
    id: newId(),
    children: c.children ? cloneCards(c.children) : undefined,
  }));
}

/** Deep-walk helper: find a card and its parent list. */
export function findCard(
  cards: CardNode[],
  id: string,
): { list: CardNode[]; index: number; card: CardNode } | null {
  for (let i = 0; i < cards.length; i++) {
    if (cards[i].id === id) return { list: cards, index: i, card: cards[i] };
    if (cards[i].children) {
      const found = findCard(cards[i].children!, id);
      if (found) return found;
    }
  }
  return null;
}

export function cardsToSource(cards: CardNode[]): string {
  return serializeCards(cards);
}

export function sourceToCards(source: string): ParseResult {
  return parseToCards(source);
}
