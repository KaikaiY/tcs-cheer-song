// These six questions also appear on the queue ticket.
export const memoryQuestions = [
  "どんな思い出を曲にしたいですか？",
  "いつ、どこでの出来事ですか？",
  "誰と一緒でしたか？ 一人での思い出なら、そのとき何をしていましたか？",
  "いちばん心に残っている場面は何ですか？",
  "そのとき、どんな気持ちでしたか？",
  "今、その思い出を曲にするなら、どんな気持ちや言葉を残したいですか？",
] as const;

const musicQuestions = [
  "参考にしたい曲や歌手、好きなジャンルはある？",
  "ゆったり聴ける曲と、テンポよく元気な曲なら、どんな雰囲気がいい？",
  "歌声は、女性や男性、やわらかい声や力強い声の中だと、どんな声が合いそう？",
  "ピアノやギターを入れたり、サビで盛り上げたりできるけど、どんな音にしたい？",
] as const;
const confirmationQuestion = "この内容で曲を作ってもいい？";

const optionalFollowUp = memoryQuestions.length + 2;
export const musicInterviewStart = optionalFollowUp + 1;

export function nextInterviewStep(step: number, answer: string) {
  const next = Math.min(step + 1, musicConfirmationStep);
  if (next !== optionalFollowUp) return next;
  // Give the DJ one more opportunity if the last answer supplied very little
  // material. A guest who declines to elaborate moves directly to music.
  const compact = answer.replace(/[\p{P}\s]/gu, "");
  const declined = /(?:覚えて(?:い)?ない|思い出せない|特にない|話したくない|わからない|分からない)/u.test(compact);
  return !declined && compact.length < 12 ? optionalFollowUp : musicInterviewStart;
}
export const musicConfirmationStep = musicInterviewStart + musicQuestions.length;

export function wasInterviewQuestionAsked(step: number, assistantText: string) {
  if (step < musicInterviewStart) return true;
  const question = musicQuestions[step - musicInterviewStart] ?? confirmationQuestion;
  const normalize = (text: string) => text.normalize("NFKC").replace(/[\p{P}\s]/gu, "");
  return normalize(assistantText).includes(normalize(question));
}

export function interviewInstruction(step: number) {
  const question = memoryQuestions[step];
  if (question) return `今の固定質問は「${question}」。この項目を必ず聞き、他の質問に進まない。すでに答えがあれば、その答えを一言拾って同じ項目を深掘りする。`;
  if (step < musicInterviewStart) return "思い出の話に出た具体的な言葉を拾い、歌詞や曲の展開に使える新しい材料を一問だけ聞く。たとえばその場の台詞、音や景色、気持ちが変わった瞬間。固定質問や前の追加質問と重ねず、無理に個人情報やつらい話を聞かない。";
  const music = musicQuestions[step - musicInterviewStart];
  if (music) return `相づちを入れるなら一言まで。最後に必ず「${music}」を原稿どおりに読み上げる。質問は言い換えたり省いたりしない。例は選択肢なので、希望がなければおまかせでよい。曲の長さや他の項目は聞かない。`;
  return `ここまで聞いた題材や曲調は言い直さず、「${confirmationQuestion}」を原稿どおりに読み上げて確認する。修正があれば受け取って同じように確認し直す。曲の長さは聞かない。`;
}

export function isMusicConfirmation(text: string) {
  const answer = text.trim().replace(/^(?:はい|うん|ええ)[、,\s]+/u, "");
  return /^(?:はい|うん|ええ|そう(?:です|だね)?|オッケー(?:です)?|OK(?:です)?|(?:(?:それ|そ(?:の|んな)感じ)で)?(?:いい(?:です|よ)?|大丈夫(?:です)?|お願いします|(?:曲を)?作って(?:ください)?|曲にして(?:ください)?)|それで|その感じで)[。！!\s]*$/iu.test(answer);
}
