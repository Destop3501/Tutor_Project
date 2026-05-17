/** Shared fuzzy text matching for scrape ↔ DOM alignment and highlights. */

export function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function tokenize(text: string): Set<string> {
  const words =
    normalizeText(text)
      .toLowerCase()
      .match(/[\p{L}\p{N}']{3,}/gu) ?? [];
  return new Set(words);
}

/** Jaccard similarity on words, with a small boost for long shared prefixes. */
export function similarityScore(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) {
    return 0;
  }
  if (na === nb) {
    return 1;
  }

  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.size === 0 || tb.size === 0) {
    return 0;
  }

  let inter = 0;
  for (const w of ta) {
    if (tb.has(w)) {
      inter++;
    }
  }
  const union = ta.size + tb.size - inter;
  let score = inter / union;

  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  const prefixLen = Math.min(100, shorter.length);
  if (
    prefixLen >= 30 &&
    longer.includes(shorter.slice(0, prefixLen))
  ) {
    score = Math.min(1, score + 0.12);
  }

  return score;
}

export const MIN_DOM_MATCH_SCORE = 0.4;
