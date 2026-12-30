import type { CareMode } from "./careTransport";
import type { Pair, Symptom, SymptomDetail, TimeUnit } from "./visitCardData";

export type Step = "start" | "need" | "symptom";
export type Route = "conversation" | "registration" | "companion";
export type Warning = "blocked" | "review" | "private" | "emergency";
export type Guidance = {
  kind: "clarify" | "symptom" | Route | Warning;
  source: "local" | "ai";
  phrases: Symptom[];
  department: string | null;
};

// Closed bilingual wording. A symptom alone never chooses a department on this client.
const questions = new Map<Symptom, [string, string, string]>([
  ["toothache", ["dental", "I have a toothache.", "我牙痛"]],
  ["earache", ["ent", "My ear hurts.", "我耳朵疼"]],
  ["sore_throat", ["ent", "I have a sore throat.", "我喉咙痛"]],
  ["runny_nose", ["ent", "I have a runny nose.", "我流鼻涕"]],
  ["blocked_nose", ["ent", "My nose is blocked.", "我鼻塞"]],
  ["cough", ["respiratory", "I have a cough.", "我咳嗽"]],
  ["nausea", ["digestive", "I feel nauseous.", "我感到恶心"]],
  ["diarrhea", ["digestive", "I have diarrhea.", "我腹泻"]],
  ["rash", ["skin", "I have a rash.", "我起了皮疹"]],
  ["itching", ["skin", "My skin itches.", "我皮肤发痒"]],
  ["joint_pain", ["orthopedics", "I have joint pain.", "我关节痛"]],
]);

export function staffQuestion(id: Symptom, code: string | null, name: Pair): Pair | null {
  const line = questions.get(id);
  if (!line || line[0] !== code) return null;
  return [
    line[1] + " Is " + name[0].replace(" (ENT)", "") + " the right department?",
    line[2] + "，请问适合挂" + name[1] + "吗？",
  ];
}

const purposes = ["clarify", "symptom", "conversation", "registration", "companion",
  "blocked", "review", "private", "emergency"];

// Keep the data boundary explicit. Never send a history, card, audio or a previous consent.
export function guideRequest(text: string, step: Step, provider: CareMode) {
  if (!text.trim() || text.length > 240) throw new Error("Invalid input");
  return { text: text.trim(), step, provider, consent: true };
}

// Display copy is always local. Accept only a single known label, and only in the symptom branch.
export function parseGuidance(data: Guidance, labels: readonly Symptom[]): Guidance {
  if (data.kind === "emergency") return { kind: "emergency", source: "local", phrases: [], department: null };
  if (!purposes.includes(data.kind) || !["local", "ai"].includes(data.source) || !Array.isArray(data.phrases)
    || data.phrases.length > 1 || data.phrases.some(label => !labels.includes(label))
    || (data.kind !== "symptom" && data.phrases.length)
    || (data.department !== null && (typeof data.department !== "string" || !data.phrases.length))) {
    throw new Error("Invalid guidance");
  }
  return { kind: data.kind, source: data.source, phrases: data.phrases, department: data.department };
}

const counts = new Map<string, string>([
  ["one", "1"], ["two", "2"], ["three", "3"], ["four", "4"], ["five", "5"], ["six", "6"], ["seven", "7"],
  ["eight", "8"], ["nine", "9"], ["ten", "10"], ["一", "1"], ["两", "2"], ["二", "2"], ["三", "3"],
  ["四", "4"], ["五", "5"], ["六", "6"], ["七", "7"], ["八", "8"], ["九", "9"], ["十", "10"],
]);
const units = new Map<string, TimeUnit>([
  ["小时", "hour"], ["天", "day"], ["周", "week"], ["个月", "month"], ["分钟", "minute"],
  ["hour", "hour"], ["day", "day"], ["week", "week"], ["month", "month"], ["minute", "minute"],
]);

// Prefill only a literal, unambiguous duration. Never infer an onset date or alter the original.
export function suggestedDetail(original: string): Partial<SymptomDetail> {
  const text = original.normalize("NFKC").trim().toLowerCase();
  const parts: Partial<SymptomDetail> = {};
  const sides = [...text.matchAll(/\b(?:left|right)(?= (?:side|arm|leg|tooth|molar|nostril|hand|foot|ear|knee|elbow|wrist|ankle|shoulder)\b)|\bon (?:the |my )?(?:left|right)\b(?! now)|[左右](?:边|侧|(?=[手脚耳腿臂膝肩]))/g)];
  if (sides.length === 1 && !/both|双侧|不是|not\b|other side/.test(text)) {
    const side = sides[0][0];
    parts.side = side.endsWith("left") || side.startsWith("左") ? "left" : "right";
  }
  const duration = /\bfor (?:the last )?([1-9]\d{0,2}|one|two|three|four|five|six|seven|eight|nine|ten) (minute|hour|day|week|month)s?(?=[.?!,，。？！]|$)/g;
  const chinese = /(?:持续了?|已经|有|了|疼|痛|咳嗽|鼻塞|这)\s*([1-9]\d{0,2}|[一二两三四五六七八九十])\s*(分钟|小时|天|周|个月)了?(?=[.?!,，。？！]|$)/g;
  const times = [...text.matchAll(duration), ...text.matchAll(chinese)];
  const intervals = text.match(/\b(?:minutes?|hours?|days?|weeks?|months?)\b|分钟|小时|天|周|个月/g);
  if (times.length === 1 && intervals?.length === 1 && !/since|about|ago|over\b|大约|以前|之前|大概|将近|不到|超过|或|到/.test(text)) {
    const [, n, u] = times[0];
    const unit = units.get(u);
    if (unit) return { ...parts, duration: counts.get(n) ?? n, unit };
  }
  return parts;
}
