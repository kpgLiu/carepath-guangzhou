import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "./api";
import { registerNeed } from "./assistanceApi";
import type { RequestDetails } from "./assistanceApi";
import { failureLabel } from "./assistanceCopy";
import { horizon, initialTimes, requestDetails } from "./assistanceDisplay";
import { newRequestKey } from "./bookingApi";
import { bookingCopy } from "./bookingCopy";
import { bookingInterval } from "./bookingDisplay";
import { getCatalog } from "./companionApi";
import type { Catalog } from "./companionApi";
import { companionCopy, helpLabels } from "./companionCopy";
import {
  campusLabel, helpTasks, inShanghaiField, localAddress, readFilters, readTasks, spokenLanguages,
} from "./companionDisplay";
import type { Locale } from "./copy";
import { Icon } from "./Icons";
import { useResource } from "./useResource";

type Props = {
  locale: Locale;
  onPosted: () => void;
  onExpired: () => void;
};

export function RequestSummary({ locale, details, site }: {
  locale: Locale; details: RequestDetails; site: string;
}) {
  return (
    <div className="assist-summary">
      <strong>{site}</strong>
      <span><Icon name="bookings" size={17}/>{bookingInterval(details.starts_at, details.ends_at, locale)}</span>
      <span><Icon name="language" size={17}/>{spokenLanguages[details.language]}</span>
      <ul className="tags">{details.support.map((item) => <li key={item}>{helpLabels[locale][item]}</li>)}</ul>
    </div>
  );
}

function RegistrationForm({ locale, onPosted, onExpired, catalog }: Props & { catalog: Catalog }) {
  const en = locale === "en";
  const copy = bookingCopy(locale);
  const [filters] = useState(() => readFilters(new URLSearchParams(window.location.search)));
  const [times, setTimes] = useState(() => initialTimes(filters));
  const [language, setLanguage] = useState(filters.language || "en");
  const [tasks, setTasks] = useState(() => readTasks(window.location.hash));
  const [campusId, setCampusId] = useState(filters.campusId);
  const [review, setReview] = useState<{ details: RequestDetails; key: string }>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const campus = catalog.campuses.find((item) => item.id === campusId);
  const siteName = campus ? campusLabel(campus, catalog.hospitals, locale) : "";
  const today = inShanghaiField(new Date().toISOString()).slice(0, 16);
  const latest = inShanghaiField(new Date(Date.now() + horizon).toISOString()).slice(0, 16);

  useEffect(() => {
    if (review) heading.current?.focus();
  }, [review]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const details = requestDetails({ campus: campus?.id ?? "", ...times, language, tasks });
    if (typeof details === "string") {
      setReview(undefined);
      setFailure(details);
      return;
    }
    setFailure(undefined);
    if (!review) {
      setReview({ details, key: newRequestKey() });
      return;
    }
    if (!new FormData(event.currentTarget).has("consent")) return;
    // Retrying after a lost response must use exactly the reviewed payload and key.
    setPending(true);
    try {
      await registerNeed({ ...review.details, request_key: review.key, consent: true });
      onPosted();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return onExpired();
      setPending(false);
      setFailure(error instanceof ApiError ? error.code ?? "unknown" : "unknown");
    }
  }

  return (
    <form className="assist-form" onSubmit={submit}>
      <h2 ref={heading} tabIndex={-1}>{review ? (en ? "Review your request" : "核对登记内容") : (en ? "Post a free request" : "登记公益陪诊需求")}</h2>
      <p className="small-copy">{copy.timezone} · {copy.free}</p>
      {!review ? (
        <>
          <div className="field">
            <label htmlFor="assist-site">{en ? "Which campus will you visit?" : "请选您已确定的就诊院区"}</label>
            <select id="assist-site" required value={campus?.id ?? ""} onChange={(e) => setCampusId(e.currentTarget.value)}>
              <option value="">{copy.chooseCampus}</option>
              {catalog.campuses.map((item) => <option key={item.id} value={item.id}>
                {campusLabel(item, catalog.hospitals, locale)}
              </option>)}
            </select>
            {campus && <p className="small-copy">{[siteName, localAddress(campus, locale)].filter(Boolean).join(" · ")}</p>}
          </div>
          <div className="field">
            <label htmlFor="assist-language">{companionCopy(locale).filterLanguage}</label>
            <select id="assist-language" value={language} onChange={(e) => setLanguage(e.currentTarget.value)}>
              {Object.entries(spokenLanguages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <div className="profile-fields">
            <div className="field">
              <label htmlFor="assist-start">{copy.starts}</label>
              <input type="datetime-local" id="assist-start" min={today} max={latest} required value={times.start}
                onChange={(e) => setTimes({ ...times, start: e.currentTarget.value })} />
            </div>
            <div className="field">
              <label htmlFor="assist-end">{copy.ends}</label>
              <input type="datetime-local" id="assist-end" min={times.start || today} required value={times.end}
                onChange={(e) => setTimes({ ...times, end: e.currentTarget.value })} />
            </div>
          </div>
          <p className="small-copy">{en ? "Within 90 days, up to 8 hours. Check both times before posting." : "可登记未来 90 天内的时段，最长 8 小时，请核对起止时间。"}</p>
          <fieldset className="help-choices">
            <legend>{copy.support}</legend>
            <div>{helpTasks.map((item) => <label className="check" key={item}>
              <input type="checkbox" checked={tasks.includes(item)} onChange={() =>
                setTasks(tasks.includes(item) ? tasks.filter((other) => other !== item) : [...tasks, item])} />
              {helpLabels[locale][item]}
            </label>)}</div>
          </fieldset>
          <button className="button primary" type="submit">{en ? "Review request" : "下一步，核对登记"}</button>
        </>
      ) : (
        <>
          <RequestSummary details={review.details} site={siteName} locale={locale} />
          <p>{en
            ? "You can withdraw until a volunteer accepts. If nobody accepts by the start time, this request expires. Keep your plans for seeing a doctor."
            : "接单前可随时撤回。到开始时间无人接单，登记自动失效。请按原计划就医。"}</p>
          <p className="small-copy">{en
            ? "We won’t send your visit card, symptoms, chat messages or contact details with this request."
            : "登记不会附带就诊卡、症状、聊天内容或联系方式。"}</p>
          <label className="check">
            <input type="checkbox" name="consent" required disabled={pending} />
            {en ? "I agree to share these details with matching, approved volunteers. The first to accept confirms my free booking."
              : "我同意向符合条件且通过审核的志愿者展示以上内容。首位志愿者接单后，免费陪诊预约立即生效。"}
          </label>
          <div className="page-actions">
            <button className="button secondary" type="button" disabled={pending}
              onClick={() => { setReview(undefined); setFailure(undefined); }}>{en ? "Edit" : "返回修改"}</button>
            <button className="button primary" type="submit" disabled={pending}>
              {pending ? copy.sendingRequest : en ? "Post request" : "确认登记"}
            </button>
          </div>
        </>
      )}
      {failure && <p role="alert" className="notice">{failureLabel(failure, locale)}</p>}
    </form>
  );
}

export function AssistanceForm(props: Props) {
  const { resource, retry } = useResource(getCatalog);
  const copy = companionCopy(props.locale);
  if (resource.state === "loading") return <p role="status">{copy.loading}</p>;
  if (resource.state === "failed") return (
    <div className="load-error">
      <p role="alert">{copy.failedToLoad}</p>
      <button className="button secondary" type="button" onClick={retry}>{copy.retry}</button>
    </div>
  );
  const { hospitals, campuses } = resource.data;
  const available = campuses.filter((site) => site.active && site.booking_enabled && hospitals.some((item) => item.id === site.hospital_id));
  if (!available.length) return <p role="status">{props.locale === "en"
    ? "No campuses are open for requests yet. You can still use the bilingual tools below."
    : "目前没有可登记的院区，您仍可使用下方的双语沟通工具。"}</p>;
  return <RegistrationForm {...props} catalog={{ hospitals, campuses: available }} />;
}
