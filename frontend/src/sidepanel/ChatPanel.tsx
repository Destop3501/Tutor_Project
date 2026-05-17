import { useEffect, useRef, useState, type FormEvent } from "react";
import { postChat } from "../shared/api";
import { sendPageHighlight } from "../shared/pageHighlight";
import { speakChatReply } from "./deckPlayback";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

type ChatPanelProps = {
  sessionId: string | null;
  articleTabId?: number;
  lessonActive?: boolean;
  onPauseLesson?: () => void;
  onChatHighlight: () => void;
  onClearChatHighlight: () => void;
};

function IconSend() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" />
    </svg>
  );
}

function IconReset() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08a5.99 5.99 0 0 1-5.65 4c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"
      />
    </svg>
  );
}

function IconCollapse() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d="M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z" />
    </svg>
  );
}

export default function ChatPanel({
  sessionId,
  articleTabId,
  lessonActive = false,
  onPauseLesson,
  onChatHighlight,
  onClearChatHighlight,
}: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const messagesEndRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (expanded && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, expanded, sending]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || !sessionId || sending) {
      return;
    }

    setExpanded(true);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setError(null);
    if (lessonActive) {
      onPauseLesson?.();
    }
    setSending(true);

    try {
      const { reply, highlight_anchor_ids } = await postChat({
        session_id: sessionId,
        text,
      });

      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", text: reply },
      ]);

      onChatHighlight();
      if (highlight_anchor_ids.length > 0) {
        await sendPageHighlight(highlight_anchor_ids, articleTabId);
      }

      speakChatReply(reply);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
    } finally {
      setSending(false);
    }
  }

  function handleClear() {
    setMessages([]);
    setError(null);
    onClearChatHighlight();
  }

  const canSend = Boolean(sessionId) && !sending;
  const showThread = expanded && (messages.length > 0 || sending);

  return (
    <div
      className={[
        "panel-chat",
        expanded ? "panel-chat--expanded" : "panel-chat--collapsed",
      ].join(" ")}
    >
      {showThread && (
        <div className="panel-chat-thread">
          <div className="panel-chat-thread-head">
            <span className="panel-chat-thread-title">Chat</span>
            <button
              type="button"
              className="panel-chat-collapse-btn"
              onClick={() => setExpanded(false)}
              aria-label="Collapse chat"
              title="Collapse chat"
            >
              <IconCollapse />
            </button>
          </div>
          <ul className="panel-chat-messages" aria-live="polite">
            {messages.map((msg) => (
              <li
                key={msg.id}
                className={[
                  "panel-chat-message",
                  msg.role === "user"
                    ? "panel-chat-message--user"
                    : "panel-chat-message--assistant",
                ].join(" ")}
              >
                <span className="panel-chat-role">
                  {msg.role === "user" ? "You" : "Tutor"}
                </span>
                <p>{msg.text}</p>
              </li>
            ))}
            {sending && (
              <li className="panel-chat-message panel-chat-message--assistant panel-chat-message--pending">
                <span className="panel-chat-role">Tutor</span>
                <p>Thinking…</p>
              </li>
            )}
            <li ref={messagesEndRef} className="panel-chat-messages-end" aria-hidden />
          </ul>
        </div>
      )}

      <form className="panel-chat-form" onSubmit={(e) => void handleSubmit(e)}>
        <div className="panel-chat-composer">
          <textarea
            className="panel-chat-input"
            rows={2}
            placeholder={
              sessionId
                ? expanded
                  ? "Ask anything about this page…"
                  : "Tap to open chat…"
                : "Waiting for session…"
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!canSend}
            onFocus={() => setExpanded(true)}
            onClick={() => setExpanded(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
          />
          <div className="panel-chat-composer-toolbar">
            <button
              type="button"
              className="panel-icon-btn"
              onClick={handleClear}
              disabled={sending || messages.length === 0}
              aria-label="Clear chat"
              title="Clear chat"
            >
              <IconReset />
            </button>
            <button
              type="submit"
              className="panel-icon-btn panel-icon-btn--primary"
              disabled={!canSend || !input.trim()}
              aria-label={sending ? "Sending" : "Send message"}
              title={sending ? "Sending…" : "Send"}
            >
              <IconSend />
            </button>
          </div>
        </div>
      </form>

      {error && (
        <p className="panel-status panel-status--err panel-status--pre">
          {error}
        </p>
      )}
    </div>
  );
}
