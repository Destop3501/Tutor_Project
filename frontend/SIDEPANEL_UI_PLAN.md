# Side panel UI & flow — target design and step-by-step plan

This document describes **where the product should end up** and **how to get there** in small, testable steps. It replaces the current “playbook demo” layout (Scrape → Session → Modes → Avatar picker first) with a **lesson-first** side panel.

---

## 1. Target experience (final)

### 1.1 Open panel → ready to learn (no manual setup)

| Today | Target |
|-------|--------|
| User clicks Scrape, Start session, picks tutor photo, picks mode | Panel opens on an article tab → **auto-scrape** → **auto-session** → **avatar connects** with default tutor |
| Avatar silent until mode + segment | Avatar **greets** or offers help (“Ask me anything about this page, or pick a mode below”) |
| Chat only after session | **Chat always available** once session exists |

**Rules**

- If the active tab is not a readable article: show a short message (“Open an article page, then open Tutor”) — no crash.
- Loading states: one slim status line under the header (“Reading page…”, “Starting tutor…”, “Connecting avatar…”).
- Errors: toast or inline banner with **Retry** (scrape / session / avatar).

### 1.2 Layout (top → bottom)

```
┌─────────────────────────────┐
│ Tutor · page title (1 line) │  ← compact header + optional summary
├─────────────────────────────┤
│                             │
│      AVATAR VIDEO           │  ← full width, fixed aspect ratio
│                             │
├─────────────────────────────┤
│  SLIDE CARD (white / black) │  ← current segment only; directly under avatar
│  ◀  ▶/⏸  progress 1/8       │  ← video-style transport
├─────────────────────────────┤
│     (flex / scroll gap)     │
├─────────────────────────────┤
│ Teach | Summarise | Quiz | …│  ← mode bar, pinned above chat
├─────────────────────────────┤
│ Chat messages (scroll)      │
│ [ Ask anything…      Send ] │  ← pinned bottom
└─────────────────────────────┘
```

- **Slides**: white background, black text, clear title + bullets (readable like a presentation slide).
- **Modes**: bottom bar, not above avatar.
- **Chat**: always at the bottom; input never scrolls away.
- **Debug** (scrape/session id/ping): collapsed `<details>` or dev-only flag.

### 1.3 Modes vs free chat

| Action | Behaviour |
|--------|-----------|
| **Ask in chat** (no mode active) | `POST /chat` → reply + highlights; avatar speaks; **does not** build a deck |
| **Tap a mode** | `POST /mode` → deck loads → avatar walks segments; slides advance on speech end |
| **Chat while in a mode** | **Pauses the lesson** (held): auto-advance off, current slide frozen; avatar answers chat |
| **Play / Resume** | Returns to **speaking** state; re-sends current segment `say` if needed; auto-advance on |

Think of the lesson as a **paused video**: chat = pause + Q&A; play = resume narration.

### 1.4 Tutor (avatar) selection

| Today | Target |
|-------|--------|
| Grid of photos before video | **Default tutor** connects automatically |
| Change tutor only before connect | **Settings / ⋮ menu** → “Change tutor” → picker overlay; reconnect LiveKit |

Default tutor = first catalog entry or `default_id` from `GET /api/avatars`. Persist choice in `localStorage` for next visit.

### 1.5 Connection loss

- Banner on avatar: “Reconnecting…” / “Connection lost” + **Reconnect** (already started).
- After reconnect: re-send current `say` or queued speech; play/pause state preserved.

---

## 2. State machine (lesson + chat)

```mermaid
stateDiagram-v2
  [*] --> Booting: panel open
  Booting --> Ready: scrape + session OK
  Ready --> AvatarLive: create-call OK
  AvatarLive --> FreeChat: user sends chat
  FreeChat --> AvatarLive: answer done
  AvatarLive --> ModePlaying: user picks mode
  ModePlaying --> ModeHeld: chat OR pause OR prev/next
  ModeHeld --> ModePlaying: play/resume
  ModePlaying --> ModeHeld: segment ends optional
```

**`playbackState`**

- `speaking` — auto-advance enabled; segment `say` drives avatar.
- `held` — auto-advance off; slide index fixed; chat or manual pause.

**New (optional later)**

- `lessonActive: boolean` — true when a mode deck is loaded.
- `interruptReason: 'chat' | 'manual' | null`.

---

## 3. Implementation phases

### Phase A — Layout & visual design (do first)

**Goal:** Match section 1.2 and white slides without changing backend flow much.

| Step | Task | Files |
|------|------|--------|
| A1 | `panel-shell` flex column; `panel-stage` (avatar + slide); `panel-bottom-dock` sticky | `App.tsx`, `index.css` |
| A2 | Move `DeckPlayer` directly under `AvatarPanel` in JSX | `App.tsx` |
| A3 | Move mode buttons + `ChatPanel` into bottom dock | `App.tsx` |
| A4 | Slide card: `.panel-slide-card` white bg, `#111` text | `index.css`, `DeckPlayer.tsx` |
| A5 | Replace Resume with **play/pause** icon button | `DeckPlayer.tsx`, `App.tsx` |
| A6 | Compact header; move Scrape/Session into Debug details | `App.tsx` |
| A7 | Hide block preview / session_id from main view | `App.tsx` |

**Verify:** Reload extension → layout order correct; slide readable on white; dock pinned at bottom.

---

### Phase B — Auto boot (open panel → session → avatar)

| Step | Task | Files |
|------|------|--------|
| B1 | On mount: if http tab, `page:requestExtract` automatically | `App.tsx` |
| B2 | On `page:extracted` with blocks: auto `POST /session` | `App.tsx` |
| B3 | Status line component: `idle \| scraping \| session \| ready \| error` | `PanelStatus.tsx` |
| B4 | Default avatar: skip photo grid; `confirmedAvatarId = default` from catalog | `AvatarPanel.tsx` |
| B5 | When `sessionId` + default avatar: auto `create-call` with minimal deck or greeting-only deck | `AvatarPanel.tsx`, maybe `backend` |
| B6 | Optional: backend `POST /session` returns short `greeting` for avatar first line | `agent.py`, `main.py` |

**Verify:** Open panel on Wikipedia → within ~30s avatar visible; chat enabled; no Scrape button required.

---

### Phase C — Chat pauses lesson; play resumes

| Step | Task | Files |
|------|------|--------|
| C1 | On chat send while `deck` active: `setPlaybackState('held')`, `pauseAvatar()` | `App.tsx`, `ChatPanel.tsx` |
| C2 | `chatHighlightLockRef` already set — keep deck highlights off during chat | `App.tsx` |
| C3 | Play button: `held` → `speaking` + `speakSegment(current)` | `App.tsx` |
| C4 | Pause button: `speaking` → `held` (no segment change) | `App.tsx` |
| C5 | Auto-advance only when `speaking` (already true) — retest after chat | `AvatarPanel.tsx` |
| C6 | Optional: `SAY: PAUSE` to BP if supported | `avatar.py`, docs |

**Verify:** Start Teach → mid-lesson ask chat → avatar answers, slide frozen → play → lesson continues.

---

### Phase D — Tutor picker in settings (not gate)

| Step | Task | Files |
|------|------|--------|
| D1 | Remove upfront picker grid from main flow | `AvatarPanel.tsx` |
| D2 | Header ⋮ menu → “Change tutor” opens modal / drawer with `AvatarPhotoCard` grid | `TutorSettingsMenu.tsx` |
| D3 | On select: reconnect LiveKit (`handleReconnectSession` + new avatar id) | `AvatarPanel.tsx` |
| D4 | Show current tutor name as small label under avatar | `AvatarPanel.tsx` |

**Verify:** Lesson visible immediately; change tutor mid-session without losing `sessionId`.

---

### Phase E — Polish

| Step | Task |
|------|------|
| E1 | Toasts for mode loading / errors |
| E2 | Disable mode buttons while `loadingMode` |
| E3 | Page title in header from `extracted.title` |
| E4 | Remove “Step N” subtitle |
| E5 | Optional: light theme for whole panel vs dark chrome + white slide only |
| E6 | Update `BUILD_PLAYBOOK.md` status when phases done |

---

## 4. Component map (target)

| Component | Responsibility |
|-----------|----------------|
| `App.tsx` | Boot orchestration, session, mode, playback state, layout shell |
| `PanelStatus.tsx` | Single line loading/error |
| `AvatarPanel.tsx` | LiveKit, reconnect, settings entry |
| `DeckPlayer.tsx` | White slide + transport (prev / play-pause / next) |
| `ChatPanel.tsx` | Messages + input; triggers pause when lesson active |
| `TutorSettingsMenu.tsx` | Change tutor (Phase D) |

---

## 5. Open decisions (discuss)

1. **Greeting before mode** — Should the avatar always speak `header_summary` on connect, or only after user picks a mode?
   - *Recommendation:* Short spoken greeting + show summary as one line under header; modes optional.

2. **Chat without mode** — Always allowed after session?
   - *Recommendation:* Yes; highlights + RAG only; no deck until mode tapped.

3. **Multiple modes in one session** — Switching mode replaces deck or stacks?
   - *Recommendation:* Replace deck + reset segment index; backend already caches per mode.

4. **Prev/Next during chat hold** — Allowed or locked until play?
   - *Recommendation:* Allowed while held; re-sends `say` on play only for current index.

5. **Panel theme** — All light vs dark chrome + white slide?
   - *Recommendation:* Keep dark chrome (less glare next to article); white slide only (your request).

---

## 6. Current progress

| Phase | Status |
|-------|--------|
| A Layout + white slide + play/pause | **Done** (shell layout, bottom dock, white slide, ⏯ transport) |
| B Auto boot | **Done** |
| C Chat pauses lesson | **Partial** — chat send pauses lesson (`held`); play resumes |
| D Tutor settings menu | Not started |
| E Polish | Not started |

---

## 7. How to test each phase

**Phase A:** Visual only — no backend change.

**Phase B:** Wikipedia → open side panel → no clicks → session id exists in debug → avatar connects.

**Phase C:** Teach mode → send chat → slide frozen → Play → narration continues.

**Phase D:** Mid-session Change tutor → new face, same lesson.

---

## 8. Related docs

- [`BUILD_PLAYBOOK.md`](BUILD_PLAYBOOK.md) — original step-by-step backend/extension features
- [`README.md`](../README.md) — API contract
- This file — **product UI/UX** and panel layout
