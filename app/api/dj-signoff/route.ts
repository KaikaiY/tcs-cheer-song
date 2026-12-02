import { resolveDjVoice } from "@/lib/dj-voice";
import { privateHeaders, readBody, safeOrigin } from "@/lib/api";
import { djSignoff } from "@/lib/dj-signoff";
import { openaiDjReflection } from "@/lib/providers/openai";
import { parseSongMaterial } from "@/lib/song-material";
import { isRecord } from "@/lib/validation";

export async function POST(request: Request) {
  if (!safeOrigin(request)) return new Response(null, { status: 403, headers: privateHeaders });
  const body = await readBody(request).catch(() => null);
  if (!isRecord(body) || typeof body.nickname !== "string") {
    return new Response(null, { status: 400, headers: privateHeaders });
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || process.env.USE_MOCK_AI === "true") {
    return new Response(null, { status: 503, headers: privateHeaders });
  }

  const material = parseSongMaterial(body.material);
  const remarks = Array.isArray(body.remarks) ? body.remarks.filter((item): item is string => typeof item === "string").slice(-20).map((item) => item.slice(0, 160)) : [];
  const reflection = material
    ? await openaiDjReflection(material, remarks, request.signal).catch(() => "")
    : "";
  const line = djSignoff(body.nickname, reflection);
  const headers = new Headers(privateHeaders);
  headers.set("X-DJ-Signoff", encodeURIComponent(line));
  try {
    const speech = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
        voice: resolveDjVoice(body.voice, body.style),
        input: line,
        instructions: "日本語で原稿をそのまま読む。親しみやすいラジオDJの口調で、穏やかに番組を締める。",
        response_format: "mp3",
      }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
    });
    if (speech.ok && speech.body) {
      headers.set("Content-Type", "audio/mpeg");
      return new Response(speech.body, { headers });
    }
  } catch {
    // Keep the on-screen closing line available when speech is unavailable.
  }
  return new Response(null, { status: 502, headers });
}
