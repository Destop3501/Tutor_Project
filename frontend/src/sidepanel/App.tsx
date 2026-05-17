import { useCallback, useEffect, useRef, useState } from "react";
import { postMode, postSession } from "../shared/api";
import type { Deck, Mode } from "../shared/apiTypes";
import AvatarPanel from "./AvatarPanel";
import ChatPanel from "./ChatPanel";
import DeckPlayer from "./DeckPlayer";
import PanelLoadingOverlay from "./PanelLoadingOverlay";
import SlidePlaceholder from "./SlidePlaceholder";
import {
  pauseAvatar,
  speakSegment,
  type PlaybackState,
} from "./deckPlayback";
import type { PageExtractedPayload } from "../shared/messages";
import {
  onBackgroundMessage,
  sendToBackground,
  SERVICE_WORKER_HINT,
} from "../shared/messaging";
import {
  clearPageHighlights,
  sendPageHighlight,
} from "../shared/pageHighlight";

const MODE_BUTTONS: { mode: Mode; label: string }[] = [
  { mode: "teach", label: "Teach" },
  { mode: "summarise", label: "Summarise" },
  { mode: "quiz", label: "Quiz me" },
  { mode: "explain_simply", label: "Explain simply" },
];

function formatError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Receiving end does not exist/i.test(msg)) {
    return `${msg}\n\n${SERVICE_WORKER_HINT}`;
  }
  if (/Failed to fetch/i.test(msg)) {
    return `${msg}\n\nIs the backend running? cd backend && uv run uvicorn main:app --reload`;
  }
  return msg;
}

function truncate(text: string, max = 120): string {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max)}…`;
}

function clearSession(
  setSessionId: (v: string | null) => void,
  setHeaderSummary: (v: string | null) => void,
  setSessionError: (v: string | null) => void,
): void {
  setSessionId(null);
  setHeaderSummary(null);
  setSessionError(null);
}

function modeLabel(mode: Mode): string {
  return MODE_BUTTONS.find((b) => b.mode === mode)?.label ?? mode;
}

export default function App() {
  const [scraping, setScraping] = useState(false);
  const [scrapeError, setScrapeError] = useState<string | null>(null);
  const [extracted, setExtracted] = useState<PageExtractedPayload | null>(
    null,
  );
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [headerSummary, setHeaderSummary] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [startingSession, setStartingSession] = useState(false);
  const [activeMode, setActiveMode] = useState<Mode | null>(null);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [loadingMode, setLoadingMode] = useState<Mode | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [segmentIndex, setSegmentIndex] = useState(0);
  const [playbackState, setPlaybackState] =
    useState<PlaybackState>("speaking");
  const [connectingAvatar, setConnectingAvatar] = useState(false);
  const autoBootDoneRef = useRef(false);

  const deckRef = useRef(deck);
  const segmentIndexRef = useRef(segmentIndex);
  const articleTabIdRef = useRef<number | undefined>(undefined);
  const chatHighlightLockRef = useRef(false);
  deckRef.current = deck;
  segmentIndexRef.current = segmentIndex;

  const clearDeck = useCallback(() => {
    setDeck(null);
    setActiveMode(null);
    setModeError(null);
    setAvatarError(null);
    setLoadingMode(null);
    setSegmentIndex(0);
    setPlaybackState("speaking");
    chatHighlightLockRef.current = false;
    void clearPageHighlights();
  }, []);

  const applyDeckSegmentHighlights = useCallback(() => {
    const currentDeck = deckRef.current;
    if (!currentDeck?.segments.length) {
      void clearPageHighlights();
      return;
    }
    const idx = Math.min(
      Math.max(0, segmentIndexRef.current),
      currentDeck.segments.length - 1,
    );
    const anchorIds = currentDeck.segments[idx]?.anchor_ids ?? [];
    if (anchorIds.length > 0) {
      void sendPageHighlight(anchorIds, articleTabIdRef.current).catch(
        (err) => {
          console.warn("[tutor] page:highlight failed:", err);
        },
      );
    } else {
      void clearPageHighlights();
    }
  }, []);

  const startSessionFromPayload = useCallback(
    async (payload: PageExtractedPayload) => {
      if (payload.blocks.length === 0) {
        return;
      }
      setSessionError(null);
      clearDeck();
      setStartingSession(true);
      try {
        const res = await postSession({
          title: payload.title,
          url: payload.url,
          blocks: payload.blocks,
        });
        setSessionId(res.session_id);
        setHeaderSummary(res.header_summary);
      } catch (err) {
        setSessionId(null);
        setHeaderSummary(null);
        setSessionError(formatError(err));
      } finally {
        setStartingSession(false);
        setScraping(false);
      }
    },
    [clearDeck],
  );

  const runAutoScrape = useCallback(async () => {
    setScrapeError(null);
    setScraping(true);
    try {
      const response = await sendToBackground({
        type: "page:reloadAndExtract",
      });
      if (response?.type === "hub:pong") {
        if (response.payload.error) {
          setScrapeError(response.payload.error);
          setScraping(false);
          return;
        }
        if (response.payload.tabId !== undefined) {
          articleTabIdRef.current = response.payload.tabId;
        } else {
          setScrapeError(
            "Open an article tab (e.g. Wikipedia), then open this side panel again.",
          );
          setScraping(false);
        }
      }
    } catch (err) {
      setScrapeError(formatError(err));
      setScraping(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onBackgroundMessage((msg) => {
      if (msg.type === "page:extracted") {
        setExtracted(msg.payload);
        if (msg.payload.blocks.length === 0) {
          setScraping(false);
          clearSession(setSessionId, setHeaderSummary, setSessionError);
          clearDeck();
          setScrapeError(
            "Could not read this page. Try Wikipedia or another article.",
          );
          return;
        }
        setScrapeError(null);
        void startSessionFromPayload(msg.payload);
      }
    });
    return unsubscribe;
  }, [clearDeck, startSessionFromPayload]);

  useEffect(() => {
    if (autoBootDoneRef.current) {
      return;
    }
    autoBootDoneRef.current = true;
    void runAutoScrape();
  }, [runAutoScrape]);

  useEffect(() => {
    if (!scraping) {
      return;
    }
    const timeout = setTimeout(() => {
      setScrapeError(
        "Page took too long to load. Focus the article tab and reopen the panel.",
      );
      setScraping(false);
    }, 90_000);
    return () => clearTimeout(timeout);
  }, [scraping]);

  function clampedSegmentIndex(forDeck: Deck): number {
    const n = forDeck.segments.length;
    if (n === 0) {
      return 0;
    }
    return Math.min(Math.max(0, segmentIndex), n - 1);
  }

  useEffect(() => {
    if (chatHighlightLockRef.current) {
      return;
    }
    if (!deck?.segments.length) {
      void clearPageHighlights();
      return;
    }
    applyDeckSegmentHighlights();
  }, [deck, segmentIndex, applyDeckSegmentHighlights]);

  function handleDeckPrev() {
    if (!deck || deck.segments.length === 0) {
      return;
    }
    const idx = clampedSegmentIndex(deck);
    if (idx <= 0) {
      return;
    }
    if (playbackState === "speaking") {
      pauseAvatar();
    }
    chatHighlightLockRef.current = false;
    const nextIndex = idx - 1;
    setSegmentIndex(nextIndex);
    setPlaybackState("held");
  }

  function handleDeckNext() {
    if (!deck || deck.segments.length === 0) {
      return;
    }
    const idx = clampedSegmentIndex(deck);
    if (idx >= deck.segments.length - 1) {
      return;
    }
    if (playbackState === "speaking") {
      pauseAvatar();
    }
    chatHighlightLockRef.current = false;
    const nextIndex = idx + 1;
    setSegmentIndex(nextIndex);
    setPlaybackState("held");
  }

  function handleDeckPause() {
    if (!deck || playbackState !== "speaking") {
      return;
    }
    pauseAvatar();
    setPlaybackState("held");
  }

  function handleDeckResume() {
    if (!deck || playbackState !== "held") {
      return;
    }
    const idx = clampedSegmentIndex(deck);
    const segment = deck.segments[idx];
    if (!segment) {
      return;
    }
    chatHighlightLockRef.current = false;
    setPlaybackState("speaking");
    speakSegment(segment);
  }

  function handleTogglePlayPause() {
    if (playbackState === "speaking") {
      handleDeckPause();
    } else {
      handleDeckResume();
    }
  }

  function handlePauseLessonForChat() {
    if (deck && playbackState === "speaking") {
      pauseAvatar();
      setPlaybackState("held");
    }
  }

  const handleDeckAutoAdvance = useCallback(() => {
    const currentDeck = deckRef.current;
    if (!currentDeck?.segments.length) {
      return;
    }
    const n = currentDeck.segments.length;
    const idx = Math.min(Math.max(0, segmentIndexRef.current), n - 1);
    if (idx >= n - 1) {
      return;
    }
    const nextIndex = idx + 1;
    setSegmentIndex(nextIndex);
    setPlaybackState("speaking");
    console.info("[tutor] auto-advance → segment", nextIndex + 1, "/", n);
  }, []);

  async function handleMode(mode: Mode) {
    if (!sessionId) {
      return;
    }

    setModeError(null);
    setLoadingMode(mode);
    setDeck(null);
    setActiveMode(null);
    try {
      const result = await postMode({
        session_id: sessionId,
        mode,
        lang: "en",
      });
      const segments = result.segments ?? [];
      if (segments.length === 0) {
        setModeError("Mode returned an empty deck. Try again.");
        return;
      }
      setSegmentIndex(0);
      setPlaybackState("speaking");
      setActiveMode(mode);
      setDeck(result);
      chatHighlightLockRef.current = false;
      speakSegment(segments[0]);
    } catch (err) {
      setDeck(null);
      setActiveMode(null);
      setModeError(formatError(err));
    } finally {
      setLoadingMode(null);
    }
  }

  const deckSegmentCount = deck?.segments.length ?? 0;
  const safeSegmentIndex =
    deckSegmentCount === 0
      ? 0
      : Math.min(segmentIndex, deckSegmentCount - 1);

  const pageTitle = extracted?.title ?? "Tutor";

  const showBootOverlay = scraping || startingSession;
  const bootOverlayMessage = scraping
    ? "Analysing page…"
    : "Creating your session…";

  return (
    <main className="panel-shell">
      {showBootOverlay && (
        <PanelLoadingOverlay message={bootOverlayMessage} variant="panel" />
      )}
      <header className="panel-header">
        <div className="panel-header-brand">
          <img
            className="panel-brand-logo"
            src="/logo.svg"
            alt=""
            width={36}
            height={36}
          />
          <h1 className="panel-header-title">{pageTitle}</h1>
        </div>
        {headerSummary && (
          <p className="panel-header-summary">{truncate(headerSummary, 140)}</p>
        )}
        {scrapeError && (
          <p className="panel-status panel-status--err">{scrapeError}</p>
        )}
        {sessionError && (
          <p className="panel-status panel-status--err">{sessionError}</p>
        )}
        {modeError && (
          <p className="panel-status panel-status--err">{modeError}</p>
        )}
        {avatarError && !connectingAvatar && (
          <p className="panel-status panel-status--err">{avatarError}</p>
        )}
      </header>

      <div className="panel-main">
        <div className="panel-avatar-block">
          <AvatarPanel
            deck={deck}
            sessionReady={Boolean(sessionId)}
            headerSummary={headerSummary}
            segmentIndex={safeSegmentIndex}
            playbackState={playbackState}
            onAutoAdvance={handleDeckAutoAdvance}
            onError={setAvatarError}
            onConnectingChange={setConnectingAvatar}
          />
        </div>

        {(loadingMode !== null ||
          (deck && activeMode && deckSegmentCount > 0)) && (
          <div className="panel-stage">
            {deck && activeMode && deckSegmentCount > 0 ? (
              <DeckPlayer
                deck={deck}
                mode={activeMode}
                segmentIndex={safeSegmentIndex}
                playbackState={playbackState}
                onPrev={handleDeckPrev}
                onNext={handleDeckNext}
                onTogglePlayPause={handleTogglePlayPause}
              />
            ) : (
              <SlidePlaceholder
                hasSession={Boolean(sessionId)}
                hasDeck={false}
                loadingMode={loadingMode ? modeLabel(loadingMode) : null}
              />
            )}
          </div>
        )}
      </div>

      <footer className="panel-bottom-dock">
        <div className="panel-mode-bar panel-mode-bar--dock" aria-label="Teaching modes">
          {MODE_BUTTONS.map(({ mode, label }) => {
            const isLoading = loadingMode === mode;
            const isActive = activeMode === mode && deck !== null;
            return (
              <button
                key={mode}
                type="button"
                className={[
                  "panel-mode-btn",
                  isActive ? "panel-mode-btn--active" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                disabled={!sessionId || loadingMode !== null}
                onClick={() => void handleMode(mode)}
                title={modeLabel(mode)}
              >
                {isLoading ? "…" : label}
              </button>
            );
          })}
        </div>
        <ChatPanel
          sessionId={sessionId}
          articleTabId={articleTabIdRef.current}
          lessonActive={Boolean(deck && activeMode)}
          onPauseLesson={handlePauseLessonForChat}
          onChatHighlight={() => {
            chatHighlightLockRef.current = true;
          }}
          onClearChatHighlight={() => {
            chatHighlightLockRef.current = false;
            applyDeckSegmentHighlights();
          }}
        />
      </footer>
    </main>
  );
}
