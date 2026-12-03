# DJ映像（パターン動画切り替え）引き継ぎ

対象ブランチ: `experiment/radio-dj-flow`（`a32024f` 時点で衝突なく適用できることを確認済み）

## 同梱物
| ファイル | 内容 |
|---|---|
| `dj-video.patch` | コードの差分（新規4ファイル＋既存3ファイルへの小さな差し込み） |
| `dj-videos.zip` | DJ動画8本（`dj/` フォルダ、約38MB） |

## 取り込み手順
```bash
cd tcs-cheer-song
git checkout experiment/radio-dj-flow && git pull
git apply --check dj-video.patch   # 先に確認
git apply dj-video.patch
unzip dj-videos.zip -d public/video   # public/video/dj/ に8本が入る
npm run typecheck && npm run lint && npm test
node --test tests/stage.test.ts
git add -A && git commit
```

## 仕組み
- 画面の状態に応じて、8本の動画（待機・話す・生成中・再生中・再生中Aメロ・再生中サビ・終了・失敗）を切り替えます。2枚の `<video>` をクロスフェードし（600ms）、ループの継ぎ目も同じ方法で隠します。
- `lib/stage.ts` が状態の判定です。
  - `deriveStage`：画面と曲生成の状態 → 映像の状態
  - `clipForStage`：映像の状態 → 動画
  - `sectionForPlayback`：再生中の区間（verse / chorus）。`visualSync` → 歌詞の見出し（`[サビ]` など）→ 表示中の歌詞の名前、の順に使います。Eleven Musicの区間名は「パート N」なので、歌詞の見出しで判定しています。
- 「話す／待機」は、Realtimeの `output_audio_buffer.started` / `stopped` / `cleared` で判定します（`RealtimeVoice` の `onSpeakingChange`）。デモモードは `caption.role === "assistant"` です。
- `DjStage` は `position:absolute; zIndex:0; isolation:isolate` です。歌詞など画面側のUIが動画に隠れないようにするためです。

## 既存ファイルへの差し込み（すべて小さな変更）
- `app/talk/page.tsx`：`<DjStage …/>` の追加、`djSpeaking` の state、`RealtimeVoice` に `onSpeakingChange`（6行）
- `app/result/page.tsx`：`<DjStage …/>` の追加、`MusicSource` に `visualSync`（7行）
- `components/realtime-voice.tsx`：`onSpeakingChange` の受け取りと、上記3イベントでの呼び出し（13行）

## 確認済み／未確認
- 確認済み：型チェック、lint、テスト（13件＋ `stage.test.ts` 8件）、デモモードで会話→生成→再生（Aメロ→サビ→終了）と締めの挨拶。
- 実機の声での会話（話す／待機の切り替えの遅れ・ちらつき）と、実際に生成した曲でのサビ切り替えは、`a32024f` の取り込み後には未確認です。

## 注意
- `.env.example` が `USE_MOCK_AI=true` のままだと曲が生成されません（`.env.local` で `false` にして、開発サーバーを再起動）。
- 動画の差し替えは、`public/video/dj/` の同名ファイルを置き換えるだけです。
- `/dj-stage-preview` は、動画を1本ずつ確認するための開発用ページです。本番に出さない場合は、`app/dj-stage-preview/` ごと削除してください。
