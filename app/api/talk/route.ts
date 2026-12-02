import { isVocalGender } from "@/lib/music-preferences";
import OpenAI from "openai";
import { privateHeaders, readBody, safeOrigin } from "@/lib/api";
import { emptyAnswers } from "@/lib/questions";
import { fillExpectedAnswer, isComplete, mergeTalkAnswers, nextQuestionId } from "@/lib/talk";
import { questions } from "@/lib/questions";
import { isRecord, isStyle } from "@/lib/validation";
import { mockTalk } from "@/lib/providers/mock-talk";
import { DEFAULT_OPENAI_MODEL, openaiSongMaterial, openaiTalk, TalkResponseError, type SongMaterialAttempt } from "@/lib/providers/openai";
import { parseSongMaterial, songMaterialTimeoutMs } from "@/lib/song-material";
import type { Answers, ConversationMessage } from "@/lib/types";

function parseInput(value: unknown) {
  if (!isRecord(value) || !isStyle(value.style) || typeof value.message !== "string" || !value.message.trim() || value.message.length > 300 || !isRecord(value.answers)) throw new Error("Invalid input");
  const answers = { ...emptyAnswers } as Answers;
  for (const key of Object.keys(answers) as (keyof Answers)[]) {
    const candidate = value.answers[key];
    if (typeof candidate === "string") answers[key] = candidate.slice(0, 160).trim();
  }
  return { style: value.style, message: value.message.trim(), answers, allowFallback: value.allowFallback === true };
}

function safeCode(value: unknown) {
  return typeof value === "string" && /^[a-z0-9_.\[\]-]{1,100}$/i.test(value) ? value : undefined;
}

function openaiFailureDetails(error: unknown, deadline: AbortSignal) {
  const provider = error instanceof OpenAI.APIError ? error : undefined;
  const output = error instanceof TalkResponseError ? error : undefined;
  const timedOut = deadline.aborted || error instanceof OpenAI.APIConnectionTimeoutError
    || (error instanceof Error && error.name === "TimeoutError");
  const quotaExceeded = provider?.status === 429 &&
    (provider.code === "insufficient_quota" || provider.code === "credit_balance_exhausted" || provider.type === "insufficient_quota");
  let cause: unknown = error;
  let networkCode: string | undefined;
  for (let depth = 0; depth < 3 && cause instanceof Error && !networkCode; depth += 1) {
    networkCode = "code" in cause ? safeCode(cause.code) : undefined;
    cause = cause.cause;
  }
  return {
    reason: timedOut ? (deadline.aborted ? "request_deadline" : "provider_timeout")
      : quotaExceeded ? "quota"
      : output ? output.category
      : error instanceof OpenAI.APIConnectionError ? "provider_connection"
      : provider?.status === 429 ? "provider_rate_limit"
      : provider?.status ? "provider_http" : "unexpected",
    errorClass: error instanceof Error ? safeCode(error.constructor.name) : undefined,
    providerStatus: provider?.status,
    providerCode: safeCode(provider?.code ?? output?.responseCode),
    providerType: safeCode(provider?.type),
    providerParam: safeCode(provider?.param),
    providerRequestId: safeCode(provider?.requestID ?? output?.providerRequestId),
    responseStatus: output?.responseStatus,
    networkCode: provider?.status === undefined ? networkCode : undefined,
    timedOut,
    quotaExceeded,
  };
}

export async function POST(request: Request) {
  if (!safeOrigin(request)) return Response.json({ error: "この操作は許可されていません。" }, { status: 403, headers: privateHeaders });
  let body: unknown;
  try { body = await readBody(request, 65_536); } catch { return Response.json({ error: "入力内容を確認してください。" }, { status: 400, headers: privateHeaders }); }
  const stage = isRecord(body) && Array.isArray(body.songConversation) ? "song_material" : "talk";
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();
  const model = safeCode(process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL);
  let lastAttempt: SongMaterialAttempt | undefined;
  let inputTurns: number | undefined;
  const deadline = AbortSignal.timeout(stage === "song_material" ? songMaterialTimeoutMs : 20_000);
  const signal = AbortSignal.any([request.signal, deadline]);
  try {
    const mock = process.env.USE_MOCK_AI === "true" || !process.env.OPENAI_API_KEY;
    if (isRecord(body) && Array.isArray(body.songConversation)) {
      if (mock) return Response.json({ error: "ライブ会話の読み取りにはOpenAIの設定が必要です。" }, { status: 503, headers: privateHeaders });
      const conversation = body.songConversation.flatMap((item): ConversationMessage[] =>
        isRecord(item) && (item.role === "user" || item.role === "assistant") && typeof item.text === "string"
          ? [{ role: item.role, text: item.text.slice(0, 500) }]
          : []);
      inputTurns = conversation.length;
      const selection = conversation.at(-1)?.role === "user"
        ? await openaiSongMaterial(
          conversation, signal, parseSongMaterial(body.storyDraft), isVocalGender(body.vocalGender) ? body.vocalGender : undefined,
          (failure) => {
            lastAttempt = failure;
            if (failure.retrying) console.warn("[api/talk] Retrying OpenAI", {
              requestId, stage, model, inputTurns, attempt: failure.attempt, elapsedMs: failure.elapsedMs,
              ...openaiFailureDetails(failure.error, deadline),
            });
          },
        )
        : { material: null, waitingFor: "story" };
      return Response.json(selection, { headers: privateHeaders });
    }
    let input;
    try { input = parseInput(body); } catch { return Response.json({ error: "入力内容を確認してください。" }, { status: 400, headers: privateHeaders }); }
    const result = mock ? mockTalk(input) : await openaiTalk(input, signal);
    const extracted = mergeTalkAnswers(input.answers, result.answers);
    const answers = input.allowFallback && nextQuestionId(extracted) === nextQuestionId(input.answers)
      ? fillExpectedAnswer(extracted, input.message)
      : extracted;
    const next = nextQuestionId(answers);
    const fallbackReply = next
      ? `うんうん、ありがとう。次に、${questions.find((question) => question.id === next)?.label}`
      : "お話、しっかり受け取りました。あなたのための一曲を準備しますね。";
    return Response.json({ reply: answers === extracted ? result.reply : fallbackReply, answers, complete: isComplete(answers), nextQuestionId: next, mode: mock ? "mock" : "live" }, { headers: privateHeaders });
  } catch (error) {
    const details = openaiFailureDetails(error, deadline);
    if (!request.signal.aborted) {
      console.warn("[api/talk] Conversation request failed", {
        requestId, stage, model, inputTurns, elapsedMs: Date.now() - startedAt,
        attempt: lastAttempt?.attempt, attemptElapsedMs: lastAttempt?.elapsedMs,
        ...details,
      });
    }
    const failure = (message: string, status: number) =>
      Response.json({ error: message, requestId }, { status, headers: privateHeaders });
    if (details.timedOut) return failure("会話の読み取りが時間内に終わりませんでした。もう一度お試しください。", 504);
    if (details.quotaExceeded) return failure("OpenAI APIのクレジット残高または利用枠が不足しています。", 503);
    return failure("会話を続けられませんでした。もう一度お試しください。", 502);
  }
}
