import { existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { STAGES, CLIP_SOURCES, clipForStage, deriveStage, sectionAtTime, sectionAtTimeFromLyrics, sectionForPlayback, sectionFromName } from "../lib/stage.ts";

test("talk screen follows the music job status", () => {
  assert.equal(deriveStage({ screen: "talk" }), "conversation");
  assert.equal(deriveStage({ screen: "talk", jobStatus: "preparing" }), "generating");
  assert.equal(deriveStage({ screen: "talk", jobStatus: "generating" }), "generating");
  assert.equal(deriveStage({ screen: "talk", jobStatus: "ready" }), "songReady");
  assert.equal(deriveStage({ screen: "talk", jobStatus: "failed" }), "failed");
});

test("result screen follows the audio state, and pause counts as waiting to play", () => {
  assert.equal(deriveStage({ screen: "result", audio: "idle" }), "readyToPlay");
  assert.equal(deriveStage({ screen: "result", audio: "paused" }), "readyToPlay");
  assert.equal(deriveStage({ screen: "result", audio: "playing" }), "playing");
  assert.equal(deriveStage({ screen: "result", audio: "ended" }), "finished");
  assert.equal(deriveStage({ screen: "result", jobStatus: "failed" }), "failed");
});

test("every stage maps to an existing clip, and speaking only matters while the DJ talks", () => {
  for (const src of Object.values(CLIP_SOURCES)) assert.ok(existsSync(`public${src}`), src);
  for (const stage of STAGES) assert.ok(CLIP_SOURCES[clipForStage(stage)], stage);
  assert.equal(clipForStage("conversation", true), "talking");
  assert.equal(clipForStage("conversation", false), "idle");
  assert.equal(clipForStage("songReady", true), "talking");
  assert.equal(clipForStage("generating"), "generating");
  assert.equal(clipForStage("generating", true), "generating");
  assert.equal(clipForStage("generating", true, undefined, true), "generating");
  assert.equal(clipForStage("conversation", true, undefined, true), "idle");
  assert.equal(clipForStage("playing", true), "playing");
});

test("playing picks a clip by song section, and finished / failed have their own clips", () => {
  assert.equal(clipForStage("playing"), "playing");
  assert.equal(clipForStage("playing", false, "verse"), "playingVerse");
  assert.equal(clipForStage("playing", false, "chorus"), "playingChorus");
  assert.equal(clipForStage("finished"), "finished");
  assert.equal(clipForStage("failed"), "failed");
  assert.equal(clipForStage("readyToPlay"), "idle");
});

test("section names are classified, unknown names stay unknown", () => {
  assert.equal(sectionFromName("CHORUS"), "chorus");
  assert.equal(sectionFromName("[Chorus]"), "chorus");
  assert.equal(sectionFromName("サビ"), "chorus");
  assert.equal(sectionFromName("Pre-Chorus"), "verse");
  assert.equal(sectionFromName("プレサビ"), "verse");
  assert.equal(sectionFromName("VERSE"), "verse");
  assert.equal(sectionFromName("Intro"), "verse");
  assert.equal(sectionFromName("Aメロ"), "verse");
  assert.equal(sectionFromName("パート 2"), undefined);
});

test("section at a time comes from visualSync, with high energy always selecting chorus", () => {
  const sync = JSON.stringify({ sections: [
    { name: "パート 1", startMs: 0, endMs: 10000, energy: "medium" },
    { name: "VERSE", startMs: 10000, endMs: 20000, energy: "high" },
    { name: "パート 3", startMs: 20000, endMs: 30000, energy: "high" },
  ] });
  assert.equal(sectionAtTime(sync, 5), undefined);
  assert.equal(sectionAtTime(sync, 10), "chorus");
  assert.equal(sectionAtTime(sync, 25), "chorus");
  assert.equal(sectionAtTime(sync, 99), undefined);
  assert.equal(sectionAtTime(null, 5), undefined);
  assert.equal(sectionAtTime("not json", 5), undefined);
});

test("section at a time can be read from the generated lyrics labels", () => {
  const lyrics = JSON.stringify([
    { name: "パート 1", durationMs: 15000, lines: ["[イントロ]", "まだ静かな部屋のまま"] },
    { name: "パート 2", durationMs: 20000, lines: ["[Aメロ]", "鳴り出す前に"] },
    { name: "パート 3", durationMs: 20000, lines: ["[サビ]", "すぐに起きる"] },
    { name: "パート 4", durationMs: 15000, lines: ["[最後のサビ]", "歯をみがいて"] },
    { name: "パート 5", durationMs: 5000, lines: ["ラベルなし"] },
  ]);
  assert.equal(sectionAtTimeFromLyrics(lyrics, 5), "verse");
  assert.equal(sectionAtTimeFromLyrics(lyrics, 20), "verse");
  assert.equal(sectionAtTimeFromLyrics(lyrics, 40), "chorus");
  assert.equal(sectionAtTimeFromLyrics(lyrics, 60), "chorus");
  assert.equal(sectionAtTimeFromLyrics(lyrics, 80), undefined);
  assert.equal(sectionAtTimeFromLyrics(lyrics, 500), undefined);
  assert.equal(sectionAtTimeFromLyrics(null, 5), undefined);
  assert.equal(sectionAtTimeFromLyrics("not json", 5), undefined);
  assert.equal(sectionAtTimeFromLyrics(JSON.stringify([{ name: "INTRO", lines: ["x"] }]), 1), undefined);
});

test("section for playback prefers visualSync, then lyrics labels, then the fallback name", () => {
  const lyrics = JSON.stringify([{ name: "パート 1", durationMs: 10000, lines: ["[Aメロ]", "あ"] }, { name: "パート 2", durationMs: 10000, lines: ["[サビ]", "い"] }]);
  const visualSync = JSON.stringify({ sections: [{ name: "パート 1", startMs: 0, endMs: 10000, energy: "high" }] });
  assert.equal(sectionForPlayback({ visualSync, lyrics }, 5), "chorus");
  assert.equal(sectionForPlayback({ visualSync, lyrics }, 15), "chorus");
  assert.equal(sectionForPlayback({ lyrics }, 5), "verse");
  assert.equal(sectionForPlayback({ lyrics: null }, 5, "Chorus"), "chorus");
  assert.equal(sectionForPlayback({}, 5), undefined);
});
