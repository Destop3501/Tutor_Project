import type { Segment } from "../shared/apiTypes";

export type PlaybackState = "speaking" | "held";

export type AvatarBridge = {
  sendSay: (text: string) => void;
  isConnected: () => boolean;
  pauseSpeech?: () => void;
  resumeSpeech?: () => void;
  /** Called when LiveKit returns to Connected after drop/reconnect. */
  onConnectionRestored?: () => void;
};

let avatarBridge: AvatarBridge | null = null;
let pendingSayText: string | null = null;

export function registerAvatarBridge(bridge: AvatarBridge | null): void {
  avatarBridge = bridge;
}

export function flushPendingSpeech(): void {
  const text = pendingSayText?.trim();
  if (!text || !avatarBridge?.isConnected()) {
    return;
  }
  pendingSayText = null;
  avatarBridge.sendSay(text);
}

function speakPlainText(text: string, logLabel: string): void {
  const trimmed = text.trim();
  if (!trimmed) {
    return;
  }
  if (avatarBridge?.isConnected()) {
    pendingSayText = null;
    avatarBridge.resumeSpeech?.();
    avatarBridge.sendSay(trimmed);
    return;
  }
  pendingSayText = trimmed;
  console.info(`[tutor] ${logLabel} (queued until connected):`, trimmed);
}

export function speakSegment(segment: Segment): void {
  speakPlainText(segment.say, "say");
  if (!avatarBridge?.isConnected()) {
    console.info("[tutor] anchor_ids:", segment.anchor_ids);
  }
}

/** Step 11 — speak a chat reply through the avatar when connected. */
export function speakChatReply(reply: string): void {
  speakPlainText(reply, "chat");
}

export function pauseAvatar(): void {
  pendingSayText = null;
  avatarBridge?.pauseSpeech?.();
}
