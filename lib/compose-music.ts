import "server-only";
import { ElevenLabsClient, Music } from "@elevenlabs/elevenlabs-js";
import { MAX_MUSIC_SECONDS, mp3DurationMs } from "./music-duration";
import { parseWordTimestamps } from "./lyric-sync";

export async function composeMusic(prompt: string, seconds: number, signal?: AbortSignal) {
  const client = new ElevenLabsClient();
  const music = client.music as unknown as Music;
  const compose = (text: string, duration: number) => music.composeDetailed(
    { prompt: text, musicLengthMs: duration * 1000, modelId: "music_v2_5", outputFormat: "mp3_48000_192", withTimestamps: true },
    { timeoutInSeconds: 180, abortSignal: signal },
  );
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
  if (durationMs === undefined) throw new Error("Eleven Musicの音源の長さを確認できませんでした。");
  if (durationMs > MAX_MUSIC_SECONDS * 1000) throw new Error("Eleven Musicの楽曲が3分30秒以内に収まりませんでした。");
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
