import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { ApiError } from "./api";
import { bookingDateTime } from "./bookingDisplay";
import type { Locale } from "./copy";
import { decidePassportRequest, getPassportStatus, openPassportRequest, openPassportView,
  passportFields, passportPurposes, revokePassportRequest } from "./passportApi";
import type { PassportDetails, PassportField, PassportPurpose, PassportStatus } from "./passportApi";
import { passportCopy } from "./passportCopy";
import "./passport.css";

type Labels = ReturnType<typeof passportCopy>;

function chosenFields(form: FormData, fields: readonly PassportField[]) {
  return fields.filter((field) => form.getAll("fields").includes(field));
}

function FieldOptions({ fields, labels, legend }: {
  fields: readonly PassportField[]; labels: Labels; legend: string;
}) {
  return (
    <fieldset>
      <legend>{legend}</legend>
      {fields.map((field) => (
        <label className="passport-check" key={field}>
          <input name="fields" type="checkbox" value={field} defaultChecked={field === "document_type"} />
          {labels[field]}
        </label>
      ))}
    </fieldset>
  );
}

function PatientDecision({ status, locale, disabled, onAllow, onDeny }: {
  status: PassportStatus; locale: Locale; disabled: boolean;
  onAllow: (form: FormData, fields: PassportField[]) => void; onDeny: () => void;
}) {
  const labels = passportCopy(locale);
  const [selection, setSelection] = useState<PassportField[]>(status.fields.filter((field) => field === "document_type"));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    // Clear data from inputs as soon as the request starts.
    for (const key of ["password", "name", "last_four"]) {
      const input = event.currentTarget.elements.namedItem(key);
      if (input instanceof HTMLInputElement) input.value = "";
    }
    onAllow(form, selection);
  }

  return (
    <form className="passport-form" onSubmit={submit}>
      <fieldset>
        <legend>{labels.select}</legend>
        {status.fields.map((field) => (
          <label className="passport-check" key={field}>
            <input type="checkbox" checked={selection.includes(field)}
              onChange={(event) => setSelection(event.target.checked
                ? [...selection, field] : selection.filter((item) => item !== field))} />
            {labels[field]}
          </label>
        ))}
      </fieldset>
      {selection.includes("name") && (
        <label>{labels.name}<input name="name" required maxLength={120} autoComplete="off" /></label>
      )}
      {selection.includes("last_four") && (
        <label>{labels.last_four}<input name="last_four" required pattern="[a-zA-Z0-9]{4}"
          maxLength={4} autoComplete="off" spellCheck={false} /></label>
      )}
      <label>{labels.password}<input name="password" type="password" autoComplete="current-password"
        required maxLength={128} /></label>
      <label className="passport-check">
        <input type="checkbox" required name="consent" />{labels.permission}
      </label>
      <div className="page-actions">
        <button type="submit" className="button primary" disabled={disabled || selection.length === 0}>{labels.allow}</button>
        <button type="button" className="button secondary" disabled={disabled} onClick={onDeny}>{labels.deny}</button>
      </div>
    </form>
  );
}

export function BookingPassport({ bookingId, companionName, locale, epoch, canConnect }: {
  bookingId: string; companionName: string; locale: Locale; epoch: number; canConnect: boolean;
}) {
  const labels = passportCopy(locale);
  const [status, setStatus] = useState<PassportStatus | null>(null);
  const [details, setDetails] = useState<PassportDetails | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"failed" | "reauth" | null>(null);
  const [formKey, setFormKey] = useState(0);
  const display = useRef<HTMLDivElement>(null);
  const inView = useRef(false);
  const query = useRef<AbortController | null>(null);
  const sensitiveRead = useRef<AbortController | null>(null);
  const timer = useRef<number | null>(null);

  const mask = useCallback(() => {
    if (display.current) display.current.hidden = true;
    inView.current = false;
    sensitiveRead.current?.abort();
    if (timer.current !== null) window.clearTimeout(timer.current);
    setDetails(null);
  }, []);

  const reload = useCallback(async () => {
    if (!navigator.onLine || document.hidden || !canConnect) {
      mask();
      return;
    }
    query.current?.abort();
    const attempt = new AbortController();
    query.current = attempt;
    const timeout = window.setTimeout(() => attempt.abort("timeout"), 2_000);
    try {
      const next = await getPassportStatus(bookingId, attempt.signal);
      if (attempt.signal.aborted) return;
      if (next.state !== "granted" || !next.enabled) mask();
      setStatus(next);
    } catch (failure) {
      if (!attempt.signal.aborted || attempt.signal.reason === "timeout") {
        mask();
        setStatus(null);
      }
    } finally {
      window.clearTimeout(timeout);
    }
  }, [bookingId, canConnect, mask]);

  useEffect(() => {
    mask();
    void reload();
  }, [epoch, mask, reload]);

  useEffect(() => {
    const hide = () => {
      query.current?.abort();
      mask();
      setFormKey((value) => value + 1);
    };
    const visibility = () => {
      if (document.hidden) hide();
      else void reload();
    };
    const refetch = () => void reload();
    const poll = window.setInterval(() => {
      if (inView.current || !document.hidden) void reload();
    }, 2_500);
    window.addEventListener("offline", hide);
    window.addEventListener("online", refetch);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", refetch);
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.clearInterval(poll);
      query.current?.abort();
      sensitiveRead.current?.abort();
      if (timer.current !== null) window.clearTimeout(timer.current);
      window.removeEventListener("offline", hide);
      window.removeEventListener("online", refetch);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", refetch);
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [mask, reload]);

  if (!status?.enabled) return null;
  const currentStatus = status;
  const disabled = busy || !canConnect;

  async function change(action: () => Promise<PassportStatus>) {
    if (disabled) return;
    mask();
    query.current?.abort();
    setError(null);
    setBusy(true);
    try {
      setStatus(await action());
    } catch (failure) {
      setError(failure instanceof ApiError && failure.code === "passport_reauth_failed" ? "reauth" : "failed");
      await reload();
    } finally {
      setBusy(false);
    }
  }

  function requestAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const purpose = form.get("purpose");
    const fields = chosenFields(form, passportFields);
    if (fields.length > 0 && passportPurposes.includes(purpose as PassportPurpose)) {
      void change(() => openPassportRequest(bookingId, purpose as PassportPurpose, fields));
    }
  }

  async function reveal() {
    if (disabled || document.hidden || !document.hasFocus() || !navigator.onLine) return;
    mask();
    setError(null);
    setBusy(true);
    const attempt = new AbortController();
    sensitiveRead.current = attempt;
    const start = performance.now();
    const readLimit = window.setTimeout(() => attempt.abort("timeout"), 2_000);
    try {
      const retrieved = await openPassportView(bookingId, attempt.signal);
      if (attempt.signal.aborted || document.hidden || !document.hasFocus() || !navigator.onLine) return;
      const remaining = Math.min(retrieved.visible_for_seconds * 1_000 - (performance.now() - start),
        Date.parse(retrieved.expires_at) - Date.now());
      if (remaining > 0 && Number.isFinite(remaining)) {
        inView.current = true;
        setDetails(retrieved);
        timer.current = window.setTimeout(mask, remaining);
      }
    } catch {
      if (!attempt.signal.aborted || attempt.signal.reason === "timeout") {
        setError("failed");
        await reload();
      }
    } finally {
      window.clearTimeout(readLimit);
      setBusy(false);
    }
  }

  return (
    <section className="panel booking-panel passport-card" aria-labelledby="passport-title">
      <h2 id="passport-title">{labels.title}</h2>
      <p className="field-hint">{labels.local}</p>
      <p role="status">{labels[currentStatus.state]}</p>
      <p className="field-hint">{labels.boundary}</p>
      {currentStatus.purpose && <p>{labels.purpose} · {labels[currentStatus.purpose]}</p>}
      {currentStatus.expires_at && (
        <p className="field-hint">{labels.ttl} · {bookingDateTime(currentStatus.expires_at, locale)}</p>
      )}
      {currentStatus.can_request && (
        <form className="passport-form" onSubmit={requestAccess}>
          <label>{labels.purpose}<select name="purpose">
            {passportPurposes.map((item) => <option key={item} value={item}>{labels[item]}</option>)}
          </select></label>
          <FieldOptions fields={passportFields} legend={labels.fields} labels={labels} />
          <button type="submit" className="button primary" disabled={disabled}>{labels.send}</button>
        </form>
      )}
      {currentStatus.can_decide && currentStatus.request_id && (
        <>
          <p>{labels.companion} · {companionName}</p>
          <PatientDecision key={`${currentStatus.request_id}:${formKey}`} status={currentStatus} locale={locale}
            disabled={disabled} onAllow={(form, fields) => void change(() => decidePassportRequest(bookingId, {
              request_id: currentStatus.request_id!, decision: "grant", password: String(form.get("password") ?? ""),
              consent: true, consent_version: "local-fields-v1", locale: locale === "zh-CN" ? "zh" : "en", fields,
              name: fields.includes("name") ? String(form.get("name") ?? "") : undefined,
              last_four: fields.includes("last_four") ? String(form.get("last_four") ?? "") : undefined,
            }))} onDeny={() => void change(() => decidePassportRequest(bookingId, {
              request_id: currentStatus.request_id!, decision: "deny",
            }))} />
        </>
      )}
      {currentStatus.can_revoke && currentStatus.request_id && !currentStatus.can_decide && (
        <button type="button" className="button secondary" disabled={disabled}
          onClick={() => void change(() => revokePassportRequest(bookingId, currentStatus.request_id!))}>
          {labels.revoke}
        </button>
      )}
      {currentStatus.state === "granted" && !currentStatus.can_revoke && (
        <button type="button" className="button secondary" disabled={disabled}
          onClick={details ? mask : () => void reveal()}>{details ? labels.hide : labels.reveal}</button>
      )}
      {busy && <p role="status">{labels.loading}</p>}
      {error && <p className="notice" role="alert">{labels[error]}</p>}
      {details && currentStatus.state === "granted" && (
        <div ref={display} className="passport-view" onCopy={(event) => event.preventDefault()}
          onDragStart={(event) => event.preventDefault()} onContextMenu={(event) => event.preventDefault()}>
          <div aria-hidden="true" className="passport-watermark">{details.watermark}</div>
          <dl className="booking-facts">
            {passportFields.map((field) => details.fields[field] && (
              <div key={field}><dt>{labels[field]}</dt>
                <dd>{field === "document_type" ? labels.passport : details.fields[field]}</dd></div>
            ))}
          </dl>
          <p className="field-hint">{labels.short}</p>
        </div>
      )}
    </section>
  );
}
