/** Readability extraction + live DOM tagging (Step 4). */

import { Readability } from "@mozilla/readability";
import type { Block, PageExtractedPayload } from "../shared/messages";
import {
  MIN_DOM_MATCH_SCORE,
  normalizeText,
  similarityScore,
} from "./textMatch";

const BLOCK_SELECTOR =
  "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre";

/** Prefer nodes near the expected block index (Readability order ≈ DOM order). */
const INDEX_ALIGN_WINDOW = 12;
const INDEX_BONUS_MAX = 0.1;

const blockNodeMap = new Map<string, HTMLElement>();

export function getBlockNodeMap(): ReadonlyMap<string, HTMLElement> {
  return blockNodeMap;
}

function getLiveContentRoot(): Element {
  return (
    document.querySelector("#mw-content-text") ??
    document.querySelector("article") ??
    document.querySelector("main") ??
    document.body
  );
}

function clearTutorTags(root: Element): void {
  for (const el of root.querySelectorAll("[data-tutor-id]")) {
    el.removeAttribute("data-tutor-id");
  }
  blockNodeMap.clear();
}

function collectBlockTextsFromHtml(html: string): string[] {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const texts: string[] = [];
  for (const el of parsed.querySelectorAll(BLOCK_SELECTOR)) {
    const text = normalizeText(el.textContent ?? "");
    if (text.length > 0) {
      texts.push(text);
    }
  }
  return texts;
}

function isSkippableNode(node: HTMLElement): boolean {
  if (node.closest("nav, aside, footer, header, [role='navigation']")) {
    return true;
  }
  const text = normalizeText(node.textContent ?? "");
  return text.length < 8;
}

function collectLiveBlockNodes(root: Element): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  for (const el of root.querySelectorAll(BLOCK_SELECTOR)) {
    const node = el as HTMLElement;
    if (!isSkippableNode(node)) {
      nodes.push(node);
    }
  }
  return nodes;
}

function indexAlignmentBonus(
  blockIndex: number,
  liveIndex: number,
): number {
  const distance = Math.abs(blockIndex - liveIndex);
  if (distance > INDEX_ALIGN_WINDOW) {
    return 0;
  }
  return INDEX_BONUS_MAX * (1 - distance / INDEX_ALIGN_WINDOW);
}

function findBestLiveNode(
  block: Block,
  blockIndex: number,
  liveNodes: HTMLElement[],
  used: WeakSet<HTMLElement>,
): { node: HTMLElement; score: number } | undefined {
  let best: { node: HTMLElement; score: number } | undefined;

  for (let liveIndex = 0; liveIndex < liveNodes.length; liveIndex++) {
    const node = liveNodes[liveIndex];
    if (used.has(node)) {
      continue;
    }

    const nodeText = node.textContent ?? "";
    const textScore = similarityScore(block.text, nodeText);
    const total =
      textScore + indexAlignmentBonus(blockIndex, liveIndex);

    if (
      textScore >= MIN_DOM_MATCH_SCORE &&
      (!best || total > best.score)
    ) {
      best = { node, score: total };
    }
  }

  return best;
}

function tagLiveDom(
  root: Element,
  blocks: Block[],
): { matched: number; unmatched: number } {
  const liveNodes = collectLiveBlockNodes(root);
  const used = new WeakSet<HTMLElement>();
  let matched = 0;
  let unmatched = 0;

  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
    const block = blocks[blockIndex];
    const best = findBestLiveNode(block, blockIndex, liveNodes, used);

    if (best) {
      best.node.setAttribute("data-tutor-id", block.id);
      blockNodeMap.set(block.id, best.node);
      used.add(best.node);
      matched++;
    } else {
      unmatched++;
      console.warn("[tutor] no DOM match for block", block.id, {
        preview: block.text.slice(0, 80),
      });
    }
  }

  return { matched, unmatched };
}

export type ExtractResult =
  | { ok: true; payload: PageExtractedPayload; matched: number; unmatched: number }
  | { ok: false; error: string; payload: PageExtractedPayload };

export function extractPage(): ExtractResult {
  const url = location.href;
  const emptyPayload = (title: string): PageExtractedPayload => ({
    title,
    url,
    blocks: [],
  });

  const clone = document.cloneNode(true) as Document;
  const article = new Readability(clone).parse();

  if (!article?.content) {
    return {
      ok: false,
      error: "Readability could not extract article content on this page.",
      payload: emptyPayload(document.title),
    };
  }

  const title = article.title?.trim() || document.title;
  const blockTexts = collectBlockTextsFromHtml(article.content);

  if (blockTexts.length === 0) {
    return {
      ok: false,
      error: "No text blocks found after Readability parse.",
      payload: emptyPayload(title),
    };
  }

  const blocks: Block[] = blockTexts.map((text, index) => ({
    id: `b${index + 1}`,
    text,
  }));

  const root = getLiveContentRoot();
  clearTutorTags(root);
  const { matched, unmatched } = tagLiveDom(root, blocks);

  const matchRate =
    blocks.length > 0 ? Math.round((matched / blocks.length) * 100) : 0;

  console.info("[tutor] page extracted", {
    title,
    blocks: blocks.length,
    matched,
    unmatched,
    matchRate: `${matchRate}%`,
  });

  return {
    ok: true,
    payload: { title, url, blocks },
    matched,
    unmatched,
  };
}
