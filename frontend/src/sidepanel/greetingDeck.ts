import type { Deck } from "../shared/apiTypes";

/** Minimal deck so Beyond Presence can connect before the user picks a mode. */
export function buildGreetingDeck(headerSummary?: string | null): Deck {
  const summaryBit = headerSummary?.trim()
    ? ` ${headerSummary.trim()}`
    : "";
  const say = `Hello! I've read this page.${summaryBit} Ask me anything in the chat, or choose a teaching mode below when you're ready for a full lesson.`;

  return {
    title: "Your tutor",
    segments: [
      {
        id: "s1",
        say,
        slide: {
          title: "Ready",
          bullets: [
            "Ask a question in the chat",
            "Or pick Teach, Summarise, Quiz, or Explain simply",
          ],
        },
        anchor_ids: ["b1"],
      },
    ],
  };
}
