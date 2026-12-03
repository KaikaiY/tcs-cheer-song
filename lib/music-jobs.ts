import "server-only";
import { ElevenLabsError } from "@elevenlabs/elevenlabs-js";
import { composeMusic, MusicComposeError } from "./compose-music";
import { addMandatorySpec } from "./prompt-format";
import { mockCreativeBrief } from "./providers/mock-brief";
import { mockSongProfile } from "./providers/mock-profile";
import { openaiCreativeBrief, openaiSongProfile } from "./providers/openai";
import { isRecord, parseCreativeBrief, parseSongProfile } from "./validation";
import { readMusicFile, saveMusicFile } from "./music-storage";
import type { SongMaterial } from "./song-material";
import type { Answers, ConversationMessage, MusicJob, Style } from "./types";

type JobInput = { style: Style; answers: Answers; conversation: ConversationMessage[]; material?: SongMaterial };
type InternalJob = MusicJob & { audio?: Uint8Array };
const runtime = globalThis as typeof globalThis & {
  cheerSongJobs?: Map<string, { job: InternalJob; input: JobInput }>;
};
const jobs = runtime.cheerSongJobs ??= new Map();

function lyricsFromPlan(plan: unknown) {
  if (!plan || typeof plan !== "object" || !Array.isArray((plan as { chunks?: unknown }).chunks)) return [];
  return (plan as { chunks: Array<{ text?: unknown; durationMs?: unknown }> }).chunks.flatMap((chunk, index) => typeof chunk.text === "string" && typeof chunk.durationMs === "number" ? [{ name: `パート ${index + 1}`, durationMs: chunk.durationMs, lines: chunk.text.split(/\r?\n/).filter(Boolean) }] : []);
}

export function getMusicJob(id: string) { return jobs.get(id)?.job; }
export async function getMusicAudio(id: string) { return getMusicJob(id)?.audio || await readMusicFile(id); }

export function retryMusicJob(id: string) {
  const entry = jobs.get(id);
  if (!entry || entry.job.status !== "failed") return entry?.job;

  const { job, input } = entry;
  job.error = undefined;
  if (job.result) {
    job.status = "generating";
    void generateMusic(job);
  } else {
    job.status = "preparing";
    void run(job, input);
  }
  return job;
}

export function startMusicJob({ id, ...input }: JobInput & { id: string }) {
  const existing = getMusicJob(id);
  if (existing) return existing;
  const job: InternalJob = { id, status: "preparing" };
  jobs.set(id, { job, input });
  void run(job, input);
  return job;
}

async function run(job: InternalJob, input: JobInput) {
  const signal = AbortSignal.timeout(120_000);
  const mock = process.env.USE_MOCK_AI === "true" || !process.env.OPENAI_API_KEY;
  let profile;
  try {
    const material = input.material;
    profile = parseSongProfile(material ? {
      version: "v1",
      summary: material.topic,
      personalMotifs: [...new Set([...(material.scene.match(/[^。！？]{1,100}[。！？]?/gu) ?? []).map((part) => part.slice(0, 100).trim()), ...(material.sceneDetails ?? [])])].filter(Boolean).slice(0, 4),
      musicalHints: material.musicPreference && material.musicPreference !== "おまかせ" ? [material.musicPreference] : [],
    } : mock ? mockSongProfile(input) : await openaiSongProfile(input, signal));
  } catch { failJob(job, "会話内容を楽曲プロフィールに整理できませんでした。会話を続けてから、もう一度お試しください。"); return; }
  job.profile = profile;
  try {
    const submission = { consent: true as const, style: input.style, answers: input.answers, profile };
    const brief = addMandatorySpec(parseCreativeBrief(mock ? mockCreativeBrief(submission) : await openaiCreativeBrief(submission, signal)), input.material?.musicPreference === "おまかせ", input.material?.vocalGender, input.material);
    job.result = { brief, briefMode: mock ? "mock" : "live" };
  } catch { failJob(job, "楽曲の設計書を作成できませんでした。時間をおいて、音楽生成をもう一度お試しください。"); return; }
  job.status = "generating";
  await generateMusic(job);
}

async function generateMusic(job: InternalJob) {
  const startedAt = Date.now();
  let stage = "compose";
  try {
    if (!job.result) throw new Error("楽曲設計書が見つかりません。");
    const signal = AbortSignal.timeout(395_000);
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) throw new Error("Eleven MusicのAPIキーが設定されていません。");
    const { output, audio, durationMs, wordTimestamps } = await composeMusic(job.result.brief.elevenMusicPrompt, job.result.brief.targetDurationSeconds, signal);
    stage = "metadata";
    const lyrics = lyricsFromPlan(output.json.compositionPlan);
    let startMs = 0;
    const sections = lyrics.map((item, index) => { const endMs = startMs + item.durationMs; const section = { id: `part-${index + 1}`, name: item.name, startMs, endMs, energy: "medium" }; startMs = endMs; return section; });
    const title = output.json.songMetadata?.title || "あなたのための一曲";
    stage = "save";
    await saveMusicFile(job.id, audio);
    job.audio = audio;
    job.title = title;
    job.lyrics = JSON.stringify(lyrics);
    job.visualSync = JSON.stringify({ version: "v1", durationMs, sections });
    job.wordTimestamps = JSON.stringify(wordTimestamps);
    job.status = "ready";
  } catch (error) {
    const apiError = error instanceof ElevenLabsError ? error : undefined;
    const composeError = error instanceof MusicComposeError ? error : undefined;
    const body = apiError?.body;
    const detail = isRecord(body) && isRecord(body.detail) ? body.detail : undefined;
    const code = composeError?.code ?? detail?.status ?? detail?.code ?? (isRecord(error) ? error.code : undefined);
    console.warn("[music-jobs] Generation failed", JSON.stringify({
      jobId: job.id, stage, elapsedMs: Date.now() - startedAt,
      requestedSeconds: job.result?.brief.targetDurationSeconds,
      promptLength: job.result?.brief.elevenMusicPrompt.length,
      type: error instanceof Error ? error.constructor.name : typeof error,
      status: composeError?.status ?? apiError?.statusCode,
      code: typeof code === "string" && /^[a-z0-9_-]{1,80}$/i.test(code) ? code : undefined,
      requestId: composeError?.requestId ?? apiError?.requestId,
    }));
    const message = stage === "save" ? "楽曲は生成されましたが、音源を保存できませんでした。スタッフにお知らせください。"
      : code === "invalid_mp3_duration" ? "Eleven Musicの音源の長さを確認できませんでした。"
      : code === "duration_over_limit" ? "Eleven Musicの楽曲が3分30秒以内に収まりませんでした。"
      : !apiError && error instanceof Error && error.message.startsWith("Eleven Music") ? error.message
      : "Eleven Musicで楽曲を作成できませんでした。音楽生成だけ再試行できます。";
    failJob(job, message);
  }
}

function failJob(job: InternalJob, error: string) { job.status = "failed"; job.error = error; }
