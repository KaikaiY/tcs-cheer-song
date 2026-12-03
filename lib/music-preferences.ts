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

export function isVocalGender(value: unknown): value is VocalGender {
  return value === "male" || value === "female";
}

function genderIn(value: string): VocalGender | undefined {
  const female = /女性|女声|女の人/u.test(value);
  const male = /男性|男声|男の人/u.test(value);
  return female !== male && !/以外|なし|ではなく|じゃなく|の方ではない|苦手|避け|不要/u.test(value)
    ? female ? "female" : "male"
    : undefined;
}

function spokenVocalGender(conversation: ConversationMessage[]) {
  for (let index = conversation.length - 1; index >= 0; index--) {
    const turn = conversation[index];
    if (turn.role !== "user") continue;
    const text = turn.text.normalize("NFKC");
    const question = conversation[index - 1];
    const discussingVoice = question?.role === "assistant" && /歌声|ボーカル|歌い手|男性.*女性|女性.*男性/u.test(question.text);
    if (/^(?:曲調全体|曲調は全部|曲調はすべて|全部|すべて)[はも、\s]*(?:おまかせ|お任せ)/u.test(text)) return null;
    if (discussingVoice && /^(?:歌声|ボーカル)?(?:は)?[、\s]*(?:おまかせ|お任せ|どちらでも)/u.test(text)) return null;
    if (/(?:歌声|ボーカル|歌い手)[はも、\s]*(?:おまかせ|お任せ|どちらでも)/u.test(text)) return null;
    const correction = text.match(/(?:女性|男性)(?:の(?:歌声|ボーカル|声))?(?:ではなく|じゃなくて?|ではなくて)[、\s]*((?:女性|男性)(?:の(?:歌声|ボーカル|声))?)/u);
    if (correction) return genderIn(correction[1]);
    if (genderIn(text) && (discussingVoice || /(?:女性|男性)の(?:歌声|ボーカル|声で)|(?:歌声|ボーカル|歌い手)[はを、\s]*(?:女性|男性)|^(?:(?:女性|男性)(?:で(?:お願いします|頼みます)|がいい(?:です)?)|やっぱり[、\s]*(?:女性|男性)で)[。！!\s]*$/u.test(text))) {
      return genderIn(text);
    }
  }
}

export function readMusicPreferences(
  value: unknown,
  conversation: ConversationMessage[],
  status: unknown,
  delegated: boolean,
  override?: VocalGender,
) {
  const fields = musicPreferenceKeys.map((key) => {
    const field = isRecord(value) ? value[key] : undefined;
    const hint = isRecord(field) && typeof field.hint === "string" ? field.hint.trim().slice(0, 60) : "";
    const evidence = isRecord(field) && typeof field.evidence === "string" ? field.evidence.trim().slice(0, 250) : "";
    const verified = wasSpokenInConversation(conversation, evidence);
    const deferred = delegated || (verified && isRecord(field) && field.status === "delegated");
    const accepted = Boolean(hint && verified && !deferred);
    return { key, hint, evidence, accepted, deferred };
  });
  const voice = fields.find(({ key }) => key === "voice");
  const spoken = spokenVocalGender(conversation);
  const vocalGender = override ?? (delegated || voice?.deferred || spoken === null ? undefined : spoken ?? genderIn(voice?.accepted ? voice.hint : ""));
  const voiceLabel = vocalGender === "female" ? "女性ボーカル" : "男性ボーカル";
  const hints = [...new Set(fields.flatMap(({ key, hint, accepted }) => {
    if (!accepted || key === "reference" || delegated) return [];
    if (key !== "voice") return [hint];
    if (spoken === null && !override) return [];
    const extractedGender = genderIn(hint);
    if (vocalGender && /^(?:女性|男性)(?:の?(?:歌声|ボーカル|声))?$/u.test(hint)) return [];
    return vocalGender && extractedGender && extractedGender !== vocalGender ? [] : [hint];
  }))];
  if (vocalGender) hints.unshift(voiceLabel);
  const separator = "、";
  let preference = hints.join(separator);
  if (preference.length > 100) {
    const cap = Math.floor((100 - (hints.length - 1) * separator.length) / hints.length);
    preference = hints.map((hint) => hint.slice(0, cap)).join(separator);
  }
  return {
    fields,
    vocalGender,
    preference: (preference || (delegated || status === "default" ? "おまかせ" : "")) || undefined,
  };
}

export type MusicPreferenceDiagnostics = ReturnType<typeof readMusicPreferences>;
