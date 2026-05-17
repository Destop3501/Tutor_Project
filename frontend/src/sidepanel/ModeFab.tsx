import { useCallback, useRef, useState } from "react";
import type { Mode } from "../shared/apiTypes";

export type ModeOption = { mode: Mode; label: string };

type ModeFabProps = {
  modes: ModeOption[];
  sessionId: string | null;
  activeMode: Mode | null;
  hasDeck: boolean;
  loadingMode: Mode | null;
  onSelectMode: (mode: Mode) => void;
};

const MENU_CLOSE_DELAY_MS = 280;

function IconPlus() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
    </svg>
  );
}

export default function ModeFab({
  modes,
  sessionId,
  activeMode,
  hasDeck,
  loadingMode,
  onSelectMode,
}: ModeFabProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openMenu = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setMenuOpen(true);
  }, []);

  const scheduleCloseMenu = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = setTimeout(() => {
      setMenuOpen(false);
      closeTimerRef.current = null;
    }, MENU_CLOSE_DELAY_MS);
  }, []);

  const selectedLabel =
    activeMode && hasDeck
      ? (modes.find((m) => m.mode === activeMode)?.label ?? null)
      : null;

  const triggerContent = loadingMode ? "…" : selectedLabel ?? <IconPlus />;

  return (
    <div
      className={["panel-mode-fab", menuOpen ? "panel-mode-fab--open" : ""]
        .filter(Boolean)
        .join(" ")}
      onMouseEnter={openMenu}
      onMouseLeave={scheduleCloseMenu}
      onFocus={openMenu}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          scheduleCloseMenu();
        }
      }}
    >
      <div
        className="panel-mode-fab-menu"
        role="menu"
        aria-label="Teaching modes"
        aria-hidden={!menuOpen}
      >
        {modes.map(({ mode, label }) => {
          const isLoading = loadingMode === mode;
          const isActive = activeMode === mode && hasDeck;
          return (
            <button
              key={mode}
              type="button"
              role="menuitem"
              className={[
                "panel-mode-fab-item",
                isActive ? "panel-mode-fab-item--active" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={!sessionId || loadingMode !== null}
              onClick={() => {
                onSelectMode(mode);
                setMenuOpen(false);
              }}
            >
              {isLoading ? "…" : label}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className={[
          "panel-mode-fab-trigger",
          selectedLabel ? "panel-mode-fab-trigger--label" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        disabled={!sessionId || loadingMode !== null}
        aria-label={
          selectedLabel ? `Mode: ${selectedLabel}` : "Choose teaching mode"
        }
        title={selectedLabel ?? "Teaching modes"}
        aria-expanded={menuOpen}
      >
        {triggerContent}
      </button>
    </div>
  );
}
