import type { DjVoice } from "./dj-voice";
import type { SongMaterial } from "./song-material";

export type Style = "male_cheer_squad" | "female_idol";
export type RunMode = "demo" | "live";
export type MockScenario = "quick" | "wait30" | "wait120" | "fail" | "retry-success" | "audio-fail";

export type Answers = {
  nickname: string;
  futureGoal: string;
  encouragementTarget: string;
  strength: string;
  musicPreference: string;
};
export type ConversationMessage = {
  role: "user" | "assistant";
  text: string;
};

export type SongProfile = {
  version: "v1";
  summary: string;
  personalMotifs: string[];
  musicalHints: string[];
};

export type Character = {
  id: Style;
  name: string;
  vocalType: "男性" | "女性";
  musicStyle: string;
  description: string;
  image: string;
  accent: string;
};

export type Submission = { consent: true; answers: Answers; profile: SongProfile; style: Style };
export type TimelineItem = {
  id: "intro" | "verse" | "chorus" | "bridge" | "finalChorus" | "outro";
  label: string;
  startSeconds: number;
  endSeconds: number;
  energy: "low" | "medium" | "high";
  visualCategory: string;
};
export type MusicSyncSection = {
  id: string;
  name: string;
  startMs: number;
  endMs: number;
  energy: "low" | "medium" | "high";
};
export type MusicSyncPlan = {
  version: "v1";
  durationMs: number;
  sections: MusicSyncSection[];
};
export type CreativeBrief = {
  version: "v1";
  style: Style;
  targetDurationSeconds: number;
  elevenMusicPrompt: string;
  timeline: TimelineItem[];
};
export type Result = { brief: CreativeBrief; briefMode: "mock" | "live" };
export type MusicJob = { id: string; status: "preparing" | "generating" | "ready" | "failed"; error?: string; profile?: SongProfile; result?: Result; title?: string; lyrics?: string; visualSync?: string; wordTimestamps?: string };
export type Session = {
  consent: boolean;
  mode: RunMode;
  answers: Answers;
  style: Style | "";
  questionIndex: number;
  conversation: ConversationMessage[];
  songMaterial?: SongMaterial;
  memoryInterviewStep?: number;
  djVoice?: DjVoice;
  profile?: SongProfile;
  result?: Result;
  musicJob?: MusicJob;
  completedPlaybackId?: string;
  mockScenario?: MockScenario;
};
