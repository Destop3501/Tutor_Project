/** Step 9 — highlight anchor blocks on the live page. */

import { getBlockNodeMap } from "./extract";

const STYLE_ID = "tutor-highlight-styles";
const HIGHLIGHT_CLASS = "tutor-highlight-active";
const MAX_CONTIGUOUS_SPAN = 6;

function ensureHighlightStyles(): void {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    [data-tutor-id].${HIGHLIGHT_CLASS} {
      background-color: rgba(255, 235, 59, 0.72) !important;
      box-shadow: inset 0 0 0 2px rgba(255, 152, 0, 0.9);
      border-radius: 3px;
      transition: background-color 0.15s ease;
    }
    mark.tutor-highlight {
      background-color: rgba(255, 235, 59, 0.72);
      color: inherit;
      border-radius: 2px;
      padding: 0 1px;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
    }
  `;
  document.documentElement.appendChild(style);
}

export function clearHighlights(): void {
  for (const el of document.querySelectorAll(
    `[data-tutor-id].${HIGHLIGHT_CLASS}`,
  )) {
    el.classList.remove(HIGHLIGHT_CLASS);
  }
  for (const mark of document.querySelectorAll("mark.tutor-highlight")) {
    const parent = mark.parentElement;
    if (!parent) {
      mark.remove();
      continue;
    }
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    mark.remove();
  }
}

function parseBlockIndex(id: string): number | null {
  const m = /^b(\d+)$/.exec(id);
  if (!m) {
    return null;
  }
  return Number.parseInt(m[1], 10);
}

/** Fill single-block gaps so a segment reads as one highlighted passage. */
export function expandContiguousAnchors(anchorIds: string[]): string[] {
  const indices = anchorIds
    .map(parseBlockIndex)
    .filter((n): n is number => n !== null);
  if (indices.length < 2) {
    return anchorIds;
  }

  const min = Math.min(...indices);
  const max = Math.max(...indices);
  if (max - min + 1 > MAX_CONTIGUOUS_SPAN) {
    return anchorIds;
  }

  const expanded = new Set(anchorIds);
  for (let i = min; i <= max; i++) {
    expanded.add(`b${i}`);
  }
  return [...expanded].sort(
    (a, b) => (parseBlockIndex(a) ?? 0) - (parseBlockIndex(b) ?? 0),
  );
}

function resolveBlockNode(id: string): HTMLElement | null {
  const fromMap = getBlockNodeMap().get(id);
  if (fromMap?.isConnected) {
    return fromMap;
  }
  const el = document.querySelector(`[data-tutor-id="${CSS.escape(id)}"]`);
  return el instanceof HTMLElement ? el : null;
}

function highlightNode(node: HTMLElement): void {
  node.classList.add(HIGHLIGHT_CLASS);
}

export function applyHighlights(anchorIds: string[]): void {
  ensureHighlightStyles();
  clearHighlights();

  if (anchorIds.length === 0) {
    return;
  }

  const expanded = expandContiguousAnchors(anchorIds);
  let scrollTarget: HTMLElement | null = null;
  const matched: string[] = [];
  const missing: string[] = [];

  for (const id of expanded) {
    const node = resolveBlockNode(id);
    if (!node) {
      missing.push(id);
      continue;
    }
    highlightNode(node);
    matched.push(id);
    if (!scrollTarget) {
      scrollTarget = node;
    }
  }

  if (missing.length > 0) {
    console.warn("[tutor] highlight: no node for", missing);
  }

  console.info("[tutor] highlight applied", {
    requested: anchorIds,
    expanded,
    matched,
    missing,
  });

  scrollTarget?.scrollIntoView({ behavior: "smooth", block: "center" });
}
