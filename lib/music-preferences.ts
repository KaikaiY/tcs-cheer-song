import { wasSpokenInConversation, type VocalGender } from "./song-material";
import type { ConversationMessage } from "./types";
import { isRecord } from "./validation";

export const musicPreferenceFields = {
  reference: "参考曲・アーティスト",
  genre: "ジャンル",
  tempo: "テンポ",
  mood: "雰囲気",
  voice: "歌声の性別・質感",
  instruments: "楽器",
  dynamics: "盛り上がり方",
} as const;

type Field = keyof typeof musicPreferenceFields;
export const musicPreferenceKeys = Object.keys(musicPreferenceFields) as Field[];

export function readMusicPreferences(
  value: unknown,
  conversation: ConversationMessage[],
  status: unknown,
  delegated: boolean,
) {
  const fields = musicPreferenceKeys.map((key) => {
    const field = isRecord(value) ? value[key] : undefined;
    const hint = isRecord(field) && typeof field.hint === "string" ? field.hint.trim().slice(0, 60) : "";
    const evidence = isRecord(field) && typeof field.evidence === "string" ? field.evidence.trim().slice(0, 250) : "";
    const accepted = Boolean(hint && wasSpokenInConversation(conversation, evidence));
    return { key, hint, evidence, accepted };
  });
  const hints = [...new Set(fields.filter(({ key, accepted }) => key !== "reference" && accepted).map(({ hint }) => hint))];
  const separator = "、";
  let preference = hints.join(separator);
  if (preference.length > 100) {
    const cap = Math.floor((100 - (hints.length - 1) * separator.length) / hints.length);
    preference = hints.map((hint) => hint.slice(0, cap)).join(separator);
  }
  const voice = fields.find(({ key, accepted }) => key === "voice" && accepted);
  const voiceHint = voice?.hint ?? "";
  const female = /女性|女声|女の人/u.test(voiceHint);
  const male = /男性|男声|男の人/u.test(voiceHint);
  const vocalGender: VocalGender | undefined = !delegated && !/以外|なし|ではなく|じゃなく/u.test(voiceHint) && female !== male
    ? female ? "female" : "male"
    : undefined;
  return {
    fields,
    vocalGender,
    preference: (delegated ? "おまかせ" : preference || (status === "default" ? "おまかせ" : "")) || undefined,
  };
}

export type MusicPreferenceDiagnostics = ReturnType<typeof readMusicPreferences>;
