import type { ReplyTopic } from "./visitReplyData";

// The UI pairs fixed translations. Patient-entered text is shown separately.
export type Pair = readonly [english: string, chinese: string];

export const symptomLabels = {
  sore_throat: ["Sore throat", "喉咙痛"],
  cough: ["Cough", "咳嗽"],
  runny_nose: ["Runny nose", "流鼻涕"],
  blocked_nose: ["Blocked nose", "鼻塞"],
  fever: ["Fever", "发热"],
  headache: ["Headache", "头痛"],
  dizziness: ["Dizziness", "头晕"],
  nausea: ["Nausea", "恶心"],
  vomiting: ["Vomiting", "呕吐"],
  diarrhea: ["Diarrhea", "腹泻"],
  abdominal_pain: ["Abdominal pain", "腹痛"],
  rash: ["Rash", "皮疹"],
  itching: ["Itching", "瘙痒"],
  toothache: ["Toothache", "牙痛"],
  earache: ["Earache", "耳痛"],
  back_pain: ["Back pain", "背痛"],
  lower_back_pain: ["Lower back pain", "腰痛"],
  joint_pain: ["Joint pain", "关节痛"],
} as const satisfies Record<string, Pair>;

export type Symptom = keyof typeof symptomLabels;
export const symptomIDs = Object.keys(symptomLabels) as Symptom[];

export function knownSymptoms(ids: readonly string[]): Symptom[] {
  return symptomIDs.filter((id) => ids.includes(id));
}

export const timeUnits = {
  minute: ["Minutes", "分钟"],
  hour: ["Hours", "小时"],
  day: ["Days", "天"],
  week: ["Weeks", "周"],
  month: ["Months", "个月"],
} as const;
export type TimeUnit = keyof typeof timeUnits;

export function validDuration(value: string): boolean {
  return value === "" || /^[1-9][0-9]{0,2}$/.test(value);
}

export const bodyAreas = {
  head: ["Head", "头部"], face: ["Face", "面部"], eye: ["Eye", "眼部"], ear: ["Ear", "耳部"],
  nose: ["Nose", "鼻部"], throat: ["Throat", "咽喉"], mouth: ["Mouth", "口腔"],
  upperTeeth: ["Upper teeth", "上排牙齿"], lowerTeeth: ["Lower teeth", "下排牙齿"],
  neck: ["Neck", "颈部"], shoulder: ["Shoulder", "肩部"], chest: ["Chest", "胸部"],
  abdomen: ["Abdomen", "腹部"], upperAbdomen: ["Upper abdomen", "上腹部"],
  lowerAbdomen: ["Lower abdomen", "下腹部"], back: ["Back", "背部"], lowerBack: ["Lower back", "腰部"],
  arm: ["Arm", "手臂"], elbow: ["Elbow", "肘部"], wrist: ["Wrist", "手腕"], hand: ["Hand", "手部"],
  hip: ["Hip", "髋部"], leg: ["Leg", "腿部"], knee: ["Knee", "膝部"], ankle: ["Ankle", "脚踝"],
  foot: ["Foot", "足部"], all: ["Whole body", "全身"],
} as const satisfies Record<string, Pair>;

export const bodySides = {
  left: ["My left", "本人左侧"], right: ["My right", "本人右侧"],
  both: ["Both sides", "双侧"], center: ["Middle", "正中"],
} as const satisfies Record<string, Pair>;

export const symptomChanges = {
  same: ["No change", "无明显变化"], improving: ["Getting better", "有所好转"],
  worsening: ["Getting worse", "正在加重"], intermittent: ["Comes and goes", "时有时无"],
  unsure: ["Not sure", "不确定"],
} as const satisfies Record<string, Pair>;

export type SymptomDetail = {
  duration: string;
  unit: TimeUnit;
  area: keyof typeof bodyAreas | "";
  side: keyof typeof bodySides | "";
  change: keyof typeof symptomChanges | "";
};

export function emptyDetail(): SymptomDetail {
  return { duration: "", unit: "day", area: "", side: "", change: "" };
}

function durationLabel(duration: string, unit: TimeUnit): Pair {
  return [duration + " " + unit + (duration === "1" ? "" : "s"), duration + " " + timeUnits[unit][1]];
}

export function detailText(detail: SymptomDetail): Pair | null {
  const { duration, unit, area, side, change } = detail;
  const parts: Pair[] = [];
  if (duration && validDuration(duration)) parts.push(durationLabel(duration, unit));
  if (area) parts.push(bodyAreas[area]);
  if (side && area !== "all") parts.push(bodySides[side]);
  if (change) parts.push(symptomChanges[change]);
  return parts.length ? [parts.map(([en]) => en).join(" · "), parts.map(([, zh]) => zh).join(" · ")] : null;
}

export const historyLabels = {
  allergies: {
    name: ["Allergies", "过敏史"],
    none: ["No known allergies", "无已知过敏史"],
    unsure: ["I’m not sure", "不确定"],
    list: ["List my allergies", "填写过敏原"],
  },
  medicines: {
    name: ["Current medicines", "正在使用的药物"],
    none: ["I don’t take any medicines", "目前未用药"],
    unsure: ["I’m not sure", "不确定"],
    list: ["List my medicines", "填写药物名称"],
  },
} as const;

export type HistoryKey = keyof typeof historyLabels;
export type HistoryField = { choice: "" | "none" | "unsure" | "list"; text: string };
export type VisitDraft = {
  symptoms: Symptom[];
  details: Partial<Record<Symptom, SymptomDetail>>;
  duration: string;
  unit: TimeUnit;
  description: string;
  notes: string;
  allergies: HistoryField;
  medicines: HistoryField;
};

export function blankDraft(initialSymptoms: Symptom[] = [], initialDescription = "", initialDetail?: SymptomDetail): VisitDraft {
  const symptoms = knownSymptoms(initialSymptoms);
  const details: VisitDraft["details"] = {};
  // A single confirmation only describes one symptom. Never copy it to another.
  if (initialDetail && initialSymptoms.length === 1 && symptoms.length === 1) {
    const { duration, unit, area, side, change } = initialDetail;
    details[symptoms[0]] = {
      duration, unit, area, side: area === "all" ? "" : side, change,
    };
  }
  return {
    symptoms, details, duration: "", unit: "day",
    description: initialDescription, notes: "",
    allergies: { choice: "", text: "" }, medicines: { choice: "", text: "" },
  };
}

export function toggleSymptom(draft: VisitDraft, id: Symptom): VisitDraft {
  if (!draft.symptoms.includes(id)) return { ...draft, symptoms: [...draft.symptoms, id] };
  const details = { ...draft.details };
  delete details[id];
  return { ...draft, symptoms: draft.symptoms.filter((item) => item !== id), details };
}

export function hasInvalidDuration(draft: VisitDraft): boolean {
  return !validDuration(draft.duration)
    || draft.symptoms.some((id) => !validDuration(draft.details[id]?.duration ?? ""));
}

export type CardLine = { label: Pair; value: Pair | string };

// Never infer a negative finding from an empty field. Free text is always shown verbatim.
export function cardLines(draft: VisitDraft): CardLine[] {
  const lines: CardLine[] = [];
  if (draft.symptoms.length) {
    const symptoms = draft.symptoms.map((id) => symptomLabels[id]);
    lines.push({
      label: ["Symptoms", "症状"],
      value: [symptoms.map(([en]) => en).join(", "), symptoms.map(([, zh]) => zh).join("、")],
    });
    for (const id of draft.symptoms) {
      const detail = draft.details[id];
      const value = detail && detailText(detail);
      if (value) lines.push({ label: symptomLabels[id], value });
    }
  }
  if (draft.duration && validDuration(draft.duration)) {
    lines.push({ label: ["Since symptoms began", "症状持续时间"], value: durationLabel(draft.duration, draft.unit) });
  }
  if (draft.description.trim()) {
    lines.push({ label: ["In my own words", "症状自述"], value: draft.description });
  }
  for (const key of ["allergies", "medicines"] as const) {
    const { choice, text } = draft[key];
    if (choice && (choice !== "list" || text.trim())) {
      lines.push({ label: historyLabels[key].name, value: choice === "list" ? text : historyLabels[key][choice] });
    }
  }
  if (draft.notes.trim()) lines.push({ label: ["Additional information", "补充说明"], value: draft.notes });
  return lines;
}

export const departmentQuestion: Pair = ["Could you help me confirm the department?", "您能帮我确认一下该挂哪个科吗？"];

export const phraseGroups: { topic: ReplyTopic; name: Pair; phrases: Pair[] }[] = [
  {
    topic: "registration",
    name: ["Registration", "挂号与报到"],
    phrases: [
      ["I don’t speak much Chinese. Can someone help me in English?", "我不太会说中文。请问有人能用英语帮我吗？"],
      ["I have a passport. How can I register for my first visit?", "我持有护照，第一次就诊，请问怎么办理建档和挂号？"],
      departmentQuestion,
      ["I have an appointment. How do I check in?", "我已经预约了，请问怎么报到？"],
      ["How will I know when it’s my turn?", "请问我怎么知道轮到我了？"],
    ],
  },
  {
    topic: "consultation",
    name: ["Consultation", "问诊"],
    phrases: [
      ["Could you speak more slowly, please?", "请您说慢一点，可以吗？"],
      ["Could you write down the important details?", "您能把重要事项写下来吗？"],
      ["Could we check my allergies and medicines together?", "我们可以一起核对一下过敏史和用药情况吗？"],
      ["What should I watch for after I leave?", "离院后我需要注意什么？"],
      ["When should I come back for a follow-up?", "我需要什么时候复诊？"],
    ],
  },
  {
    topic: "tests",
    name: ["Tests & pharmacy", "检查与取药"],
    phrases: [
      ["Do I need a separate appointment for this test?", "这项检查需要另外预约吗？"],
      ["How should I prepare for this test?", "这项检查前需要做哪些准备？"],
      ["When and how can I get my results?", "我什么时候可以拿到报告？怎么领取？"],
      ["Could you write down how to take each medicine?", "您能写下每种药的用法吗？"],
    ],
  },
  {
    topic: "billing",
    name: ["Payment & insurance", "缴费与保险"],
    phrases: [
      ["How much will this cost?", "请问这项费用是多少？"],
      ["What payment methods do you accept?", "请问可以使用哪些方式付款？"],
      ["Can I use this insurance here?", "请问这里可以使用这份保险吗？"],
      ["Could I have an invoice and an itemized bill for my insurance claim?", "我需要办理保险理赔，可以给我发票和费用明细吗？"],
    ],
  },
];
