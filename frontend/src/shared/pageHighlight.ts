/** Panel → content script highlight commands (Step 9). */

import { sendToBackground } from "./messaging";

export async function sendPageHighlight(
  anchorIds: string[],
  tabId?: number,
): Promise<void> {
  await sendToBackground({
    type: "page:highlight",
    payload: { anchor_ids: anchorIds, tab_id: tabId },
  });
}

export async function clearPageHighlights(): Promise<void> {
  await sendToBackground({ type: "page:clearHighlights" });
}
