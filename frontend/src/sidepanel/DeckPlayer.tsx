import type { Deck, Mode } from "../shared/apiTypes";
import type { PlaybackState } from "./deckPlayback";

const MODE_LABELS: Record<Mode, string> = {
  teach: "Teach",
  summarise: "Summarise",
  quiz: "Quiz me",
  explain_simply: "Explain simply",
};

type DeckPlayerProps = {
  deck: Deck;
  mode: Mode | null;
  segmentIndex: number;
  playbackState: PlaybackState;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlayPause: () => void;
};

function IconPrev() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M15.41 16.59 10.83 12l4.58-4.59L14 6l-6 6 6 6 1.41-1.41z"
      />
    </svg>
  );
}

function IconNext() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z"
      />
    </svg>
  );
}

function IconPlay() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d="M8 5v14l11-7z" />
    </svg>
  );
}

function IconPause() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d="M6 5h4v14H6zm8 0h4v14h-4z" />
    </svg>
  );
}

export default function DeckPlayer({
  deck,
  mode,
  segmentIndex,
  playbackState,
  onPrev,
  onNext,
  onTogglePlayPause,
}: DeckPlayerProps) {
  const total = deck.segments.length;
  const safeIndex =
    total === 0 ? 0 : Math.min(Math.max(0, segmentIndex), total - 1);
  const segment = deck.segments[safeIndex];
  const modeLabel = mode ? MODE_LABELS[mode] : null;
  const atStart = safeIndex === 0;
  const atEnd = safeIndex >= total - 1;
  const isSpeaking = playbackState === "speaking";

  if (!segment) {
    return (
      <article className="panel-deck">
        <p className="panel-status panel-status--err">
          Deck has no slides to show.
        </p>
      </article>
    );
  }

  return (
    <article className="panel-deck panel-deck--player">
      <div className="panel-slide-card">
        <button
          type="button"
          className="panel-slide-nav panel-slide-nav--prev"
          disabled={atStart}
          onClick={onPrev}
          aria-label="Previous slide"
        >
          <IconPrev />
        </button>
        <button
          type="button"
          className="panel-slide-nav panel-slide-nav--next"
          disabled={atEnd}
          onClick={onNext}
          aria-label="Next slide"
        >
          <IconNext />
        </button>
        <button
          type="button"
          className="panel-slide-playpause"
          onClick={onTogglePlayPause}
          aria-label={isSpeaking ? "Pause lesson" : "Resume lesson"}
          title={isSpeaking ? "Pause" : "Play"}
        >
          {isSpeaking ? <IconPause /> : <IconPlay />}
        </button>
        <div className="panel-slide-body">
          {modeLabel && <p className="panel-slide-mode">{modeLabel}</p>}
          <h3 className="panel-slide-title">{segment.slide.title}</h3>
          <ul className="panel-slide-bullets">
            {segment.slide.bullets.map((bullet, i) => (
              <li key={`${segment.id}-b${i}`}>{bullet}</li>
            ))}
          </ul>
        </div>
        <span className="panel-slide-progress">
          {safeIndex + 1} / {total}
        </span>
      </div>
    </article>
  );
}
