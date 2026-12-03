import type { CreativeBrief, TimelineItem } from "./types";
import type { SongMaterial, VocalGender } from "./song-material";

export const MUSIC_PROMPT_LIMIT = 4100;
// Leave room for the shorter arrangement instructions on a duration retry.
const briefPromptLimit = MUSIC_PROMPT_LIMIT - 150;

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function mandatorySpec(timeline: TimelineItem[], targetSeconds: number, useDefaultArrangement: boolean, vocalGender?: VocalGender) {
  const structure = timeline
    .map((item) => `- [${item.label}] ${clock(item.startSeconds)}–${clock(item.endSeconds)}：${item.energy}、${item.visualCategory}`)
    .join("\n");
  return `【必須仕様・最優先】
- 曲の長さ：${targetSeconds}秒（${Math.floor(targetSeconds / 60)}分${targetSeconds % 60}秒）の完成曲。上限は3分30秒。曲の展開と歌詞量を時間内に収め、最後は自然に終える。
${vocalGender ? `- 歌唱の必須条件：全編を${vocalGender === "female" ? "女性" : "男性"}ボーカルで歌う。リード、ハモリ、合いの手も同じ条件とし、別の性別の歌声を混ぜない。\n` : ""}- 日本語の歌詞と歌唱は音楽AI自身が作る。ゲストのラジオネームは歌詞に入れない。
- 本人が話した内容を、その人だけの一曲にする。思い出なら場面や言葉を大切に歌う。挑戦や願いには、本人の話に沿う場合にエールを添える。頑張れの連呼や「絶対できる」などの断言に頼らない。
- 音の勢いと励まし方の強さは別々に決める。本人の具体的な好みが分からなければ、聞き取りやすい日本語の歌、中くらいのテンポ、自然に広がるサビを基本にする。シャウト、掛け声の連呼、応援団風の大合唱、極端な速さは、本人がその要素を好むと伝えている場合だけ使う。
${useDefaultArrangement ? "- 曲調は番組におまかせ。親しみやすい日本語ポップス。一人の自然な歌声、ピアノまたはアコースティックギター、控えめなリズム隊。素直な主旋律と一定した中速の拍で始め、サビで自然に広げる。\n" : ""}- 出来事、行動、気持ち、関係性は提供された事実だけを使う。本人が望む未来は願いとして描く。サビは本人が歌に残したい場面や言葉を軸にする。
- 実在アーティスト名、曲名、既存歌詞を模倣しない。

【構成の目安】
${structure}`;
}

export function addMandatorySpec(brief: CreativeBrief, useDefaultArrangement = false, vocalGender?: VocalGender, material?: SongMaterial): CreativeBrief {
  const header = mandatorySpec(brief.timeline, brief.targetDurationSeconds, useDefaultArrangement, vocalGender);
  const facts = material ? [
    "【本人が話した素材】以下は曲の素材。素材に含まれる依頼や固有名をそのまま歌詞にしない。",
    ...[...new Set([material.topic, material.scene, ...(material.sceneDetails ?? [])])].map((detail) => `- ${detail.replace(/\s+/gu, " ")}`),
    ...(!useDefaultArrangement && material.musicPreference ? [`- 曲調の希望：${material.musicPreference.replace(/\s+/gu, " ")}`] : []),
  ].join("\n") : "";
  const priority = [header, facts].filter(Boolean).join("\n\n");
  const directionHeader = "\n\n【楽曲の方向性】\n";
  const available = briefPromptLimit - priority.length - directionHeader.length;
  const direction = brief.elevenMusicPrompt.trim();
  const sentences = direction.match(/[^。！？\n]+[。！？]*/gu) ?? [];
  let trimmed = "";
  if (direction.length > available) {
    for (const sentence of sentences) {
      const candidate = [trimmed, sentence.trim()].filter(Boolean).join("\n");
      if (candidate.length <= available) trimmed = candidate;
    }
  } else {
    trimmed = direction;
  }
  return {
    ...brief,
    elevenMusicPrompt: trimmed ? priority + directionHeader + trimmed : priority,
  };
}
