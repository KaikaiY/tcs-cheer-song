"use client";
import { formatRadioCaption, radioDjReading, radioShow, radioStationReading } from "@/lib/radio-brand";
import { useCallback, useEffect, useRef, useState } from "react";
import { songIntroduction, waitingConversation, waitingOpening, yellowBirdInstructions, yellowBirdLanguage, yellowBirdTone } from "@/lib/prompts/dj-yellow-bird";
import { connectRealtimeCall, takeRealtimeCall } from "@/lib/realtime-call";
import { interviewInstruction } from "@/lib/memory-interview";
import type { Style } from "@/lib/types";

type Props = { style: Style; nickname?: string; phase?: "interview" | "waiting"; autoStart?: boolean; guidance?: "create" | "ready"; onIntroductionEnded?: () => void; onIntroductionProgress?: (stage: "requested" | "speaking" | "interrupted") => void; onIntroductionUnavailable?: () => void; onSpeakingChange?: (speaking: boolean) => void; onListeningChange?: (listening: boolean) => void; onTranscript: (role: "user" | "assistant", text: string) => string | void; interviewStep?: number; onLiveTranscript: (role: "user" | "assistant", text: string, final: boolean) => void };

export function RealtimeVoice({ style, nickname, phase = "interview", autoStart = false, guidance, onIntroductionEnded, onIntroductionProgress, onIntroductionUnavailable, onSpeakingChange, onListeningChange, onTranscript, onLiveTranscript, interviewStep = 0 }: Props) {
  const [state, setState] = useState<"idle" | "connecting" | "live" | "error">("idle");
  const [message, setMessage] = useState("");
  const [micOn, setMicOn] = useState(false);
  const micHold = useRef<number | "F9" | "keyboard" | null>(null);
  const callRef = useRef<Awaited<ReturnType<typeof connectRealtimeCall>> | null>(null);
  const attempt = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const assistantTranscript = useRef("");
  const playingResponse = useRef<string | undefined>(undefined);
  const captionPlayback = useRef({ responseId: undefined as string | undefined, startedAt: 0, shown: "", timer: 0 });
  const spokenGuidance = useRef<string | undefined>(undefined);
  const activity = useRef({ generating: false, playing: false, changed: 0 });
  const transcriptPendingUntil = useRef(0);
  const lastDjAskedQuestion = useRef(false);
  const commitTimer = useRef(0);
  const awaitingTranscript = useRef(false);
  const committedItem = useRef<string | undefined>(undefined);
  const introductionId = useRef<string | undefined>(undefined);
  const introductionDrained = useRef(false);
  const callbacks = useRef({ onTranscript, onLiveTranscript, onIntroductionEnded, onIntroductionProgress, onSpeakingChange, onListeningChange, guidance });
  useEffect(() => {
    callbacks.current = { onTranscript, onLiveTranscript, onIntroductionEnded, onIntroductionProgress, onSpeakingChange, onListeningChange, guidance };
  }, [onTranscript, onLiveTranscript, onIntroductionEnded, onIntroductionProgress, onSpeakingChange, onListeningChange, guidance]);
  const release = () => {
    micHold.current = null;
    attempt.current?.abort();
    attempt.current = null;
    channelRef.current = null;
    callRef.current?.close();
    callRef.current = null;
    audio.current?.pause();
    if (audio.current) audio.current.srcObject = null;
    assistantTranscript.current = "";
    window.clearInterval(captionPlayback.current.timer);
    captionPlayback.current = { responseId: undefined, startedAt: 0, shown: "", timer: 0 };
    spokenGuidance.current = undefined;
    introductionId.current = undefined;
    introductionDrained.current = false;
    transcriptPendingUntil.current = 0;
    lastDjAskedQuestion.current = false;
    window.clearTimeout(commitTimer.current);
    awaitingTranscript.current = false;
    committedItem.current = undefined;
    activity.current = { generating: false, playing: false, changed: 0 };
    playingResponse.current = undefined;
    callbacks.current.onSpeakingChange?.(false);
    callbacks.current.onListeningChange?.(false);
  };
  const stop = () => { release(); setMicOn(false); setState("idle"); setMessage("会話を終了しました。"); };
  const beginMicHold = useCallback((source: NonNullable<typeof micHold.current>) => {
    const tracks = callRef.current?.stream.getAudioTracks();
    const channel = channelRef.current;
    if (micHold.current !== null || !tracks?.length || channel?.readyState !== "open" || Date.now() < transcriptPendingUntil.current) return;
    awaitingTranscript.current = false;
    committedItem.current = undefined;
    setMessage("");
    channel.send(JSON.stringify({ type: "input_audio_buffer.clear" }));
    if (activity.current.generating) channel.send(JSON.stringify({ type: "response.cancel" }));
    if (activity.current.generating || activity.current.playing) channel.send(JSON.stringify({ type: "output_audio_buffer.clear" }));
    if (audio.current) audio.current.muted = true;
    activity.current.playing = false;
    callbacks.current.onSpeakingChange?.(false);
    micHold.current = source;
    for (const track of tracks) track.enabled = true;
    callbacks.current.onListeningChange?.(true);
    setMicOn(true);
  }, []);
  const endMicHold = useCallback((source?: NonNullable<typeof micHold.current>) => {
    if (micHold.current === null || (source !== undefined && micHold.current !== source)) return;
    micHold.current = null;
    for (const track of callRef.current?.stream.getAudioTracks() ?? []) track.enabled = false;
    activity.current.changed = Date.now();
    callbacks.current.onListeningChange?.(false);
    setMicOn(false);
    // RTP audio and data-channel events travel separately. Let the final audio
    // packets reach the provider before committing the buffer.
    transcriptPendingUntil.current = Date.now() + 8_000;
    awaitingTranscript.current = true;
    commitTimer.current = window.setTimeout(() => {
      const channel = channelRef.current;
      if (channel?.readyState === "open") channel.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
    }, 180);
  }, []);
  useEffect(() => {
    if (state !== "live") return;
    const keyDown = (event: KeyboardEvent) => {
      if (event.code !== "F9") return;
      event.preventDefault();
      if (!event.repeat) beginMicHold("F9");
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code !== "F9") return;
      event.preventDefault();
      endMicHold("F9");
    };
    const releaseHold = () => endMicHold();
    const visibilityChanged = () => { if (document.hidden) releaseHold(); };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", releaseHold);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", releaseHold);
      document.removeEventListener("visibilitychange", visibilityChanged);
      releaseHold();
    };
  }, [state, beginMicHold, endMicHold]);
  useEffect(() => () => release(), []);
  useEffect(() => {
    if (state !== "live" || channelRef.current?.readyState !== "open") return;
    channelRef.current.send(JSON.stringify({ type: "session.update", session: { type: "realtime", instructions: yellowBirdInstructions({ nickname: nickname ?? "", waiting: phase === "waiting", closing: guidance === "ready" }) } }));
  }, [guidance, nickname, phase, state]);


  useEffect(() => {
    if (!guidance) {
      spokenGuidance.current = undefined;
      introductionId.current = undefined;
      introductionDrained.current = false;
      return;
    }
    const readySince = Date.now();
    let introductionSentAt = 0;
    const timer = window.setInterval(() => {
      if (callbacks.current.guidance !== guidance) return;
      const channel = channelRef.current;
      if (state !== "live" || channel?.readyState !== "open") {
        if (guidance === "ready" && state !== "connecting") onIntroductionUnavailable?.();
        return;
      }
      if (guidance === "ready" && introductionDrained.current) {
        if (micHold.current !== null || activity.current.generating || activity.current.playing || Date.now() < transcriptPendingUntil.current) return;
        introductionDrained.current = false;
        callbacks.current.onIntroductionEnded?.();
        return;
      }
      if (spokenGuidance.current === guidance) {
        if (guidance === "ready" && introductionSentAt && Date.now() - introductionSentAt > 25_000) onIntroductionUnavailable?.();
        return;
      }
      const { generating, playing, changed } = activity.current;
      const now = Date.now();
      const quietTime = guidance === "ready" ? lastDjAskedQuestion.current ? 7000 : 2500 : 900;
      if (micHold.current !== null || generating || playing || now < transcriptPendingUntil.current || now - Math.max(changed, guidance === "ready" ? readySince : 0) < quietTime) return;
      const text = guidance === "create" ? waitingOpening : songIntroduction;
      spokenGuidance.current = guidance;
      if (guidance === "ready") {
        introductionSentAt = Date.now();
        callbacks.current.onIntroductionProgress?.("requested");
      }
      activity.current.generating = true;
      channel.send(JSON.stringify({ type: "response.create", response: {
        output_modalities: ["audio"],
        instructions: `${yellowBirdLanguage}\n${yellowBirdTone}\n${text}`,
        ...(guidance === "ready" ? { metadata: { radio_introduction: "true" } } : {}),
      } }));
    }, 150);
    return () => window.clearInterval(timer);
  }, [guidance, onIntroductionUnavailable, state]);

  async function start() {
    if (attempt.current || callRef.current) return;
    const controller = new AbortController();
    attempt.current = controller;
    setState("connecting"); setMessage("");
    try {
      const call = (autoStart ? takeRealtimeCall() : undefined) ?? await connectRealtimeCall(
        { style, phase, nickname },
        AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]),
      );
      if (controller.signal.aborted || attempt.current !== controller) { call.close(); return; }
      callRef.current = call;
      const { connection, channel, stream } = call;
      if (channel.readyState !== "open") throw new Error("スタジオとの接続が切れました。");
      channelRef.current = channel;
      channel.onclose = () => {
        if (callRef.current !== call) return;
        release();
        setState("error");
        setMessage("スタジオとの接続が切れました。");
      };

      const playTrack = (track: MediaStreamTrack) => {
        const output = audio.current ?? new Audio();
        audio.current = output;
        output.muted = micHold.current !== null || Date.now() < transcriptPendingUntil.current;
        output.srcObject = new MediaStream([track]);
        void output.play().catch(() => undefined);
      };
      connection.ontrack = ({ track }) => playTrack(track);
      const receivedTrack = connection.getReceivers().find(({ track }) => track.kind === "audio")?.track;
      if (receivedTrack) playTrack(receivedTrack);
      function finishCaption(interrupted: boolean) {
        const playback = captionPlayback.current;
        window.clearInterval(playback.timer);
        const text = (interrupted ? playback.shown : formatRadioCaption(assistantTranscript.current)).trim();
        captionPlayback.current = { responseId: undefined, startedAt: 0, shown: "", timer: 0 };
        assistantTranscript.current = "";
        if (text) {
          lastDjAskedQuestion.current = /[？?]/u.test(text);
          callbacks.current.onLiveTranscript("assistant", text, true);
          callbacks.current.onTranscript("assistant", text);
        }
      }
      function advanceCaption() {
        const playback = captionPlayback.current;
        if (!playback.startedAt) return;
        // Realtime supplies a buffer start, not timestamps for individual words.
        const visibleLength = 3 + Math.floor((performance.now() - playback.startedAt) / 125);
        const text = formatRadioCaption(assistantTranscript.current).slice(0, visibleLength);
        if (text && text !== playback.shown) {
          playback.shown = text;
          callbacks.current.onLiveTranscript("assistant", text, false);
        }
      }
      channel.onmessage = (event) => {
        try {
          const value = JSON.parse(event.data) as {
            type?: string; item_id?: string; error?: { code?: string }; transcript?: string; delta?: string; response_id?: string;
            response?: { id?: string; status?: string; metadata?: Record<string, string>; output?: Array<{ content?: Array<{ transcript?: string }> }> };
          };
          if (value.type === "output_audio_buffer.started") {
            if (micHold.current !== null || Date.now() < transcriptPendingUntil.current) return;
            if (captionPlayback.current.responseId && value.response_id !== captionPlayback.current.responseId) return;
            if (audio.current) audio.current.muted = false;
            playingResponse.current = value.response_id;
            activity.current.playing = true;
            callbacks.current.onSpeakingChange?.(true);
            if (value.response_id && value.response_id === introductionId.current) callbacks.current.onIntroductionProgress?.("speaking");
            const playback = captionPlayback.current;
            if (!playback.responseId || playback.responseId === value.response_id) {
              playback.startedAt = performance.now();
              window.clearInterval(playback.timer);
              playback.timer = window.setInterval(advanceCaption, 100);
              advanceCaption();
            }
          } else if (value.type === "output_audio_buffer.stopped" || value.type === "output_audio_buffer.cleared") {
            if (!playingResponse.current || playingResponse.current === value.response_id) {
              playingResponse.current = undefined;
              activity.current.playing = false;
              activity.current.changed = Date.now();
              callbacks.current.onSpeakingChange?.(false);
            }
            if (!captionPlayback.current.responseId || captionPlayback.current.responseId === value.response_id) {
              finishCaption(value.type === "output_audio_buffer.cleared");
            }
            if (value.response_id && value.response_id === introductionId.current) {
              introductionId.current = undefined;
              if (value.type === "output_audio_buffer.stopped" && callbacks.current.guidance === "ready") {
                introductionDrained.current = true;
              } else {
                callbacks.current.onIntroductionProgress?.("interrupted");
                spokenGuidance.current = undefined;
              }
            }
          }
          if (value.type === "input_audio_buffer.committed" && awaitingTranscript.current) committedItem.current = value.item_id;
          if (value.type === "conversation.item.input_audio_transcription.completed" || value.type === "conversation.item.input_audio_transcription.failed") {
            if (!awaitingTranscript.current || micHold.current !== null || !committedItem.current || committedItem.current !== value.item_id) return;
            awaitingTranscript.current = false;
            transcriptPendingUntil.current = 0;
            const transcript = value.transcript?.trim();
            if (!transcript) {
              setMessage("声を聞き取れませんでした。マイクを押しながら、もう一度話してください。");
              return;
            }
            activity.current.changed = Date.now();
            lastDjAskedQuestion.current = false;
            if (introductionDrained.current) {
              introductionDrained.current = false;
              spokenGuidance.current = undefined;
              callbacks.current.onIntroductionProgress?.("interrupted");
            }
            callbacks.current.onLiveTranscript("user", transcript, true);
            const currentGuidance = callbacks.current.guidance;
            const interviewReply = callbacks.current.onTranscript("user", transcript);
            const instructions = interviewReply ?? (currentGuidance === "create"
              ? `${waitingConversation} 曲の情報には触れない。`
              : currentGuidance === "ready"
                ? "直前の会場の話に一言返す。質問や、曲の説明・紹介はせずに終える。"
                : undefined);
            activity.current.generating = true;
            channel.send(JSON.stringify({ type: "response.create", response: {
              output_modalities: ["audio"],
              ...(instructions ? { instructions: `${yellowBirdLanguage}\n${yellowBirdTone}\n${instructions}` } : {}),
            } }));
          }
          if (value.type === "response.created") {
            activity.current.generating = true;
            if (value.response?.metadata?.radio_introduction === "true") introductionId.current = value.response.id;
            finishCaption(true);
            captionPlayback.current.responseId = value.response?.id;
          }
          if (value.type === "error" && value.error?.code === "input_audio_buffer_commit_empty") {
            setMessage("声を聞き取れませんでした。マイクを押しながら、もう一度話してください。");
            awaitingTranscript.current = false;
            transcriptPendingUntil.current = 0;
          }
          if (value.type === "response.done" || (value.type === "error" && value.error?.code !== "input_audio_buffer_commit_empty")) {
            activity.current.generating = false;
            activity.current.changed = Date.now();
            if (value.type === "response.done" && value.response?.id && value.response.id === introductionId.current && value.response.status !== "completed") {
              introductionId.current = undefined;
              spokenGuidance.current = undefined;
            }
          }
          if (value.type === "response.output_audio_transcript.delta" || value.type === "response.output_audio_transcript.done") {
            if (value.response_id && value.response_id !== captionPlayback.current.responseId) return;
            if (value.type === "response.output_audio_transcript.delta" && value.delta) assistantTranscript.current += value.delta;
            else if (value.transcript) assistantTranscript.current = value.transcript;
            advanceCaption();
          }
          if (value.type === "response.done" && value.response?.id === captionPlayback.current.responseId) {
            const transcript = value.response?.output?.flatMap((item) => item.content || []).map((item) => item.transcript || "").join("").trim();
            if (transcript) assistantTranscript.current = transcript;
            if (value.response?.status !== "completed" && !activity.current.playing) finishCaption(true);
          }
        } catch { /* Ignore non-JSON events. */ }
      };
      activity.current.generating = true;
      const greeting = `「こちら${radioStationReading}、${radioShow}。${radioDjReading}だよ」と名乗る。${nickname ? `「${nickname}さん」と呼びかける。` : ""}「あなたの思い出を音楽に」をテーマとして紹介し、マイクを押しながら話し、離すと返事が来ると短く案内する。`;
      if (phase === "waiting") spokenGuidance.current = "create";
      const opening = phase === "waiting"
        ? waitingOpening
        : `${greeting} ${interviewInstruction(interviewStep)}`;
      channel.send(JSON.stringify({ type: "response.create", response: { output_modalities: ["audio"], instructions: `${yellowBirdLanguage}\n${yellowBirdTone}\n${opening}` } }));
      for (const track of stream.getAudioTracks()) track.enabled = false;
      setMicOn(false);
      setState("live");

    } catch {
      if (controller.signal.aborted) return;
      release();
      setState("error");
      setMessage("スタジオに入れませんでした。マイクの許可を確認してください。");
    } finally {
      if (attempt.current === controller) attempt.current = null;
    }
  }
  useEffect(() => {
    if (!autoStart) return;
    const startTimer = window.setTimeout(() => { void start(); }, 250);
    return () => window.clearTimeout(startTimer);
    // This must happen once per talk-scene mount; later retries remain user controlled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);
  return <div className="talk-complete">
    <button className="button warm" onClick={state === "live" ? stop : start} disabled={state === "connecting"}>
      {state === "live" ? "会話を終える" : state === "connecting" ? "スタジオへ…" : phase === "waiting" ? "フリートークを続ける" : "会話を始める"}
    </button>
    {state === "live" && (
      <button type="button" className="on-air-switch" data-active={micOn} aria-label="押している間マイクをオン" aria-pressed={micOn}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          beginMicHold(event.pointerId);
        }}
        onPointerUp={(event) => endMicHold(event.pointerId)}
        onPointerCancel={(event) => endMicHold(event.pointerId)}
        onLostPointerCapture={(event) => endMicHold(event.pointerId)}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          if (!event.repeat) beginMicHold("keyboard");
        }}
        onKeyUp={(event) => {
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          endMicHold("keyboard");
        }}
        onBlur={() => endMicHold("keyboard")}>
        <span className="on-air-lamp" aria-hidden="true">ON AIR</span>
        <span className="on-air-status">{micOn ? "マイクON" : "押しながら話す"}</span>
      </button>
    )}
    {micOn && <p className="vn-listening" role="status">あなたの声を聞いています</p>}
    {message && <small role="status">{message}</small>}
    {state === "idle" && phase === "interview" && <small>マイクを許可すると、DJから話しかけます。</small>}
  </div>;
}
