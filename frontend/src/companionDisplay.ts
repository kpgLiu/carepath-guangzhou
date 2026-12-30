import type { Availability, Campus, DirectoryFilters, Hospital } from "./companionApi";
import type { Support } from "./bookingApi";
import type { Locale } from "./copy";
import type { Pair } from "./visitCardData";

const shanghaiZone = "Asia/Shanghai";
const shanghaiOffset = 8 * 60 * 60 * 1000;

export const spokenLanguages = {
  en: "English · 英语", zh: "Mandarin · 普通话", yue: "Cantonese · 粤语",
  ar: "العربية · 阿拉伯语", fr: "Français · 法语", de: "Deutsch · 德语",
  ja: "日本語 · 日语", ko: "한국어 · 韩语", pt: "Português · 葡萄牙语",
  ru: "Русский · 俄语", es: "Español · 西班牙语",
};

export const emptyDirectoryFilters: DirectoryFilters = {
  hospitalId: "", campusId: "", language: "", date: "", period: "", type: "", offset: 0,
};
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export const helpTasks = ["check_in", "examination", "reports", "pharmacy", "follow_up"] as const satisfies readonly Support[];
export type HelpTask = (typeof helpTasks)[number];

// Never put a visit description or free text in a link. Only these optional
// appointment tasks travel in the fragment, which is omitted from HTTP requests.
export function readTasks(fragment: string): HelpTask[] {
  const raw = new URLSearchParams(fragment.replace(/^#/, "")).get("tasks")?.split(",");
  return helpTasks.filter((task) => raw?.includes(task));
}

const actions: Record<HelpTask, Pair> = {
  check_in: ["check in", "就诊报到"],
  examination: ["check in for an examination", "检查报到"],
  reports: ["collect my reports", "领取报告"],
  pharmacy: ["pick up my medication", "药房取药"],
  follow_up: ["arrange a follow-up visit", "办理复诊"],
};

export function staffRequest(tasks: readonly HelpTask[] = []): Pair {
  const chosen = helpTasks.filter((task) => tasks.includes(task));
  if (!chosen.length) return ["Could someone help me with my visit?", "您好，请问能帮我办理就诊手续吗？"];
  const english = chosen.map((task) => actions[task][0]);
  const last = english.pop();
  const list = english.length ? english.join(", ") + " and " + last : last;
  const chinese = chosen.map((task) => actions[task][1]).join("、");
  return [`Could someone help me ${list}?`, `您好，我需要${chinese}，请问有工作人员能帮我吗？`];
}

export const volunteerFilters: DirectoryFilters = { ...emptyDirectoryFilters, help: true, type: "volunteer" };

export function readFilters(query: URLSearchParams): DirectoryFilters {
  const language = query.get("language") || "";
  const hospital = query.get("hospital") || "";
  const campus = query.get("campus") || "";
  const type = query.get("type");
  const help = query.get("help") === "1";
  const value = query.get("date") || "";
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "1970-01-01" && value < "9999-01-01"
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
  const period = query.get("period");
  const offset = Number(query.get("offset"));
  return {
    language: Object.hasOwn(spokenLanguages, language) ? language : "",
    date: validDay ? value : "",
    period: validDay && (period === "morning" || period === "afternoon" || period === "evening") ? period : "",
    hospitalId: uuid.test(hospital) ? hospital : "",
    campusId: uuid.test(hospital) && uuid.test(campus) ? campus : "",
    ...(help ? { help: true, type: "volunteer" } : { type: type === "paid" || type === "volunteer" ? type : "" }),
    offset: Number.isSafeInteger(offset) && offset > 0 ? offset : 0,
  };
}

export function directorySearch(filters: DirectoryFilters, profileId?: string, tasks: readonly Support[] = []): string {
  const search = new URLSearchParams();
  if (filters.help) search.set("help", "1");
  if (filters.language) search.set("language", filters.language);
  if (filters.date) search.set("date", filters.date);
  if (filters.date && filters.period) search.set("period", filters.period);
  if (filters.hospitalId) search.set("hospital", filters.hospitalId);
  if (filters.campusId) search.set("campus", filters.campusId);
  if (filters.type && !filters.help) search.set("type", filters.type);
  if (filters.offset) search.set("offset", String(filters.offset));
  if (profileId && uuid.test(profileId)) search.set("profile", profileId);
  const encoded = search.toString();
  const chosen = filters.help ? helpTasks.filter((task) => tasks.includes(task)) : [];
  return (encoded ? `?${encoded}` : "") + (chosen.length ? "#tasks=" + chosen.join(",") : "");
}

// Only rebuild local profile paths from a UUID and known filters. Never accept arbitrary return URLs.
export function profileReturn(query: URLSearchParams, fragment = globalThis.location?.hash ?? "") {
  const id = query.get("profile") || "";
  if (!uuid.test(id)) return null;
  const filters = readFilters(query);
  const tasks = readTasks(fragment);
  return {
    href: `/companions/${id}${directorySearch(filters, undefined, tasks)}`,
    accountQuery: directorySearch(filters, id, tasks),
  };
}

export function campusLabel(campus: Campus, hospitals: Hospital[], locale: Locale) {
  const hospital = hospitals.find((entry) => entry.id === campus.hospital_id);
  return hospital ? `${localName(hospital, locale)} / ${localName(campus, locale)}` : localName(campus, locale);
}

export function localName(place: Hospital, locale: Locale): string {
  if (locale === "zh-CN" || !place.name_en || place.name_en === place.name_zh) return place.name_zh;
  return `${place.name_en} · ${place.name_zh}`;
}

export function localAddress(campus: Campus, locale: Locale): string {
  if (locale === "zh-CN" || !campus.address_en || campus.address_en === campus.address_zh) {
    return campus.address_zh || campus.address_en || "";
  }
  if (!campus.address_zh) return campus.address_en;
  return `${campus.address_en} · ${campus.address_zh}`;
}

export function yuan(cents: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { currency: "CNY", style: "currency" }).format(cents / 100);
}

export function formatSlot(slot: Availability, locale: Locale): string {
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: shanghaiZone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `${format.format(new Date(slot.start_at))} – ${format.format(new Date(slot.end_at))}`;
}

export function inShanghaiField(iso: string): string {
  return new Date(Date.parse(iso) + shanghaiOffset).toISOString().slice(0, -1).replace(/\.000$/, "");
}

export function shanghaiToIso(local: string): string | null {
  const timestamp = Date.parse(`${local}+08:00`);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}
