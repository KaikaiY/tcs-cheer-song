"use client";
import { showDevelopmentControls } from "@/lib/development-controls";
import { radioDj, radioShow, radioStation } from "@/lib/radio-brand";
import { useEffect, useRef, useState } from "react";
import { Guard, Stage } from "@/components/shell";
import { useSession } from "@/components/session";
import { clearGeneratedMusic, readGeneratedMusic } from "@/lib/music-runtime";
import { DjDialogue } from "@/components/dj-dialogue";
import { DjStage } from "@/components/dj-stage";
import { deriveStage, sectionForPlayback } from "@/lib/stage";
import { djSignoff } from "@/lib/dj-signoff";
import { buildLyricCues, type LyricSection } from "@/lib/lyric-sync";

export default function ResultPage() { return <Guard level="result"><MusicVideo /></Guard>; }

type MusicSource = { audioUrl: string; title: string; lyrics: string | null; visualSync?: string | null };
const demoLyrics: LyricSection[] = [
  { name: "INTRO", lines: ["さあ行こう　TCSフェスへ", "小さな一歩が　未来を変える"] },
  { name: "VERSE", lines: ["かいかい　積み重ねた日々", "開発の先に　笑顔が待ってる"] },
  { name: "CHORUS", lines: ["がんばれ！　まだ進める", "みんなの想いを　ひとつにして", "がんばれ！　きみならできる", "成功のその瞬間へ"] },
];
function parseLyrics(value: string | null): LyricSection[] { if (!value) return []; try { const parsed: unknown = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter((item): item is LyricSection => !!item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string" && Array.isArray((item as { lines?: unknown }).lines)) : []; } catch { return []; } }

function MusicVideo() {
  const { data, reset, update } = useSession();
  const audio = useRef<HTMLAudioElement>(null);
  const signoffAudio = useRef<HTMLAudioElement>(null);
  const signoffRequest = useRef<AbortController | null>(null);
  const signoffReady = useRef<Promise<void> | null>(null);
  const signoffPlayed = useRef(false);
  const [signoffText, setSignoffText] = useState("");
  const signoffUrl = useRef<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(90);
  const [playing, setPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [audioError, setAudioError] = useState("");
  const saved = readGeneratedMusic();
  const job = data.musicJob;
  const playbackId = job?.id ?? "current-result";
  const ended = data.completedPlaybackId === playbackId;
  const generated: (MusicSource & { wordTimestamps: string | null }) | null = saved ? { ...saved, wordTimestamps: saved.wordTimestamps } : (job?.status === "ready" && job.result ? { audioUrl: `/api/music-jobs/${job.id}/audio`, title: job.title || "あなたのための一曲", lyrics: job.lyrics || null, visualSync: job.visualSync || null, wordTimestamps: job.wordTimestamps || null } : null);
  const isDemo = data.mode === "demo";
  const demoAudioUrl = data.mockScenario === "audio-fail" ? "/audio/radio-unavailable.wav" : data.style === "female_idol" ? "/audio/idol-demo.wav" : "/audio/cheer-demo.wav";
  const source: (MusicSource & { wordTimestamps: string | null }) | null = isDemo ? { audioUrl: saved?.audioUrl || demoAudioUrl, title: data.style === "female_idol" ? "きらめくエール" : "TCS フルスロットル！", lyrics: JSON.stringify(demoLyrics), wordTimestamps: null } : generated;
  const result = data.result || job?.result;
  useEffect(() => {
    if (ended || new URLSearchParams(window.location.search).get("play") !== "1") return;
    void audio.current?.play().catch(() => { /* The play button remains available. */ });
  }, [ended, source?.audioUrl]);
  useEffect(() => {
    const player = signoffAudio.current;
    return () => {
      signoffRequest.current?.abort();
      signoffRequest.current = null;
      signoffReady.current = null;
      signoffPlayed.current = false;
      player?.pause();
      if (signoffUrl.current) URL.revokeObjectURL(signoffUrl.current);
      signoffUrl.current = null;
    };
  }, [result, source?.audioUrl]);
  if (!result || !source) return null;
  const style = result.brief.style;
  const sections = parseLyrics(source.lyrics);
  const cues = buildLyricCues(sections, source.wordTimestamps, duration, isDemo);
  const activeCue = cues.find((cue) => currentTime >= cue.startSeconds && currentTime < cue.endSeconds);
  const sungLines = cues.filter((cue) => cue.synced).map((cue) => cue.text);

  function prepareSignoff() {
    if (isDemo || signoffReady.current) return;
    const controller = new AbortController();
    signoffRequest.current = controller;
    signoffReady.current = (async () => {
      try {
        const response = await fetch("/api/dj-signoff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            nickname: data.answers.nickname,
            style,
            voice: data.djVoice,
            material: data.songMaterial,
            remarks: data.conversation.filter(({ role }) => role === "user").slice(-20).map(({ text }) => text.slice(0, 160)),
          }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const line = response.headers.get("X-DJ-Signoff");
        if (line) setSignoffText(decodeURIComponent(line));
        if (!response.ok) return;
        const speech = await response.blob();
        const player = signoffAudio.current;
        if (controller.signal.aborted || !player || !speech.size) return;
        signoffUrl.current = URL.createObjectURL(speech);
        player.src = signoffUrl.current;
      } catch {
        // The closing text remains available even when speech is unavailable.
      }
    })();
  }

  function completePlayback() {
    if (ended || signoffPlayed.current) return;
    signoffPlayed.current = true;
    setPlaying(false);
    setCurrentTime(duration);
    setAudioError("");
    update({ completedPlaybackId: playbackId });
    prepareSignoff();
    void signoffReady.current?.then(() => {
      if (signoffPlayed.current && signoffUrl.current) void signoffAudio.current?.play().catch(() => undefined);
    });
  }

  function toggle() {
    if (ended || !audio.current) return;
    if (audio.current.paused) {
      audio.current.play().catch(() => setAudioError("音源を届けられませんでした。もう一度、放送をつなぎ直してください。"));
    } else audio.current.pause();
  }
  function finish() { clearGeneratedMusic(); reset(); window.location.replace("/"); }
  function retryAudio() { setAudioError(""); audio.current?.load(); }
  const remaining = ended ? 0 : Math.max(0, duration - currentTime);

  return <Stage minimal><section className={`mv-scene ${style}`}>
    <div className="mv-video radio-booth-backdrop" aria-hidden="true" />
    <DjStage stage={deriveStage({ screen: "result", jobStatus: job?.status, audio: ended ? "ended" : playing ? "playing" : hasStarted ? "paused" : "idle" })} section={sectionForPlayback(source, currentTime, activeCue && !activeCue.synced ? activeCue.section : undefined)} />
    <div className="mv-shade" />
    <div className="dj-bird-placeholder dj-bird-result" aria-label="仮の鳥型DJシルエット"><i /><b /><em /></div>
    <header className="mv-header radio-mv-header"><span>{radioStation} 90.0</span><b>{radioShow}</b><span>{isDemo ? showDevelopmentControls && "DEMO BROADCAST" : "LIVE BROADCAST"}</span></header>
    <div className={`radio-play-meter${playing ? " is-playing" : ""}`} aria-label={playing ? "再生中" : "停止中"}><i /><i /><i /><i /><i /></div>
    <main className="mv-center">
      <div className={`mv-title-card${hasStarted || ended ? " is-hidden" : ""}`} aria-hidden={hasStarted || ended}><p>{radioStation} · NOW PLAYING</p><h1>{source.title}</h1><span>{radioDj}から、あなたへの一曲です</span></div>
      {!ended && activeCue && <div className="mv-caption" aria-live="polite">{showDevelopmentControls && <span>{activeCue.section}{activeCue.synced ? " · SYNCED" : " · DEMO TIMING"}</span>}<strong>{activeCue.text}</strong></div>}
    </main>
    {ended && <DjDialogue className="radio-signoff" line={signoffText || djSignoff(data.answers.nickname)} />}
    <footer className="mv-controls">
      {!ended && <button className="mv-play" onClick={toggle} aria-label={playing ? "一時停止" : "再生"}>{playing ? "Ⅱ" : "▶"}</button>}
      <div className="mv-progress"><progress aria-label="再生位置" max={duration} value={ended ? duration : currentTime} /><span>残り {Math.floor(remaining / 60)}:{String(Math.floor(remaining % 60)).padStart(2, "0")}</span></div>
      {showDevelopmentControls && <small>再生（開発用） {audioError ? "失敗" : ended ? "終了" : playing ? "再生中" : hasStarted ? "一時停止中" : "開始待ち"}</small>}
      <button className="mv-end" onClick={finish}>最初に戻る</button>
    </footer>
    <audio ref={audio} src={ended ? undefined : source.audioUrl} preload="metadata" onLoadedMetadata={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 90)} onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onPlay={() => { setAudioError(""); setHasStarted(true); setPlaying(true); prepareSignoff(); }} onPause={() => setPlaying(false)} onEnded={completePlayback} onError={() => { setPlaying(false); setAudioError("音源を届けられませんでした。もう一度、放送をつなぎ直してください。"); }} />
    <audio ref={signoffAudio} />
    {!ended && audioError && <p className="mv-error" role="alert">{audioError}<button onClick={retryAudio}>もう一度つなぐ</button></p>}
    {ended && (isDemo || sungLines.length > 0) && <details className="mv-details"><summary>歌詞を見る</summary><div>{isDemo ? sections.map((section, index) => <section key={`${section.name}-${index}`}><b>{section.name}</b><p>{section.lines.join("\n")}</p></section>) : <p>{sungLines.join("\n")}</p>}</div></details>}
  </section></Stage>;
}
