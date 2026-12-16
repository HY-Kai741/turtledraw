import { useEffect } from "react";

const BASE = "龟画 TurtleDraw";

/** Sets document.title as "页面 · 龟画 TurtleDraw". */
export function useDocumentTitle(title?: string): void {
  useEffect(() => {
    document.title = title ? `${title} · ${BASE}` : BASE;
  }, [title]);
}
