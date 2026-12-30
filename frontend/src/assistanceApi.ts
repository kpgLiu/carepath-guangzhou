import { request } from "./api";
import type { BookingStatus, BookingView } from "./bookingApi";
import type { HelpTask, spokenLanguages } from "./companionDisplay";

export type RequestDetails = {
  campus_id: string;
  language: keyof typeof spokenLanguages;
  starts_at: string;
  ends_at: string;
  support: HelpTask[];
};

export type Need = RequestDetails & {
  id: string;
  campus_name: string;
  created_at: string;
  status: "open" | "withdrawn" | "matched" | "expired" | "unavailable";
  booking_id: string | null;
  booking_status: BookingStatus | null;
  responded_at: string | null;
};

export type Alert = {
  id: string;
  kind: "match" | "available" | "expired" | "unavailable" | "requested" | "confirmed" | "declined" | "cancelled"
    | "offered" | "updated" | "completed" | "no_show" | "approved" | "changes_requested" | "rejected" | "paused";
  created_at: string;
  read: boolean;
  booking_id: string | null;
  request_id: string | null;
};

export type Board = { mine: Need[]; matches: Need[]; eligible: boolean; alerts: Alert[]; unread: number };

export async function getAssistance(signal: AbortSignal): Promise<Board> {
  return (await request("/assistance", { signal })).json();
}

function post(path: "/assistance" | `/assistance/${string}`, body?: unknown) {
  return request(path, body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  } : { method: "POST" });
}

export async function registerNeed(input: RequestDetails & { request_key: string; consent: true }): Promise<Need> {
  return (await post("/assistance", input)).json();
}

export async function withdrawNeed(id: string): Promise<Need> {
  return (await post(`/assistance/${encodeURIComponent(id)}/withdraw`)).json();
}

export async function claimNeed(id: string): Promise<BookingView> {
  return (await post(`/assistance/${encodeURIComponent(id)}/claim`)).json();
}

export async function readAlerts(ids: string[]) {
  await post("/assistance/read", { ids });
}
