import { useRef, useState } from "react";
import type { FormEvent } from "react";

import { ApiError, readSession } from "./api";
import { registrationLink } from "./assistanceDisplay";
import { createBooking, newRequestKey, supportTypes } from "./bookingApi";
import type { Support } from "./bookingApi";
import { bookingCopy } from "./bookingCopy";
import { bookingInterval, validFutureBooking } from "./bookingDisplay";
import type { Campus, Companion, Hospital } from "./companionApi";
import { campusLabel, directorySearch, helpTasks, inShanghaiField, localAddress, readFilters, shanghaiToIso } from "./companionDisplay";
import type { HelpTask } from "./companionDisplay";
import { companionCopy } from "./companionCopy";
import type { Locale } from "./copy";
import { getPaymentCapabilities } from "./paymentApi";
import { paymentCopy } from "./paymentCopy";
import { useResource } from "./useResource";
import "./bookings.css";

type Props = {
  companion: Companion;
  campuses: Campus[];
  hospitals: Hospital[];
  locale: Locale;
  preferredCampusId?: string;
  requestedSupport?: HelpTask[];
};

type Notice = "chooseDetails" | "datesInvalid" | "failedRequest" | "slotTaken"
  | "selfBooking" | "unavailableCompanion" | "signInNotice" | "paidUnavailable" | "volunteerUnavailable";

function signInPath(id: string, support?: Support[]) {
  return `/account${directorySearch(readFilters(new URLSearchParams(window.location.search)), id, support)}`;
}

function CompanionBookingForm({ companion, campuses, hospitals, locale, preferredCampusId, requestedSupport }: Props) {
  const copy = bookingCopy(locale);
  const [campusId, setCampusId] = useState(preferredCampusId ?? (!requestedSupport && campuses.length === 1 ? campuses[0].id : ""));
  const [windowIndex, setWindowIndex] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [support, setSupport] = useState<Support[]>(requestedSupport ?? []);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const attempted = useRef<{ signature: string; key: string } | null>(null);
  const windows = companion.availability.filter((slot) => Date.parse(slot.end_at) > Date.now());
  const selected = windowIndex ? companion.availability[Number(windowIndex) - 1] : null;
  const address = campuses.find((campus) => campus.id === campusId);
  const local = address ? localAddress(address, locale) : "";

  function chooseWindow(value: string) {
    setWindowIndex(value);
    setNotice(null);
    const slot = value ? companion.availability[Number(value) - 1] : null;
    if (!slot) {
      setStart("");
      setEnd("");
      return;
    }

    const slotEnd = Date.parse(slot.end_at);
    const startTime = Math.max(Date.parse(slot.start_at), Date.now() + 60_000);
    const endTime = Math.min(startTime + 8 * 60 * 60 * 1000, slotEnd);
    setStart(startTime < endTime ? inShanghaiField(new Date(startTime).toISOString()) : "");
    setEnd(inShanghaiField(new Date(endTime).toISOString()));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!campusId || !selected) {
      setNotice("chooseDetails");
      return;
    }

    const startsAt = shanghaiToIso(start);
    const endsAt = shanghaiToIso(end);
    if (!startsAt || !endsAt || !validFutureBooking(startsAt, endsAt)
      || Date.parse(startsAt) < Date.parse(selected.start_at) || Date.parse(endsAt) > Date.parse(selected.end_at)) {
      setNotice("datesInvalid");
      return;
    }

    const body = {
      companion_id: companion.id, campus_id: campusId, starts_at: startsAt, ends_at: endsAt, support,
      ...(companion.service_type === "volunteer" && { volunteer_only: true }),
    };
    const signature = JSON.stringify(body);
    const key = attempted.current?.signature === signature ? attempted.current.key : newRequestKey();
    attempted.current = { signature, key };

    setPending(true);
    setNotice(null);
    try {
      const booking = await createBooking({ ...body, request_key: key });
      window.location.assign(`/bookings/${encodeURIComponent(booking.id)}`);
    } catch (failure) {
      const error = failure instanceof ApiError ? failure : null;
      if (error?.status === 401) setNotice("signInNotice");
      else if (error?.code === "slot_unavailable") setNotice("slotTaken");
      else if (error?.code === "companion_unavailable") setNotice("unavailableCompanion");
      else if (error?.code === "volunteer_unavailable") setNotice("volunteerUnavailable");
      else if (error?.code === "self_booking") setNotice("selfBooking");
      else if (error?.code === "paid_booking_unavailable") setNotice("paidUnavailable");
      else setNotice("failedRequest");
      setPending(false);
    }
  }

  if (windows.length === 0) return <p>{copy.availability}</p>;

  return (
    <form className="booking-form" onSubmit={submit}>
      <fieldset className="profile-content" disabled={pending}>
        <div className="booking-fields">
          <div className="field">
            <label htmlFor="book-campus">{copy.campus}</label>
            <select id="book-campus" value={campusId} required onChange={(event) => {
              setCampusId(event.currentTarget.value);
              setNotice(null);
            }}>
              <option value="">{copy.chooseCampus}</option>
              {campuses.map((campus) =>
                <option key={campus.id} value={campus.id}>{campusLabel(campus, hospitals, locale)}</option>)}
            </select>
            {local && <p className="field-hint">{local}</p>}
          </div>
          <div className="field">
            <label htmlFor="book-window">{copy.slot}</label>
            <select id="book-window" value={windowIndex} required
              onChange={(event) => chooseWindow(event.currentTarget.value)}>
              <option value="">{copy.chooseSlot}</option>
              {companion.availability.map((slot, index) => Date.parse(slot.end_at) > Date.now() && (
                <option key={slot.start_at} value={String(index + 1)}>{bookingInterval(slot.start_at, slot.end_at, locale)}</option>
              ))}
            </select>
          </div>
          {selected && (
            <>
              <div className="field">
                <label htmlFor="book-start">{copy.starts}</label>
                <input id="book-start" type="datetime-local" step="0.001" value={start} required
                  min={inShanghaiField(selected.start_at)} max={inShanghaiField(selected.end_at)}
                  onChange={(event) => setStart(event.currentTarget.value)} />
              </div>
              <div className="field">
                <label htmlFor="book-end">{copy.ends}</label>
                <input id="book-end" type="datetime-local" step="0.001" value={end} required
                  min={inShanghaiField(selected.start_at)} max={inShanghaiField(selected.end_at)}
                  onChange={(event) => setEnd(event.currentTarget.value)} />
              </div>
            </>
          )}
        </div>
        <p className="field-hint">{copy.timezone}</p>
        <fieldset className="field-section">
          <legend>{copy.support}</legend>
          <div className="booking-support">
            {(companion.service_type === "volunteer"
              ? helpTasks.filter((task) => companion.supported_tasks.includes(task)) : supportTypes).map((kind) => (
              <label className="check" key={kind}>
                <input type="checkbox" checked={support.includes(kind)} onChange={() =>
                  setSupport((current) => current.includes(kind)
                    ? current.filter((item) => item !== kind) : [...current, kind])} />
                <span>{copy.supportLabel[kind]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="page-actions">
          <button className="button primary" type="submit">
            {pending ? copy.sendingRequest : copy.sendRequest}
          </button>
        </div>
      </fieldset>
      {notice && <p role="alert" className="notice">
        {notice === "paidUnavailable" ? paymentCopy(locale).unavailable
          : notice === "volunteerUnavailable" ? companionCopy(locale).volunteerUnavailable : copy[notice]}
      </p>}
      {notice === "signInNotice" && <a className="account-switch" href={signInPath(companion.id, support)}>{copy.signIn}</a>}
    </form>
  );
}

function SignedInBookingForm(props: Props) {
  const copy = bookingCopy(props.locale);
  const payment = paymentCopy(props.locale);
  const paid = props.companion.service_type === "paid";
  const { resource, retry } = useResource(readSession);
  return (
    <section className="panel booking-panel" aria-labelledby="book-title">
      <div className="booking-heading">
        <h2 id="book-title">{paid ? payment.request : copy.book}</h2>
        <span className="booking-badge">{paid ? payment.simulated : copy.free}</span>
      </div>
      {paid && <p className="field-hint">{payment.bookingNote}</p>}
      {props.requestedSupport && <p className="field-hint">{companionCopy(props.locale).bookingNote}</p>}
      {resource.state === "loading" && <p role="status">{copy.loading}</p>}
      {resource.state === "failed" && (
        <div className="load-error">
          <p role="alert">{copy.failed}</p>
          <button className="button secondary" type="button" onClick={retry}>{copy.retry}</button>
        </div>
      )}
      {resource.state === "ready" && (resource.data ? (
        <CompanionBookingForm {...props} />
      ) : (
        <>
          <p>{copy.signInNotice}</p>
          <div className="page-actions"><a className="button primary" href={signInPath(props.companion.id, props.requestedSupport)}>{copy.signIn}</a></div>
        </>
      ))}
    </section>
  );
}

function PaidBookingWithCapability(props: Props) {
  const copy = paymentCopy(props.locale);
  const { resource, retry } = useResource(getPaymentCapabilities);
  if (resource.state === "loading") return null;
  if (resource.state === "failed") {
    return (
      <section className="panel booking-panel">
        <p role="alert">{copy.unavailable}</p>
        <div className="page-actions">
          <button className="button secondary" type="button" onClick={retry}>{copy.retry}</button>
        </div>
      </section>
    );
  }
  if (!resource.data.paid_booking_available || !resource.data.simulation) return null;
  return <SignedInBookingForm {...props} />;
}

export function BookFromProfile({ companion, campuses, hospitals, locale, preferredCampusId, requestedSupport }: Props) {
  const eligible = campuses.filter((campus) =>
    campus.active && campus.booking_enabled && companion.campus_ids.includes(campus.id));
  if (eligible.length === 0) return null;

  if (companion.service_type === "volunteer" &&
    requestedSupport?.some((task) => !companion.supported_tasks.includes(task))) {
    const filters = readFilters(new URLSearchParams(window.location.search));
    return <section className="panel booking-panel">
      <p>{locale === "en"
        ? "This volunteer doesn’t cover all the tasks you selected. You can ask other volunteers for help."
        : "这位志愿者无法提供您选择的全部协助事项。您可以登记需求，向其他志愿者求助。"}</p>
      <a className="button primary" href={registrationLink(filters, requestedSupport)}>
        {locale === "en" ? "Post a free request" : "登记公益陪诊需求"}
      </a>
    </section>;
  }

  const props = {
    companion, campuses: eligible, hospitals, locale, requestedSupport,
    preferredCampusId: eligible.some((campus) => campus.id === preferredCampusId) ? preferredCampusId : undefined,
  };
  return companion.service_type === "paid" ? <PaidBookingWithCapability {...props} /> : <SignedInBookingForm {...props} />;
}
