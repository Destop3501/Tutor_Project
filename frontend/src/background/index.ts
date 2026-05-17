/** MV3 service worker — message hub (Step 2). */

import {
  isTutorMessage,
  type HubPingMessage,
  type HubPongMessage,
  type TutorMessage,
} from "../shared/messages";

console.info("[tutor] service worker started");

// Register before any other setup so the panel always has a message receiver.
chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
  if (!isTutorMessage(raw)) {
    console.warn("[tutor] unknown message", raw);
    return false;
  }

  void handleMessage(raw, sender).then((reply) => {
    if (reply) {
      sendResponse(reply);
    }
  });

  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  console.info("[tutor] extension installed");
});

try {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
} catch (err) {
  console.warn("[tutor] sidePanel.setPanelBehavior failed", err);
}

/** Tab we last scraped / extracted — highlights must target this, not “active”. */
let articleTabId: number | undefined;

function isHttpTabUrl(url: string | undefined): boolean {
  return (
    url?.startsWith("http://") === true || url?.startsWith("https://") === true
  );
}

function rememberArticleTab(tabId: number): void {
  articleTabId = tabId;
}

async function tabIsReachableHttp(tabId: number): Promise<boolean> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return isHttpTabUrl(tab.url);
  } catch {
    return false;
  }
}

/** Prefer stored article tab; else any http tab in the focused window. */
async function resolveArticleTabId(
  explicitTabId?: number,
): Promise<number | undefined> {
  if (explicitTabId !== undefined && (await tabIsReachableHttp(explicitTabId))) {
    return explicitTabId;
  }
  if (articleTabId !== undefined && (await tabIsReachableHttp(articleTabId))) {
    return articleTabId;
  }
  return resolveArticleTabIdFromWindow();
}

/** Best http(s) tab when the side panel (not the page) has focus. */
async function resolveArticleTabIdFromWindow(): Promise<number | undefined> {
  const windowTabs = await chrome.tabs.query({ currentWindow: true });
  const httpTabs = windowTabs.filter(
    (t): t is chrome.tabs.Tab & { id: number } =>
      t.id !== undefined && isHttpTabUrl(t.url),
  );
  if (httpTabs.length === 0) {
    const fallback = await chrome.tabs.query({ lastFocusedWindow: true });
    const fromFallback = fallback.find((t) => isHttpTabUrl(t.url));
    return fromFallback?.id;
  }

  const activeHttp = httpTabs.find((t) => t.active);
  if (activeHttp?.id !== undefined) {
    return activeHttp.id;
  }

  httpTabs.sort(
    (a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0),
  );
  return httpTabs[0]?.id;
}

const RELOAD_TIMEOUT_MS = 60_000;
const POST_LOAD_SETTLE_MS = 600;
const CONTENT_SCRIPT_RETRY_MS = 250;
const CONTENT_SCRIPT_MAX_ATTEMPTS = 24;

function waitForTabLoadComplete(tabId: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onUpdated = (
      updatedId: number,
      info: { status?: string },
    ) => {
      if (updatedId === tabId && info.status === "complete") {
        clearTimeout(timeoutId);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };

    const timeoutId = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Page reload timed out"));
    }, RELOAD_TIMEOUT_MS);

    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function waitForContentScript(tabId: number): Promise<boolean> {
  for (let attempt = 0; attempt < CONTENT_SCRIPT_MAX_ATTEMPTS; attempt++) {
    const pong = await pingContentScript(tabId);
    if (pong) {
      return true;
    }
    await new Promise((r) =>
      setTimeout(r, CONTENT_SCRIPT_RETRY_MS * (attempt + 1)),
    );
  }
  return false;
}

async function reloadTabAndExtract(tabId: number): Promise<void> {
  rememberArticleTab(tabId);
  console.info("[tutor] page:reloadAndExtract → reload tab", tabId);
  const loadDone = waitForTabLoadComplete(tabId);
  await chrome.tabs.reload(tabId);
  await loadDone;
  await new Promise((r) => setTimeout(r, POST_LOAD_SETTLE_MS));

  const ready = await waitForContentScript(tabId);
  if (!ready) {
    throw new Error("Content script not ready after page reload");
  }

  console.info("[tutor] page:reloadAndExtract → extract tab", tabId);
  await requestPageExtract(tabId);
}

async function pingContentScript(
  tabId: number,
): Promise<HubPongMessage | undefined> {
  const ping: HubPingMessage = {
    type: "hub:ping",
    payload: { source: "background" },
  };
  try {
    const response = await chrome.tabs.sendMessage(tabId, ping);
    return isTutorMessage(response) && response.type === "hub:pong"
      ? response
      : undefined;
  } catch (err) {
    console.warn("[tutor] tabs.sendMessage failed", err);
    return undefined;
  }
}

async function requestContentPing(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "hub:request-content-ping" });
  } catch (err) {
    console.warn("[tutor] request content ping failed", err);
  }
}

async function requestPageExtract(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "page:requestExtract" });
  } catch (err) {
    console.warn("[tutor] page:requestExtract failed", err);
    throw err;
  }
}

async function sendToContentTab(
  tabId: number,
  message: Extract<TutorMessage, { type: "page:highlight" | "page:clearHighlights" }>,
): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    console.warn("[tutor] send to content tab failed", message.type, err);
  }
}

async function forwardToPanel(message: TutorMessage): Promise<void> {
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // Panel closed — expected.
  }
}

async function handleMessage(
  message: TutorMessage,
  sender: chrome.runtime.MessageSender,
): Promise<TutorMessage | undefined> {
  switch (message.type) {
    case "hub:ping": {
      if (sender.tab) {
        console.info("[tutor] ping from content tab", sender.tab.id);
        return {
          type: "hub:pong",
          payload: { from: "background", tabId: sender.tab.id },
        };
      }

      console.info("[tutor] ping from panel");
      const tabId = await resolveArticleTabId();
      if (tabId !== undefined) {
        const contentPong = await pingContentScript(tabId);
        if (contentPong) {
          console.info("[tutor] content script pong", contentPong.payload);
        }
      }

      return {
        type: "hub:pong",
        payload: { from: "background", tabId },
      };
    }

    case "hub:request-content-status": {
      const tabId = await resolveArticleTabId();
      if (tabId !== undefined) {
        await requestContentPing(tabId);
      }
      return {
        type: "hub:pong",
        payload: { from: "background", tabId },
      };
    }

    case "hub:content-ping": {
      console.info("[tutor] content-ping", message.payload?.url);
      await forwardToPanel(message);
      return {
        type: "hub:pong",
        payload: { from: "background" },
      };
    }

    case "page:requestExtract": {
      if (sender.tab) {
        console.warn("[tutor] page:requestExtract from content tab, ignored");
        return undefined;
      }
      const tabId = await resolveArticleTabId();
      if (tabId === undefined) {
        console.warn("[tutor] page:requestExtract — no http(s) article tab");
        return {
          type: "hub:pong",
          payload: { from: "background" },
        };
      }
      rememberArticleTab(tabId);
      console.info("[tutor] page:requestExtract → tab", tabId);
      await requestPageExtract(tabId);
      return {
        type: "hub:pong",
        payload: { from: "background", tabId },
      };
    }

    case "page:reloadAndExtract": {
      if (sender.tab) {
        return undefined;
      }
      const tabId = await resolveArticleTabIdFromWindow();
      if (tabId === undefined) {
        console.warn("[tutor] page:reloadAndExtract — no http(s) article tab");
        return {
          type: "hub:pong",
          payload: { from: "background" },
        };
      }
      try {
        await reloadTabAndExtract(tabId);
        return {
          type: "hub:pong",
          payload: { from: "background", tabId },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error("[tutor] page:reloadAndExtract failed", message);
        return {
          type: "hub:pong",
          payload: { from: "background", tabId, error: message },
        };
      }
    }

    case "page:extracted": {
      if (sender.tab?.id !== undefined) {
        rememberArticleTab(sender.tab.id);
      }
      console.info(
        "[tutor] page:extracted",
        message.payload.title,
        message.payload.blocks.length,
        "blocks",
        sender.tab?.id !== undefined ? `tab ${sender.tab.id}` : "",
      );
      await forwardToPanel(message);
      return {
        type: "hub:pong",
        payload: { from: "background" },
      };
    }

    case "page:highlight": {
      if (sender.tab) {
        return undefined;
      }
      const tabId = await resolveArticleTabId(message.payload.tab_id);
      if (tabId !== undefined) {
        console.info(
          "[tutor] page:highlight → tab",
          tabId,
          message.payload.anchor_ids,
        );
        await sendToContentTab(tabId, message);
      } else {
        console.warn(
          "[tutor] page:highlight — no article tab",
          message.payload.anchor_ids,
        );
      }
      return {
        type: "hub:pong",
        payload: { from: "background", tabId },
      };
    }

    case "page:clearHighlights": {
      if (sender.tab) {
        return undefined;
      }
      const tabId = await resolveArticleTabId();
      if (tabId !== undefined) {
        console.info("[tutor] page:clearHighlights → tab", tabId);
        await sendToContentTab(tabId, message);
      }
      return {
        type: "hub:pong",
        payload: { from: "background", tabId },
      };
    }

    default:
      console.warn("[tutor] unhandled message type", message.type);
      return undefined;
  }
}
