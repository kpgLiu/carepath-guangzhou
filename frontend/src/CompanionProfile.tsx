import { useState } from "react";
import type { FormEvent } from "react";

import { ApiError } from "./api";
import {
  getCatalog, getCompanionProfile, pauseVolunteering, saveCompanionProfile, submitCompanionProfile,
} from "./companionApi";
import type { Catalog, CompanionContent, CompanionProfile, ServiceCase, ServiceType } from "./companionApi";
import { companionCopy, helpLabels } from "./companionCopy";
import type { CompanionCopy } from "./companionCopy";
import { helpTasks, inShanghaiField, localName, shanghaiToIso, spokenLanguages } from "./companionDisplay";
import type { Locale } from "./copy";
import { useResource } from "./useResource";
import { bilingual, languageName, standardLanguages, volunteerLanguages } from "./volunteerApplication";
import "./volunteerApplication.css";

type TimeDraft = { start: string; end: string };

type Draft = {
  service: ServiceType;
  campuses: string[];
  name: string;
  bio: string;
  skills: string;
  languages: string;
  cases: ServiceCase[];
  ai: boolean;
  rate: string;
  times: TimeDraft[];
};

type ValidationError =
  | "nameRequired"
  | "nameTooLong"
  | "bioTooLong"
  | "skillLimit"
  | "languageLimit"
  | "caseLimit"
  | "campusLimit"
  | "caseCount"
  | "timeCount"
  | "activeCampusRequired"
  | "inactiveCampusSelected"
  | "skillRequired"
  | "volunteerLanguages"
  | "volunteerCampus"
  | "futureTimeRequired"
  | "timeInvalid"
  | "timeOverlap"
  | "caseInvalid"
  | "rateInvalid"
  | "positiveRate";

type Notice = { key: keyof CompanionCopy; error?: boolean };

function asDraft(profile: CompanionProfile | null): Draft {
  return {
    service: profile?.service_type ?? "volunteer",
    campuses: profile?.campus_ids ?? [],
    name: profile?.display_name ?? "",
    bio: profile?.bio ?? "",
    skills: profile?.skills.join("\n") ?? "",
    languages: profile?.languages.join("\n") ?? "",
    cases: profile?.cases ?? [],
    ai: profile?.ai_translation ?? false,
    rate: profile?.hourly_rate_cents ? (profile.hourly_rate_cents / 100).toFixed(2) : "",
    times: profile?.availability.map(({ start_at, end_at }) => ({
      start: inShanghaiField(start_at), end: inShanghaiField(end_at),
    })) ?? [],
  };
}

function asLines(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map((item) => item.trim()).filter(Boolean))];
}

function longerThan(text: string, limit: number): boolean {
  return Array.from(text).length > limit;
}

function hourlyCents(value: string): number | null {
  if (!value.trim()) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= 100_000_000 ? cents : null;
}

function prepare(draft: Draft, catalog: Catalog, submit: boolean): CompanionContent | ValidationError {
  const name = draft.name.trim();
  const bio = draft.bio.trim();
  if (!name) return "nameRequired";
  if (longerThan(name, 80)) return "nameTooLong";
  if (longerThan(bio, 1200)) return "bioTooLong";
  const rate = draft.service === "paid" ? hourlyCents(draft.rate) : 0;
  if (rate === null) return "rateInvalid";
  if (submit && draft.service === "paid" && rate === 0) return "positiveRate";
  const skills = asLines(draft.skills);
  const languages = asLines(draft.languages);
  if (skills.length > 20 || skills.some((skill) => longerThan(skill, 60))) return "skillLimit";
  if (languages.length > 10 || languages.some((language) => longerThan(language, 60))) return "languageLimit";
  if (draft.campuses.length > 30) return "campusLimit";
  const activeIds = new Set(catalog.campuses.filter((campus) => campus.active).map((campus) => campus.id));
  if (submit && draft.campuses.length === 0) return "activeCampusRequired";
  if (submit && draft.campuses.some((id) => !activeIds.has(id))) return "inactiveCampusSelected";
  if (submit && draft.service === "volunteer") {
    if (!catalog.campuses.some((site) => site.booking_enabled && draft.campuses.includes(site.id))) return "volunteerCampus";
    if (!bilingual(languages)) return "volunteerLanguages";
  }
  if (submit && skills.length === 0) return "skillRequired";
  const cases = draft.cases.map(({ title, description }) => ({ title: title.trim(), description: description.trim() }));
  if (cases.length > 8) return "caseCount";
  if (cases.some(({ title, description }) => !title || !description)) return "caseInvalid";
  if (cases.some(({ title, description }) => longerThan(title, 100) || longerThan(description, 600))) return "caseLimit";
  const times: CompanionContent["availability"] = [];
  if (draft.times.length > 100) return "timeCount";
  for (const row of draft.times) {
    const start = shanghaiToIso(row.start);
    const end = shanghaiToIso(row.end);
    if (!start || !end || end <= start) return "timeInvalid";
    times.push({ start_at: start, end_at: end });
  }
  times.sort((a, b) => a.start_at.localeCompare(b.start_at));
  if (times.some((slot, index) => index > 0 && slot.start_at < times[index - 1].end_at)) return "timeOverlap";
  if (submit && !times.some((slot) => Date.parse(slot.end_at) > Date.now())) return "futureTimeRequired";

  return {
    service_type: draft.service,
    campus_ids: draft.campuses,
    display_name: name,
    bio,
    skills,
    languages,
    cases,
    ai_translation: draft.ai,
    hourly_rate_cents: rate,
    availability: times,
  };
}

function CampusChoices({
  catalog, locale, selected, onChange, volunteer,
}: { catalog: Catalog; locale: Locale; selected: string[]; onChange: (ids: string[]) => void; volunteer: boolean }) {
  const copy = companionCopy(locale);
  const available = catalog.campuses.filter((campus) => campus.active && (!volunteer || campus.booking_enabled));
  const unavailable = selected.filter((id) => !available.some((campus) => campus.id === id));

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter((selectedId) => selectedId !== id) : [...selected, id]);
  }

  return (
    <fieldset className="field-section">
      <legend>{copy.coveredCampuses}</legend>
      {available.length === 0 && <p>{copy.noActiveCampuses}</p>}
      <div className="campus-choices">
        {catalog.hospitals.map((hospital) => {
          const campuses = available.filter((campus) => campus.hospital_id === hospital.id);
          return campuses.length > 0 && (
            <div className="campus-group" key={hospital.id}>
              <p className="campus-heading">{localName(hospital, locale)}</p>
              {campuses.map((campus) => (
                <label className="check" key={campus.id}>
                  <input type="checkbox" checked={selected.includes(campus.id)}
                    disabled={selected.length >= 30 && !selected.includes(campus.id)}
                    onChange={() => toggle(campus.id)} />
                  <span>{localName(campus, locale)}</span>
                </label>
              ))}
            </div>
          );
        })}
      </div>
      {selected.length >= 30 && <p className="field-hint">{copy.campusLimit}</p>}
      {unavailable.map((id) => {
        const campus = catalog.campuses.find((item) => item.id === id);
        return (
          <div className="removed-campus" key={id}>
            <span>{campus ? localName(campus, locale) : copy.unavailableCampus}</span>
            <button className="button secondary" type="button" onClick={() => toggle(id)}>{copy.remove}</button>
          </div>
        );
      })}
    </fieldset>
  );
}

function VolunteerOptions({
  label, hint, options, value, onChange,
}: {
  label: string; hint?: string; options: [string, string][]; value: string[]; onChange: (value: string) => void;
}) {
  const extras = value.filter((entry) => !options.some(([key]) => entry === key));
  return (
    <fieldset className="field-section">
      <legend>{label}</legend>
      {hint && <p className="field-hint">{hint}</p>}
      <div className="volunteer-options">
        {[...options, ...extras.map((entry) => [entry, entry])].map(([key, text]) => (
          <label key={key} className="check">
            <input type="checkbox" checked={value.includes(key)} onChange={(event) => {
              onChange((event.currentTarget.checked ? [...value, key] : value.filter((item) => item !== key)).join("\n"));
            }} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ProfileForm({
  initial, catalog, locale, reload,
}: { initial: CompanionProfile | null; catalog: Catalog; locale: Locale; reload: () => void }) {
  const copy = companionCopy(locale);
  const [profile, setProfile] = useState(initial);
  const [draft, setDraft] = useState(() => asDraft(initial));
  const [pending, setPending] = useState<"save" | "submit" | "pause" | null>(null);
  const [pledged, setPledged] = useState(false);
  const [confirmPause, setConfirmPause] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const status = profile?.status ?? "draft";
  const editable = status !== "pending";
  const volunteer = draft.service === "volunteer";

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    if (notice && notice.key !== "revisionConflict" && notice.key !== "signInAgain") setNotice(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !editable || notice?.key === "revisionConflict" || notice?.key === "signInAgain") return;
    const forReview = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "review";
    const content = prepare(draft, catalog, forReview);
    if (typeof content === "string") {
      setNotice({ key: content, error: true });
      return;
    }
    if (forReview && volunteer && !pledged) {
      setNotice({ key: "pledgeRequired", error: true });
      return;
    }

    setPending(forReview ? "submit" : "save");
    setNotice(null);
    let saved = false;
    try {
      const updated = await saveCompanionProfile(content, profile?.revision);
      saved = true;
      setProfile(updated);
      setDraft(asDraft(updated));
      if (forReview) {
        const submitted = await submitCompanionProfile(updated.revision, volunteer && pledged);
        setProfile(submitted);
        setDraft(asDraft(submitted));
        setPledged(false);
        setNotice({ key: submitted.status === "pending" ? "submitted" : "unchanged" });
      } else {
        setNotice({ key: updated.status === "published" ? "unchanged" : "saved" });
      }
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      const stale = apiError?.code === "revision_conflict" || apiError?.code === "profile_under_review" ||
        apiError?.code === "profile_exists";
      const key = apiError?.status === 401 ? "signInAgain" : stale ? "revisionConflict"
        : apiError?.code === "volunteer_tasks" ? "volunteerTasks" : saved ? "submitFailed" : "saveFailed";
      setNotice({ key, error: true });
    } finally {
      setPending(null);
    }
  }

  async function pause() {
    if (!profile || pending) return;
    setPending("pause");
    try {
      setProfile(await pauseVolunteering(profile.revision));
      setConfirmPause(false);
      setPledged(false);
      setNotice({ key: "pauseDone" });
    } catch (error) {
      const expired = error instanceof ApiError && error.status === 401;
      const stale = error instanceof ApiError && error.status === 409;
      setNotice({ key: expired ? "signInAgain" : stale ? "revisionConflict" : "pauseFailed", error: true });
    } finally {
      setPending(null);
    }
  }

  function updateCase(index: number, field: keyof ServiceCase, value: string) {
    update("cases", draft.cases.map((item, position) => position === index ? { ...item, [field]: value } : item));
  }

  function updateTime(index: number, field: keyof TimeDraft, value: string) {
    update("times", draft.times.map((item, position) => position === index ? { ...item, [field]: value } : item));
  }

  return (
    <div className="page-stack">
      <div className="panel profile-status">
        <strong className="service-kind">{copy[status]}</strong>
        {profile?.is_public && status !== "published" && <p>{copy.newDraftNote}</p>}
        {status === "pending" && <p>{copy.pendingNote}</p>}
        {status === "paused" && <p>{copy.pausedNote} <a href="/bookings">{copy.bookings}</a></p>}
        {volunteer && status === "published" && !profile?.is_public && <p>{copy.unlisted}</p>}
        {profile?.service_type === "volunteer" && profile.is_public && (
          <div className="page-actions">
            <a href="/assistance#matches" className="button primary">{copy.checkMatches}</a>
            <button type="button" className="button secondary" disabled={!!pending}
              aria-expanded={confirmPause} onClick={() => setConfirmPause(!confirmPause)}>{copy.pauseService}</button>
          </div>
        )}
        {confirmPause && (
          <div className="volunteer-pause">
            <p>{copy.pauseHint}</p>
            <div className="page-actions">
              <button className="button secondary" type="button" disabled={!!pending} onClick={() => setConfirmPause(false)}>
                {copy.keepActive}
              </button>
              <button className="button primary" type="button" disabled={!!pending} onClick={pause}>{copy.confirmPause}</button>
            </div>
          </div>
        )}
        {notice?.key === "pauseDone" && (
          <p role="status">{copy.pauseDone}</p>
        )}
        {profile?.review_reason && (
          <div><strong>{copy.reviewerNote}</strong><p className="preserve-lines">{profile.review_reason}</p></div>
        )}
      </div>
      <form className="panel profile-form" onSubmit={save}>
        <fieldset className="profile-content" disabled={!editable || pending !== null || confirmPause}>
          <div className="profile-fields">
            {profile?.service_type === "paid" && <div className="field">
              <label htmlFor="profile-type">{copy.serviceType}</label>
              <select id="profile-type" value={draft.service}
                onChange={(event) => update("service", event.currentTarget.value === "paid" ? "paid" : "volunteer")}>
                <option value="volunteer">{copy.volunteer}</option>
                <option value="paid">{copy.paid}</option>
              </select>
            </div>}
            {draft.service === "paid" && (
              <div className="field">
                <label htmlFor="profile-rate">{copy.rate}</label>
                <input id="profile-rate" inputMode="decimal" value={draft.rate}
                  onChange={(event) => update("rate", event.currentTarget.value)} />
              </div>
            )}
            <div className="field wide-field">
              <label htmlFor="profile-name">{copy.displayName}</label>
              <p className="field-hint">{copy.privacy}</p>
              <input id="profile-name" required value={draft.name}
                onChange={(event) => update("name", event.currentTarget.value)} />
            </div>
            <div className="field wide-field">
              <label htmlFor="profile-bio">{copy.bio}</label>
              <textarea id="profile-bio" rows={4} value={draft.bio}
                onChange={(event) => update("bio", event.currentTarget.value)} />
            </div>
          </div>
          <CampusChoices catalog={catalog} locale={locale} selected={draft.campuses} volunteer={volunteer}
            onChange={(ids) => update("campuses", ids)} />
          {volunteer ? (
            <>
              <VolunteerOptions label={copy.languages} hint={copy.volunteerLanguages}
                options={volunteerLanguages.map((code) => [languageName(code), spokenLanguages[code]])}
                value={standardLanguages(asLines(draft.languages))} onChange={(value) => update("languages", value)} />
              <VolunteerOptions label={copy.skills} hint={copy.volunteerTasks}
                options={helpTasks.map((task) => [`${helpLabels.en[task]} · ${helpLabels["zh-CN"][task]}`, helpLabels[locale][task]])}
                value={asLines(draft.skills)} onChange={(value) => update("skills", value)} />
            </>
          ) : <div className="profile-fields">
            <div className="field">
              <label htmlFor="profile-skills">{copy.skills}</label>
              <textarea id="profile-skills" rows={4} value={draft.skills} aria-describedby="profile-list-hint"
                onChange={(event) => update("skills", event.currentTarget.value)} />
            </div>
            <div className="field">
              <label htmlFor="profile-languages">{copy.languages}</label>
              <textarea id="profile-languages" rows={4} value={draft.languages} aria-describedby="profile-list-hint"
                onChange={(event) => update("languages", event.currentTarget.value)} />
            </div>
            <p className="field-hint wide-field" id="profile-list-hint">{copy.onePerLine}</p>
          </div>}
          <label className="check">
            <input type="checkbox" checked={draft.ai} onChange={(event) => update("ai", event.currentTarget.checked)} />
            <span>{copy.aiOffer}</span>
          </label>
          {(!volunteer || draft.cases.length > 0) && <fieldset className="field-section">
            <legend>{copy.cases}</legend>
            <p className="field-hint">{copy.publicCaseHint}</p>
            {draft.cases.map((item, index) => (
              <div className="form-row" key={index}>
                <div className="field">
                  <label htmlFor={`case-title-${index}`}>{copy.caseTitle}</label>
                  <input id={`case-title-${index}`} value={item.title}
                    onChange={(event) => updateCase(index, "title", event.currentTarget.value)} />
                </div>
                <div className="field">
                  <label htmlFor={`case-description-${index}`}>{copy.caseDescription}</label>
                  <textarea id={`case-description-${index}`} rows={2} value={item.description}
                    onChange={(event) => updateCase(index, "description", event.currentTarget.value)} />
                </div>
                {editable && <button className="button secondary" type="button"
                  onClick={() => update("cases", draft.cases.filter((_, position) => index !== position))}>{copy.remove}</button>}
              </div>
            ))}
            {editable && <button className="button secondary" type="button" disabled={draft.cases.length >= 8}
              onClick={() => update("cases", [...draft.cases, { title: "", description: "" }])}>{copy.addCase}</button>}
            {draft.cases.length >= 8 && <p className="field-hint">{copy.caseCount}</p>}
          </fieldset>}
          <fieldset className="field-section">
            <legend>{copy.availability}</legend>
            <p className="field-hint">{copy.timesLocal}</p>
            {draft.times.map((time, index) => (
              <div className="form-row" key={index}>
                <div className="field">
                  <label htmlFor={`time-start-${index}`}>{copy.starts}</label>
                  <input type="datetime-local" id={`time-start-${index}`} step="0.001" value={time.start}
                    onChange={(event) => updateTime(index, "start", event.currentTarget.value)} />
                </div>
                <div className="field">
                  <label htmlFor={`time-end-${index}`}>{copy.ends}</label>
                  <input type="datetime-local" id={`time-end-${index}`} step="0.001" value={time.end}
                    onChange={(event) => updateTime(index, "end", event.currentTarget.value)} />
                </div>
                {editable && <button className="button secondary" type="button"
                  onClick={() => update("times", draft.times.filter((_, position) => index !== position))}>{copy.remove}</button>}
              </div>
            ))}
            {editable && <button className="button secondary" type="button" disabled={draft.times.length >= 100}
              onClick={() => update("times", [...draft.times, { start: "", end: "" }])}>{copy.addTime}</button>}
            {draft.times.length >= 100 && <p className="field-hint">{copy.timeCount}</p>}
          </fieldset>
          {editable && volunteer && (
            <label className="check volunteer-pledge">
              <input type="checkbox" checked={pledged} onChange={(event) => setPledged(event.currentTarget.checked)} />
              <span>{copy.pledge}</span>
            </label>
          )}
          {editable && (
            <div className="page-actions">
              <button className="button secondary" type="submit" value="save"
                disabled={notice?.key === "revisionConflict" || notice?.key === "signInAgain"}>
                {pending === "save" ? copy.saving : copy.save}
              </button>
              <button className="button primary" type="submit" value="review"
                disabled={notice?.key === "revisionConflict" || notice?.key === "signInAgain"}>
                {pending === "submit" ? copy.submitting : copy.submit}
              </button>
            </div>
          )}
        </fieldset>
        {notice && notice.key !== "pauseDone" && <p className={notice.error ? "notice" : "success-notice"}
          role={notice.error ? "alert" : "status"}>{copy[notice.key]}</p>}
        {notice?.key === "revisionConflict" && (
          <button className="button secondary" type="button" onClick={reload}>{copy.reloadProfile}</button>
        )}
        {notice?.key === "signInAgain" && <a className="button secondary" href="/account?volunteer=1">{copy.signin}</a>}
      </form>
    </div>
  );
}

export function CompanionApplication({ locale }: { locale: Locale }) {
  const copy = companionCopy(locale);
  const profile = useResource(getCompanionProfile);
  const catalog = useResource(getCatalog);
  const error = profile.resource.state === "failed" ? profile.resource.error : null;
  const isSignedOut = error instanceof ApiError && error.status === 401;
  const hasError = profile.resource.state === "failed" || catalog.resource.state === "failed";
  const paid = profile.resource.state === "ready" && profile.resource.data?.service_type === "paid";

  return (
    <div className="page-stack application-page">
      <a href="/account" className="back-link">{copy.account}</a>
      <h1>{paid ? copy.application : copy.join}</h1>
      {!paid && (
        <section className="volunteer-intro">
          <strong>{copy.invitation}</strong>
          <p>{copy.requirements}</p>
          <p>{copy.reviewProcess}</p>
        </section>
      )}
      {isSignedOut ? (
        <section className="panel application-signin">
          <p>{copy.signInToApply}</p>
          <a className="button primary" href="/account?volunteer=1">{copy.signin}</a>
        </section>
      ) : hasError ? (
        <div className="load-error">
          <p role="alert">{copy.failedToLoad}</p>
          <button className="button secondary" type="button" onClick={() => {
            if (profile.resource.state === "failed") profile.retry();
            if (catalog.resource.state === "failed") catalog.retry();
          }}>{copy.retry}</button>
        </div>
      ) : profile.resource.state === "ready" && catalog.resource.state === "ready" ? (
        <ProfileForm initial={profile.resource.data} catalog={catalog.resource.data} locale={locale} reload={profile.retry} />
      ) : <p role="status">{copy.loading}</p>}
    </div>
  );
}
