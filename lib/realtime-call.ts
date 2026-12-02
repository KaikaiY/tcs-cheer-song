import type { DjVoice } from "./dj-voice";
import type { Style } from "./types";

type CallOptions = { style: Style; phase: "interview" | "waiting"; nickname?: string; voice?: DjVoice; listenOnly?: boolean };
type RealtimeCall = {
  connection: RTCPeerConnection;
  channel: RTCDataChannel;
  stream: MediaStream;
  close: () => void;
};

class RealtimeConnectionError extends Error {}

export function realtimeEntryError(error: unknown) {
  if (error instanceof RealtimeConnectionError) return error.message;
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "マイクの使用が許可されていません。ブラウザのサイト設定でマイクを許可してください。";
    }
    if (error.name === "NotFoundError") return "使えるマイクが見つかりません。マイクの接続を確認してください。";
    if (error.name === "NotReadableError" || error.name === "AbortError") {
      return "マイクを開けませんでした。ほかのアプリが使用中でないか確認してください。";
    }
    if (error.name === "TimeoutError") return "DJへの接続に時間がかかっています。もう一度お試しください。";
  }
  return "DJとの通信に失敗しました。ネット接続を確認して、もう一度お試しください。";
}

export async function connectRealtimeCall({ listenOnly = false, ...options }: CallOptions, signal: AbortSignal): Promise<RealtimeCall> {
  let stream: MediaStream | undefined;
  let connection: RTCPeerConnection | undefined;
  const close = () => {
    connection?.close();
    stream?.getTracks().forEach((track) => track.stop());
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    if (!listenOnly && (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)) {
      throw new RealtimeConnectionError(window.isSecureContext
        ? "このブラウザではマイクを利用できません。マイク対応のブラウザで開いてください。"
        : "このアドレスではマイクを使えません。HTTPSか、同じ端末の localhost で開いてください。");
    }
    stream = listenOnly ? new MediaStream() : await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    signal.throwIfAborted();
    const response = await fetch("/api/realtime-session", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options), signal,
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      const message = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "";
      throw new RealtimeConnectionError(message || `DJ接続の準備に失敗しました（HTTP ${response.status}）。`);
    }
    const { clientSecret } = await response.json() as { clientSecret: string };
    signal.throwIfAborted();
    connection = new RTCPeerConnection();
    const channel = connection.createDataChannel("oai-events");
    if (listenOnly) connection.addTransceiver("audio", { direction: "recvonly" });
    for (const track of stream.getTracks()) {
      track.enabled = false;
      connection.addTrack(track, stream);
    }
    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);
    const answer = await fetch("https://api.openai.com/v1/realtime/calls", {
      method: "POST", headers: { Authorization: `Bearer ${clientSecret}`, "Content-Type": "application/sdp" },
      body: offer.sdp, signal,
    });
    if (!answer.ok) {
      if (answer.status === 429) {
        const body = await answer.json().catch(() => null) as { error?: { code?: string; type?: string } } | null;
        const error = body?.error;
        if (error?.code === "credit_balance_exhausted" || error?.code === "insufficient_quota" || error?.type === "insufficient_quota") {
          throw new RealtimeConnectionError("OpenAI APIのクレジット残高または利用枠が不足しています。OpenAIの請求設定を確認してください。");
        }
        throw new RealtimeConnectionError("DJへの接続が混み合っています。少し待ってから、もう一度お試しください（Realtime HTTP 429）。");
      }
      throw new RealtimeConnectionError(`DJとの通話接続に失敗しました（Realtime HTTP ${answer.status}）。もう一度お試しください。`);
    }
    await connection.setRemoteDescription({ type: "answer", sdp: await answer.text() });
    signal.throwIfAborted();
    if (channel.readyState !== "open") {
      await new Promise<void>((resolve, reject) => {
        channel.addEventListener("open", () => resolve(), { once: true, signal });
        channel.addEventListener("close", () => reject(new RealtimeConnectionError("DJとの接続が切れました。もう一度お試しください。")), { once: true, signal });
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    signal.throwIfAborted();
    return { connection, channel, stream, close };
  } catch (error) {
    close();
    throw error;
  } finally {
    signal.removeEventListener("abort", close);
  }
}

let pending: { call: RealtimeCall; timer: number } | undefined;

export function handOffRealtimeCall(call: RealtimeCall) {
  takeRealtimeCall()?.close();
  pending = { call, timer: window.setTimeout(() => takeRealtimeCall()?.close(), 15_000) };
}

export function takeRealtimeCall() {
  if (!pending) return;
  const { call, timer } = pending;
  pending = undefined;
  window.clearTimeout(timer);
  return call;
}
