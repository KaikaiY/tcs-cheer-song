// Provisional mapping from app state to the DJ video.
// Owned by the video side; the song-generation side may adjust deriveStage()
// once the real flow is final. See the "状態表" in the team notes.

export type Stage = "conversation" | "generating" | "songReady" | "readyToPlay" | "playing" | "finished" | "failed";
export type ClipId = "idle" | "talking" | "generating" | "playing" | "playingVerse" | "playingChorus" | "finished" | "failed";
export type SongSection = "verse" | "chorus";
export type JobStatus = "preparing" | "generating" | "ready" | "failed";
export type AudioState = "idle" | "playing" | "paused" | "ended";
export type StageInput = { screen: "talk" | "result"; jobStatus?: JobStatus; audio?: AudioState };

export const STAGES: readonly Stage[] = ["conversation", "generating", "songReady", "readyToPlay", "playing", "finished", "failed"];

export const CLIP_SOURCES: Record<ClipId, string> = {
  idle: "/video/dj/idle.mp4",
  talking: "/video/dj/talking.mp4",
  generating: "/video/dj/generating.mp4",
  playing: "/video/dj/playing.mp4",
  playingVerse: "/video/dj/playing-verse.mp4",
  playingChorus: "/video/dj/playing-chorus.mp4",
  finished: "/video/dj/finished.mp4",
  failed: "/video/dj/failed.mp4",
};

export function deriveStage({ screen, jobStatus, audio }: StageInput): Stage {
  if (jobStatus === "failed") return "failed";
  if (screen === "result") {
    if (audio === "playing") return "playing";
    if (audio === "ended") return "finished";
    // Not started yet, or paused.
    return "readyToPlay";
  }
  if (jobStatus === "preparing" || jobStatus === "generating") return "generating";
  if (jobStatus === "ready") return "songReady";
  return "conversation";
}

// `section` is optional: without it (section unknown) the plain "playing" clip is used.
export function clipForStage(stage: Stage, speaking = false, section?: SongSection, listening = false): ClipId {
  switch (stage) {
    case "conversation":
    case "songReady":
      // The DJ talks while listening to the visitor and while introducing the song.
      return speaking && !listening ? "talking" : "idle";
    case "generating":
      return "generating";
    case "playing":
      if (section === "chorus") return "playingChorus";
      if (section === "verse") return "playingVerse";
      return "playing";
    case "finished":
      return "finished";
    case "failed":
      return "failed";
    // readyToPlay: no dedicated clip, idle is used.
    default:
      return "idle";
  }
}

// --- Song section (which clip to use while playing) ---------------------------
// The music side may or may not label sections, so anything we cannot classify
// returns undefined and the plain "playing" clip is used.

/** "CHORUS" / "[Chorus]" / "サビ" → chorus; verse-like names → verse; otherwise unknown. */
export function sectionFromName(name: string): SongSection | undefined {
  const value = name.normalize("NFKC").toLowerCase();
  if (/pre[ -]?chorus|プレサビ/u.test(value)) return "verse";
  if (/chorus|hook|drop|サビ/.test(value)) return "chorus";
  if (/verse|intro|outro|bridge|イントロ|アウトロ|[aａ]メロ|[bｂ]メロ|ブリッジ/.test(value)) return "verse";
  return undefined;
}

function parseJson(text: string | null | undefined): unknown {
  if (!text) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

type SyncSection = { name?: unknown; startMs?: unknown; endMs?: unknown; energy?: unknown };

/** Section at `seconds`, from the job's visualSync JSON ({ sections: [{ name, startMs, endMs, energy }] }). */
export function sectionAtTime(visualSync: string | null | undefined, seconds: number): SongSection | undefined {
  const sections = (parseJson(visualSync) as { sections?: unknown } | undefined)?.sections;
  if (!Array.isArray(sections)) return undefined;
  const ms = seconds * 1000;
  const current = (sections as SyncSection[]).find((section) => typeof section?.startMs === "number" && typeof section.endMs === "number" && ms >= section.startMs && ms < section.endMs);
  if (!current) return undefined;
  if (current.energy === "high") return "chorus";
  return typeof current.name === "string" ? sectionFromName(current.name) : undefined;
}

type LyricBlock = { name?: unknown; durationMs?: unknown; lines?: unknown };

/**
 * Section at `seconds`, read from the generated lyrics ([{ name, durationMs, lines }]).
 * Eleven Music names every part "パート N", but the first line of each part is its real
 * label ("[サビ]", "[Aメロ]"), and durationMs gives the real length of each part.
 */
export function sectionAtTimeFromLyrics(lyrics: string | null | undefined, seconds: number): SongSection | undefined {
  const blocks = parseJson(lyrics);
  if (!Array.isArray(blocks)) return undefined;
  const ms = seconds * 1000;
  let start = 0;
  for (const block of blocks as LyricBlock[]) {
    if (typeof block?.durationMs !== "number") return undefined;
    const end = start + block.durationMs;
    if (ms >= start && ms < end) {
      const first = Array.isArray(block.lines) && typeof block.lines[0] === "string" ? block.lines[0].trim() : "";
      const label = /^[\[［【](.+?)[\]］】]$/u.exec(first)?.[1];
      return sectionFromName(label ?? (typeof block.name === "string" ? block.name : ""));
    }
    start = end;
  }
  return undefined;
}

/**
 * Best available section while a song plays: visualSync first, then the lyrics labels,
 * then `fallbackName` (e.g. the name of the lyric cue being shown) as a last resort.
 */
export function sectionForPlayback(source: { visualSync?: string | null; lyrics?: string | null }, seconds: number, fallbackName?: string): SongSection | undefined {
  return sectionAtTime(source.visualSync, seconds)
    ?? sectionAtTimeFromLyrics(source.lyrics, seconds)
    ?? (fallbackName ? sectionFromName(fallbackName) : undefined);
}
