export function djSignoff(nickname: string, reflection?: string) {
  const listener = nickname.trim().slice(0, 24);
  const opening = listener ? `${listener}さん、今日は話してくれてありがとう。` : "今日は話してくれてありがとう。";
  const message = reflection || "いつかこの曲を思い出したとき、今日話してくれたあの日のことも、ふっと戻ってきたらいいな。";
  return `${opening}${message}またスタジオでね。`;
}
