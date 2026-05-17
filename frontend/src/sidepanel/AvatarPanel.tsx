"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  VideoTrack,
  useRoomContext,
  useTracks,
  useVoiceAssistant,
} from "@livekit/components-react";
import { ConnectionState, RoomEvent, Track, type Room } from "livekit-client";
import "@livekit/components-styles";
import { createCall, getAvatars, type CreateCallResponse } from "../shared/api";
import type { AvatarListItem, Deck } from "../shared/apiTypes";
import { ensureCryptoRandomUUID } from "../lib/ensureCryptoRandomUUID";
import {
  flushPendingSpeech,
  registerAvatarBridge,
  type PlaybackState,
} from "./deckPlayback";
import {
  pauseAgentSpeech,
  resumeAgentSpeech,
  roomConnectionStatus,
  sendSayMessage,
  type RoomConnectionStatus,
} from "./avatarRoom";
import AvatarPhotoCard from "./AvatarPhotoCard";
import { IconChangeTutor } from "./icons";
import PanelLoadingOverlay from "./PanelLoadingOverlay";
import { buildGreetingDeck } from "./greetingDeck";

const RECONNECT_BASE_MS = 1500;
const RECONNECT_MAX_MS = 8000;

ensureCryptoRandomUUID();

const FETCH_TIMEOUT_MS = 30_000;
const FETCH_MAX_ATTEMPTS = 3;
const FETCH_RETRY_DELAY_MS = 1_500;
const AVATAR_STORAGE_KEY = "tutor-selected-avatar-id";

function readStoredAvatarId(): string | null {
  try {
    return localStorage.getItem(AVATAR_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredAvatarId(id: string): void {
  try {
    localStorage.setItem(AVATAR_STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
}

async function provisionCallWithRetry(
  deck: Deck,
  avatarId: string,
  signal: AbortSignal,
): Promise<CreateCallResponse | null> {
  for (let attempt = 1; attempt <= FETCH_MAX_ATTEMPTS; attempt++) {
    const attemptController = new AbortController();
    const onParentAbort = () => attemptController.abort();
    signal.addEventListener("abort", onParentAbort);
    const timeout = setTimeout(
      () => attemptController.abort(),
      FETCH_TIMEOUT_MS,
    );

    try {
      const res = await createCall({ deck, avatar_id: avatarId });
      return res;
    } catch (err) {
      if (signal.aborted) return null;
      console.warn(
        `[tutor] /api/create-call attempt ${attempt} failed:`,
        err,
      );
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onParentAbort);
    }

    if (signal.aborted) return null;
    if (attempt < FETCH_MAX_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, FETCH_RETRY_DELAY_MS));
    }
  }
  return null;
}

function deckKey(deck: Deck | null): string {
  if (!deck) return "";
  return `${deck.title}|${deck.segments.map((s) => s.id).join(",")}`;
}

function AvatarStage() {
  const { videoTrack: agentVideoTrack } = useVoiceAssistant();
  const allVideoTracks = useTracks(
    [Track.Source.Camera, Track.Source.Unknown, Track.Source.ScreenShare],
    { onlySubscribed: true },
  );
  const remoteVideoTrack =
    agentVideoTrack ??
    allVideoTracks.find((t) => !t.participant.isLocal && t.publication?.track);

  if (!remoteVideoTrack) return null;

  return (
    <VideoTrack
      trackRef={remoteVideoTrack}
      className="panel-avatar-video"
    />
  );
}

/** Register SAY bridge for deckPlayback.speakSegment (Resume, etc.). */
function AvatarBridgeRegister() {
  const room = useRoomContext();

  useEffect(() => {
    const sendSay = (text: string) => {
      void sendSayMessage(room, text).catch((err: unknown) => {
        console.warn("[tutor] avatar sendText failed:", err);
      });
    };

    registerAvatarBridge({
      sendSay,
      isConnected: () => room.state === ConnectionState.Connected,
      pauseSpeech: () => pauseAgentSpeech(room),
      resumeSpeech: () => resumeAgentSpeech(room),
      onConnectionRestored: () => {
        resumeAgentSpeech(room);
        flushPendingSpeech();
      },
    });
    return () => registerAvatarBridge(null);
  }, [room]);

  return null;
}

function ConnectionWatcher({
  onStatusChange,
  onReconnected,
}: {
  onStatusChange: (status: RoomConnectionStatus) => void;
  onReconnected: () => void;
}) {
  const room = useRoomContext();
  const prevStatusRef = useRef<RoomConnectionStatus>("disconnected");
  const hadConnectedOnceRef = useRef(false);

  useEffect(() => {
    const apply = () => {
      const status = roomConnectionStatus(room);
      if (status === "connected" && prevStatusRef.current !== "connected") {
        flushPendingSpeech();
        if (hadConnectedOnceRef.current) {
          onReconnected();
        }
        hadConnectedOnceRef.current = true;
      }
      prevStatusRef.current = status;
      onStatusChange(status);
    };

    room.on(RoomEvent.ConnectionStateChanged, apply);
    apply();

    return () => {
      room.off(RoomEvent.ConnectionStateChanged, apply);
    };
  }, [room, onReconnected, onStatusChange]);

  return null;
}

const MIN_SPEECH_MS = 500;
const ADVANCE_COOLDOWN_MS = 400;

/** Bey avatars may not set voice-assistant state to "speaking"; also watch LiveKit speakers. */
function useAgentSpeaking(room: Room, voiceAssistantState: string | undefined): boolean {
  const [remoteSpeaking, setRemoteSpeaking] = useState(false);

  useEffect(() => {
    if (room.state !== ConnectionState.Connected) {
      setRemoteSpeaking(false);
      return;
    }

    const update = () => {
      let speaking = false;
      for (const participant of room.remoteParticipants.values()) {
        if (participant.isSpeaking) {
          speaking = true;
          break;
        }
      }
      setRemoteSpeaking(speaking);
    };

    room.on(RoomEvent.ActiveSpeakersChanged, update);
    room.on(RoomEvent.ParticipantConnected, update);
    room.on(RoomEvent.ParticipantDisconnected, update);
    update();

    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, update);
      room.off(RoomEvent.ParticipantConnected, update);
      room.off(RoomEvent.ParticipantDisconnected, update);
    };
  }, [room, room.state]);

  return voiceAssistantState === "speaking" || remoteSpeaking;
}

/**
 * Advance one slide only after the tutor finishes reading the current segment.
 */
function AutoAdvanceOnSpeechEnd({
  deck,
  segmentIndex,
  playbackState,
  onAutoAdvance,
}: {
  deck: Deck;
  segmentIndex: number;
  playbackState: PlaybackState;
  onAutoAdvance: () => void;
}) {
  const room = useRoomContext();
  const { state: agentState } = useVoiceAssistant();
  const agentSpeaking = useAgentSpeaking(room, agentState);

  const wasSpeakingRef = useRef(false);
  const segmentWhenSpeechStartedRef = useRef<number | null>(null);
  const speechStartedAtRef = useRef<number | null>(null);
  const advanceCooldownUntilRef = useRef(0);
  const segmentIndexRef = useRef(segmentIndex);
  const playbackStateRef = useRef(playbackState);

  segmentIndexRef.current = segmentIndex;
  playbackStateRef.current = playbackState;

  useEffect(() => {
    if (
      room.state === ConnectionState.Disconnected ||
      room.state === ConnectionState.Reconnecting
    ) {
      wasSpeakingRef.current = false;
      segmentWhenSpeechStartedRef.current = null;
      speechStartedAtRef.current = null;
    }
  }, [room.state]);

  useEffect(() => {
    const now = Date.now();
    if (room.state !== ConnectionState.Connected) {
      wasSpeakingRef.current = agentSpeaking;
      return;
    }
    if (now < advanceCooldownUntilRef.current) {
      wasSpeakingRef.current = agentSpeaking;
      return;
    }

    if (agentSpeaking && !wasSpeakingRef.current) {
      segmentWhenSpeechStartedRef.current = segmentIndexRef.current;
      speechStartedAtRef.current = now;
    }

    if (!agentSpeaking && wasSpeakingRef.current) {
      const spokeMs =
        speechStartedAtRef.current != null
          ? now - speechStartedAtRef.current
          : 0;
      const startedAt = segmentWhenSpeechStartedRef.current;
      const idx = segmentIndexRef.current;
      const total = deck.segments.length;

      if (
        spokeMs >= MIN_SPEECH_MS &&
        playbackStateRef.current === "speaking" &&
        total > 0 &&
        startedAt !== null &&
        startedAt === idx &&
        idx < total - 1
      ) {
        advanceCooldownUntilRef.current = now + ADVANCE_COOLDOWN_MS;
        onAutoAdvance();
      }

      segmentWhenSpeechStartedRef.current = null;
      speechStartedAtRef.current = null;
    }

    wasSpeakingRef.current = agentSpeaking;
  }, [agentSpeaking, deck.segments.length, onAutoAdvance, room.state]);

  return null;
}

/**
 * Push segment `say` via SAY: when the active slide changes.
 * Segment 0 is skipped on first connect (Bey speaks it as the call greeting).
 */
function SegmentSpeechSync({
  deck,
  segmentIndex,
  playbackState,
  resyncEpoch,
}: {
  deck: Deck;
  segmentIndex: number;
  playbackState: PlaybackState;
  /** Bumped on LiveKit reconnect so current segment SAY is sent again. */
  resyncEpoch: number;
}) {
  const room = useRoomContext();
  const prevSegmentRef = useRef<number | null>(null);
  const deckKeyRef = useRef("");
  const lastResyncEpochRef = useRef(0);

  const key = deckKey(deck);

  const clamped = Math.min(
    Math.max(segmentIndex, 0),
    Math.max(deck.segments.length - 1, 0),
  );

  const sendForIndex = useCallback(
    (idx: number) => {
      const text = deck.segments[idx]?.say.trim();
      if (!text || room.state !== ConnectionState.Connected) {
        return;
      }
      void sendSayMessage(room, text).catch((err: unknown) =>
        console.warn("[tutor] avatar SAY segment failed:", err),
      );
    },
    [deck.segments, room],
  );

  useEffect(() => {
    if (room.state !== ConnectionState.Connected) {
      if (room.state === ConnectionState.Disconnected) {
        prevSegmentRef.current = null;
        deckKeyRef.current = "";
      }
      return;
    }
    if (!deck.segments.length) {
      return;
    }
    if (resyncEpoch <= 0 || resyncEpoch === lastResyncEpochRef.current) {
      return;
    }
    lastResyncEpochRef.current = resyncEpoch;
    prevSegmentRef.current = clamped;
    if (playbackState === "speaking") {
      sendForIndex(clamped);
    }
  }, [
    clamped,
    deck.segments.length,
    playbackState,
    resyncEpoch,
    room.state,
    sendForIndex,
  ]);

  useEffect(() => {
    if (room.state !== ConnectionState.Connected) {
      return;
    }
    if (!deck.segments.length) {
      return;
    }

    if (key !== deckKeyRef.current) {
      deckKeyRef.current = key;
      prevSegmentRef.current = null;
      lastResyncEpochRef.current = resyncEpoch;
    }

    if (!deck.segments[clamped].say.trim()) {
      return;
    }

    if (prevSegmentRef.current === null) {
      if (clamped === 0) {
        prevSegmentRef.current = 0;
        return;
      }
      prevSegmentRef.current = clamped;
      if (playbackState === "speaking") {
        sendForIndex(clamped);
      }
      return;
    }

    if (prevSegmentRef.current === clamped) {
      return;
    }

    prevSegmentRef.current = clamped;
    if (playbackState === "speaking") {
      sendForIndex(clamped);
    }
  }, [clamped, deck, key, playbackState, resyncEpoch, room.state, sendForIndex]);

  return null;
}

type RoomBridgeProps = {
  deck: Deck;
  segmentIndex: number;
  playbackState: PlaybackState;
  resyncEpoch: number;
  onAutoAdvance: () => void;
  onConnectionChange: (status: RoomConnectionStatus) => void;
  onReconnected: () => void;
};

function RoomBridge({
  deck,
  segmentIndex,
  playbackState,
  resyncEpoch,
  onAutoAdvance,
  onConnectionChange,
  onReconnected,
}: RoomBridgeProps) {
  return (
    <>
      <AvatarBridgeRegister />
      <ConnectionWatcher
        onStatusChange={onConnectionChange}
        onReconnected={onReconnected}
      />
      <AutoAdvanceOnSpeechEnd
        deck={deck}
        segmentIndex={segmentIndex}
        playbackState={playbackState}
        onAutoAdvance={onAutoAdvance}
      />
      <SegmentSpeechSync
        deck={deck}
        segmentIndex={segmentIndex}
        playbackState={playbackState}
        resyncEpoch={resyncEpoch}
      />
      <AvatarStage />
    </>
  );
}

type AvatarPanelProps = {
  deck: Deck | null;
  sessionReady: boolean;
  headerSummary: string | null;
  segmentIndex: number;
  playbackState: PlaybackState;
  onAutoAdvance: () => void;
  onError: (message: string | null) => void;
  onConnectingChange?: (connecting: boolean) => void;
};

export default function AvatarPanel({
  deck,
  sessionReady,
  headerSummary,
  segmentIndex,
  playbackState,
  onAutoAdvance,
  onError,
  onConnectingChange,
}: AvatarPanelProps) {
  const [creds, setCreds] = useState<CreateCallResponse | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [avatarOptions, setAvatarOptions] = useState<AvatarListItem[]>([]);
  /** Set only after the learner picks a tutor photo — then LiveKit connects. */
  const [confirmedAvatarId, setConfirmedAvatarId] = useState<string | null>(
    null,
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [defaultAvatarId, setDefaultAvatarId] = useState<string | null>(null);
  const [avatarsLoading, setAvatarsLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [roomConnection, setRoomConnection] =
    useState<RoomConnectionStatus>("disconnected");
  const [resyncEpoch, setResyncEpoch] = useState(0);
  const [liveKitMountKey, setLiveKitMountKey] = useState(0);
  const [awaitingReconnect, setAwaitingReconnect] = useState(false);
  const activeDeckKeyRef = useRef<string>("");
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectDeck = useMemo(() => {
    if (deck?.segments?.length) {
      return deck;
    }
    if (sessionReady) {
      return buildGreetingDeck(headerSummary);
    }
    return null;
  }, [deck, sessionReady, headerSummary]);
  const deckKeyForReset = deckKey(connectDeck);

  const handleReconnected = useCallback(() => {
    setResyncEpoch((n) => n + 1);
  }, []);

  const handleReconnectSession = useCallback(() => {
    setCreds(null);
    setRoomConnection("disconnected");
    activeDeckKeyRef.current = "";
    setLiveKitMountKey((k) => k + 1);
    setConnecting(true);
    setAwaitingReconnect(true);
    onError(null);
  }, [onError]);

  const loadAvatarCatalog = useCallback(() => {
    setAvatarsLoading(true);
    setCatalogError(null);
    return getAvatars()
      .then((data) => {
        setAvatarOptions(data.avatars);
        setDefaultAvatarId(data.default_id);
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : String(err);
        setCatalogError(message);
        setAvatarOptions([]);
      })
      .finally(() => {
        setAvatarsLoading(false);
      });
  }, []);

  useEffect(() => {
    void loadAvatarCatalog();
  }, [loadAvatarCatalog]);

  useEffect(() => {
    if (deck?.segments?.length) {
      setCreds(null);
      activeDeckKeyRef.current = "";
    }
  }, [deckKeyForReset, deck?.segments?.length]);

  useEffect(() => {
    if (avatarsLoading || catalogError || avatarOptions.length === 0) {
      return;
    }
    if (confirmedAvatarId || pickerOpen) {
      return;
    }
    const stored = readStoredAvatarId();
    const pick =
      (stored && avatarOptions.some((a) => a.id === stored) ? stored : null) ??
      (defaultAvatarId &&
      avatarOptions.some((a) => a.id === defaultAvatarId)
        ? defaultAvatarId
        : avatarOptions[0].id);
    writeStoredAvatarId(pick);
    setConfirmedAvatarId(pick);
  }, [
    avatarsLoading,
    avatarOptions,
    catalogError,
    confirmedAvatarId,
    defaultAvatarId,
    pickerOpen,
  ]);

  const canPublishMic =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function";

  function handleConfirmAvatar(id: string) {
    writeStoredAvatarId(id);
    setConfirmedAvatarId(id);
    setPickerOpen(false);
    setCreds(null);
    activeDeckKeyRef.current = "";
    onError(null);
  }

  function handleChangeTutor() {
    setPickerOpen(true);
    setConfirmedAvatarId(null);
    setCreds(null);
    activeDeckKeyRef.current = "";
  }

  const confirmedAvatar = avatarOptions.find((a) => a.id === confirmedAvatarId);
  const showPicker =
    pickerOpen && !confirmedAvatarId && !catalogError && avatarOptions.length > 0;
  const showSession =
    sessionReady && Boolean(confirmedAvatarId) && Boolean(connectDeck);

  useEffect(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    if (!showSession) {
      setAwaitingReconnect(false);
      return;
    }

    if (connecting) {
      setAwaitingReconnect(true);
      return;
    }

    if (!creds) {
      return;
    }

    if (roomConnection === "connected") {
      reconnectAttemptRef.current = 0;
      setAwaitingReconnect(false);
      return;
    }

    if (roomConnection === "reconnecting") {
      setAwaitingReconnect(true);
      return;
    }

    setAwaitingReconnect(true);
    onError(null);
    const attempt = reconnectAttemptRef.current;
    const delay = Math.min(
      RECONNECT_BASE_MS + attempt * 1000,
      RECONNECT_MAX_MS,
    );
    reconnectTimerRef.current = setTimeout(() => {
      reconnectAttemptRef.current += 1;
      handleReconnectSession();
    }, delay);

    return () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };
  }, [
    roomConnection,
    creds,
    connecting,
    showSession,
    handleReconnectSession,
    onError,
  ]);

  const avatarLoading =
    connecting ||
    roomConnection === "reconnecting" ||
    awaitingReconnect ||
    (Boolean(creds) && roomConnection === "disconnected");
  const avatarLoadingMessage = connecting
    ? "Connecting to your tutor…"
    : "Reconnecting…";

  useEffect(() => {
    onConnectingChange?.(connecting || avatarLoading);
  }, [connecting, avatarLoading, onConnectingChange]);

  useEffect(() => {
    if (!showSession || !connectDeck || !confirmedAvatarId) {
      setCreds(null);
      activeDeckKeyRef.current = "";
      return;
    }

    const key = `${confirmedAvatarId}|${deckKey(connectDeck)}`;
    if (key === activeDeckKeyRef.current && creds) {
      return;
    }

    setCreds(null);
    activeDeckKeyRef.current = key;
    setConnecting(true);
    onError(null);

    const ctrl = new AbortController();
    provisionCallWithRetry(connectDeck, confirmedAvatarId, ctrl.signal)
      .then((c) => {
        if (ctrl.signal.aborted) return;
        if (!c) {
          onError(
            "Could not connect avatar. Check BEY_API_KEY and avatar agent ids in backend/.env",
          );
          return;
        }
        setCreds(c);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) {
          onError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setConnecting(false);
      });

    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- creds intentionally omitted
  }, [connectDeck, creds, onError, confirmedAvatarId, showSession]);

  const total = connectDeck?.segments.length ?? 0;
  const clampedIndex =
    total === 0 ? 0 : Math.min(Math.max(segmentIndex, 0), total - 1);
  const lessonDeckActive = Boolean(deck?.segments?.length);

  return (
    <section className="panel-section panel-avatar-section">
      <div className="panel-avatar-header">
        {avatarsLoading && (
          <span className="panel-avatar-current">Loading tutors…</span>
        )}
        {!avatarsLoading && confirmedAvatar && (
          <span className="panel-avatar-current">{confirmedAvatar.label}</span>
        )}
        {showSession && (
          <button
            type="button"
            className="panel-icon-btn panel-avatar-change-icon"
            disabled={connecting}
            onClick={handleChangeTutor}
            aria-label="Change tutor"
            title="Change tutor"
          >
            <IconChangeTutor />
          </button>
        )}
      </div>

      {catalogError && (
        <p className="panel-avatar-catalog-error">
          Could not load tutors ({catalogError}). Is the backend running on{" "}
          <code>http://localhost:8000</code>?
          <button
            type="button"
            className="panel-button panel-button--secondary panel-avatar-retry"
            onClick={() => void loadAvatarCatalog()}
          >
            Retry
          </button>
        </p>
      )}

      {showPicker && (
        <div className="panel-avatar-picker">
          <p className="panel-hint panel-avatar-picker-intro">
            Choose your tutor, then the lesson will start with live video and
            narration.
          </p>
          <div
            className="panel-avatar-picker-grid"
            role="listbox"
            aria-label="Tutor photos"
          >
            {avatarOptions.map((avatar) => (
              <AvatarPhotoCard
                key={avatar.id}
                avatar={avatar}
                selected={avatar.id === readStoredAvatarId()}
                disabled={avatarsLoading}
                onSelect={() => handleConfirmAvatar(avatar.id)}
              />
            ))}
          </div>
        </div>
      )}

      {!sessionReady && !avatarsLoading && !catalogError && (
        <p className="panel-hint panel-avatar-picker-intro">
          Reading the page and starting your session…
        </p>
      )}

      {showSession && (
        <div className="panel-avatar-wrap">
          <div className="panel-avatar-tile">
            {avatarLoading && (
              <PanelLoadingOverlay
                message={avatarLoadingMessage}
                variant="avatar"
              />
            )}

            {creds && connectDeck && (
            <LiveKitRoom
              key={`${creds.call_id}-${liveKitMountKey}`}
              serverUrl={creds.livekit_url}
              token={creds.livekit_token}
              connect
              audio={canPublishMic}
              video={false}
              className="panel-avatar-room"
            >
              <RoomBridge
                deck={connectDeck}
                segmentIndex={clampedIndex}
                playbackState={playbackState}
                resyncEpoch={resyncEpoch}
                onAutoAdvance={lessonDeckActive ? onAutoAdvance : () => {}}
                onConnectionChange={setRoomConnection}
                onReconnected={handleReconnected}
              />
              <RoomAudioRenderer />
              <StartAudio
                label="Enable audio"
                className="panel-avatar-start-audio"
              />
            </LiveKitRoom>
            )}
          </div>
        </div>
      )}

    </section>
  );
}
