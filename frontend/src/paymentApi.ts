import { request } from "./api";
import type { BookingStatus } from "./bookingApi";

type Capabilities = { paid_booking_available: boolean; simulation: boolean };
export type DepositStatus = "awaiting_payment" | "paid" | "void" | "reconciliation_required";
export type RefundStatus = "queued" | "processing" | "failed" | "refunded";

type Quote = {
  currency: "CNY";
  hospital_charge: false;
  rate_cents: number;
  total_cents: number;
  deposit_cents: number;
  balance_cents: number;
  terms_version: string;
  payee_zh: string;
  payee_en: string;
  terms_zh: string;
  terms_en: string;
};

export type DepositRefund = {
  id: string;
  status: RefundStatus;
  amount_cents: number;
  currency: string;
  reason: string;
  refunded_at: string | null;
};

export type DepositView = {
  simulation: true;
  booking_id: string;
  booking_status: BookingStatus;
  status: DepositStatus;
  expires_at: string;
  quote: Quote;
  checkout_url: string | null;
  can_checkout: boolean;
  last_result: "open" | "failed" | "succeeded" | null;
  refund: DepositRefund | null;
};

export type ReceiptView = {
  simulation: true;
  receipt_id: string;
  booking_id: string;
  charged_at: string;
  quote: Quote;
  refund: DepositRefund | null;
};

function depositPath(id: string): `/bookings/${string}/deposit` {
  return `/bookings/${encodeURIComponent(id)}/deposit`;
}

export async function getPaymentCapabilities(signal: AbortSignal): Promise<Capabilities> {
  const response = await request("/payments/capabilities", { signal });
  return response.json();
}

export async function getBookingDeposit(id: string, signal: AbortSignal): Promise<DepositView> {
  const response = await request(depositPath(id), { signal });
  return response.json();
}

export async function openBookingCheckout(id: string, termsVersion: string): Promise<DepositView> {
  const response = await request(`${depositPath(id)}/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ terms_version: termsVersion }),
  });
  return response.json();
}

export async function reconcileBookingDeposit(id: string): Promise<DepositView> {
  const response = await request(`${depositPath(id)}/reconcile`, { method: "POST" });
  return response.json();
}

export async function getBookingReceipt(id: string, signal: AbortSignal): Promise<ReceiptView> {
  const response = await request(`${depositPath(id)}/receipt`, { signal });
  return response.json();
}

export function isLocalCheckout(value: string | null): value is string {
  return value !== null && /^\/api\/v1\/payments\/mock\/checkout\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
