import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

import { ApiError } from "./api";
import { actOnBooking, bookingReasons, getBookings, rateVisit } from "./bookingApi";
import type { BookingActionName, BookingReason, BookingStatus, BookingView } from "./bookingApi";
import { BookingChat, BookingContacts } from "./BookingChat";
import { BookingDeposit } from "./BookingDeposit";
import { BookingFlow } from "./BookingFlow";
import { BookingPassport } from "./BookingPassport";
import { bookingCopy, terminalReasonLabel } from "./bookingCopy";
import { bookingDateTime, bookingInterval, validFutureBooking } from "./bookingDisplay";
import { shanghaiToIso } from "./companionDisplay";
import type { Locale } from "./copy";
import { isClosed, useBookingLive } from "./useBookingLive";
import { useResource } from "./useResource";
import "./bookings.css";

type Copy = ReturnType<typeof bookingCopy>;

function StatusBadge({ status, copy }: { status: BookingStatus; copy: Copy }) {
  return <span className="booking-badge" data-booking-status={status}>{copy.status[status]}</span>;
}

function BookingLoadError({ error, copy, retry }: { error: unknown; copy: Copy; retry: () => void }) {
  if (error instanceof ApiError && error.status === 401) {
    return (
      <section className="panel booking-panel">
        <p>{copy.signInNotice}</p>
        <div className="page-actions"><a className="button primary" href="/account">{copy.signIn}</a></div>
      </section>
    );
  }
  if (error instanceof ApiError && error.status === 404) return <p role="alert">{copy.unavailable}</p>;
  return (
    <div className="load-error">
      <p role="alert">{copy.failed}</p>
      <button className="button secondary" type="button" onClick={retry}>{copy.retry}</button>
    </div>
  );
}

const pageSize = 15;

function BookingListPage({ locale, offset, onPage }: {
  locale: Locale; offset: number; onPage: (offset: number) => void;
}) {
  const copy = bookingCopy(locale);
  const load = useCallback((signal: AbortSignal) => getBookings(pageSize, offset, signal), [offset]);
  const { resource, retry } = useResource(load);
  if (resource.state === "loading") return <p role="status">{copy.loading}</p>;
  if (resource.state === "failed") return <BookingLoadError error={resource.error} copy={copy} retry={retry} />;

  const { items, total } = resource.data;
  return (
    <div className="page-stack">
      {items.length === 0 && <p>{copy.none}</p>}
      <div className="booking-list">
        {items.map((booking) => (
          <article className="panel booking-panel" key={booking.id}>
            <div className="booking-heading">
              <h2><a href={`/bookings/${encodeURIComponent(booking.id)}`}>{booking.campus_name}</a></h2>
              <StatusBadge status={booking.status} copy={copy} />
            </div>
            <p>{bookingInterval(booking.starts_at, booking.ends_at, locale)}</p>
            <p className="field-hint">{copy[booking.role]} · {booking.companion_name}</p>
          </article>
        ))}
      </div>
      {(offset > 0 || offset + pageSize < total) && (
        <div className="pagination">
          <button className="button secondary" type="button" disabled={offset === 0}
            onClick={() => onPage(Math.max(0, offset - pageSize))}>{copy.previous}</button>
          {items.length > 0 && <span role="status">{offset + 1}–{offset + items.length} / {total}</span>}
          <button className="button secondary" type="button" disabled={offset + pageSize >= total}
            onClick={() => onPage(offset + pageSize)}>{copy.next}</button>
        </div>
      )}
    </div>
  );
}

export function Bookings({ locale, unread }: { locale: Locale; unread: number }) {
  const copy = bookingCopy(locale);
  const en = locale === "en";
  const [offset, setOffset] = useState(0);
  return (
    <div className="page-stack">
      <div className="page-heading">
        <h1>{copy.bookings}</h1>
        <a className="button secondary" href="/companions">{copy.browse}</a>
      </div>
      <nav className="booking-shortcuts" aria-label={en ? "Free volunteer support" : "公益陪诊"}>
        <a href="/assistance">{en ? "My requests" : "我的公益登记"}</a>
        <a href="/assistance#matches">{en ? "Volunteer" : "志愿接单"}</a>
        <a href="/assistance#alerts">{en ? "Alerts" : "站内通知"}{unread > 0 && <strong>{unread}</strong>}</a>
      </nav>
      <p className="field-hint">{copy.timezone}</p>
      <BookingListPage key={offset} locale={locale} offset={offset} onPage={setOffset} />
    </div>
  );
}

function VolunteerFeedback({ booking, locale, replace }: {
  booking: BookingView; locale: Locale; replace: (next: BookingView) => void;
}) {
  const en = locale === "en";
  const [rating, setRating] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function send() {
    if (busy || !rating) return;
    setBusy(true);
    setFailed(false);
    try {
      replace(await rateVisit(booking.id, rating));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel booking-panel">
    <h2>{en ? "How helpful was the volunteer?" : "志愿者的陪同对您有帮助吗？"}</h2>
    {booking.patient_rating ? <p role="status">
      {en ? "Thank you. Your private rating" : "感谢反馈，您的评分为"} {booking.patient_rating} / 5
    </p> : <>
      <p className="field-hint">{en
        ? "Optional, from 1 (not helpful) to 5 (very helpful). You can submit once. The volunteer won’t see your score."
        : "自愿评价，1 分表示没有帮助，5 分表示很有帮助。只能提交一次，志愿者看不到您的评分。"}</p>
      <div className="visit-rating">
        {[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} aria-pressed={rating === n}
          disabled={busy} onClick={() => setRating(n)}>{n}</button>)}
      </div>
      <div className="page-actions">
        <button className="button primary" type="button" disabled={busy || !rating} onClick={() => void send()}>
          {en ? "Send rating" : "提交评分"}
        </button>
      </div>
      {failed && <p role="alert">{en ? "Couldn’t confirm. Refresh to check your rating." : "未能确认提交结果，请刷新查看评分。"}</p>}
    </>}
  </section>;
}

type ConfirmationAction = "decline" | "offer" | "cancel" | "finish" | "no_show" | "report";
type ActionDetails = { starts_at?: string; ends_at?: string; meeting_point?: string; reason?: BookingReason };

function ActionForm({ action, locale, booking, pending, onConfirm, onDismiss }: {
  action: ConfirmationAction;
  locale: Locale;
  booking: BookingView;
  pending: boolean;
  onConfirm: (details: ActionDetails) => void;
  onDismiss: () => void;
}) {
  const copy = bookingCopy(locale);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [meeting, setMeeting] = useState("");
  const [reason, setReason] = useState<BookingReason>("other");
  const [error, setError] = useState<"offerEmpty" | "datesOfferInvalid" | "datesTogether" | null>(null);

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (action !== "offer") {
      onConfirm({ reason });
      return;
    }

    const point = meeting.trim();
    if (!start && !end && !point) {
      setError("offerEmpty");
      return;
    }
    if (Boolean(start) !== Boolean(end)) {
      setError("datesTogether");
      return;
    }
    const starts = start ? shanghaiToIso(start) : null;
    const ends = end ? shanghaiToIso(end) : null;
    if ((start || end) && (!starts || !ends || !validFutureBooking(starts, ends))) {
      setError("datesOfferInvalid");
      return;
    }
    setError(null);
    onConfirm({
      starts_at: starts ?? undefined, ends_at: ends ?? undefined, meeting_point: point || undefined,
    });
  }

  return (
    <form className="booking-action-form" onSubmit={confirm}>
      <fieldset className="profile-content" disabled={pending}>
        <legend>{copy.action[action]}</legend>
        {action === "offer" ? (
          <>
            <div className="booking-fields">
              <div className="field">
                <label htmlFor="offer-start">{copy.starts}</label>
                <input id="offer-start" type="datetime-local" step="1" value={start}
                  onChange={(event) => setStart(event.currentTarget.value)} />
              </div>
              <div className="field">
                <label htmlFor="offer-end">{copy.ends}</label>
                <input id="offer-end" type="datetime-local" step="1" value={end}
                  onChange={(event) => setEnd(event.currentTarget.value)} />
              </div>
            </div>
            <p className="field-hint">{copy.timezone}</p>
            {booking.status === "confirmed" && (
              <>
                <p className="field-hint">{copy.enterNewTime}</p>
                <div className="field">
                  <label htmlFor="offer-meeting">{copy.meetingPointChange}</label>
                  <input id="offer-meeting" value={meeting} maxLength={500}
                    onChange={(event) => setMeeting(event.currentTarget.value)} />
                </div>
              </>
            )}
          </>
        ) : (
          <>
            {action === "finish" && <p>{copy.finishPrivacy}</p>}
            {action !== "finish" && (
              <div className="field">
                <label htmlFor="booking-reason">{copy.reason}</label>
                <select id="booking-reason" value={reason}
                  onChange={(event) => setReason(event.currentTarget.value as BookingReason)}>
                  {bookingReasons.map((item) => <option key={item} value={item}>{copy.reasonLabel[item]}</option>)}
                </select>
              </div>
            )}
          </>
        )}
        <div className="page-actions">
          <button className="button primary" type="submit">{pending ? copy.updating : copy.confirm}</button>
          <button className="button secondary" type="button" onClick={onDismiss}>{copy.backToActions}</button>
        </div>
      </fieldset>
      {error && <p className="notice" role="alert">{copy[error]}</p>}
    </form>
  );
}

function BookingActions({ booking, locale, refresh, replace, connected }: {
  booking: BookingView; locale: Locale; refresh: () => Promise<void>;
  replace: (next: BookingView) => void; connected: boolean;
}) {
  const copy = bookingCopy(locale);
  const [pending, setPending] = useState<BookingActionName | null>(null);
  const [dialog, setDialog] = useState<{ action: ConfirmationAction; revision: number } | null>(null);
  const [notice, setNotice] = useState<"changed" | "actionFailed" | "reportRecorded" | "slotTaken"
    | "unavailableCompanion" | "checkInOpens" | null>(null);
  const [now, setNow] = useState(Date.now);
  const waiting = booking.status === "requested" || booking.status === "offered";
  const held = waiting || booking.status === "awaiting_deposit";
  const confirmed = booking.status === "confirmed";
  const active = confirmed || booking.status === "in_progress";
  const startTime = Date.parse(booking.starts_at);
  const requests = booking.role === "companion" && waiting;
  const canCheck = confirmed && !booking.your_check_in && now >= startTime - 30 * 60 * 1000;
  const noShow = confirmed && now >= startTime + 15 * 60 * 1000;

  useEffect(() => {
    if (!confirmed) return;
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, [confirmed]);

  async function submit(action: BookingActionName, expectedRevision: number, details: ActionDetails = {}) {
    if (pending || !connected) return;
    setPending(action);
    setNotice(null);
    try {
      const next = await actOnBooking(booking.id, { action, expected_revision: expectedRevision, ...details });
      replace(next);
      setDialog(null);
      if (action === "report") setNotice("reportRecorded");
    } catch (error) {
      const code = error instanceof ApiError ? error.code : null;
      if (code === "booking_revision" || code === "booking_action_unavailable") {
        setDialog(null);
        setNotice("changed");
        await refresh();
      } else if (code === "slot_unavailable") setNotice("slotTaken");
      else if (code === "companion_unavailable") setNotice("unavailableCompanion");
      else if (code === "check_in_not_open") setNotice("checkInOpens");
      else {
        setNotice("actionFailed");
        if (error instanceof ApiError && [401, 404].includes(error.status)) await refresh();
      }
    } finally {
      setPending(null);
    }
  }

  function prepare(action: ConfirmationAction) {
    setNotice(null);
    setDialog({ action, revision: booking.revision });
  }

  return (
    <section className="panel booking-panel" aria-labelledby="booking-actions">
      <h2 id="booking-actions">{copy.actions}</h2>
      {dialog ? (
        <ActionForm key={dialog.action} action={dialog.action} locale={locale} booking={booking}
          pending={pending !== null || !connected}
          onConfirm={(details) => void submit(dialog.action, dialog.revision, details)}
          onDismiss={() => setDialog(null)} />
      ) : (
        <div className="page-actions">
          {requests && booking.status === "requested" && (
            <button className="button primary" type="button" disabled={!connected || pending !== null}
              onClick={() => void submit("accept", booking.revision)}>{copy.action.accept}</button>
          )}
          {requests && <button className="button secondary" type="button" disabled={!connected || pending !== null}
            onClick={() => prepare("decline")}>{copy.action.decline}</button>}
          {(requests || confirmed) && <button className="button secondary" type="button"
            disabled={!connected || pending !== null} onClick={() => prepare("offer")}>{copy.action.offer}</button>}
          {(held || active) && <button className="button secondary" type="button" disabled={!connected || pending !== null}
            onClick={() => prepare("cancel")}>{copy.action.cancel}</button>}
          {confirmed && !booking.your_check_in && <button className="button primary" type="button"
            disabled={!connected || !canCheck || pending !== null}
            onClick={() => void submit("check_in", booking.revision)}>{copy.action.check_in}</button>}
          {booking.status === "in_progress" && <button className="button primary" type="button"
            disabled={!connected || pending !== null} onClick={() => prepare("finish")}>{copy.action.finish}</button>}
          {noShow && <button className="button secondary" type="button" disabled={!connected || pending !== null}
            onClick={() => prepare("no_show")}>{copy.action.no_show}</button>}
          <button className="button secondary" type="button" disabled={!connected || pending !== null}
            onClick={() => prepare("report")}>{copy.action.report}</button>
        </div>
      )}
      {confirmed && !canCheck && !booking.your_check_in && <p className="field-hint">{copy.checkInOpens}</p>}
      {booking.offer && !dialog && (booking.status === "offered" || confirmed) && (
        <div className="booking-offer">
          <h3>{copy.offerTitle}</h3>
          <p>{bookingInterval(booking.offer.starts_at, booking.offer.ends_at, locale)}</p>
          {connected && booking.offer.meeting_point && <p className="booking-meeting">{booking.offer.meeting_point}</p>}
          <p>{booking.offer.proposed_by_you ? copy.offeredByYou : copy.offeredByOther}</p>
          <div className="page-actions">
            <button className="button secondary" type="button" disabled={!connected || pending !== null} onClick={() =>
              void submit(booking.offer?.proposed_by_you ? "withdraw_offer" : "accept_offer", booking.revision)}>
              {copy.action[booking.offer.proposed_by_you ? "withdraw_offer" : "accept_offer"]}
            </button>
          </div>
        </div>
      )}
      {pending && !dialog && <p role="status">{copy.updating}</p>}
      {notice && <p role={notice === "reportRecorded" ? "status" : "alert"}
        className={notice === "reportRecorded" ? "success-notice" : "notice"}>{copy[notice]}</p>}
    </section>
  );
}

export function BookingDetail({ id, locale }: { id: string; locale: Locale }) {
  const copy = bookingCopy(locale);
  const live = useBookingLive(id);
  const { booking, refresh, lockPrivate } = live;
  const lock = useCallback(() => {
    lockPrivate();
    void refresh();
  }, [lockPrivate, refresh]);
  const reload = useCallback(() => refresh(true), [refresh]);

  if (!booking) {
    return (
      <div className="page-stack">
        <a className="back-link" href="/bookings">{copy.back}</a>
        {live.error ? <BookingLoadError error={live.error.value} copy={copy} retry={() => void reload()} />
          : <p role="status">{live.connection === "offline" ? copy.offline : copy.loading}</p>}
      </div>
    );
  }

  const ended = isClosed(booking.status);
  const privateReady = live.verified && !ended && booking.chat_available;
  const hasFlow = booking.status === "confirmed" || booking.status === "in_progress" || booking.status === "completed";
  const flowReady = privateReady || (booking.status === "completed" && live.connection !== "offline" && !live.error);
  const waiting = booking.status === "requested" || booking.status === "offered";
  const sync = live.connection === "offline" ? copy.offline : live.error ? copy.waitConnection
    : live.connection === "live" ? copy.live : live.connection === "polling" ? copy.polling : copy.waitConnection;

  return (
    <div className="page-stack booking-detail">
      <a className="back-link" href="/bookings">{copy.back}</a>
      <section className="hero booking-hero">
        <div className="page-actions">
          <StatusBadge status={booking.status} copy={copy} />
          <span className="booking-badge">{booking.service_type === "volunteer" ? copy.free : copy.paid}</span>
        </div>
        <h1>{booking.campus_name}</h1>
        <p>{bookingInterval(booking.starts_at, booking.ends_at, locale)}</p>
        <p className="field-hint">{copy.timezone} · {copy[booking.role]}</p>
        {booking.status === "confirmed" && booking.role === "patient" && <p className="field-hint">
          {locale === "en" ? "This confirms your companion. Book your doctor separately." : "本次确认仅限陪诊，医生挂号需另行办理。"}
        </p>}
      </section>
      {!ended && (
        <div className="booking-heading">
          <p role="status" className="field-hint">{sync}</p>
          <button className="button secondary" type="button" onClick={() => void reload()}
            disabled={live.connection === "offline"}>{copy.refresh}</button>
        </div>
      )}
      <div className="booking-columns">
        <section className="panel booking-panel" aria-label={copy.campus}>
          <dl className="booking-facts">
            <div><dt>{copy.companionLabel}</dt><dd>{booking.companion_name}</dd></div>
            {booking.campus_address && <div><dt>{copy.address}</dt><dd>{booking.campus_address}</dd></div>}
            {waiting && <div><dt>{copy.requestExpires}</dt><dd>{bookingDateTime(booking.expires_at, locale)}</dd></div>}
            {privateReady && booking.meeting_point && (
              <div><dt>{copy.meetingPoint}</dt><dd className="booking-meeting">{booking.meeting_point}</dd></div>
            )}
            {privateReady && (
              <div><dt>{copy.serviceDeadline}</dt><dd>{bookingDateTime(booking.deadline, locale)}</dd></div>
            )}
            {booking.terminal_reason && (
              <div><dt>{copy.reason}</dt><dd>{terminalReasonLabel(booking.terminal_reason, locale)}</dd></div>
            )}
          </dl>
          {privateReady && <div className="page-actions">
            <span className="booking-badge">{booking.your_check_in ? copy.checkedIn : copy.notCheckedIn}</span>
            {booking.other_check_in && <span className="booking-badge">{copy.otherCheckedIn}</span>}
          </div>}
          {booking.support.length > 0 && (
            <>
              <h2>{copy.supportDetails}</h2>
              <ul className="tags">{booking.support.map((item) => <li key={item}>{copy.supportLabel[item]}</li>)}</ul>
            </>
          )}
        </section>
        <BookingActions booking={booking} locale={locale} refresh={refresh} replace={live.replace}
          connected={live.connection !== "offline" && live.error === null && (!booking.chat_available || privateReady)} />
      </div>
      <BookingDeposit booking={booking} locale={locale} online={live.connection !== "offline" && !live.error}
        refreshBooking={reload} />
      {booking.service_type === "volunteer" && booking.role === "patient" && booking.status === "completed" &&
        <VolunteerFeedback booking={booking} locale={locale} replace={live.replace} />}
      {booking.service_type === "volunteer" && booking.role === "patient" && ended && booking.status !== "completed" &&
        <div className="page-actions">
          <a className="button primary" href="/assistance?help=1">{locale === "en" ? "Request another volunteer" : "重新登记公益陪诊"}</a>
          <a className="button secondary" href="/conversation">{locale === "en" ? "Talk to staff" : "与工作人员沟通"}</a>
        </div>}
      {hasFlow && <BookingFlow booking={booking} ready={flowReady} locale={locale} epoch={live.flowEpoch} />}
      {privateReady && booking.status === "in_progress" && (
        <BookingPassport bookingId={id} companionName={booking.companion_name} locale={locale}
          epoch={live.passportEpoch} canConnect={privateReady} />
      )}
      {privateReady && (
        <div className="booking-columns booking-private">
          <BookingChat bookingId={id} locale={locale} epoch={live.chatEpoch} lock={lock} />
          <BookingContacts key={live.privacyEpoch} booking={booking} locale={locale} replace={live.replace} lock={lock} />
        </div>
      )}
      {ended && <p className="field-hint">{copy.contactClosed}</p>}
    </div>
  );
}
