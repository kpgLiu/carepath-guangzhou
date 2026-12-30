import { urgentCue } from "./urgent";
import { knownSymptoms, symptomIDs } from "./visitCardData";
import { guideRequest, parseGuidance } from "./visitNeeds";
import type { Guidance, Step } from "./visitNeeds";

import { getCareCapabilities, read } from "./careTransport";
import type { CareMode } from "./careTransport";
export type { CareMode } from "./careTransport";
export type CareResult = {
  kind: "phrases" | "department" | "uncertain" | "private" | "blocked" | "emergency" | "unavailable";
  source: "ai" | "local";
  department: string | null;
  phrases: string[];
};

export async function getCareMode(signal: AbortSignal): Promise<CareMode> {
  return (await getCareCapabilities(signal)).provider;
}

export { urgentCue } from "./urgent";
export async function guide(text: string, step: Step, signal: AbortSignal, provider: CareMode): Promise<Guidance> {
  if (urgentCue(text)) return { kind: "emergency", source: "local", department: null, phrases: [] };
  return parseGuidance(await read("guide", signal, guideRequest(text, step, provider)), symptomIDs);
}

export async function consult(
  purpose: "department" | "phrases", text: string, signal: AbortSignal, provider: CareMode,
): Promise<CareResult> {
  if (urgentCue(text)) return { kind: "emergency", source: "local", department: null, phrases: [] };
  const body = { text, provider, consent: true };
  // Visit cards only consent to a dictionary-term check. Sentence analysis has its own endpoint.
  const result = purpose === "department"
    ? await read("interpret", signal, body)
    : await read("consult", signal, { ...body, purpose });
  if (!["phrases", "department", "emergency", "private", "blocked", "uncertain", "unavailable"].includes(result.kind)
      || !Array.isArray(result.phrases)) throw new Error("Invalid response");
  return {
    kind: result.kind, source: result.source === "ai" ? "ai" : "local",
    department: typeof result.department === "string" ? result.department : null,
    phrases: knownSymptoms(result.phrases),
  };
}

export type Translation = {
  kind: "translated" | "blocked" | "private" | "emergency" | "unavailable" | "review";
  translation: string | null;
  source: "local" | "ai";
};

export async function translate(
  text: string, source: "en" | "zh-CN", signal: AbortSignal, provider: CareMode,
): Promise<Translation> {
  if (urgentCue(text)) return { kind: "emergency", source: "local", translation: null };
  const result = await read("translate", signal, { text, source, provider, consent: true });
  if (!["translated", "blocked", "private", "emergency", "unavailable", "review"].includes(result.kind)
    || (result.kind === "translated" && (typeof result.translation !== "string" || !result.translation.trim()))) {
    throw new Error("Invalid translation");
  }
  return {
    kind: result.kind, source: result.source === "ai" ? "ai" : "local",
    translation: result.kind === "translated" ? result.translation : null,
  };
}
