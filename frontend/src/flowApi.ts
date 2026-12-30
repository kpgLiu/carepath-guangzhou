import { request } from "./api";

export const flowStatuses = ["pending", "done", "skipped"] as const;
export type FlowStatus = (typeof flowStatuses)[number];
export type FlowStep = {
  id: string;
  title_zh: string;
  title_en: string;
  note_zh: string;
  note_en: string;
  status: FlowStatus;
};
export type BookingFlowView = {
  booking_id: string;
  template_id: string | null;
  template_revision: number | null;
  source: { scope: "global" | "hospital" | "campus"; scope_id: string | null } | null;
  revision: number;
  steps: FlowStep[];
  updated_at: string;
  can_edit: boolean;
};

function pathFor(id: string): `/bookings/${string}/flow` {
  return `/bookings/${encodeURIComponent(id)}/flow`;
}

export async function getBookingFlow(id: string, signal: AbortSignal): Promise<BookingFlowView> {
  const response = await request(pathFor(id), { signal });
  return response.json();
}

export async function saveBookingFlow(id: string, revision: number, steps: FlowStep[]): Promise<BookingFlowView> {
  const response = await request(pathFor(id), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expected_revision: revision, steps }),
  });
  return response.json();
}
