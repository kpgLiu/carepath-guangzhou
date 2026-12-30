import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "./api";
import type { BookingView } from "./bookingApi";
import { bookingDateTime } from "./bookingDisplay";
import { yuan } from "./companionDisplay";
import type { Locale } from "./copy";
import {
  getBookingDeposit, getBookingReceipt, isLocalCheckout, openBookingCheckout, reconcileBookingDeposit,
} from "./paymentApi";
import type { DepositRefund, DepositView, ReceiptView } from "./paymentApi";
import { paymentCopy } from "./paymentCopy";
import "./payment.css";

function Refund({ refund, locale }: { refund: DepositRefund; locale: Locale }) {
  const copy = paymentCopy(locale);
  const amount = /^[A-Z]{3}$/i.test(refund.currency)
    ? new Intl.NumberFormat(locale, { currency: refund.currency, style: "currency" }).format(refund.amount_cents / 100)
    : (refund.amount_cents / 100).toFixed(2);
  return (
    <div className="deposit-refund">
      <strong>{copy.refundStatus[refund.status]} · {amount}</strong>
      {refund.refunded_at && <p className="field-hint">{copy.refundedAt} · {bookingDateTime(refund.refunded_at, locale)}</p>}
    </div>
  );
}

function DepositReceipt({ receipt, locale, close }: { receipt: ReceiptView; locale: Locale; close: () => void }) {
  const copy = paymentCopy(locale);
  return (
    <section className="deposit-receipt" aria-label={copy.receiptTitle}>
      <h3>{copy.receiptTitle}</h3>
      <dl className="booking-facts">
        <div><dt>{copy.receiptNumber}</dt><dd>{receipt.receipt_id}</dd></div>
        <div><dt>{copy.charged}</dt><dd>{bookingDateTime(receipt.charged_at, locale)}</dd></div>
        <div><dt>{copy.deposit}</dt><dd>{yuan(receipt.quote.deposit_cents, locale)}</dd></div>
      </dl>
      {receipt.refund && <Refund refund={receipt.refund} locale={locale} />}
      <div className="page-actions">
        <button className="button secondary" type="button" onClick={close}>{copy.closeReceipt}</button>
      </div>
    </section>
  );
}

type Notice = "checkoutFailed" | "termsChanged" | "verifyFailed" | "receiptFailed";

function DepositPanel({ booking, locale, online, refreshBooking }: {
  booking: BookingView; locale: Locale; online: boolean; refreshBooking: () => Promise<void>;
}) {
  const { id, revision, status } = booking;
  const copy = paymentCopy(locale);
  const [deposit, setDeposit] = useState<DepositView | null>(null);
  const [receipt, setReceipt] = useState<ReceiptView | null>(null);
  const [failure, setFailure] = useState<"missing" | "failed" | null>(null);
  const [agreed, setAgreed] = useState<string | null>(null);
  const [pending, setPending] = useState<"checkout" | "verify" | "receipt" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const reading = useRef<AbortController | null>(null);
  const receiptRead = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    try {
      const next = await getBookingDeposit(id, controller.signal);
      if (controller.signal.aborted) return;
      setDeposit(next);
      setFailure(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      const notFound = error instanceof ApiError && [401, 403, 404].includes(error.status);
      setFailure(notFound ? "missing" : "failed");
      if (notFound) {
        setDeposit(null);
        setReceipt(null);
      }
    }
  }, [id]);

  useEffect(() => {
    if (!online) {
      setDeposit(null);
      setReceipt(null);
      setAgreed(null);
      receiptRead.current?.abort();
      return;
    }

    void load();
    return () => reading.current?.abort();
  }, [online, status, revision, load]);

  const refreshing = deposit?.status === "awaiting_payment" || deposit?.status === "reconciliation_required"
    || deposit?.refund?.status === "queued" || deposit?.refund?.status === "processing";
  useEffect(() => {
    if (!online || !refreshing) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !pending) void load();
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [online, refreshing, pending, load]);

  useEffect(() => () => receiptRead.current?.abort(), []);

  useEffect(() => {
    receiptRead.current?.abort();
    setReceipt(null);
  }, [status]);

  async function checkout() {
    if (!deposit?.can_checkout || agreed !== deposit.quote.terms_version || !online || pending) return;

    setPending("checkout");
    setNotice(null);
    try {
      const next = await openBookingCheckout(id, deposit.quote.terms_version);
      if (!next.simulation || !next.can_checkout || !isLocalCheckout(next.checkout_url)) {
        setNotice("checkoutFailed");
        reading.current?.abort();
        setDeposit(next);
        setPending(null);
        return;
      }
      window.location.assign(next.checkout_url);
    } catch (error) {
      const changed = error instanceof ApiError && error.code === "deposit_terms_changed";
      if (changed) setAgreed(null);
      setNotice(changed ? "termsChanged" : "checkoutFailed");
      await Promise.all([refreshBooking(), load()]);
      setPending(null);
    }
  }

  async function verify() {
    if (!online || pending) return;
    setPending("verify");
    setNotice(null);
    try {
      const updated = await reconcileBookingDeposit(id);
      reading.current?.abort();
      setDeposit(updated);
      setFailure(null);
      setReceipt(null);
      await refreshBooking();
    } catch {
      setNotice("verifyFailed");
    } finally {
      setPending(null);
    }
  }

  async function showReceipt() {
    if (pending || !online) return;
    setPending("receipt");
    setNotice(null);
    const controller = new AbortController();
    receiptRead.current = controller;
    try {
      const next = await getBookingReceipt(id, controller.signal);
      if (!controller.signal.aborted) setReceipt(next);
    } catch {
      if (!controller.signal.aborted) setNotice("receiptFailed");
    } finally {
      setPending(null);
    }
  }

  if (failure === "missing" && !deposit) return null;
  const quote = deposit?.quote;
  const payable = Boolean(deposit?.simulation && deposit.can_checkout && status === "awaiting_deposit" && !failure);
  const accepted = Boolean(quote && agreed === quote.terms_version);

  return (
    <section className="panel booking-panel deposit-panel" aria-labelledby="deposit-title">
      <div className="booking-heading">
        <h2 id="deposit-title">{copy.depositTitle}</h2>
        <span className="booking-badge">{copy.simulated}</span>
      </div>
      {!online ? <p role="status">{copy.offline}</p> : (
        <>
          {failure === "failed" && (
            <div className="load-error">
              <p role="alert">{copy.failed}</p>
              <button className="button secondary" type="button" onClick={() => void load()}>{copy.retry}</button>
            </div>
          )}
          {!deposit && !failure && <p role="status">{copy.loading}</p>}
          {deposit && quote && (
            <>
              <p className="field-hint">{copy.explanation}</p>
              <div className="page-actions">
                <span className="booking-badge" role="status">{copy.status[deposit.status]}</span>
              </div>
              <dl className="deposit-amounts" aria-label={copy.quote}>
                <div><dt>{copy.rate}</dt><dd>{yuan(quote.rate_cents, locale)}</dd></div>
                <div><dt>{copy.total}</dt><dd>{yuan(quote.total_cents, locale)}</dd></div>
                <div><dt>{copy.deposit}</dt><dd>{yuan(quote.deposit_cents, locale)}</dd></div>
                <div><dt>{copy.balance}</dt><dd>{yuan(quote.balance_cents, locale)}</dd></div>
              </dl>
              <dl className="booking-facts">
                <div><dt>{copy.payee}</dt><dd>{locale === "zh-CN" ? quote.payee_zh : quote.payee_en}</dd></div>
                {status === "awaiting_deposit" && (
                  <div><dt>{copy.expires}</dt><dd>{bookingDateTime(deposit.expires_at, locale)}</dd></div>
                )}
              </dl>
              <p className="field-hint">{copy.hospital}</p>
              {deposit.status === "awaiting_payment" && deposit.last_result === "failed" && <p>{copy.priorFailed}</p>}
              {deposit.status === "awaiting_payment" && deposit.last_result === "succeeded" && <p>{copy.providerResult}</p>}
              {payable && (
                <fieldset className="field-section" disabled={pending !== null}>
                  <legend>{copy.terms}</legend>
                  <p>{locale === "zh-CN" ? quote.terms_zh : quote.terms_en}</p>
                  <label className="check">
                    <input type="checkbox" checked={accepted}
                      onChange={(event) => setAgreed(event.currentTarget.checked ? quote.terms_version : null)} />
                    <span>{copy.accept}</span>
                  </label>
                  <div className="page-actions">
                    <button className="button primary" type="button" disabled={!accepted}
                      onClick={() => void checkout()}>
                      {pending === "checkout" ? copy.opening : deposit.checkout_url ? copy.resume : copy.open}
                    </button>
                  </div>
                </fieldset>
              )}
              {deposit.refund && <Refund refund={deposit.refund} locale={locale} />}
              <div className="page-actions">
                <button className="button secondary" type="button" disabled={pending !== null} onClick={() => void verify()}>
                  {pending === "verify" ? copy.verifying : copy.verify}
                </button>
                {deposit.status === "paid" && !receipt && (
                  <button className="button secondary" type="button" disabled={pending !== null}
                    onClick={() => void showReceipt()}>{copy.receipt}</button>
                )}
              </div>
              {receipt && <DepositReceipt receipt={receipt} locale={locale} close={() => setReceipt(null)} />}
            </>
          )}
          {notice && <p role="alert" className="notice">{copy[notice]}</p>}
        </>
      )}
    </section>
  );
}

export function BookingDeposit(props: {
  booking: BookingView; locale: Locale; online: boolean; refreshBooking: () => Promise<void>;
}) {
  const { booking } = props;
  if (booking.role !== "patient" || booking.service_type !== "paid" ||
    booking.status === "requested" || booking.status === "offered") return null;

  return <DepositPanel {...props} />;
}
