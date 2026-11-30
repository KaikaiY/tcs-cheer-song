"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import { CLIP_SOURCES, clipForStage, type ClipId, type SongSection, type Stage } from "@/lib/stage";

type Props = {
  stage: Stage;
  /** True while the DJ is speaking (decided by the voice side). */
  speaking?: boolean;
  listening?: boolean;
  /** Current part of the song while playing (verse = calm, chorus = lively). Unknown → default clip. */
  section?: SongSection;
  /** Force a specific clip (preview / debugging only). Overrides the stage. */
  clipOverride?: ClipId;
  /** Cross-fade length, used both for switching clips and for hiding the loop seam. */
  fadeMs?: number;
};

// Keep the clips above the fallback background and beneath the shade and controls.
const stageStyle = { position: "absolute", inset: 0, zIndex: -3, pointerEvents: "none", isolation: "isolate", overflow: "hidden", backgroundImage: 'url("/backgrounds/radio-dj-still-3d.png")', backgroundSize: "cover", backgroundPosition: "center" } as const;
const videoStyle = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0 } as const;
type Player = { active: 0 | 1; busy: boolean; timer: number; interval: number };

// Plays the clip for the current stage. Two stacked <video> elements are
// cross-faded when the clip changes and shortly before a clip ends, so that
// the jump from the last frame back to the first frame is dissolved instead
// of cut.
export function DjStage({ stage, speaking = false, listening = false, section, clipOverride, fadeMs = 600 }: Props) {
  const clip = clipOverride ?? clipForStage(stage, speaking, section, listening);
  const conversational = stage === "conversation" || stage === "generating" || stage === "songReady";
  const showConversation = clip === "talking" || clip === "idle";
  return (
    <div className="dj-stage" data-clip={clip} aria-hidden="true" style={stageStyle}>
      {(conversational || showConversation) && <ConversationClips clip={showConversation ? clip : undefined} />}
      {!showConversation && <LoopingClip clip={clip} fadeMs={fadeMs} />}
    </div>
  );
}

// The conversation clips stay loaded through waiting and song introduction.
// Switching visibility immediately keeps the talking movement tied to audio.
function ConversationClips({ clip }: { clip?: "idle" | "talking" }) {
  const idle = useRef<HTMLVideoElement>(null);
  const talking = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    const active = clip === "idle" ? idle.current : clip === "talking" ? talking.current : null;
    const inactive = clip === "talking" ? idle.current : talking.current;
    inactive?.pause();
    if (inactive?.readyState && inactive.currentTime > 0) inactive.currentTime = 0;
    if (!active) idle.current?.pause();
    void active?.play().catch(() => undefined);
    return () => active?.pause();
  }, [clip]);

  return <>
    <video ref={idle} src={CLIP_SOURCES.idle} muted playsInline preload="auto" loop style={{ ...videoStyle, opacity: clip === "idle" ? 1 : 0 }} />
    <video ref={talking} src={CLIP_SOURCES.talking} muted playsInline preload="auto" loop style={{ ...videoStyle, opacity: clip === "talking" ? 1 : 0 }} />
  </>;
}

function LoopingClip({ clip, fadeMs }: { clip: ClipId; fadeMs: number }) {
  const slotA = useRef<HTMLVideoElement>(null);
  const slotB = useRef<HTMLVideoElement>(null);
  const player = useRef<Player>({ active: 0, busy: false, timer: 0, interval: 0 });

  useEffect(() => {
    const state = player.current;
    const videos = [slotA.current, slotB.current];
    return () => {
      window.clearTimeout(state.timer);
      videos.forEach((video) => video?.pause());
    };
  }, []);

  useEffect(() => {
    const a = slotA.current;
    const b = slotB.current;
    if (!a || !b) return;
    const videos = [a, b];
    const state = player.current;
    const src = CLIP_SOURCES[clip];
    let disposed = false;

    async function crossTo() {
      const prev = videos[state.active];
      const next = videos[state.active === 0 ? 1 : 0];
      state.busy = true;
      window.clearTimeout(state.timer);
      next.style.transition = "none";
      next.style.opacity = "0";
      if (next.getAttribute("data-src") !== src) { next.src = src; next.setAttribute("data-src", src); }
      next.currentTime = 0;
      try { await next.play(); } catch {
        if (!disposed) state.busy = false;
        return;
      }
      if (disposed) return;
      // The incoming video fades in on top of the outgoing one, which stays
      // fully visible underneath until the fade ends (no dip to black).
      next.style.zIndex = "2";
      prev.style.zIndex = "1";
      void next.offsetWidth;
      next.style.transition = `opacity ${fadeMs}ms linear`;
      next.style.opacity = "1";
      state.active = state.active === 0 ? 1 : 0;
      state.busy = false;
      state.timer = window.setTimeout(() => {
        prev.pause();
        prev.style.transition = "none";
        prev.style.opacity = "0";
      }, fadeMs + 60);
    }

    // A timer (not requestAnimationFrame) so the loop keeps going even when the
    // page is hidden or throttled; `ended` is the last-resort restart.
    function watchLoop() {
      const current = videos[state.active];
      const remaining = current.duration - current.currentTime;
      if (!state.busy && Number.isFinite(remaining) && current.duration > 0 && remaining <= fadeMs / 1000 + 0.1) void crossTo();
    }
    function restartIfEnded(event: Event) {
      if (event.target === videos[state.active] && !state.busy) void crossTo();
    }

    void crossTo();
    state.interval = window.setInterval(watchLoop, 50);
    videos.forEach((video) => video.addEventListener("ended", restartIfEnded));
    return () => {
      disposed = true;
      videos[state.active === 0 ? 1 : 0].pause();
      state.busy = false;
      window.clearInterval(state.interval);
      videos.forEach((video) => video.removeEventListener("ended", restartIfEnded));
    };
  }, [clip, fadeMs]);

  return (
    <>
      <video ref={slotA} muted playsInline preload="auto" style={videoStyle} />
      <video ref={slotB} muted playsInline preload="auto" style={videoStyle} />
    </>
  );
}
