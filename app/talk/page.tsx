"use client";
import { showDevelopmentControls } from "@/lib/development-controls";
import { formatRadioCaption, radioDj, radioShow, radioStation } from "@/lib/radio-brand";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Guard, Stage } from "@/components/shell";
import { RealtimeVoice } from "@/components/realtime-voice";
import { DjDialogue } from "@/components/dj-dialogue";
import { DjStage } from "@/components/dj-stage";
import { interviewInstruction, isMusicConfirmation, musicConfirmationStep, nextInterviewStep, wasInterviewQuestionAsked } from "@/lib/memory-interview";
import { isMeaningfulRadioTurn } from "@/lib/radio-name";
import { isVocalGender, musicPreferenceFields, musicPreferenceKeys, type MusicPreferenceDiagnostics } from "@/lib/music-preferences";
import { songIntroductionLine } from "@/lib/prompts/dj-yellow-bird";
import { deriveStage } from "@/lib/stage";
import { DemoVoice } from "@/components/demo-voice";
import { useSession } from "@/components/session";
import { isSongWithdrawal, memoryMaterialConversation, parseSongMaterial, songMaterialTimeoutMs, type SongMaterial, type VocalGender } from "@/lib/song-material";
import { demoResult } from "@/lib/demo";
import { saveGeneratedMusic } from "@/lib/music-runtime";
import { isRecord } from "@/lib/validation";
import type { ConversationMessage, MockScenario, Style } from "@/lib/types";

const mockDelays: Record<MockScenario, number> = { quick: 2300, wait30: 30_000, wait120: 120_000, fail: 2300, "retry-success": 2300, "audio-fail": 2300 };
const mockLabels: Record<MockScenario, string> = { quick: "短時間で成功", wait30: "30秒待って成功", wait120: "120秒待って成功", fail: "失敗", "retry-success": "一度失敗して再試行", "audio-fail": "再生失敗" };

export default function TalkPage() {
  return <Guard level="talk"><TalkInterview /></Guard>;
}

function TalkInterview() {
  const { data, update } = useSession();
  const router = useRouter();
  const [summarizing, setSummarizing] = useState(false);
  const [checkingMaterial, setCheckingMaterial] = useState(false);
  const [materialCheck, setMaterialCheck] = useState("発言待ち");
  const [vocalChoice, setVocalChoice] = useState<VocalGender>();
  const [storyDiagnostics, setStoryDiagnostics] = useState<SongMaterial>();
  const [musicDiagnostics, setMusicDiagnostics] = useState<MusicPreferenceDiagnostics>();
  const [materialIssue, setMaterialIssue] = useState<"story" | "music" | "request">();
  const [pollFailure, setPollFailure] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [introductionProgress, setIntroductionProgress] = useState<"requested" | "speaking" | "interrupted">();
  const introductionLabel = introductionProgress === "speaking" ? "DJが紹介中" : introductionProgress === "requested" ? "DJの発話開始待ち" : introductionProgress === "interrupted" ? "中断後の会話の区切り待ち" : "会話の区切り待ち";
  const [djSpeaking, setDjSpeaking] = useState(false);
  const [djListening, setDjListening] = useState(false);
  const backgroundMusic = useRef<HTMLAudioElement>(null);
  const [caption, setCaption] = useState<{ role: "user" | "assistant"; text: string; final: boolean } | null>(null);
  const [error, setError] = useState("");
  const [jobConnectionLost, setJobConnectionLost] = useState(false);
  const [job, setJob] = useState(data.musicJob);
  const jobStartLock = useRef(Boolean(data.musicJob));
  const selection = useRef<AbortController | null>(null);
  const backgroundSelection = useRef<AbortController | null>(null);
  const pendingBackgroundHistory = useRef<ConversationMessage[] | undefined>(undefined);
  const [recoveredMaterial, setRecoveredMaterial] = useState<SongMaterial>();
  const storyDraft = useRef<SongMaterial | undefined>(undefined);
  const jobRequest = useRef<AbortController | null>(null);
  const pendingJobId = useRef<string | undefined>(undefined);
  const abandonedJob = useRef<string | undefined>(undefined);
  const [preparedAudio, setPreparedAudio] = useState<{ id: string; url: string }>();
  const [voiceFallback, setVoiceFallback] = useState(false);
  const showVoiceFallback = useCallback(() => setVoiceFallback(true), []);
  const [audioAttempt, setAudioAttempt] = useState(0);
  const transferredAudio = useRef<string | undefined>(undefined);
  useEffect(() => () => {
    selection.current?.abort();
    backgroundSelection.current?.abort();
    pendingBackgroundHistory.current = undefined;
    jobRequest.current?.abort();
  }, []);
  useLayoutEffect(() => {
    const player = backgroundMusic.current;
    if (player) player.volume = djSpeaking || djListening ? 0.04 : 0.1;
  }, [djSpeaking, djListening]);

  useEffect(() => {
    const player = backgroundMusic.current;
    if (!player) return;
    const play = () => {
      if (player.paused && !transferredAudio.current) void player.play().catch(() => undefined);
    };
    play();
    // A restored conversation can need a fresh gesture to start audible media.
    document.addEventListener("pointerdown", play);
    document.addEventListener("keydown", play);
    return () => {
      document.removeEventListener("pointerdown", play);
      document.removeEventListener("keydown", play);
      player.pause();
    };
  }, []);

  const style = data.style as Style;
  const isDemo = data.mode === "demo";
  const nickname = data.answers.nickname.trim();
  const messages = data.conversation;
  const conversationRef = useRef(messages);
  const interviewStep = useRef(data.memoryInterviewStep ?? 0);
  const answersRef = useRef(data.answers);
  const latestAssistant = [...messages].reverse().find((message) => message.role === "assistant");

  useEffect(() => { conversationRef.current = messages; }, [messages]);
  useEffect(() => { answersRef.current = data.answers; }, [data.answers]);

  async function composeProfile(material: SongMaterial) {
    if (jobStartLock.current) return;
    jobStartLock.current = true;
    backgroundSelection.current?.abort();
    backgroundSelection.current = null;
    pendingBackgroundHistory.current = undefined;
    const controller = new AbortController();
    jobRequest.current = controller;
    setSummarizing(true); setError(""); setMaterialIssue(undefined);
    try {
      const id = pendingJobId.current ??= crypto.randomUUID();
      const response = await fetch("/api/music-jobs", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, style, material }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      const value: unknown = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !isRecord(value) || value.id !== id) throw new Error(isError(value) ? value.error : "楽曲制作を開始できませんでした。");
      pendingJobId.current = undefined;
      const pending = { id, status: "preparing" as const };
      setJob(pending);
      setVoiceFallback(false);
      setIntroductionProgress(undefined);
      setPollFailure(false);
      update({ musicJob: pending, songMaterial: material, result: undefined });
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "楽曲制作を開始できませんでした。");
      jobStartLock.current = false;
      update({ songMaterial: material });
    } finally {
      if (jobRequest.current === controller) {
        jobRequest.current = null;
        setSummarizing(false);
      }
    }
  }

  function continueDemo() {
    if (summarizing || (jobStartLock.current && job?.status !== "failed")) return;
    jobStartLock.current = true;
    setSummarizing(true);
    const attempt = job?.status === "failed" ? "retry" : "first";
    const pending = { id: `demo-${attempt}-${Date.now()}`, status: "generating" as const };
    setJob(pending);
    update({ musicJob: pending });
  }

  useEffect(() => {
    if (!isDemo || job?.status !== "generating") return;
    const scenario = data.mockScenario || "quick";
    const startedAt = Number(job.id.split("-").at(-1));
    const remaining = Number.isFinite(startedAt)
      ? Math.max(0, startedAt + mockDelays[scenario] - Date.now())
      : mockDelays[scenario];
    const timer = window.setTimeout(() => {
      if (scenario === "fail" || (scenario === "retry-success" && !job.id.startsWith("demo-retry-"))) {
        const failed = { ...job, status: "failed" as const, error: "ただいま回線が混み合っています。少し時間をおいて、もう一度お試しください。" };
        setJob(failed);
        update({ musicJob: failed });
        jobStartLock.current = false;
      } else {
        const complete = { ...job, status: "ready" as const, ...demoResult(style) };
        setJob(complete);
        update({ musicJob: complete, profile: complete.profile, result: complete.result });
      }
      setSummarizing(false);
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [data.mockScenario, isDemo, job, style, update]);

  useEffect(() => {
    if (!job || !["preparing", "generating"].includes(job.status) || isDemo) return;
    const controller = new AbortController();
    let polling = false;
    const timer = window.setInterval(async () => {
      if (polling) return;
      polling = true;
      try {
        const response = await fetch(`/api/music-jobs/${job.id}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6_000)]),
        });
        const next: unknown = await response.json();
        if (controller.signal.aborted || abandonedJob.current === job.id) return;
        if (response.ok && isRecord(next) && next.id === job.id &&
          ["preparing", "generating", "ready", "failed"].includes(String(next.status))) {
          setPollFailure(false);
          const typed = next as typeof job;
          setJob(typed);
          update({ musicJob: typed, profile: typed.profile, result: typed.result });
          return;
        }
        // The local server keeps jobs in memory.  A dev-server restart therefore
        // cannot be treated as an endless "selecting" state.
        if (response.status === 404) {
          const failed = { ...job, status: "failed" as const, error: "放送スタジオとの接続が切れました。会話内容はこの画面に残っています。" };
          setJob(failed);
          update({ musicJob: failed });
          setJobConnectionLost(true);
          setPollFailure(false);
        } else {
          setPollFailure(true);
        }
      } catch {
        if (!controller.signal.aborted) setPollFailure(true);
      } finally {
        polling = false;
      }
    }, 1200);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [isDemo, job, pollAttempt, update]);

  const readyJob = job?.status === "ready" ? job : undefined;
  const audioPath = readyJob && (isDemo
    ? data.mockScenario === "audio-fail" ? "/audio/radio-unavailable.wav" : style === "female_idol" ? "/audio/idol-demo.wav" : "/audio/cheer-demo.wav"
    : `/api/music-jobs/${readyJob.id}/audio`);

  useEffect(() => {
    if (!readyJob || !audioPath) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
    let url: string | undefined;
    async function preload(path: string, id: string) {
      try {
        const response = await fetch(path, { signal });
        if (!response.ok) throw new Error("Audio not available");
        const blob = await response.blob();
        signal.throwIfAborted();
        url = URL.createObjectURL(blob);
        const audio = new Audio();
        try {
          await new Promise<void>((resolve, reject) => {
            audio.addEventListener("canplay", () => resolve(), { once: true, signal });
            audio.addEventListener("error", () => reject(new Error("Audio not playable")), { once: true, signal });
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            audio.preload = "auto";
            audio.src = url!;
          });
        } finally {
          audio.removeAttribute("src");
          audio.load();
        }
        signal.throwIfAborted();
        setError("");
        setPreparedAudio({ id, url });
      } catch {
        if (url) URL.revokeObjectURL(url);
        if (!controller.signal.aborted) setError("音源を読み込めませんでした。");
      }
    }
    void preload(audioPath, readyJob.id);
    return () => {
      controller.abort();
      if (url && transferredAudio.current !== url) URL.revokeObjectURL(url);
    };
  }, [audioAttempt, audioPath, readyJob]);

  const playable = Boolean(readyJob && preparedAudio?.id === readyJob.id);
  const openResult = useCallback(() => {
    if (!readyJob?.result || !preparedAudio || preparedAudio.id !== readyJob.id || abandonedJob.current === readyJob.id || transferredAudio.current) return;
    backgroundMusic.current?.pause();
    transferredAudio.current = preparedAudio.url;
    saveGeneratedMusic({ audioUrl: preparedAudio.url, title: readyJob.title || (isDemo ? "TCS フルスロットル！" : "あなたのための一曲"), lyrics: readyJob.lyrics || null, visualSync: readyJob.visualSync || null, wordTimestamps: readyJob.wordTimestamps || null });
    update({ profile: readyJob.profile, result: readyJob.result, musicJob: readyJob });
    router.replace("/result?play=1");
  }, [isDemo, preparedAudio, readyJob, router, update]);

  useEffect(() => {
    if (!isDemo || !playable) return;
    const timer = window.setTimeout(openResult, 5500);
    return () => window.clearTimeout(timer);
  }, [isDemo, openResult, playable]);

  const playableJobId = playable ? readyJob?.id : undefined;
  useEffect(() => {
    if (isDemo || !playableJobId) return;
    const timer = window.setTimeout(showVoiceFallback, 15_000);
    return () => window.clearTimeout(timer);
  }, [isDemo, playableJobId, showVoiceFallback]);

  async function retryMusic() {
    if (!job) return;
    if (isDemo) { continueDemo(); return; }
    try {
      const response = await fetch(`/api/music-jobs/${job.id}/retry`, { method: "POST" });
      if (abandonedJob.current === job.id) return;
      if (response.status === 404) {
        setJobConnectionLost(true);
        setError("制作ジョブが見つかりません。会話内容からもう一度準備できます。");
        return;
      }
      if (!response.ok) throw new Error("Retry failed");
      const value = await response.json() as typeof job;
      if (abandonedJob.current === job.id) return;
      setJob(value);
      update({ musicJob: value, profile: value.profile, result: value.result });
      setJobConnectionLost(false);
      setError("");
    } catch {
      setError("もう一度つなげませんでした。スタッフにお知らせください。");
    }
  }

  function restartLostJob() {
    if (!data.songMaterial) return;
    jobStartLock.current = false;
    setJobConnectionLost(false);
    void composeProfile({ ...data.songMaterial, musicPreference: data.songMaterial.musicPreference ?? "おまかせ" });
  }

  function saveTranscript(role: "user" | "assistant", transcript: string) {
    const text = transcript.trim().slice(0, 500);
    if (!text) return;
    const conversation = [...conversationRef.current, { role, text }];
    conversationRef.current = conversation;
    update({ conversation });
    if (role === "assistant" || isDemo) return;
    if (isSongWithdrawal(text)) {
      abandonedJob.current = job?.id;
      selection.current?.abort();
      selection.current = null;
      backgroundSelection.current?.abort();
      backgroundSelection.current = null;
      pendingBackgroundHistory.current = undefined;
      setCheckingMaterial(false);
      pendingJobId.current = undefined;
      setRecoveredMaterial(undefined);
      setVocalChoice(undefined);
      storyDraft.current = undefined;
      jobRequest.current?.abort();
      setMaterialCheck("題材を取り消しました");
      setStoryDiagnostics(undefined);
      setMusicDiagnostics(undefined);
      interviewStep.current = 0;
      setMaterialIssue(undefined);
      jobStartLock.current = false;
      setSummarizing(false);
      setJob(undefined);
      setError("");
      setJobConnectionLost(false);
      setVoiceFallback(false);
      update({ musicJob: undefined, songMaterial: undefined, profile: undefined, result: undefined, memoryInterviewStep: 0 });
      return interviewInstruction(0);
    }
    if (jobStartLock.current) return;
    const step = interviewStep.current;
    const previous = conversation.at(-2);
    const asked = wasInterviewQuestionAsked(step, previous?.role === "assistant" ? previous.text : "");
    const confirming = isMusicConfirmation(text);
    const supplement = !confirming && isMeaningfulRadioTurn(text) && !/^(?:どうも)?ありがとう(?:ございます)?[。！!\s]*$/u.test(text);
    if (step >= musicConfirmationStep && supplement) setRecoveredMaterial(undefined);

    if (selection.current) {
      if (step >= musicConfirmationStep && supplement) {
        selection.current.abort();
        selection.current = null;
        void checkMaterial(conversation, "review");
      }
      return "「少し待っててね」と一言返す。曲の題材や曲調には触れない。";
    }
    if (step >= musicConfirmationStep && supplement && materialIssue) {
      void checkMaterial(conversation, "review");
      return "補足を受け取ったことだけ伝える。「ありがとう、今の話も確認するね」と一言返す。曲の題材や曲調には触れない。";
    }
    if (step >= musicConfirmationStep && confirming && asked && materialIssue !== "story") {
      confirmInterview(conversation);
      return "「ありがとう、少し待っててね」と一言返す。曲の題材や曲調、歌詞などは言わない。";
    }
    if (step < musicConfirmationStep && asked && isMeaningfulRadioTurn(text)) {
      interviewStep.current = nextInterviewStep(step, text);
      update({ memoryInterviewStep: interviewStep.current });
    }
    if (supplement) void checkMaterial(conversation, "background");
    if (materialIssue === "story") return "思い出の中で具体的に何があったか、一つだけ聞く。曲の制作は始めない。";
    if (materialIssue === "music") return "テンポ、雰囲気、歌声、楽器のうち、どれか一つ希望があるか短く聞く。曲調全体をおまかせにもできると伝える。曲の制作は始めない。";
    return interviewInstruction(interviewStep.current);
  }

  function confirmInterview(history: ConversationMessage[]) {
    if (interviewStep.current < musicConfirmationStep || selection.current || jobStartLock.current) return;
    if (recoveredMaterial) void composeProfile(recoveredMaterial);
    else void checkMaterial(history, "start");
  }

  async function checkMaterial(history: ConversationMessage[], mode: "background" | "review" | "start") {
    if (jobStartLock.current || selection.current) return;
    const background = mode === "background";
    if (background && backgroundSelection.current) {
      pendingBackgroundHistory.current = history;
      return;
    }
    if (!background) {
      backgroundSelection.current?.abort();
      backgroundSelection.current = null;
      pendingBackgroundHistory.current = undefined;
    }
    const withdrawal = history.findLastIndex(({ role, text }) => role === "user" && isSongWithdrawal(text));
    const recent = history.slice(withdrawal + 1);
    const lastAnswer = recent.findLastIndex(({ role }) => role === "user");
    if (lastAnswer < 0) return;
    const conversation = recent.slice(0, lastAnswer + 1);
    const controller = new AbortController();
    const activeSelection = background ? backgroundSelection : selection;
    activeSelection.current = controller;
    setMaterialCheck(background ? "会話を続けながら確認中" : "本人の発言を判定中");
    if (!background) {
      setCheckingMaterial(true);
      setMaterialIssue(undefined);
      setError("");
    }
    try {
      const response = await fetch("/api/talk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songConversation: memoryMaterialConversation(conversation), storyDraft: storyDraft.current, vocalGender: vocalChoice }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(songMaterialTimeoutMs + 3_000)]),
      });
      const value: unknown = await response.json();
      if (controller.signal.aborted || jobStartLock.current) return;
      if (!response.ok || !isRecord(value) || !("material" in value)) {
        const requestId = isRecord(value) && typeof value.requestId === "string" ? value.requestId : "";
        setMaterialCheck(`題材判定の応答エラー（HTTP ${response.status}）${requestId ? ` 照会ID ${requestId}` : ""}`);
        if (!background) {
          setMaterialIssue("request");
          setError(isError(value) ? value.error : "");
        }
        return;
      }
      if (showDevelopmentControls && isRecord(value.music) && Array.isArray(value.music.fields)) {
        setMusicDiagnostics(value.music as MusicPreferenceDiagnostics);
      }
      const material = parseSongMaterial(value.material);
      storyDraft.current = parseSongMaterial(value.storyDraft) ?? material ?? (value.discardPreviousStory === true ? undefined : storyDraft.current);
      if (showDevelopmentControls) setStoryDiagnostics(storyDraft.current);
      if (!background && !material?.musicPreference) setMaterialIssue(value.waitingFor === "music" ? "music" : "story");
      setMaterialCheck(material?.musicPreference ? "題材と曲調が揃いました" : value.waitingFor === "music" ? "曲調を聞き取り中" : "題材または具体的な場面を聞き取り中");
      if (material?.musicPreference) {
        if (mode === "start") void composeProfile(material);
        if (mode === "review") setRecoveredMaterial(material);
      }
    } catch {
      if (!controller.signal.aborted) {
        setMaterialCheck("題材判定の通信エラーまたはタイムアウト");
        if (!background) setMaterialIssue("request");
      }
    } finally {
      if (activeSelection.current === controller) {
        activeSelection.current = null;
        if (background) {
          const pending = pendingBackgroundHistory.current;
          pendingBackgroundHistory.current = undefined;
          if (!controller.signal.aborted && pending) void checkMaterial(pending, "background");
        } else {
          setCheckingMaterial(false);
        }
      }
    }
  }

  function updateCaption(role: "user" | "assistant", transcript: string, final: boolean) {
    setCaption({ role, text: transcript, final });
    if (final) window.setTimeout(() => setCaption((current) => current?.role === role && current.text === transcript ? null : current), 4000);
  }

  function correctNickname(nickname: string) {
    const answers = { ...answersRef.current, nickname: nickname.slice(0, 24) };
    answersRef.current = answers;
    update({ answers });
  }

  const guidance = playable ? "ready" : job && job.status !== "failed" ? "create" : undefined;

  const canConfirm = !isDemo && !job && (data.memoryInterviewStep ?? 0) >= musicConfirmationStep
    && !checkingMaterial && !summarizing && (!materialIssue || (materialIssue === "music" && vocalChoice))
    && !(error && data.songMaterial);
  const vocalGender = data.songMaterial ? data.songMaterial.vocalGender : vocalChoice ?? musicDiagnostics?.vocalGender;
  const assistantIsSpeaking = caption?.role === "assistant";
  const demoIntroduction = isDemo && playable;
  const line = demoIntroduction ? songIntroductionLine(nickname) : assistantIsSpeaking ? caption.text : formatRadioCaption(latestAssistant?.text ?? "");

  return <Stage minimal>
    <section className={`vn-scene radio-dj ${style}`}>
      <audio ref={backgroundMusic} src="/sounds/Aile_Station_Jingle_2026-11-21T063809.mp3" loop preload="auto" />
      <div className="radio-dj-background" aria-hidden="true" />
      <DjStage stage={deriveStage({ screen: "talk", jobStatus: job?.status })} speaking={isDemo ? demoIntroduction || (assistantIsSpeaking && !caption.final) : djSpeaking} listening={djListening} />
      <div className="vn-vignette" aria-hidden="true" />
      <div className="radio-console" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
      <div className="dj-bird-placeholder" aria-label="仮の鳥型DJシルエット"><i /><b /><em /></div>
      <div className="radio-on-air" aria-hidden="true"><b>ON AIR</b><span>STUDIO</span></div>
      <div className="vn-topline"><span>{radioStation} · {radioShow}</span><span>あなたの思い出を音楽に</span></div>
      <DjDialogue line={line}>
        <div className="vn-controls">
          {isDemo ? <DemoVoice autoStart={!job} nickname={nickname} onComplete={continueDemo} onTranscript={saveTranscript} onLiveTranscript={updateCaption} /> : <RealtimeVoice voice={data.djVoice} onListeningChange={setDjListening} interviewStep={data.memoryInterviewStep} onSpeakingChange={setDjSpeaking} style={style} nickname={nickname} phase={job ? "waiting" : "interview"} autoStart guidance={guidance} onIntroductionEnded={openResult} onIntroductionProgress={showDevelopmentControls ? setIntroductionProgress : undefined} onIntroductionUnavailable={showVoiceFallback} onTranscript={saveTranscript} onLiveTranscript={updateCaption} />}
          {(canConfirm || (!job && materialIssue === "music")) && <label>曲のボーカル <select value={vocalChoice ?? ""} onChange={(event) => {
            setVocalChoice(isVocalGender(event.target.value) ? event.target.value : undefined);
            setRecoveredMaterial(undefined);
          }}>
            <option value="">会話で伝えた希望を使う</option>
            <option value="female">女性</option>
            <option value="male">男性</option>
          </select></label>}
          {canConfirm && <button type="button" className="vn-finish" onClick={() => confirmInterview(conversationRef.current)}>この内容で曲を作る</button>}
          {playable && voiceFallback && <button className="vn-finish" onClick={openResult}>音楽を聴く　→</button>}
        </div>
        {!job && !nickname && <label className="nickname-check">呼び名の聞き取り確認・修正<input value={data.answers.nickname} onChange={(event) => correctNickname(event.target.value)} placeholder="例：かいかい" maxLength={24} /></label>}
        {showDevelopmentControls && isDemo && !job && <label className="mock-control">モック検証用<select value={data.mockScenario || "quick"} onChange={(event) => update({ mockScenario: event.target.value as MockScenario })}>{(Object.keys(mockLabels) as MockScenario[]).map((scenario) => <option key={scenario} value={scenario}>{mockLabels[scenario]}</option>)}</select></label>}
        {checkingMaterial && <p role="status">思い出と曲調を確認しています…</p>}
        {canConfirm && recoveredMaterial && <p role="status">補足を反映しました。「お願いします」と話すか、「この内容で曲を作る」を押してください。</p>}
        {summarizing && !job && !isDemo && <p role="status">楽曲制作を開始しています…</p>}
        {pollFailure && (job?.status === "preparing" || job?.status === "generating") && (
          <div className="inline-error" role="status">
            <p>曲の進み具合を取得できませんでした。同じ曲の状況を確認し直しています。</p>
            <button type="button" className="vn-finish" onClick={() => setPollAttempt((attempt) => attempt + 1)}>曲の状況を確認する</button>
          </div>
        )}
        {materialIssue && !job && <p className="inline-error" role="alert">
          {materialIssue === "story"
            ? "思い出の場面を読み取れませんでした。心に残っている場面や、そこで何があったかをマイクで一言聞かせてください。"
            : materialIssue === "music"
              ? "曲調の希望を読み取れませんでした。希望をもう一度話すか、「曲調はおまかせ」と伝えてください。"
              : error || "会話の読み取りに失敗しました。"}
          <button className="vn-finish" onClick={() => void checkMaterial(conversationRef.current, "review")}>この会話をもう一度読み取る</button>
          {materialIssue === "music" && (data.memoryInterviewStep ?? 0) >= musicConfirmationStep && <button className="vn-finish" onClick={() => {
            if (storyDraft.current) void composeProfile({ ...storyDraft.current, musicPreference: "おまかせ" });
          }}>曲調はおまかせで作る</button>}
        </p>}
        {error && materialIssue !== "request" && <p className="inline-error" role="alert">{error}
          {readyJob && !playable && <button className="vn-finish" onClick={() => setAudioAttempt((value) => value + 1)}>もう一度読み込む</button>}
          {!job && data.songMaterial && <button className="vn-finish" onClick={restartLostJob}>もう一度つなぐ</button>}
        </p>}
        {job?.status === "failed" && <p className="inline-error" role="alert">{job.error || "曲の準備がうまくいきませんでした。"}<button className="vn-finish" onClick={retryMusic}>もう一度つなぐ</button>{jobConnectionLost && data.songMaterial && <button className="vn-finish" onClick={restartLostJob}>会話内容からもう一度準備する</button>}</p>}
        {showDevelopmentControls && (
          <details className="radio-diagnostics">
            <summary>進行状況（開発用）</summary>
            <ul>
              <li>題材判定 {materialCheck}</li>
              <li>思い出の題材 {storyDiagnostics?.topic ?? "未取得"}</li>
              <li>思い出の場面 {storyDiagnostics?.scene ?? "未取得"}</li>
              <li>曲調の取得状況
                <ul>{musicPreferenceKeys.map((key) => {
                  const field = musicDiagnostics?.fields.find((item) => item.key === key);
                  const status = !musicDiagnostics ? "抽出前" : field?.deferred ? "おまかせ" : !field?.hint ? "未確認" : !field.accepted ? "本人の発言で照合できず" : key === "reference" ? "取得（参考情報）" : "取得";
                  return <li key={key}><b>{musicPreferenceFields[key]}</b> {status}{field?.hint && ` ／ ${field.hint}`}{field?.evidence && ` ／ 発言「${field.evidence}」`}</li>;
                })}</ul>
              </li>
              <li>歌唱の必須指定 {vocalGender === "female" ? "女性ボーカル" : vocalGender === "male" ? "男性ボーカル" : "指定なし"}</li>
              <li>生成に渡す曲調 {data.songMaterial?.musicPreference ?? musicDiagnostics?.preference ?? "未確定"}</li>
              <li>楽曲制作 {job?.status ?? (summarizing ? "開始リクエスト中" : error && data.songMaterial ? "開始失敗" : "未開始")}{pollFailure && "（状態の取得に失敗）"}</li>
              <li>音源 {playable ? "再生可能" : readyJob ? error ? "読み込み失敗" : "読み込み中" : "未取得"}</li>
              <li>曲紹介 {playable ? voiceFallback ? "音声案内なし・手動で再生へ" : introductionLabel : "待機"}</li>
            </ul>
          </details>
        )}
        {showDevelopmentControls && <details className="vn-history">
          <summary>会話ログを見る <span>{messages.length}</span></summary>
          <div>{messages.map((message, index) => <p key={`${message.role}-${index}`} className={message.role}><b>{message.role === "assistant" ? radioDj : "あなた"}</b>{message.role === "assistant" ? formatRadioCaption(message.text) : message.text}</p>)}</div>
        </details>}
      </DjDialogue>
    </section>
  </Stage>;
}

function isError(value: unknown): value is { error: string } { return !!value && typeof value === "object" && "error" in value && typeof (value as { error?: unknown }).error === "string"; }
