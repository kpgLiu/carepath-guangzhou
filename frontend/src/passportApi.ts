import { request } from "./api";

export const passportFields = ["name", "document_type", "last_four"] as const;
export type PassportField = (typeof passportFields)[number];
export const passportPurposes = ["registration", "verification"] as const;
export type PassportPurpose = (typeof passportPurposes)[number];
export type PassportStatus = {
  enabled: boolean;
  state: "idle" | "pending" | "granted" | "denied" | "revoked" | "expired";
  request_id: string | null;
  purpose: PassportPurpose | null;
  fields: PassportField[];
  expires_at: string | null;
  can_request: boolean;
  can_decide: boolean;
  can_revoke: boolean;
};

export type PassportDetails = {
  fields: Partial<Record<PassportField, string>>;
  watermark: string;
  expires_at: string;
  visible_for_seconds: number;
};

type PassportApproval = {
  request_id: string;
  decision: "grant";
  password: string;
  consent: true;
  consent_version: "local-fields-v1";
  locale: "zh" | "en";
  fields: PassportField[];
  name?: string;
  last_four?: string;
};

async function passportRequest<T>(id: string, suffix = "", init?: RequestInit): Promise<T> {
  const response = await request(`/bookings/${encodeURIComponent(id)}/passport${suffix}`, init);
  return response.json();
}

function post(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function getPassportStatus(id: string, signal: AbortSignal) {
  return passportRequest<PassportStatus>(id, "", { signal });
}

export function openPassportRequest(id: string, purpose: PassportPurpose, fields: PassportField[]) {
  return passportRequest<PassportStatus>(id, "", post({ purpose, fields }));
}

export function decidePassportRequest(id: string, result: PassportApproval | { request_id: string; decision: "deny" }) {
  return passportRequest<PassportStatus>(id, "/decide", post(result));
}

export function revokePassportRequest(id: string, requestId: string) {
  return passportRequest<PassportStatus>(id, "/revoke", post({ request_id: requestId }));
}

export function openPassportView(id: string, signal: AbortSignal) {
  return passportRequest<PassportDetails>(id, "/view", { signal });
}
