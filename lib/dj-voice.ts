import { showDevelopmentControls } from "./development-controls";

export const djVoices = ["coral", "marin", "cedar", "sage", "shimmer", "ballad", "alloy", "ash", "echo", "verse"] as const;
export type DjVoice = typeof djVoices[number];

export function isDjVoice(value: unknown): value is DjVoice {
  return typeof value === "string" && djVoices.some((voice) => voice === value);
}

export function resolveDjVoice(requested: unknown, style: unknown): DjVoice {
  if (showDevelopmentControls && isDjVoice(requested)) return requested;
  const configured = process.env.OPENAI_REALTIME_VOICE;
  if (isDjVoice(configured)) return configured;
  return style === "female_idol" ? "sage" : "coral";
}
