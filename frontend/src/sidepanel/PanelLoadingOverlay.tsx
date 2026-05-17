type PanelLoadingOverlayProps = {
  message: string;
  /** `panel` covers the full side panel; `avatar` covers the video tile only. */
  variant?: "panel" | "avatar";
};

export default function PanelLoadingOverlay({
  message,
  variant = "panel",
}: PanelLoadingOverlayProps) {
  return (
    <div
      className={[
        "panel-loading-overlay",
        variant === "avatar" ? "panel-loading-overlay--avatar" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="panel-loading-overlay__backdrop" aria-hidden />
      <div className="panel-loading-overlay__content">
        <div className="panel-loading-spinner" aria-hidden />
        <p className="panel-loading-overlay__text">{message}</p>
      </div>
    </div>
  );
}
