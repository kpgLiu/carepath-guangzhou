import { AdminApiError, request } from './admin-api';
import { asObject } from './admin-data';

export interface Refund {
  id: string;
  status: string;
  amount_cents: number;
  currency: string;
  reason: string;
  refunded_at: string | null;
}

export interface ReconciliationItem {
  order_id: string;
  booking_id: string;
  intent_id: string;
  expected_amount_cents: number;
  expected_currency: string;
  captured_amount_cents: number;
  captured_currency: string;
  reason: string;
  refund: Refund;
}

function invalidResponse(): never {
  throw new AdminApiError('模拟对账响应格式错误。', 200);
}

function isCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function readRefund(value: unknown): Refund {
  const row = asObject(value);
  if (!row || typeof row.id !== 'string' || typeof row.status !== 'string' ||
      !isCents(row.amount_cents) || typeof row.currency !== 'string' || typeof row.reason !== 'string' ||
      !(row.refunded_at === null || typeof row.refunded_at === 'string')) invalidResponse();
  return {
    id: row.id, status: row.status, amount_cents: row.amount_cents,
    currency: row.currency, reason: row.reason, refunded_at: row.refunded_at,
  };
}

function readReconciliation(value: unknown): ReconciliationItem {
  const row = asObject(value);
  if (!row || typeof row.order_id !== 'string' || typeof row.booking_id !== 'string' ||
      typeof row.intent_id !== 'string' || typeof row.reason !== 'string' ||
      !isCents(row.expected_amount_cents) || typeof row.expected_currency !== 'string' ||
      !isCents(row.captured_amount_cents) || typeof row.captured_currency !== 'string') invalidResponse();
  return {
    order_id: row.order_id, booking_id: row.booking_id, intent_id: row.intent_id,
    expected_amount_cents: row.expected_amount_cents, expected_currency: row.expected_currency,
    captured_amount_cents: row.captured_amount_cents, captured_currency: row.captured_currency,
    reason: row.reason, refund: readRefund(row.refund),
  };
}

export async function listReconciliation(offset: number, limit: number, signal: AbortSignal) {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  const rows = await request(`/payments/reconciliation?${params}`, { signal });
  if (!Array.isArray(rows)) invalidResponse();
  return rows.map(readReconciliation);
}

export async function retrySimulatedRefund(id: string): Promise<Refund> {
  return readRefund(await request(`/payments/refunds/${encodeURIComponent(id)}/retry`, { method: 'POST' }));
}
