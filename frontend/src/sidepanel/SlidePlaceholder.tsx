type SlidePlaceholderProps = {
  hasSession: boolean;
  hasDeck: boolean;
  loadingMode: string | null;
};

export default function SlidePlaceholder({
  hasSession,
  hasDeck,
  loadingMode,
}: SlidePlaceholderProps) {
  let body = "Hover + on the right to pick a teaching mode.";
  if (!hasSession) {
    body = "Your tutor is reading this page…";
  } else if (loadingMode) {
    body = `Building ${loadingMode} slides…`;
  } else if (hasDeck) {
    body = "Slides will appear here.";
  }

  return (
    <article className="panel-deck panel-deck--placeholder" aria-label="Slide area">
      <div className="panel-slide-card panel-slide-card--empty">
        <p className="panel-slide-placeholder-label">Slide</p>
        <p className="panel-slide-placeholder-text">{body}</p>
      </div>
    </article>
  );
}
