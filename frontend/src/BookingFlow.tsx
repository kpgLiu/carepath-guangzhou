import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { ApiError } from "./api";
import { newRequestKey } from "./bookingApi";
import type { BookingView } from "./bookingApi";
import { bookingDateTime } from "./bookingDisplay";
import type { Locale } from "./copy";
import { flowStatuses, getBookingFlow, saveBookingFlow } from "./flowApi";
import type { BookingFlowView, FlowStatus, FlowStep } from "./flowApi";
import { flowCopy } from "./flowCopy";
import "./flow.css";

type Copy = ReturnType<typeof flowCopy>;
type Notice = "invalidStep" | "maxSteps" | "conflict" | "writeDenied" | "saveFailed" | "saved";
type Draft = { revision: number; steps: FlowStep[] };
const maxFlowSteps = 40;

function asDraft(view: BookingFlowView): Draft {
  return { revision: view.revision, steps: view.steps };
}

function formatSteps(steps: FlowStep[]): FlowStep[] | null {
  const clean = steps.map((step) => ({
    ...step,
    title_zh: step.title_zh.trim(),
    title_en: step.title_en.trim(),
    note_zh: step.note_zh.trim(),
    note_en: step.note_en.trim(),
  }));
  if (clean.some((step) => [step.title_en, step.title_zh].some((title) =>
    !title || Array.from(title).length > 160)
    || [step.note_en, step.note_zh].some((note) => Array.from(note).length > 500))) {
    return null;
  }
  return clean;
}

function FlowSteps({ steps, locale }: { steps: FlowStep[]; locale: Locale }) {
  const copy = flowCopy(locale);
  if (steps.length === 0) return <p>{copy.empty}</p>;

  return (
    <ol className="flow-steps">
      {steps.map((step) => {
        const name = locale === "zh-CN" ? step.title_zh : step.title_en;
        const note = locale === "zh-CN" ? step.note_zh || step.note_en : step.note_en || step.note_zh;
        return (
          <li className="flow-step" key={step.id}>
            <div className="booking-heading">
              <strong>{name}</strong>
              <span className="booking-badge flow-status" data-flow-status={step.status}>{copy.statuses[step.status]}</span>
            </div>
            {locale === "en" && step.title_zh !== name && <p className="field-hint" lang="zh-CN">{step.title_zh}</p>}
            {note && <p className="preserve-lines">{note}</p>}
          </li>
        );
      })}
    </ol>
  );
}

function FlowEditor({ steps, copy, pending, blocked, onChange, onSave, onDiscard }: {
  steps: FlowStep[];
  copy: Copy;
  pending: boolean;
  blocked: boolean;
  onChange: (steps: FlowStep[]) => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  onDiscard: () => void;
}) {
  function update<Key extends keyof FlowStep>(id: string, key: Key, value: FlowStep[Key]) {
    onChange(steps.map((step) => step.id === id ? { ...step, [key]: value } : step));
  }

  function move(index: number, direction: -1 | 1) {
    const next = [...steps];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  function add() {
    onChange([...steps, {
      id: newRequestKey(), title_zh: "", title_en: "", note_zh: "", note_en: "", status: "pending",
    }]);
  }

  return (
    <form className="flow-editor" onSubmit={onSave}>
      <p className="field-hint">{copy.note}</p>
      <fieldset className="profile-content" disabled={pending || blocked}>
        {steps.map((step, index) => (
          <fieldset className="field-section flow-step-editor" key={step.id}>
            <legend>{copy.step} {index + 1}</legend>
            <div className="flow-fields">
              <div className="field">
                <label htmlFor={`title-zh-${step.id}`}>{copy.titleZh}</label>
                <input id={`title-zh-${step.id}`} lang="zh-CN" value={step.title_zh} required
                  onChange={(event) => update(step.id, "title_zh", event.currentTarget.value)} />
              </div>
              <div className="field">
                <label htmlFor={`title-en-${step.id}`}>{copy.titleEn}</label>
                <input id={`title-en-${step.id}`} lang="en" value={step.title_en} required
                  onChange={(event) => update(step.id, "title_en", event.currentTarget.value)} />
              </div>
              <div className="field">
                <label htmlFor={`note-zh-${step.id}`}>{copy.noteZh}</label>
                <textarea id={`note-zh-${step.id}`} lang="zh-CN" rows={2} value={step.note_zh}
                  onChange={(event) => update(step.id, "note_zh", event.currentTarget.value)} />
              </div>
              <div className="field">
                <label htmlFor={`note-en-${step.id}`}>{copy.noteEn}</label>
                <textarea id={`note-en-${step.id}`} lang="en" rows={2} value={step.note_en}
                  onChange={(event) => update(step.id, "note_en", event.currentTarget.value)} />
              </div>
              <div className="field">
                <label htmlFor={`status-${step.id}`}>{copy.status}</label>
                <select id={`status-${step.id}`} value={step.status}
                  onChange={(event) => update(step.id, "status", event.currentTarget.value as FlowStatus)}>
                  {flowStatuses.map((status) => <option value={status} key={status}>{copy.statuses[status]}</option>)}
                </select>
              </div>
              <div className="page-actions flow-reorder">
                <button className="button secondary" type="button" disabled={index === 0}
                  aria-label={`${copy.up} · ${copy.step} ${index + 1}`} onClick={() => move(index, -1)}>{copy.up}</button>
                <button className="button secondary" type="button" disabled={index + 1 === steps.length}
                  aria-label={`${copy.down} · ${copy.step} ${index + 1}`} onClick={() => move(index, 1)}>{copy.down}</button>
                <button className="button secondary" type="button"
                  aria-label={`${copy.remove} ${index + 1}`}
                  onClick={() => onChange(steps.filter((item) => item.id !== step.id))}>{copy.remove}</button>
              </div>
            </div>
          </fieldset>
        ))}
        {steps.length < maxFlowSteps ? (
          <div className="page-actions">
            <button className="button secondary" type="button" onClick={add}>{copy.add}</button>
          </div>
        ) : <p className="field-hint">{copy.maxSteps}</p>}
        <div className="page-actions">
          <button className="button primary" type="submit">{pending ? copy.saving : copy.save}</button>
        </div>
      </fieldset>
      <div className="page-actions">
        <button className="button secondary" type="button" disabled={pending} onClick={onDiscard}>{copy.discard}</button>
      </div>
    </form>
  );
}

export function BookingFlow({ booking, locale, epoch, ready }: {
  booking: BookingView; locale: Locale; epoch: number; ready: boolean;
}) {
  const copy = flowCopy(locale);
  const [snapshot, setSnapshot] = useState<BookingFlowView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loadFailure, setLoadFailure] = useState<"unavailable" | "loadFailed" | null>(null);
  const request = useRef<AbortController | null>(null);
  const history = booking.status === "completed";
  const assigned = booking.role === "companion" && booking.status === "in_progress"
    && booking.your_check_in && booking.other_check_in;
  const canEdit = Boolean(ready && assigned && snapshot?.can_edit && !loadFailure);
  const conflict = Boolean(draft && snapshot && draft.revision !== snapshot.revision);
  const { id, status, role, your_check_in, other_check_in } = booking;

  useEffect(() => {
    if (!ready) {
      setSnapshot(null);
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    void getBookingFlow(id, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      setSnapshot((previous) => !previous || next.revision >= previous.revision ? next : previous);
      if (!next.can_edit) setDraft(null);
      setLoadFailure(null);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      const denied = error instanceof ApiError && [401, 403, 404].includes(error.status);
      setLoadFailure(denied ? "unavailable" : "loadFailed");
      if (denied) {
        setSnapshot(null);
        setDraft(null);
      }
    });
    return () => controller.abort();
  }, [ready, id, status, role, epoch, attempt, your_check_in, other_check_in]);

  useEffect(() => {
    if (history || !assigned) setDraft(null);
  }, [history, assigned]);

  function reload() {
    setAttempt((value) => value + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !draft || !canEdit || conflict || notice === "conflict") return;

    if (draft.steps.length > maxFlowSteps) {
      setNotice("maxSteps");
      return;
    }
    const steps = formatSteps(draft.steps);
    if (!steps) {
      setNotice("invalidStep");
      return;
    }

    setPending(true);
    setNotice(null);
    try {
      const updated = await saveBookingFlow(id, draft.revision, steps);
      request.current?.abort();
      setSnapshot((current) => !current || updated.revision >= current.revision ? updated : current);
      setDraft(null);
      setNotice("saved");
      reload();
    } catch (error) {
      if (error instanceof ApiError && error.code === "revision_conflict") {
        setNotice("conflict");
        reload();
      } else if (error instanceof ApiError && ([401, 403, 404].includes(error.status) || error.code === "flow_not_editable")) {
        setSnapshot(null);
        setDraft(null);
        setNotice("writeDenied");
        reload();
      } else {
        setNotice("saveFailed");
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel booking-panel flow-panel" aria-labelledby="workflow-title">
      <div className="booking-heading">
        <h2 id="workflow-title">{copy.title}</h2>
        {history && <span className="booking-badge">{copy.history}</span>}
      </div>
      {!ready ? (
        <p role="status">{copy.waiting}</p>
      ) : (
        <>
          {!snapshot && !loadFailure && <p role="status">{copy.loading}</p>}
          {loadFailure && (
            <div className="load-error">
              <p role="alert">{copy[loadFailure]}</p>
              {loadFailure === "loadFailed" &&
                <button className="button secondary" type="button" onClick={reload}>{copy.retry}</button>}
            </div>
          )}
          {snapshot && (
            <>
              <div className="booking-heading field-hint">
                <p>{copy.lastUpdated} · <time dateTime={snapshot.updated_at}>
                  {bookingDateTime(snapshot.updated_at, locale)}</time></p>
                {snapshot.source && <p>{copy.sources[snapshot.source.scope]}</p>}
              </div>
              {!draft || !assigned || !snapshot.can_edit ? (
                <>
                  {!history && !canEdit && <p className="field-hint">{copy.liveRead}</p>}
                  <FlowSteps steps={snapshot.steps} locale={locale} />
                  {canEdit && (
                    <div className="page-actions">
                      <button className="button secondary" type="button" onClick={() => {
                        setDraft(asDraft(snapshot));
                        setNotice(null);
                      }}>{copy.edit}</button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {(conflict || notice === "conflict") && (
                    <div className="load-error">
                      <p role="alert">{copy.conflict}</p>
                      <button className="button secondary" type="button" disabled={!conflict || !canEdit}
                        onClick={() => { setDraft(asDraft(snapshot)); setNotice(null); }}>{copy.useLatest}</button>
                      <FlowSteps steps={snapshot.steps} locale={locale} />
                    </div>
                  )}
                  <FlowEditor steps={draft.steps} copy={copy} pending={pending} blocked={
                    !canEdit || conflict || notice === "conflict"
                  } onChange={(steps) => {
                    setDraft({ revision: draft.revision, steps });
                    setNotice(null);
                  }} onSave={save} onDiscard={() => { setDraft(null); setNotice(null); }} />
                </>
              )}
            </>
          )}
          {notice && notice !== "conflict" && <p className={notice === "saved" ? "success-notice" : "notice"}
            role={notice === "saved" ? "status" : "alert"}>{copy[notice]}</p>}
        </>
      )}
    </section>
  );
}
