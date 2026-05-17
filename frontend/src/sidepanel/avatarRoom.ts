/** LiveKit room helpers for Beyond Presence SAY: messages. */

import { ConnectionState, type Room } from "livekit-client";

export type RoomConnectionStatus = "connected" | "reconnecting" | "disconnected";

export function roomConnectionStatus(room: Room): RoomConnectionStatus {
  switch (room.state) {
    case ConnectionState.Connected:
      return "connected";
    case ConnectionState.Reconnecting:
      return "reconnecting";
    default:
      return "disconnected";
  }
}

export function sendSayMessage(room: Room, text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) {
    return Promise.resolve();
  }
  if (room.state !== ConnectionState.Connected) {
    return Promise.reject(new Error("room not connected"));
  }
  return room.localParticipant
    .sendText(`SAY: ${trimmed}`, { topic: "lk.chat" })
    .then(() => undefined);
}

/** Mute or unmute remote agent audio in the LiveKit room. */
export function setAgentAudioEnabled(room: Room, enabled: boolean): void {
  for (const participant of room.remoteParticipants.values()) {
    for (const publication of participant.audioTrackPublications.values()) {
      publication.setEnabled(enabled);
    }
  }
}

/** Stop avatar speech: mute output and ask Bey to stop via SAY: PAUSE. */
export function pauseAgentSpeech(room: Room): void {
  setAgentAudioEnabled(room, false);
  if (room.state === ConnectionState.Connected) {
    void sendSayMessage(room, "PAUSE").catch((err: unknown) =>
      console.warn("[tutor] avatar PAUSE failed:", err),
    );
  }
}

export function resumeAgentSpeech(room: Room): void {
  setAgentAudioEnabled(room, true);
}
