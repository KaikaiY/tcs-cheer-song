"use client";

import { useEffect, useRef, useState } from "react";
import { djVoices, isDjVoice, type DjVoice } from "@/lib/dj-voice";
import { connectRealtimeCall } from "@/lib/realtime-call";
import { microphoneInstruction, yellowBirdLanguage, yellowBirdTone } from "@/lib/prompts/dj-yellow-bird";

export function DjVoicePreview({ voice, onChange }: { voice?: DjVoice; onChange: (voice?: DjVoice) => void }) {
  const [state, setState] = useState<"idle" | "connecting" | "playing">("idle");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function audition() {
    if (request.current) {
      request.current.abort();
      return;
    }
    const output = audio.current;
    if (!output) return;
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    let call: Awaited<ReturnType<typeof connectRealtimeCall>> | undefined;
    setError("");
    setState("connecting");
    try {
      call = await connectRealtimeCall({ style: "male_cheer_squad", phase: "interview", voice, listenOnly: true }, signal);
      const { connection, channel } = call;
      await new Promise<void>((resolve, reject) => {
        signal.throwIfAborted();
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        channel.addEventListener("close", () => reject(new Error("接続が切れました。")), { once: true });
        const playTrack = (track: MediaStreamTrack) => {
          output.srcObject = new MediaStream([track]);
          void output.play().catch(reject);
        };
        connection.ontrack = (event) => playTrack(event.track);
        const received = connection.getReceivers().find(({ track }) => track.kind === "audio");
        if (received) playTrack(received.track);
        channel.onmessage = ({ data }) => {
          if (typeof data !== "string") return;
          const event = JSON.parse(data) as { type?: string; response?: { status?: string } };
          if (event.type === "output_audio_buffer.started") setState("playing");
          if (event.type === "output_audio_buffer.stopped") resolve();
          if (event.type === "error" || (event.type === "response.done" && event.response?.status !== "completed")) reject(new Error("試聴音声を作れませんでした。"));
        };
        channel.send(JSON.stringify({ type: "response.create", response: {
          output_modalities: ["audio"],
          instructions: `${yellowBirdLanguage}\n${yellowBirdTone}\n次の原稿を最初から最後までそのまま読む。「おっ、来てくれた！ DJヨシだよ。今日はどんな思い出が聞けるのか、ボクまでそわそわしてるよ。${microphoneInstruction}」`,
        } }));
      });
    } catch {
      if (!controller.signal.aborted) setError("試聴できませんでした。接続を確認して、もう一度お試しください。");
    } finally {
      controller.abort();
      call?.close();
      output.pause();
      output.srcObject = null;
      request.current = null;
      setState("idle");
    }
  }

  return (
    <details>
      <summary>DJの声を試す（リハーサル用）</summary>
      <label>DJの声 <select value={voice ?? ""} disabled={state !== "idle"} onChange={(event) => {
        const value = event.target.value;
        onChange(isDjVoice(value) ? value : undefined);
      }}>
        <option value="">本番設定の声</option>
        {djVoices.map((value) => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <button type="button" onClick={() => void audition()}>{state === "idle" ? "試聴する" : "試聴を止める"}</button>
      {state === "connecting" && <p role="status">試聴音声を準備しています…</p>}
      {error && <p role="alert">{error}</p>}
      <audio ref={audio} />
    </details>
  );
}
