import type { Alert, RequestDetails } from "./assistanceApi";
import type { DirectoryFilters } from "./companionApi";
import { validFutureBooking } from "./bookingDisplay";
import {
  directorySearch, helpTasks, readFilters, readTasks, shanghaiToIso, spokenLanguages,
} from "./companionDisplay";
import type { HelpTask } from "./companionDisplay";

export function registrationLink(filters: DirectoryFilters, tasks?: readonly HelpTask[]) {
  return "/assistance" + directorySearch({ ...filters, help: true, offset: 0 }, undefined, tasks);
}

// Build both URLs from allowed fields. Never accept a redirect target or pass along patient text.
export function assistanceReturn(query: URLSearchParams, fragment = globalThis.location?.hash ?? "") {
  if (query.get("assist") !== "1") return null;
  const filters = readFilters(query);
  const section = ["#alerts", "#matches"].includes(fragment) ? fragment : "";
  if (!filters.help) return { href: "/assistance" + section, accountQuery: "?assist=1" + section };
  const safe = directorySearch({ ...filters, offset: 0 }, undefined, readTasks(fragment));
  return { href: "/assistance" + safe, accountQuery: "?assist=1&" + safe.slice(1) };
}

export function loginLink(search: string, fragment: string) {
  const query = new URLSearchParams(search);
  query.set("assist", "1");
  return "/account" + assistanceReturn(query, fragment)!.accountQuery;
}

export function initialTimes({ date, period }: DirectoryFilters) {
  if (!date) return { start: "", end: "" };
  const hour = period === "afternoon" ? 14 : period === "evening" ? 19 : 9;
  return { start: `${date}T${String(hour).padStart(2, "0")}:00`, end: `${date}T${hour + 1}:00` };
}

export const horizon = 90 * 24 * 60 * 60 * 1000;

type Draft = { campus: string; start: string; end: string; language: string; tasks: HelpTask[] };

export function requestDetails({ campus, start, end, language, tasks }: Draft): RequestDetails | "missing" | "invalid_time" {
  const support = helpTasks.filter((item) => tasks.includes(item));
  if (!campus || !Object.hasOwn(spokenLanguages, language) || !support.length) return "missing";
  const starts_at = shanghaiToIso(start);
  const ends_at = shanghaiToIso(end);
  if (!starts_at || !ends_at || !validFutureBooking(starts_at, ends_at)
    || Date.parse(starts_at) > Date.now() + horizon) return "invalid_time";
  return { campus_id: campus, starts_at, ends_at, language: language as RequestDetails["language"], support };
}

export function bookingLink(id: string) {
  return `/bookings/${encodeURIComponent(id)}`;
}

export function alertLink(entry: Alert) {
  if (entry.booking_id) return bookingLink(entry.booking_id);
  if (entry.kind === "match") return "#matches";
  if (entry.request_id || entry.kind === "expired" || entry.kind === "unavailable") return "#requests";
  return "/account/companion-profile";
}
