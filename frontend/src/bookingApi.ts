import { request } from "./api";

export const supportTypes = ["check_in", "navigation", "examination", "reports", "pharmacy", "follow_up"] as const;
export type Support = (typeof supportTypes)[number];

export const bookingReasons = ["schedule", "location", "availability", "safety", "other"] as const;
export type BookingReason = (typeof bookingReasons)[number];

export type BookingStatus = "requested" | "offered" | "awaiting_deposit" | "confirmed" | "in_progress"
  | "completed" | "cancelled" | "declined" | "expired" | "no_show";

export type BookingActionName = "accept" | "decline" | "offer" | "accept_offer" | "withdraw_offer"
  | "cancel" | "check_in" | "finish" | "no_show" | "report";

export type BookingView = {
  id: string;
  campus_id: string;
  campus_name: string;
  campus_address: string;
  companion_id: string;
  companion_name: string;
  role: "patient" | "companion";
  service_type: "volunteer" | "paid";
  support: Support[];
  status: BookingStatus;
  starts_at: string;
  ends_at: string;
  expires_at: string;
  deadline: string;
  meeting_point: string | null;
  chat_available: boolean;
  your_check_in: boolean;
  other_check_in: boolean;
  sharing_contact: boolean;
  other_sharing_contact: boolean;
  offer: {
    starts_at: string;
    ends_at: string;
    meeting_point: string | null;
    proposed_by_you: boolean;
  } | null;
  revision: number;
  terminal_reason: string | null;
  patient_rating: number | null;
};

export type BookingRequest = {
  companion_id: string;
  campus_id: string;
  starts_at: string;
  ends_at: string;
  request_key: string;
  volunteer_only?: boolean;
  support: Support[];
};

type BookingAction = {
  action: BookingActionName;
  expected_revision: number;
  starts_at?: string;
  ends_at?: string;
  meeting_point?: string;
  reason?: BookingReason;
};

export type ChatItem = { id: number; own: boolean; body: string; created_at: string };
export type ChatPage = { items: ChatItem[]; more: boolean; unread: number };
type BookingPage = { items: BookingView[]; total: number };
type ContactView = { email: string | null; sharing_contact: boolean };

const prefix = "/bookings";
type BookingPath = "/bookings" | `/bookings/${string}`;

function bookingPath(id: string): `/bookings/${string}` {
  return `${prefix}/${encodeURIComponent(id)}`;
}

function write(path: BookingPath, method: "POST" | "PUT", data: unknown): Promise<Response> {
  return request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function liveBookingUrl(id: string): string {
  return `/api/v1${bookingPath(id)}/live`;
}

export async function getBookings(limit: number, offset: number, signal: AbortSignal): Promise<BookingPage> {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  const response = await request(prefix, { signal }, query);
  return response.json();
}

export async function getBooking(id: string, signal: AbortSignal): Promise<BookingView> {
  const response = await request(bookingPath(id), { signal });
  return response.json();
}

export async function createBooking(data: BookingRequest): Promise<BookingView> {
  const response = await write(prefix, "POST", data);
  return response.json();
}

export async function actOnBooking(id: string, data: BookingAction): Promise<BookingView> {
  const response = await write(`${bookingPath(id)}/actions`, "POST", data);
  return response.json();
}

export async function rateVisit(id: string, rating: number): Promise<BookingView> {
  const response = await write(`${bookingPath(id)}/feedback`, "POST", { rating });
  return response.json();
}

export async function revealBookingContact(id: string, signal: AbortSignal): Promise<ContactView> {
  const response = await request(`${bookingPath(id)}/contacts`, { signal });
  return response.json();
}

export async function shareBookingContact(id: string, share: boolean): Promise<BookingView> {
  const response = await write(`${bookingPath(id)}/contacts`, "PUT", { share });
  return response.json();
}

export async function getBookingChat(id: string, after: number, signal: AbortSignal): Promise<ChatPage> {
  const query = new URLSearchParams({ after: String(after), limit: "50" });
  const response = await request(`${bookingPath(id)}/messages`, { signal }, query);
  return response.json();
}

export async function sendBookingChat(id: string, client_id: string, body: string): Promise<ChatItem> {
  const response = await write(`${bookingPath(id)}/messages`, "POST", { client_id, body });
  return response.json();
}

export async function markBookingChatRead(id: string, through: number): Promise<void> {
  await write(`${bookingPath(id)}/messages/read`, "PUT", { through });
}

export function newRequestKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
