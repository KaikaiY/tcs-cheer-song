"use client";
import { useState } from "react";
import { DjStage } from "@/components/dj-stage";
import { CLIP_SOURCES, STAGES, clipForStage, deriveStage, type AudioState, type ClipId, type JobStatus, type SongSection, type Stage } from "@/lib/stage";

// Development-only page to check the DJ video switching without the real flow.
const labels: Record<Stage, string> = {
  conversation: "会話中",
  generating: "生成中",
  songReady: "曲完成・紹介中",
  readyToPlay: "再生待ち",
  playing: "再生中",
  finished: "終了",
  failed: "失敗",
};

const clipLabels: Record<ClipId, string> = {
  idle: "待機",
  talking: "話している",
  generating: "生成中",
  playing: "再生中（標準）",
  playingVerse: "再生中・Aメロ",
  playingChorus: "再生中・サビ",
  finished: "終了",
  failed: "失敗",
};

export default function DjStagePreviewPage() {
  if (process.env.NODE_ENV === "production") return <main style={{ padding: 24 }}><p>開発用のページです。</p></main>;
  return <Preview />;
}

function Preview() {
  const [stage, setStage] = useState<Stage>("conversation");
  const [speaking, setSpeaking] = useState(false);
  const [section, setSection] = useState<SongSection | "unknown">("unknown");
  const [clipOverride, setClipOverride] = useState<ClipId | undefined>(undefined);
  const [hidden, setHidden] = useState(false);
  const [fadeMs, setFadeMs] = useState(600);
  // Same inputs the real screens will pass to deriveStage().
  const [screen, setScreen] = useState<"talk" | "result">("talk");
  const [jobStatus, setJobStatus] = useState<JobStatus | "none">("none");
  const [audio, setAudio] = useState<AudioState>("idle");
  const derived = deriveStage({ screen, jobStatus: jobStatus === "none" ? undefined : jobStatus, audio });
  const panel = { position: "fixed", left: 16, bottom: 16, zIndex: 10, width: "min(560px, calc(100vw - 32px))", padding: 14, borderRadius: 12, background: "#000000cc", color: "#fff", fontSize: 14, display: "grid", gap: 10 } as const;
  const row = { display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" } as const;
  const button = (active: boolean) => ({ padding: "6px 10px", borderRadius: 8, border: "1px solid #ffffff66", background: active ? "#f5c518" : "transparent", color: active ? "#000" : "#fff" }) as const;
  return (
    <main style={{ position: "relative", isolation: "isolate", width: "100%", height: "100svh", background: "#000" }}>
      <DjStage stage={stage} speaking={speaking} section={section === "unknown" ? undefined : section} clipOverride={clipOverride} fadeMs={fadeMs} />
      <button style={{ position: "fixed", right: 16, bottom: 16, zIndex: 11, padding: "6px 10px", borderRadius: 8, border: "1px solid #ffffff66", background: "#000000cc", color: "#fff" }} onClick={() => setHidden((value) => !value)}>{hidden ? "パネルを表示" : "パネルを隠す"}</button>
      <section style={{ ...panel, display: hidden ? "none" : "grid" }} aria-label="動画切替の確認">
        <div style={row}><strong>動画を直接選ぶ</strong>{(Object.keys(CLIP_SOURCES) as ClipId[]).map((id) => <button key={id} data-clip-button={id} style={button(clipOverride === id)} onClick={() => setClipOverride(id)}>{clipLabels[id]}</button>)}</div>
        <div style={row}><strong>状態を直接選ぶ</strong>{STAGES.map((value) => <button key={value} data-stage={value} style={button(stage === value)} onClick={() => { setClipOverride(undefined); setStage(value); }}>{labels[value]}</button>)}</div>
        <div style={row}>
          <label><input type="checkbox" data-testid="speaking" checked={speaking} onChange={(event) => setSpeaking(event.target.checked)} /> DJが話している</label>
          <label>曲の区間 <select data-testid="section" value={section} onChange={(event) => setSection(event.target.value as SongSection | "unknown")}><option value="unknown">不明</option><option value="verse">Aメロ</option><option value="chorus">サビ</option></select></label>
          <label>フェード <input type="number" min={0} max={2000} step={100} value={fadeMs} onChange={(event) => setFadeMs(Number(event.target.value))} style={{ width: 70 }} /> ms</label>
        </div>
        <div style={row}>
          <strong>現在のアプリ状態から判定</strong>
          <select value={screen} onChange={(event) => setScreen(event.target.value as "talk" | "result")}><option value="talk">/talk</option><option value="result">/result</option></select>
          <select value={jobStatus} onChange={(event) => setJobStatus(event.target.value as JobStatus | "none")}>{["none", "preparing", "generating", "ready", "failed"].map((value) => <option key={value}>{value}</option>)}</select>
          <select value={audio} onChange={(event) => setAudio(event.target.value as AudioState)}>{["idle", "playing", "paused", "ended"].map((value) => <option key={value}>{value}</option>)}</select>
          <button style={button(false)} onClick={() => { setClipOverride(undefined); setStage(derived); }}>→ {derived} を適用</button>
        </div>
        <div data-testid="current">{clipOverride ? `動画を直接指定: ${clipLabels[clipOverride]}（${CLIP_SOURCES[clipOverride].split("/").pop()}）` : `状態: ${stage} ／ 動画: ${clipLabels[clipForStage(stage, speaking, section === "unknown" ? undefined : section)]}`}</div>
      </section>
    </main>
  );
}
