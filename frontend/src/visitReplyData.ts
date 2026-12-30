import type { Pair } from "./visitCardData";

// Staff tap one of these phrases in person. No answer is selected by default.
const common = {
  yes: ["Yes.", "可以。"],
  no: ["No.", "不可以。"],
  verify: ["I need to check this.", "我需要核实一下。"],
  repeat: ["Please repeat your question.", "请再说一遍您的问题。"],
} as const;

const specific = {
  registration: {
    passport: ["Please show your original passport.", "请出示护照原件。"],
    appointment: ["Please show the appointment confirmation.", "请出示预约凭证。"],
    registered: ["Check-in is complete.", "已完成报到。"],
  },
  consultation: {
    written: ["I’ll write that down for you.", "我可以写给您看。"],
    interpreter: ["Let’s ask for an interpreter.", "我们请口译人员帮忙。"],
    followUp: ["Here is the follow-up date.", "这是复诊日期。"],
  },
  tests: {
    booking: ["A separate appointment is needed.", "需要另外预约。"],
    results: ["The results are available.", "报告已出。"],
    clinician: ["Please confirm this with a clinician.", "请向医护人员核实。"],
  },
  billing: {
    invoice: ["An invoice is available.", "可以开具发票。"],
    itemized: ["An itemized bill is available.", "可以提供费用明细。"],
    insurer: ["Please check with your insurer.", "请向保险公司核实。"],
  },
} as const;

export type ReplyTopic = keyof typeof specific;
export const replyOptions = (topic: ReplyTopic): Record<string, Pair> => ({ ...common, ...specific[topic] });

export type StaffReply = {
  choice: string;
  date: string;
  time: string;
  confirmed: boolean;
  patientChecked: boolean;
};

export function emptyReply(): StaffReply {
  return { choice: "", date: "", time: "", confirmed: false, patientChecked: false };
}

// Keep exactly the local calendar day and clock time shown on the form in Guangzhou.
export function validReplyDate(date: string, time: string): boolean {
  if (!date) return !time;
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
  return !time || /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

export function canConfirm(reply: StaffReply, topic: ReplyTopic): boolean {
  return Object.hasOwn(replyOptions(topic), reply.choice)
    && (reply.choice !== "followUp" || !!reply.date)
    && validReplyDate(reply.date, reply.time);
}

export function reviseReply(reply: StaffReply, change: Partial<Pick<StaffReply, "choice" | "date" | "time">>): StaffReply {
  return { ...reply, ...change, confirmed: false, patientChecked: false };
}

export function checkReply(reply: StaffReply, topic: ReplyTopic): StaffReply {
  return reply.confirmed && canConfirm(reply, topic) ? { ...reply, patientChecked: true } : reply;
}

export function confirmedReply(reply: StaffReply, topic: ReplyTopic): Pair | null {
  if (!reply.confirmed || !canConfirm(reply, topic)) return null;
  const [en, zh] = replyOptions(topic)[reply.choice];
  if (!reply.date) return [en, zh];
  const when = reply.date + (reply.time ? " " + reply.time : "");
  return [en + "\n" + when + " (Guangzhou)", zh + "\n" + when + "（广州时间）"];
}
