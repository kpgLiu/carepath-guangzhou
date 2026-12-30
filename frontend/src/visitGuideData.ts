import type { Pair } from "./visitCardData";
import type { ReplyTopic } from "./visitReplyData";

export type GuideStep = {
  id: number;
  title: Pair;
  hint: Pair;
  question: Pair;
  topic: ReplyTopic;
};

const withoutBooking: GuideStep[] = [
  {
    id: 1, topic: "registration",
    title: ["Register with your passport", "护照建档"],
    hint: ["Bring your original passport. Ask staff to check for an existing record before creating one.",
      "带好护照原件，建档前请工作人员先核对是否已有就诊记录。"],
    question: ["Could you check if I already have a patient record under this passport?",
      "能帮我查一下这个护照是否已经建过档吗？"],
  },
  {
    id: 2, topic: "registration",
    title: ["Book a hospital visit", "预约挂号"],
    hint: ["Confirm the department, campus and time through the hospital’s official channels.",
      "通过院方官方渠道确认科室、院区和就诊时间。"],
    question: ["I don’t have an appointment. Could you help me confirm the department and how to book?",
      "我还没有挂号，请帮我确认科室和挂号方式，可以吗？"],
  },
];

const appointment: GuideStep[] = [
  {
    id: 3, topic: "registration",
    title: ["Check your appointment", "核对预约"],
    hint: ["Have your confirmation ready. Check the campus, department, date and check-in time.",
      "准备好挂号凭证，核对院区、科室、日期及报到时间。"],
    question: ["I’ve booked an appointment. Could you check the details and tell me when to check in?",
      "我已经预约了，请帮我核对挂号信息和报到时间，可以吗？"],
  },
  {
    id: 4, topic: "registration",
    title: ["Check your ID", "核对证件"],
    hint: ["Bring the original ID used to book. Check the spelling and order of your name.",
      "带上挂号时使用的证件原件，核对姓名拼写及顺序。"],
    question: ["Could you check that my name and ID match my appointment?",
      "您能帮我核对预约记录中的姓名和证件信息吗？"],
  },
];

const preparation: GuideStep[] = [
  {
    id: 5, topic: "consultation",
    title: ["Prepare for the consultation", "准备问诊"],
    hint: ["List your symptoms, when they began, allergies and medicines. Ask about language support.",
      "记下症状、开始时间、过敏史和正在用的药物。需要口译时提前向院方确认。"],
    question: ["Is an English-speaking staff member or interpreter available?",
      "请问有会英语的工作人员或口译员可以帮忙吗？"],
  },
  {
    id: 6, topic: "billing",
    title: ["Check insurance", "确认保险要求"],
    hint: ["Ask your insurer about prior approval, direct billing and documents for a claim.",
      "如需使用保险，请向保险方核实预授权、直付及理赔材料要求。"],
    question: ["Does my insurance cover direct billing here? What documents do I need?",
      "请问我的保险在这里可以直付吗？需要准备哪些材料？"],
  },
];

const atHospital: GuideStep[] = [
  {
    id: 7, topic: "registration",
    title: ["Check in and confirm your number", "报到与候诊"],
    hint: ["Show your booking. Ask how you’ll know when it’s your turn.",
      "出示挂号凭证，确认是否报到成功以及叫号方式。"],
    question: ["Am I checked in? How will I know when it’s my turn?",
      "请问我报到成功了吗？怎么知道轮到我了？"],
  },
  {
    id: 8, topic: "billing",
    title: ["Confirm fees and payment", "缴费核对"],
    hint: ["Check each charge and payment method. If payment is unclear, ask staff to verify it before paying again.",
      "核对收费项目、金额和支付方式。付款结果不明时，请先让工作人员查清是否已扣费。"],
    question: ["Could you show me the charges and check whether payment went through?",
      "能给我看一下收费明细，帮我确认是否已付款吗？"],
  },
  {
    id: 9, topic: "consultation",
    title: ["Speak with the clinician", "医生问诊"],
    hint: ["Show your bilingual card. Confirm details with the clinician and ask for important instructions in writing.",
      "出示双语就诊卡，与医生核对内容，请医生写下重要事项。"],
    question: ["Could we check my visit card together? Please write down the key points.",
      "可以一起核对我的就诊卡吗？请您写下重要事项。"],
  },
  {
    id: 10, topic: "tests",
    title: ["Confirm any tests", "检查安排"],
    hint: ["If tests are ordered, confirm any separate booking, payment and preparation with staff.",
      "如需检查，请向医护人员确认是否要另行预约、缴费及如何准备。"],
    question: ["Do I need a separate appointment or payment for this test? How should I prepare?",
      "这项检查需要另外预约或缴费吗？需要做什么准备？"],
  },
];

const beforeLeaving: GuideStep[] = [
  {
    id: 11, topic: "tests",
    title: ["Collect reports", "领取报告"],
    hint: ["Confirm when and how to get your results and who will review them with you.",
      "确认报告出具时间、领取方式及由谁为您解释结果。"],
    question: ["When and how can I get my report? Who will go over it with me?",
      "报告什么时候出来？怎么领取？哪位医护人员会为我解释报告？"],
  },
  {
    id: 12, topic: "consultation",
    title: ["Confirm prescription details", "核对处方与取药"],
    hint: ["If you have a prescription, ask the pharmacist how to collect your medicines and confirm written instructions.",
      "如有处方，请向药师核对取药方式及书面用药说明。"],
    question: ["How do I collect my medicines? Could the pharmacist write down the instructions?",
      "请问如何取药？能请药师写下用药说明吗？"],
  },
  {
    id: 13, topic: "billing",
    title: ["Get receipts for your claim", "发票与费用清单"],
    hint: ["Check your name on the invoice and itemized bill. Confirm any other documents with your insurer.",
      "核对发票、费用明细上的姓名，向保险公司确认其他所需材料。"],
    question: ["Could I get an invoice and an itemized bill for my insurance claim?",
      "我需要办理保险理赔，可以给我发票和费用明细吗？"],
  },
  {
    id: 14, topic: "consultation",
    title: ["Confirm follow-up", "核实复诊"],
    hint: ["Ask the clinician if you need to return. Check the date, booking process and what to bring.",
      "向医生核实是否需要复诊。如需复诊，请确认日期、预约方式和所需材料。"],
    question: ["Do I need a follow-up? If so, when should I return and what should I bring?",
      "我需要复诊吗？如果需要，什么时候回来？要带哪些材料？"],
  },
];

export function guideSections(booked: boolean): { title: Pair; steps: GuideStep[] }[] {
  return [
    { title: ["Before your visit", "就诊前"], steps: [...(booked ? appointment : withoutBooking), ...preparation] },
    { title: ["At the hospital", "到院后"], steps: atHospital },
    { title: ["Before you leave", "离院前"], steps: beforeLeaving },
  ];
}

export const registrationHelp: { title: Pair; question: Pair }[] = [
  {
    title: ["First visit with a passport", "首次用护照建档"],
    question: ["This is my first visit. How do I register as a patient and book an appointment with my passport?",
      "我是第一次来，想用护照建档和挂号，请问需要办理哪些手续？"],
  },
  {
    title: ["Name doesn’t match", "姓名不一致"],
    question: ["My name doesn’t match the record. Could you check the order, spelling and spaces against my passport?",
      "我的姓名和记录不一致。能帮我对照护照核对姓和名的顺序、拼写和空格吗？"],
  },
  {
    title: ["Passport not recognized", "系统不识别护照"],
    question: ["The system doesn’t recognize my passport. Could someone verify my document in person?",
      "系统无法识别我的护照。请问可以人工核验证件吗？"],
  },
  {
    title: ["No local mobile number", "没有中国内地手机号"],
    question: ["I don’t have a mainland Chinese mobile number. Is there another way to register and receive updates?",
      "我没有中国内地手机号。请问有其他方式可以挂号和接收通知吗？"],
  },
  {
    title: ["No verification code", "收不到验证码"],
    question: ["I haven’t received the verification code. Could you help me complete registration?",
      "我收不到短信验证码，可以帮我办理挂号吗？"],
  },
  {
    title: ["Check-in failed", "自助报到失败"],
    question: ["I couldn’t check in using the self-service system. Can you help me check in manually?",
      "我自助报到失败了，可以帮我办理人工报到吗？"],
  },
];

// Persist only the selected checklist and known numeric step IDs. Keep hospital choice and all patient information out of storage.
const progressKey = "carepath-guide-checks-v1";
type GuideStore = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
const ids = new Set([...withoutBooking, ...appointment, ...preparation, ...atHospital, ...beforeLeaving].map(({ id }) => id));

export function visibleChecks(checked: number[], booked: boolean) {
  const visibleIds = guideSections(booked).flatMap(({ steps }) => steps.map(({ id }) => id));
  return visibleIds.filter((id) => checked.includes(id));
}

export function loadProgress(storage: GuideStore): { booked: boolean; checked: number[] } {
  const empty = { booked: false, checked: [] };
  try {
    const raw = storage?.getItem(progressKey);
    if (!raw || raw.length > 256) return empty;
    const saved = JSON.parse(raw);
    if (typeof saved?.booked !== "boolean" || !Array.isArray(saved.checked)
      || !saved.checked.every((id: number) => ids.has(id))) return empty;
    return { booked: saved.booked, checked: visibleChecks(saved.checked, saved.booked) };
  } catch {
    return empty;
  }
}

export function saveChecks(storage: GuideStore, checked: number[], booked: boolean) {
  if (!storage) return false;
  try {
    const allowed = visibleChecks(checked, booked);
    if (allowed.length || booked) storage.setItem(progressKey, JSON.stringify({ booked, checked: allowed }));
    else storage.removeItem(progressKey);
    return true;
  } catch {
    return false;
  }
}

export const campuses = [
  {
    id: "nansha",
    name: ["Nansha · First Affiliated Hospital, Sun Yat-sen University", "中山大学附属第一医院南沙院区"],
    identity: [
      "Verify your identity before booking. You can present your passport at the staffed service desk in the first-floor lobby of the Clinical Center (临床诊疗中心).",
      "预约挂号前需先完成实名认证。外籍人士可持护照到临床诊疗中心一楼大堂的服务中心人工窗口办理。",
    ],
    booking: [
      "The campus lists its WeChat mini program and self-service kiosks for registration. Ask staff if the system does not recognize your document.",
      "院方公布的挂号渠道包括南沙院区微信小程序及自助机。若系统无法识别证件，请向工作人员确认办理方式。",
    ],
    sources: [
      { label: ["ID verification", "实名认证"], url: "https://nansha.fahsysu.org.cn/basic/28961" },
      { label: ["Registration", "预约挂号"], url: "https://nansha.fahsysu.org.cn/basic/28962" },
    ],
    checked: "2026-12-27",
  },
  {
    id: "dongchuan",
    name: ["Dongchuan · Guangdong Provincial People’s Hospital", "广东省人民医院东川门诊"],
    identity: [
      "The hospital accepts passports for identity verification. For a first visit, present your document at a registration counter (挂号窗口).",
      "院方接受护照作为实名证件。初次就诊时请持证件到挂号窗口完成实名登记。",
    ],
    booking: [
      "The hospital lists its website and official WeChat account for bookings. First-time visitors who have yet to verify their identity must check in with staff at the triage desk (分诊台).",
      "可通过院方官网、官方微信公众号等渠道预约。初诊尚未实名的患者需在分诊台人工报到。",
    ],
    sources: [
      { label: ["Outpatient services", "门诊办事指引"], url: "https://www.gdghospital.org.cn/outpatientservices1/info_itemid_43345.html" },
      { label: ["Registration", "网上预约挂号"], url: "https://www.gdghospital.org.cn/OnlineAppointment/index.html" },
    ],
    checked: "2026-12-27",
  },
];
