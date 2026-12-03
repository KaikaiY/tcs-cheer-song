import "server-only";
import { ElevenLabsClient, Music } from "@elevenlabs/elevenlabs-js";
import { MAX_MUSIC_SECONDS, mp3DurationMs } from "./music-duration";
import { parseWordTimestamps } from "./lyric-sync";
import { isRecord } from "./validation";
import { MUSIC_PROMPT_LIMIT } from "./prompt-format";

export class MusicComposeError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly requestId?: string;

  constructor(code: string, status?: number, requestId?: string) {
    super(code);
    this.code = code;
    this.status = status;
    this.requestId = requestId;
  }
}

export async function composeMusic(prompt: string, seconds: number, signal?: AbortSignal) {
  const diagnostics: { response?: { status: number; requestId?: string; code?: string } } = {};
  const lastResponse = () => diagnostics.response;
  const client = new ElevenLabsClient({ fetch: async (input, init) => {
    const response = await fetch(input, init);
    if (new URL(input instanceof Request ? input.url : input).pathname !== "/v1/music/detailed") return response;
    const requestId = response.headers.get("x-request-id") ?? response.headers.get("request-id") ?? undefined;
    const info = { status: response.status, requestId, code: undefined as string | undefined };
    diagnostics.response = info;
    if (!response.ok) {
      const body: unknown = await response.clone().json().catch(() => undefined);
      const detail = isRecord(body) && isRecord(body.detail) ? body.detail : undefined;
      const code = detail?.status ?? detail?.code;
      if (typeof code === "string" && /^[a-z0-9_-]{1,80}$/i.test(code)) info.code = code;
    }
    return response;
  } });
  const music = client.music as unknown as Music;
  async function compose(text: string, duration: number) {
    delete diagnostics.response;
    try {
      return await music.composeDetailed(
        { prompt: text.slice(0, MUSIC_PROMPT_LIMIT).toWellFormed(), musicLengthMs: duration * 1000, modelId: "music_v2_5", outputFormat: "mp3_48000_192", withTimestamps: true },
        { timeoutInSeconds: 180, abortSignal: signal },
      );
    } catch {
      const info = lastResponse();
      const code = info?.code ?? (!info ? "no_http_response" : info.status >= 400 ? "http_error" : "invalid_detailed_response");
      throw new MusicComposeError(code, info?.status, info?.requestId);
    }
  }
  let output = await compose(prompt, seconds);
  let audio = new Uint8Array(output.audio);
  let durationMs = mp3DurationMs(audio);
  if (durationMs !== undefined && durationMs > MAX_MUSIC_SECONDS * 1000) {
    const shorterSeconds = Math.max(6, Math.min(195, Math.floor(seconds * 0.9)));
    const revised = prompt.replace(/曲の長さ：[^。\n]+/u, `曲の長さ：${shorterSeconds}秒`);
    output = await compose(`【再生成】${shorterSeconds}秒を目標に、展開と歌詞量を短く組み直し、最後まで自然に終わる完成曲にする。以前の区間時刻は短い構成に合わせて調整する。\n${revised}`, shorterSeconds);
    audio = new Uint8Array(output.audio);
    durationMs = mp3DurationMs(audio);
  }
  if (durationMs === undefined) throw new MusicComposeError("invalid_mp3_duration");
  if (durationMs > MAX_MUSIC_SECONDS * 1000) throw new MusicComposeError("duration_over_limit");
  const metadata = output.json as typeof output.json & { wordsTimestamps?: unknown; wordTimestamps?: unknown };
  let wordTimestamps = parseWordTimestamps(metadata.wordsTimestamps ?? metadata.wordTimestamps);
  if (!wordTimestamps.length) {
    try {
      const transcript = await client.speechToText.convert({
        modelId: "scribe_v2", languageCode: "jpn", timestampsGranularity: "word",
        file: new File([audio], "song.mp3", { type: "audio/mpeg" }),
      }, { timeoutInSeconds: 30, abortSignal: signal });
      if ("words" in transcript) {
        wordTimestamps = parseWordTimestamps(transcript.words.flatMap((item) =>
          item.type === "word" && typeof item.start === "number" && typeof item.end === "number"
            ? [{ word: item.text, startMs: item.start * 1000, endMs: item.end * 1000 }]
            : [],
        ));
      }
    } catch {
      // The song is still playable when the transcription service is unavailable.
    }
  }
  return { output, audio, durationMs, wordTimestamps };
}
