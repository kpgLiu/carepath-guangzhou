import type { spokenLanguages } from "./companionDisplay";

type Language = keyof typeof spokenLanguages;

// Same whole-label aliases as the catalog. Retain other self-reported labels on old drafts.
const aliases: Record<Language, readonly string[]> = {
  zh: ["Mandarin", "zh-cn", "mandarin chinese", "普通话", "国语"],
  yue: ["Cantonese", "粤语", "广东话", "广州话"],
  en: ["English", "英语", "英文"],
  ar: ["Arabic", "阿拉伯语", "阿语", "العربية"],
  fr: ["French", "法语", "法文", "français"],
  de: ["German", "德语", "德文", "deutsch"],
  ja: ["Japanese", "日语", "日文", "日本語"],
  ko: ["Korean", "韩语", "韩文", "한국어"],
  pt: ["Portuguese", "葡萄牙语", "葡语", "português"],
  ru: ["Russian", "俄语", "俄文", "русский"],
  es: ["Spanish", "西班牙语", "西语", "español"],
};

export const volunteerLanguages = Object.keys(aliases) as Language[];

export function standardLanguages(labels: string[]): string[] {
  return [...new Set(labels.map((label) => {
    const normalized = label.trim().toLowerCase();
    const code = volunteerLanguages.find((key) =>
      normalized === key || aliases[key].some((alias) => alias.toLowerCase() === normalized));
    return code ? languageName(code) : label.trim();
  }).filter(Boolean))];
}

export function languageName(code: Language) {
  return aliases[code][0];
}

export function bilingual(labels: string[]) {
  const names = standardLanguages(labels);
  return (names.includes(languageName("zh")) || names.includes(languageName("yue"))) &&
    volunteerLanguages.some((code) => code !== "zh" && code !== "yue" && names.includes(languageName(code)));
}
