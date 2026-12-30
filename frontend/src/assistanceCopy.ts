import type { Alert, Need } from "./assistanceApi";
import { bookingCopy } from "./bookingCopy";
import type { Locale } from "./copy";
import type { Pair } from "./visitCardData";

const notices = {
  match: ["A request matches your schedule", "有符合您时段的公益需求"],
  available: ["A volunteer’s schedule fits. Still waiting for acceptance.", "有志愿者的时段符合需求，仍待接单"],
  expired: ["Your request expired without a match", "登记已到期，无人接单"],
  unavailable: ["Matching is paused for your request", "登记暂时无法匹配"],
  requested: ["New booking request", "收到新的预约申请"],
  confirmed: ["A volunteer accepted the booking", "志愿者已接单"],
  declined: ["Booking request declined", "预约申请未被接受"],
  cancelled: ["Booking cancelled", "预约已取消"],
  offered: ["A change was proposed", "收到变更提议"],
  updated: ["Booking updated", "预约有更新"],
  completed: ["Visit completed", "陪诊已完成"],
  no_show: ["Visit marked as a no-show", "预约已标记为未到场"],
  approved: ["Volunteer application approved", "志愿者申请已通过"],
  changes_requested: ["Please update your application", "申请需要补充资料"],
  rejected: ["Application not approved", "申请未通过"],
  paused: ["Your profile has been paused", "档案已暂停"],
} satisfies Record<Alert["kind"], Pair>;

const states = {
  open: ["Waiting for a volunteer", "待志愿者接单"],
  matched: ["View booking for status", "请查看预约状态"],
  withdrawn: ["Withdrawn", "已撤回"],
  expired: ["Expired · No match", "已到期，未接单"],
  unavailable: ["Matching paused", "暂时无法匹配"],
} satisfies Record<Need["status"], Pair>;

const failures = {
  missing: ["Choose your campus, language and at least one task.", "请选择院区、语言和至少一项协助事项。"],
  invalid_time: ["Choose a time in the next 90 days lasting up to 8 hours.", "请选择未来 90 天内的时段，结束需晚于开始，时长不超过 8 小时。"],
  campus_unavailable: ["This campus is unavailable. Check the campus list again.", "该院区暂不可登记，请重新核对院区。"],
  request_conflict: ["This request changed. Check your requests before trying again.", "这份登记已有变动，请先核对我的登记。"],
  request_limit: ["You can have up to three open requests.", "最多可同时保留三份待接单的登记。"],
  schedule_conflict: ["This time overlaps with another request or booking.", "此时段与其他登记或预约重叠，请核对时间。"],
  request_unavailable: ["The request has changed. Check the latest status.", "此需求的状态已发生变化，请查看最新状态。"],
  slot_unavailable: ["This time is no longer available. Check your bookings.", "该时段已不可接单，请查看预约。"],
  unknown: ["Couldn’t verify the result. Refresh and check your requests and bookings before retrying.", "操作结果暂未确认，请刷新并检查登记和预约，再决定是否重试。"],
} satisfies Record<string, Pair>;

export function noticeLabel(kind: Alert["kind"], locale: Locale) {
  return notices[kind]?.[locale === "en" ? 0 : 1] ?? (locale === "en" ? "Update" : "新的通知");
}

export function stateLabel(need: Need, locale: Locale) {
  if (need.status === "matched" && need.booking_status) return bookingCopy(locale).status[need.booking_status];
  return states[need.status][locale === "en" ? 0 : 1];
}

export function waitLabel(need: Need, locale: Locale, now = Date.now()) {
  const en = locale === "en";
  const minutes = Math.floor(((need.responded_at ? Date.parse(need.responded_at) : now)
    - Date.parse(need.created_at)) / 60_000);
  const hours = Math.floor(minutes / 60);
  const elapsed = minutes < 1 ? (en ? "under 1 min" : "不到 1 分钟")
    : hours === 0 ? (en ? `${minutes} min` : `${minutes} 分钟`)
    : en ? `${hours} h ${minutes % 60} min` : `${hours} 小时 ${minutes % 60} 分钟`;
  if (need.responded_at) return en ? `Accepted after ${elapsed}` : `接单耗时 ${elapsed}`;
  return en ? `Waiting ${elapsed}` : `已等待 ${elapsed}`;
}

export function failureLabel(code: string | undefined, locale: Locale) {
  const key = code && Object.hasOwn(failures, code) ? code as keyof typeof failures : "unknown";
  return failures[key][locale === "en" ? 0 : 1];
}
