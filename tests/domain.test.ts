import { djSignoff } from "../lib/dj-signoff.ts";
import { songIntroductionLine } from "../lib/prompts/dj-yellow-bird.ts";
import { readMusicPreferences } from "../lib/music-preferences.ts";
import { MAX_MUSIC_SECONDS, mp3DurationMs } from "../lib/music-duration.ts";
import { buildLyricCues } from "../lib/lyric-sync.ts";
import { interviewInstruction, isMusicConfirmation, memoryQuestions, musicConfirmationStep, musicInterviewStart, nextInterviewStep } from "../lib/memory-interview.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerErrors, parseCreativeBrief, parseSongProfile, parseSubmission, requiredAnswerErrors } from "../lib/validation.ts";
import { mockCreativeBrief } from "../lib/providers/mock-brief.ts";
import { addMandatorySpec, MUSIC_PROMPT_LIMIT } from "../lib/prompt-format.ts";
import { readBody, safeOrigin } from "../lib/api.ts";
import { isSongWithdrawal, materialConversation, memoryMaterialConversation, wasSpokenInConversation, parseSongMaterial, songTopicConversation, songTopicQuestion } from "../lib/song-material.ts";
import { formatRadioCaption } from "../lib/radio-brand.ts";
import { isMeaningfulRadioTurn, isRadioName } from "../lib/radio-name.ts";
import { fillExpectedAnswer, mergeTalkAnswers, nextQuestionId } from "../lib/talk.ts";

const profile = { version: "v1", summary: "資格の勉強を続けながら、自分に合う仕事を目指している。", personalMotifs: ["積み上げる毎日"], musicalHints: ["明るいポップ"] };
const valid = { consent: true, style: "male_cheer_squad", answers: { nickname: "チームT", futureGoal: "資格の勉強を続けている", encouragementTarget: "一歩を踏み出す勇気", strength: "こつこつ続けられるところ", musicPreference: "元気" }, profile };

test("a long arrangement preserves the verified memory and vocal preference", () => {
  const brief = mockCreativeBrief(parseSubmission(valid));
  const material = {
    topic: "文化祭の帰り道",
    scene: "雨の中で友達と駅まで走った",
    sceneDetails: ["帰り道も楽しかったね"],
    musicPreference: "女性ボーカル、やさしいピアノ",
    vocalGender: "female" as const,
  };
  const { elevenMusicPrompt } = addMandatorySpec({
    ...brief, elevenMusicPrompt: "細かな演出。".repeat(500),
  }, false, material.vocalGender, material);
  assert.ok(elevenMusicPrompt.length <= MUSIC_PROMPT_LIMIT - 150);
  for (const fact of [material.topic, material.scene, ...material.sceneDetails, material.musicPreference]) {
    assert.ok(elevenMusicPrompt.includes(fact));
  }
  assert.match(elevenMusicPrompt, /全編を女性ボーカル/);
  assert.ok(elevenMusicPrompt.endsWith("。"));
});

test("leaving an instrument choice to the DJ preserves an earlier vocal preference", () => {
  const conversation = [
    { role: "user", text: "女性ボーカルがいい" },
    { role: "assistant", text: "入れたい楽器はある？" },
    { role: "user", text: "そこはおまかせ" },
  ] as const;
  const music = readMusicPreferences({
    voice: { hint: "女性", evidence: conversation[0].text, status: "specified" },
    instruments: { hint: "", evidence: conversation[2].text, status: "delegated" },
  }, [...conversation], "specified", false);
  assert.equal(music.vocalGender, "female");
  assert.equal(music.preference, "女性ボーカル");
  assert.equal(music.fields.find(({ key }) => key === "instruments")?.deferred, true);
});

test("only three conversation facts are structurally required, while a profile is required for generation", () => { assert.equal(Object.keys(answerErrors(valid.answers)).length, 0); assert.equal(Object.keys(requiredAnswerErrors({ ...valid.answers, nickname: "", strength: "" })).length, 0); assert.ok(requiredAnswerErrors({ ...valid.answers, futureGoal: " " }).futureGoal); assert.ok(answerErrors({ ...valid.answers, strength: "あ".repeat(161) }).strength); assert.throws(() => parseSubmission({ ...valid, consent: false })); assert.throws(() => parseSubmission({ ...valid, style: "other" })); assert.throws(() => parseSubmission({ ...valid, profile: undefined })); });
test("song profile only accepts bounded, structured conversation facts", () => { assert.equal(parseSongProfile(profile).summary, profile.summary); assert.throws(() => parseSongProfile({ ...profile, personalMotifs: ["x", "y", "z", "a", "b"] })); });
test("mock creative brief supports Eleven Music and an exact 90-second guidance timeline", () => { for (const style of ["male_cheer_squad", "female_idol"] as const) { const brief = addMandatorySpec(parseCreativeBrief(mockCreativeBrief(parseSubmission({ ...valid, style })))); assert.equal(brief.style, style); assert.equal(brief.targetDurationSeconds, 90); assert.equal(brief.timeline.length, 6); assert.equal(brief.timeline[0].startSeconds, 0); assert.equal(brief.timeline.at(-1)?.endSeconds, 90); assert.match(brief.elevenMusicPrompt, /曲の長さ：90秒（1分30秒）/); assert.match(brief.elevenMusicPrompt, /\[最後のサビ\] 0:59–1:19/); assert.match(brief.elevenMusicPrompt, /歌詞と歌唱は音楽AI自身が作る/); assert.ok(!brief.elevenMusicPrompt.includes(valid.answers.nickname)); } });
test("invalid creative briefs and cross-origin input are rejected", async () => { const brief = mockCreativeBrief(parseSubmission(valid)); assert.throws(() => parseCreativeBrief({ ...brief, targetDurationSeconds: 60 })); assert.throws(() => parseCreativeBrief({ ...brief, timeline: brief.timeline.map((item, index) => index === 2 ? { ...item, startSeconds: 39 } : item) })); const request = new Request("http://localhost:3000/api", { headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" } }); assert.equal(safeOrigin(request), true); assert.equal(safeOrigin(new Request(request, { headers: { host: "127.0.0.1:3000", origin: "https://evil.example" } })), false); const json = new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"consent":true}' }); assert.deepEqual(await readBody(json), { consent: true }); });
test("talk answers only fill blank fields and advance to the next missing item", () => { const initial = { ...valid.answers, nickname: "" }; const merged = mergeTalkAnswers(initial, { nickname: "かいかい", futureGoal: "書き換えない" }); assert.equal(merged.nickname, "かいかい"); assert.equal(merged.futureGoal, valid.answers.futureGoal); assert.equal(nextQuestionId(merged), null); });
test("talk fallback fills the next required answer, not the optional nickname", () => { const answers = { ...valid.answers, nickname: "", futureGoal: "" }; const next = fillExpectedAnswer(answers, "資格の勉強を続けている"); assert.equal(next.nickname, ""); assert.equal(next.futureGoal, "資格の勉強を続けている"); assert.equal(nextQuestionId(next), null); });

test("radio input accepts kana names and skips filler-only transcripts", () => {
  for (const name of ["かいかい", "ジョー", "いえろーバード"]) assert.equal(isRadioName(name), true);
  for (const name of ["", "太郎", "kai", "カイ1", "かい かい", "ｶｲ", "か".repeat(25)]) assert.equal(isRadioName(name), false);
  for (const text of ["えー、あの。", "ウン、はい。", "そうですね。", "[雑音]", ""]) assert.equal(isMeaningfulRadioTurn(text), false);
  for (const text of ["はい、展示を作っています。", "えーと、パソコンです。", "勉強", "はい、そうしたいです。"]) assert.equal(isMeaningfulRadioTurn(text), true);
});

test("song material requires both a topic and a scene and recognizes explicit withdrawal", () => {
  assert.deepEqual(parseSongMaterial({ topic: " 試験に挑戦したい ", scene: "寝る前に一問解いた" }), { topic: "試験に挑戦したい", scene: "寝る前に一問解いた" });
  assert.equal(parseSongMaterial({ topic: "試験に挑戦したい", scene: "" }), undefined);
  const material = { topic: "文化祭の思い出", scene: "駅まで雨の中を走った" };
  assert.deepEqual(parseSongMaterial({ ...material, musicPreference: " おまかせ " }), { ...material, musicPreference: "おまかせ" });
  assert.deepEqual(parseSongMaterial({ ...material, musicPreference: "やわらかい歌声" }), { ...material, musicPreference: "やわらかい歌声" });
  assert.equal(parseSongMaterial({ ...material, musicPreference: "" }), undefined);
  for (const text of ["その話は歌に入れないで", "さっきの話はなしで", "曲づくりはやめて", "それは入れないで", "この話はオフレコで"]) assert.equal(isSongWithdrawal(text), true);
  assert.equal(isSongWithdrawal("友達にアプリを見せたいです"), false);
});

test("spoken station names use the on-screen spelling", () => {
  for (const name of ["ティーシーエスレディオ", "てぃーしーえす らじお", "TCS radio", "ＴＣＳ ＲＡＤＩＯ", "TCSラジオ"])
    assert.equal(formatRadioCaption(`こちら${name}です`), "こちらTCS RADIOです");
  assert.equal(formatRadioCaption("ラジオの話をしよう"), "ラジオの話をしよう");
});

test("selection keeps original story excerpts together with recent music answers", () => {
  const topic = { role: "user" as const, text: "文化祭の帰り道を歌にしたい" };
  const scene = { role: "user" as const, text: "雨の中を友達と走った" };
  const music = { role: "user" as const, text: "しっとりしたピアノがいい" };
  const history = [topic, ...Array.from({ length: 12 }, () => ({ role: "assistant" as const, text: "雑談" })), scene, music];
  const selected = materialConversation(history, { topic: topic.text, scene: scene.text });
  assert.equal(selected.length, 9);
  assert.equal(selected[0], topic);
  assert(selected.includes(scene));
  assert.equal(selected.at(-1), music);
});

test("song material keeps distinct details from short replies", () => {
  assert.deepEqual(parseSongMaterial({
    topic: "文化祭の帰り道", scene: "傘が裏返った",
    sceneDetails: ["友達", " 二人で笑った ", "", "あ".repeat(101)], musicPreference: "おまかせ",
  }), {
    topic: "文化祭の帰り道", scene: "傘が裏返った",
    sceneDetails: ["友達", "二人で笑った"], musicPreference: "おまかせ",
  });
});

test("delegated music adds a familiar arrangement without overriding explicit preferences", () => {
  const brief = mockCreativeBrief(parseSubmission(valid));
  assert.match(addMandatorySpec(brief, true).elevenMusicPrompt, /親しみやすい日本語ポップス/);
  assert.doesNotMatch(addMandatorySpec(brief).elevenMusicPrompt, /曲調は番組におまかせ/);
});

test("the song conversation starts after the festival greeting", () => {
  const greeting = [
    { role: "assistant" as const, text: "今日、会場で何か見てきた？" },
    { role: "user" as const, text: "模型を見て、弟と一緒にびっくりしました。" },
  ];
  assert.equal(songTopicConversation(greeting), undefined);
  assert.equal(songTopicConversation([
    ...greeting,
    { role: "assistant", text: "どんな模型だったの？" },
    { role: "user", text: "弟と紙で作った飛行機を飛ばしたよ。" },
  ]), undefined);
  const topic = { role: "assistant" as const, text: `模型いいね。${songTopicQuestion}` };
  const answer = { role: "user" as const, text: "歌にするなら昔のバンドの話かな。" };
  assert.deepEqual(songTopicConversation([...greeting, topic, answer]), [{ ...topic, text: songTopicQuestion }, answer]);
  const transcribedTopic = { role: "assistant" as const, text: "模型いいね。何か、歌にしたいシーンってありますか？" };
  assert.deepEqual(songTopicConversation([...greeting, transcribedTopic, answer]), [{ ...transcribedTopic, text: "何か、歌にしたいシーンってありますか？" }, answer]);
  const interruptedTopic = { role: "assistant" as const, text: "模型いいね。曲にしてみたい場面って" };
  assert.equal(songTopicConversation([...greeting, interruptedTopic]), undefined);
  const festivalChoice = { role: "user" as const, text: "今の模型の話を曲にしたい。" };
  assert.deepEqual(songTopicConversation([...greeting, topic, festivalChoice]), [{ ...topic, text: songTopicQuestion }, festivalChoice]);
});

test("song duration may vary, with complete sections and a 210-second ceiling", () => {
  const brief = mockCreativeBrief(parseSubmission(valid));
  const timeline = brief.timeline.map((item, index) => index === 5 ? { ...item, endSeconds: 210 } : item);
  assert.equal(parseCreativeBrief({ ...brief, targetDurationSeconds: MAX_MUSIC_SECONDS, timeline }).targetDurationSeconds, 210);
  assert.throws(() => parseCreativeBrief({ ...brief, targetDurationSeconds: MAX_MUSIC_SECONDS + 1, timeline }));
  const mp3Frame = new Uint8Array(576);
  mp3Frame.set([0xff, 0xfb, 0xb4, 0]); // 192 kbps, 48 kHz, 1152 samples
  assert.equal(mp3DurationMs(mp3Frame), 24);
  assert.equal(mp3DurationMs(mp3Frame.slice(0, -1)), undefined);
});

test("live lyrics display sung words with real timings even without a composition plan", () => {
  const timestamps = JSON.stringify([{ word: "歌った言葉", startMs: 1200, endMs: 1800 }]);
  assert.deepEqual(buildLyricCues([], timestamps, 30, false), [
    { section: "LIVE LYRICS", text: "歌った言葉", startSeconds: 1.2, endSeconds: 1.8, synced: true },
  ]);
  assert.deepEqual(buildLyricCues([{ name: "サビ", lines: ["設計書の歌詞"] }], null, 30, false), []);
});

test("memory interview asks all ticket questions before follow-ups and music", () => {
  memoryQuestions.forEach((question, index) => assert.ok(interviewInstruction(index).includes(question)));
  const secondFollowUp = memoryQuestions.length + 1;
  assert.equal(nextInterviewStep(secondFollowUp, "電車の窓から夕焼けが見えました"), musicInterviewStart);
  assert.equal(nextInterviewStep(secondFollowUp, "夕焼け"), musicInterviewStart - 1);
  assert.equal(nextInterviewStep(secondFollowUp, "覚えていない"), musicInterviewStart);
  assert.equal(musicConfirmationStep - musicInterviewStart, 4);
  assert.match(interviewInstruction(musicConfirmationStep), /確認/);
  assert.equal(isMusicConfirmation("はい。"), true);
  assert.equal(isMusicConfirmation("はい、そんな感じでお願いします。"), true);
  assert.equal(isMusicConfirmation("それで大丈夫です"), true);
  assert.equal(isMusicConfirmation("はい、その感じで曲を作ってください。"), true);
  assert.equal(isMusicConfirmation("はい、でもゆっくりに"), false);
});

test("memory selection keeps early and long answers alongside the final music confirmation", () => {
  const scene = "駅まで走って最後に笑い合った";
  const conversation = memoryMaterialConversation([
    { role: "assistant", text: "どんな思い出ですか？" },
    { role: "user", text: "帰り道のこと。".repeat(24) + scene },
    ...Array.from({ length: 35 }, () => ({ role: "assistant" as const, text: "曲調について" })),
    { role: "user", text: "はい" },
  ]);
  assert.equal(conversation.length, 38);
  assert.ok(wasSpokenInConversation(conversation, scene));
  assert.equal(conversation.at(-1)?.text, "はい");
});

test("material evidence tolerates transcript punctuation but requires the visitor's words", () => {
  const conversation = [
    { role: "user" as const, text: "ＴＣＳフェスで、友達と走った。" },
    { role: "assistant" as const, text: "雨の中で走った？" },
  ];
  assert.ok(wasSpokenInConversation(conversation, "TCSフェスで友達と走った"));
  assert.ok(!wasSpokenInConversation(conversation, "雨の中で走った"));
});

test("music preferences use independent evidence and keep reference names out of the generation prompt", () => {
  const conversation = [
    { role: "user" as const, text: "参考はサンプルバンド。ゆっくりで、ピアノを入れてください。" },
    { role: "assistant" as const, text: "男性の歌声はどう？" },
  ];
  const result = readMusicPreferences({
    reference: { hint: "サンプルバンド", evidence: "参考はサンプルバンド" },
    tempo: { hint: "ゆっくり", evidence: "ゆっくりで" },
    instruments: { hint: "ピアノ", evidence: "ピアノを入れてください" },
    voice: { hint: "男性の歌声", evidence: "男性の歌声はどう？" },
  }, conversation, "specified", false);
  assert.equal(result.preference, "ゆっくり、ピアノ");
  assert.equal(result.fields.find(({ key }) => key === "reference")?.accepted, true);
  assert.equal(result.fields.find(({ key }) => key === "voice")?.accepted, false);
  assert.equal(readMusicPreferences({}, conversation, "missing", false).preference, undefined);
  assert.equal(readMusicPreferences({}, conversation, "default", false).preference, "おまかせ");
});

test("an explicit vocal gender reaches the mandatory composition instructions", () => {
  const conversation = [{ role: "user" as const, text: "女性でお願いします。" }];
  const preferences = readMusicPreferences({
    voice: { hint: "女性の歌声", evidence: "女性でお願いします" },
  }, conversation, "specified", false);
  const material = parseSongMaterial({ topic: "帰り道", scene: "駅まで走った", musicPreference: preferences.preference, vocalGender: preferences.vocalGender });
  assert.equal(material?.vocalGender, "female");
  const brief = addMandatorySpec(mockCreativeBrief(parseSubmission(valid)), false, material?.vocalGender);
  assert.match(brief.elevenMusicPrompt, /歌唱の必須条件：全編を女性ボーカルで歌う/);
  assert.ok(brief.elevenMusicPrompt.indexOf("女性ボーカル") < brief.elevenMusicPrompt.indexOf("【楽曲の方向性】"));
  assert.equal(readMusicPreferences({ voice: { hint: "男性の歌声", evidence: "男性で" } }, conversation, "specified", false).vocalGender, "female");
});

test("DJ introduction thanks the listener and hands off to the song", () => {
  const line = songIntroductionLine("アキ");
  assert.match(line, /^アキさん、待っててくれてありがとう。/u);
  assert.match(line, /それじゃあ、聴いてください。$/u);
});

test("DJ closing thanks the listener and incorporates a personal reflection", () => {
  assert.equal(djSignoff("アキ", "あの日の笑い声が、次の一歩でも力になったらいいね。"),
    "アキさん、今日は話してくれてありがとう。あの日の笑い声が、次の一歩でも力になったらいいね。またスタジオでね。");
  assert.match(djSignoff(""), /今日話してくれたあの日のこと/u);
});

test("long material history preserves answers between earlier questions and later supplements", () => {
  const conversation = [
    { role: "user" as const, text: "女性のボーカルで、ゆっくりお願いします。" },
    ...Array.from({ length: 70 }, () => ({ role: "assistant" as const, text: "あ".repeat(500) })),
    { role: "user" as const, text: "いちばん覚えているのは友達と雨の中を走ったことです。" },
  ];
  const selected = memoryMaterialConversation(conversation);
  assert.equal(selected[0]?.text, conversation[0].text);
  assert.equal(selected.at(-1)?.text, conversation.at(-1)?.text);
  assert.ok(new TextEncoder().encode(JSON.stringify({ songConversation: selected })).length < 65_536);
});

test("the latest spoken correction and the explicit selector beat an older extracted voice", () => {
  const conversation = [
    { role: "user" as const, text: "女性のボーカルで、ピアノを入れてください。" },
    { role: "assistant" as const, text: "歌声はどんな感じがいい？" },
    { role: "user" as const, text: "女性じゃなくて、男性でお願いします。" },
    { role: "user" as const, text: "曲の雰囲気はおまかせ。お願いします。" },
  ];
  const fields = {
    voice: { hint: "やわらかい女性の声", evidence: "女性のボーカルで" },
    instruments: { hint: "ピアノ", evidence: "ピアノを入れてください" },
  };
  const corrected = readMusicPreferences(fields, conversation, "specified", false);
  assert.equal(corrected.vocalGender, "male");
  assert.equal(corrected.preference, "男性ボーカル、ピアノ");
  assert.equal(readMusicPreferences(fields, conversation, "specified", false, "female").vocalGender, "female");
  assert.equal(readMusicPreferences({}, [], "missing", false, "male").preference, "男性ボーカル");
  assert.equal(readMusicPreferences(fields, [...conversation, { role: "user", text: "歌声はおまかせ" }], "specified", false).preference, "ピアノ");
});
