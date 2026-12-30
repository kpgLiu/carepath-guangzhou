import { createContext, useCallback, useContext, useRef, useState } from "react";

import { ApiError } from "./api";
import { registrationLink } from "./assistanceDisplay";
import { BookFromProfile } from "./BookFromProfile";
import { getCatalog, getCompanion, getCompanions } from "./companionApi";
import type { Catalog, Companion, DirectoryFilters as Filters } from "./companionApi";
import { companionCopy, helpLabels } from "./companionCopy";
import type { CompanionCopy } from "./companionCopy";
import {
  campusLabel, directorySearch, emptyDirectoryFilters, formatSlot, helpTasks, inShanghaiField, localAddress, localName,
  readFilters, readTasks, spokenLanguages, staffRequest, volunteerFilters, yuan,
} from "./companionDisplay";
import type { HelpTask } from "./companionDisplay";
import type { Locale } from "./copy";
import type { Pair } from "./visitCardData";
import { Icon } from "./Icons";
import { useResource } from "./useResource";
import "./assistance.css";
import "./companionSearch.css";

const pageSize = 12;
type StartChat = (phrase: Pair) => void;
const StaffChat = createContext<StartChat | undefined>(undefined);

function currentFilters() {
  return readFilters(new URLSearchParams(window.location.search));
}

function RegisterHelp({ filters, tasks, locale }: { filters: Filters; tasks?: HelpTask[]; locale: Locale }) {
  const en = locale === "en";
  return (
    <div className="assistance-invite">
      <a className="button primary" href={registrationLink(filters, tasks)}>
        <Icon name="plus" size={18}/>{en ? "Post a free request" : "登记公益陪诊需求"}
      </a>
      <p className="small-copy">{en
        ? "Already chose a campus? Sign in to ask other volunteers. A response isn’t guaranteed."
        : "已确定院区？登录后可向其他志愿者求助，无法保证有人响应。"}</p>
    </div>
  );
}

function VisitResources({ copy, tasks }: { copy: CompanionCopy; tasks?: HelpTask[] }) {
  const startChat = useContext(StaffChat);
  const phrase = staffRequest(tasks);
  return (
    <aside className="visit-resources">
      <p className="small-copy">{tasks ? copy.nothingSent : copy.selfHelp}</p>
      <div className="staff-request">
        <span><Icon name="phrases" size={18}/>{copy.askStaff}</span>
        <strong lang="zh-CN">{phrase[1]}</strong>
        <p lang="en">{phrase[0]}</p>
      </div>
      <div className="self-help-actions">
        {startChat
          ? <button type="button" onClick={() => startChat(phrase)}><Icon name="mic"/>{copy.chat}</button>
          : <a href="/conversation"><Icon name="mic"/>{copy.chat}</a>}
        <a href="/card"><Icon name="card"/>{copy.visitCard}</a>
        <a href="/guide"><Icon name="guide"/>{copy.guide}</a>
        <a href="/departments"><Icon name="department"/>{copy.checkDepartment}</a>
        <a href="/phrases"><Icon name="phrases"/>{copy.phrases}</a>
      </div>
    </aside>
  );
}

function LoadError({ copy, retry, tasks }: { copy: CompanionCopy; retry: () => void; tasks?: HelpTask[] }) {
  return (
    <div className="load-error">
      <p role="alert">{copy.failedToLoad}</p>
      <button className="button secondary" type="button" onClick={retry}>{copy.retry}</button>
      <VisitResources copy={copy} tasks={tasks} />
    </div>
  );
}

function ServiceSummary({ companion, locale }: { companion: Companion; locale: Locale }) {
  const copy = companionCopy(locale);
  return (
    <div className="service-summary">
      <span className="service-kind" data-type={companion.service_type}>{copy[companion.service_type]}</span>
      <strong>
        {companion.service_type === "volunteer" ? copy.free : `${yuan(companion.hourly_rate_cents, locale)} ${copy.perHour}`}
      </strong>
    </div>
  );
}

function Tags({ items }: { items: string[] }) {
  return <ul className="tags">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
}

function CompanionResults({
  catalog, filters, locale, onPage, tasks, clearDate,
}: {
  catalog: Catalog;
  filters: Filters;
  locale: Locale;
  onPage: (offset: number) => void;
  tasks?: HelpTask[];
  clearDate: () => void;
}) {
  const copy = companionCopy(locale);
  const { offset } = filters;
  const load = useCallback((signal: AbortSignal) => getCompanions(filters, pageSize, signal), [filters]);
  const { resource, retry } = useResource(load);

  if (resource.state === "loading") return <p role="status">{copy.loading}</p>;
  if (resource.state === "failed") return <LoadError copy={copy} retry={retry} tasks={tasks} />;

  const { items, total } = resource.data;
  return (
    <section className="results">
      {items.length === 0 ? (
        <div className="panel empty-companions">
          <h2 role="status">{filters.help ? copy.noVolunteers : directorySearch(filters) ? copy.noCompanions : copy.noListings}</h2>
          {filters.help && <RegisterHelp filters={filters} tasks={tasks} locale={locale} />}
          {filters.date && <button type="button" className="button secondary" onClick={clearDate}>{copy.resetDates}</button>}
          <VisitResources copy={copy} tasks={tasks} />
        </div>
      ) : <p className="small-copy">{copy.languageNote}</p>}
      <div className="companion-grid">
        {items.map((companion) => {
          const href = `/companions/${encodeURIComponent(companion.id)}${directorySearch(filters, undefined, tasks)}`;
          const sites = catalog.campuses.filter((entry) => companion.campus_ids.includes(entry.id)
            && (!filters.hospitalId || filters.hospitalId === entry.hospital_id)
            && (!filters.campusId || filters.campusId === entry.id));
          return (
            <article className="panel companion-card" key={companion.id}>
              <ServiceSummary companion={companion} locale={locale} />
              <h2><a href={href}>{companion.display_name}</a></h2>
              {companion.bio && <p className="card-introduction">{companion.bio}</p>}
              {companion.skills.length > 0 && <Tags items={companion.skills.slice(0, 4)} />}
              <p className="small-copy">
                <strong>{copy.languages}</strong> · {companion.languages.join(" · ") || copy.noLanguages}
              </p>
              <ul className="campus-summary small-copy" aria-label={copy.coveredCampuses}>
                {sites.map((site) => (
                  <li key={site.id}>{campusLabel(site, catalog.hospitals, locale)}</li>
                ))}
              </ul>
              {companion.ai_translation && <p className="small-copy">{copy.aiAvailable}</p>}
              {companion.cases[0] && <p className="small-copy"><strong>{copy.cases}</strong> · {companion.cases[0].title}</p>}
              {companion.availability[0] && (
                <p className="small-copy">{formatSlot(companion.availability[0], locale)} · {copy.timesLocal}</p>
              )}
              <a className="button secondary" href={href} aria-label={`${copy.viewProfile} · ${companion.display_name}`}>
                {copy.viewProfile}
              </a>
            </article>
          );
        })}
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
      {filters.help && items.length > 0 && <RegisterHelp filters={filters} tasks={tasks} locale={locale} />}
    </section>
  );
}

function DirectoryFilters({ catalog, locale }: { catalog: Catalog; locale: Locale }) {
  const copy = companionCopy(locale);
  const matches = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState(currentFilters);
  const [tasks, setTasks] = useState(() => filters.help ? readTasks(window.location.hash) : undefined);
  const hospital = catalog.hospitals.find((entry) => entry.id === filters.hospitalId);
  const campuses = catalog.campuses.filter((item) =>
    item.hospital_id === hospital?.id && item.active && item.booking_enabled);
  const campus = campuses.find((entry) => entry.id === filters.campusId);
  const address = campus ? localAddress(campus, locale) : "";

  function update(next: Filters) {
    setFilters(next);
    window.history.replaceState(null, "", `/companions${directorySearch(next, undefined, tasks)}`);
  }

  function toggleTask(task: HelpTask) {
    if (!tasks) return;
    const next = tasks.includes(task) ? tasks.filter((item) => item !== task) : [...tasks, task];
    setTasks(next);
    window.history.replaceState(null, "", `/companions${directorySearch(filters, undefined, next)}`);
  }

  if (!filters.help && catalog.hospitals.length === 0) return (
    <div className="panel empty-companions">
      <h2 role="status">{copy.noHospitals}</h2>
      <VisitResources copy={copy} />
    </div>
  );

  return (
    <div className={filters.help ? "directory-body volunteer-directory" : "directory-body"}>
      <div className="panel companion-search">
        {filters.help && <button className="empty-shortcut" type="button" onClick={() => {
          matches.current?.focus({ preventScroll: true });
          matches.current?.scrollIntoView({ block: "start" });
        }}>
          <span>{copy.noVolunteers}<br/>{locale === "en" ? "See other ways to get help" : "查看其他求助方式"}</span>
          <Icon name="down" size={18}/>
        </button>}
        {tasks && <fieldset className="help-choices">
          <legend>{copy.assistance}</legend>
          <div>
            {helpTasks.map((task) => <label className="check" key={task}>
              <input type="checkbox" checked={tasks.includes(task)} onChange={() => toggleTask(task)} />
              <span>{helpLabels[locale][task]}</span>
            </label>)}
          </div>
          <p className="small-copy">{copy.taskHint}</p>
        </fieldset>}
        <div className="filter-panel">
          <div className="field">
            <label htmlFor="language-filter">{copy.filterLanguage}</label>
            <select id="language-filter" value={filters.language}
              onChange={(event) => update({ ...filters, language: event.currentTarget.value, offset: 0 })}>
              <option value="">{copy.anyLanguage}</option>
              {Object.entries(spokenLanguages).map(([code, name]) => <option value={code} key={code}>{name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="date-filter">{copy.day}</label>
            <input id="date-filter" type="date" value={filters.date}
              min={inShanghaiField(new Date().toISOString()).slice(0, 10)} max="9998-12-31"
              onChange={(event) => {
                const date = event.currentTarget.value;
                update({ ...filters, date, period: date ? filters.period : "", offset: 0 });
              }} />
          </div>
          <div className="field">
            <label htmlFor="period-filter">{copy.period}</label>
            <select id="period-filter" value={filters.period} disabled={!filters.date}
              onChange={(event) => {
                const value = event.currentTarget.value;
                const period = value === "morning" || value === "afternoon" || value === "evening" ? value : "";
                update({ ...filters, period, offset: 0 });
              }}>
              <option value="">{copy.allDay}</option>
              <option value="morning">{copy.morning}</option>
              <option value="afternoon">{copy.afternoon}</option>
              <option value="evening">{copy.evening}</option>
            </select>
          </div>
        </div>
        <p className="small-copy">{filters.help ? copy.allVolunteerTimes : copy.timesNote}</p>
        {catalog.hospitals.length > 0 && <details open={Boolean(filters.hospitalId || (!filters.help && filters.type))}>
          <summary>{filters.help ? copy.optionalSite : copy.more}</summary>
          <div className="filter-panel">
            <div className="field">
              <label htmlFor="hospital-filter">{copy.hospital}</label>
              <select id="hospital-filter" value={hospital?.id || ""}
                onChange={(event) => update({ ...filters, hospitalId: event.currentTarget.value, campusId: "", offset: 0 })}>
                <option value="">{filters.help ? copy.undecided : copy.chooseHospital}</option>
                {catalog.hospitals.map((entry) => <option value={entry.id} key={entry.id}>{localName(entry, locale)}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="campus-filter">{copy.campus}</label>
              <select id="campus-filter" value={campus?.id || ""} disabled={campuses.length === 0}
                onChange={(event) => update({ ...filters, campusId: event.currentTarget.value, offset: 0 })}>
                <option value="">{filters.help ? copy.undecided : copy.chooseCampus}</option>
                {campuses.map((entry) => <option value={entry.id} key={entry.id}>{localName(entry, locale)}</option>)}
              </select>
            </div>
            {!filters.help && <div className="field">
              <label htmlFor="type-filter">{copy.serviceType}</label>
              <select id="type-filter" value={filters.type}
                onChange={(event) => {
                  const type = event.currentTarget.value;
                  update({ ...filters, type: type === "volunteer" || type === "paid" ? type : "", offset: 0 });
                }}>
                <option value="">{copy.allTypes}</option>
                <option value="volunteer">{copy.volunteer}</option>
                <option value="paid">{copy.paid}</option>
              </select>
            </div>}
            {address && <p className="selected-address">{address}</p>}
          </div>
        </details>}
        {directorySearch(filters) !== directorySearch(filters.help ? volunteerFilters : emptyDirectoryFilters) && (
          <button type="button" className="clear-filters" onClick={() => update(filters.help ? volunteerFilters : emptyDirectoryFilters)}>
            {copy.reset}
          </button>
        )}
      </div>
      <div ref={matches} tabIndex={-1} className="companion-matches">
      {!catalog.hospitals.length || (hospital && campuses.length === 0) ? (
        <div className="panel empty-companions">
          <h2 role="status">{hospital ? copy.noCampuses : copy.noVolunteers}</h2>
          {filters.help && catalog.campuses.some((site) => site.active && site.booking_enabled) &&
            <RegisterHelp filters={filters} tasks={tasks} locale={locale} />}
          <VisitResources copy={copy} tasks={tasks} />
        </div>
      ) : (
        <CompanionResults key={directorySearch(filters)} catalog={catalog} filters={filters} locale={locale}
          tasks={tasks} onPage={(offset) => update({ ...filters, offset })}
          clearDate={() => update({ ...filters, date: "", period: "", offset: 0 })} />
      )}
      </div>
    </div>
  );
}

export function CompanionDirectory({ locale, startChat }: { locale: Locale; startChat?: StartChat }) {
  const copy = companionCopy(locale);
  const help = currentFilters().help;
  const { resource, retry } = useResource(getCatalog);
  return (
    <div className="page-stack">
      <div className="page-heading">
        <h1>{help ? copy.volunteerTitle : copy.find}</h1>
        {help ? <a className="emergency-line" href="tel:120"><Icon name="aid"/>{copy.urgentHelp}</a>
          : <a className="button primary" href="/companions?help=1">{copy.volunteerLink}</a>}
      </div>
      {help && <p className="volunteer-intro"><Icon name="companions" size={22}/>{copy.volunteerIntro}</p>}
      {help && <nav className="assistance-links" aria-label={copy.volunteerTitle}>
        <a href="/assistance"><Icon name="bookings" size={18}/>{locale === "en" ? "My requests" : "我的登记"}</a>
        <a href="/assistance#alerts"><Icon name="phrases" size={18}/>{locale === "en" ? "Alerts" : "站内通知"}</a>
        <a href="/account/companion-profile"><Icon name="heart" size={18}/>{locale === "en" ? "Volunteer in Guangzhou" : "加入广州陪诊志愿者"}</a>
      </nav>}
      {resource.state === "loading" && <p role="status">{copy.loading}</p>}
      <StaffChat value={startChat}>
        {resource.state === "failed" && <LoadError copy={copy} retry={retry} tasks={help ? readTasks(window.location.hash) : undefined} />}
        {resource.state === "ready" && <DirectoryFilters catalog={resource.data} locale={locale} />}
      </StaffChat>
    </div>
  );
}

export function CompanionDetail({ id, locale }: { id: string; locale: Locale }) {
  const copy = companionCopy(locale);
  const [filters] = useState(currentFilters);
  const [tasks] = useState(() => filters.help ? readTasks(window.location.hash) : undefined);
  const load = useCallback((signal: AbortSignal) => getCompanion(id, filters, signal), [id, filters]);
  const profile = useResource(load);
  const catalog = useResource(getCatalog);
  const found = profile.resource.state === "ready" ? profile.resource.data : null;
  const companion = filters.help && found?.service_type !== "volunteer" ? null : found;
  const hospitals = catalog.resource.state === "ready" ? catalog.resource.data.hospitals : [];

  return (
    <div className="page-stack companion-detail">
      <a className="back-link" href={`/companions${directorySearch(filters, undefined, tasks)}`}>{copy.backToList}</a>
      {profile.resource.state === "loading" && <p role="status">{copy.loading}</p>}
      {profile.resource.state === "failed" && (
        profile.resource.error instanceof ApiError && profile.resource.error.status === 404
          ? <><h1>{copy.noDetail}</h1><VisitResources copy={copy} tasks={tasks} /></>
          : <LoadError copy={copy} retry={profile.retry} tasks={tasks} />
      )}
      {found && !companion && <><h1>{copy.noDetail}</h1><VisitResources copy={copy} tasks={tasks} /></>}
      {companion && (
        <>
          <section className="hero detail-intro">
            <ServiceSummary companion={companion} locale={locale} />
            <h1>{companion.display_name}</h1>
            {companion.bio && <p>{companion.bio}</p>}
            <p>{copy.languageNote}</p>
          </section>
          {catalog.resource.state === "ready" && companion.availability.length > 0 && (
            <BookFromProfile companion={companion} hospitals={catalog.resource.data.hospitals}
              campuses={catalog.resource.data.campuses.filter((site) =>
                !filters.hospitalId || site.hospital_id === filters.hospitalId)}
              locale={locale} preferredCampusId={filters.campusId} requestedSupport={tasks} />
          )}
          <div className="detail-grid">
            <section className="panel detail-section">
              <h2>{copy.coveredCampuses}</h2>
              {catalog.resource.state === "loading" && <p role="status">{copy.loading}</p>}
              {catalog.resource.state === "failed" && <LoadError copy={copy} retry={catalog.retry} tasks={tasks} />}
              {catalog.resource.state === "ready" && (
                <ul className="campus-summary">
                  {catalog.resource.data.campuses
                    .filter((entry) => companion.campus_ids.includes(entry.id))
                    .map((entry) => {
                      const address = localAddress(entry, locale);
                      return (
                        <li key={entry.id}>
                          <strong>{campusLabel(entry, hospitals, locale)}</strong>
                          {address && <p>{address}</p>}
                        </li>
                      );
                    })}
                </ul>
              )}
            </section>
            <section className="panel detail-section">
              <h2>{filters.date ? copy.selectedTimes : copy.availability}</h2>
              <p className="small-copy">{copy.timesLocal}</p>
              {companion.availability.length ? (
                <ul className="slot-list">
                  {companion.availability.map((slot) =>
                    <li key={slot.start_at}>{formatSlot(slot, locale)}</li>)}
                </ul>
              ) : <p>{copy.noTimes}</p>}
              {filters.date && (
                <a className="back-link" href={`/companions/${id}${directorySearch({ ...filters, date: "", period: "" }, undefined, tasks)}`}>
                  {copy.otherTimes}
                </a>
              )}
            </section>
            <section className="panel detail-section">
              <h2>{copy.skills}</h2>
              <Tags items={companion.skills} />
              <h2>{copy.languages}</h2>
              {companion.languages.length ? <Tags items={companion.languages} /> : <p>{copy.noLanguages}</p>}
              <p>{companion.ai_translation ? copy.aiAvailable : copy.aiUnavailable}</p>
            </section>
            {companion.cases.length > 0 && (
              <section className="panel detail-section">
                <h2>{copy.cases}</h2>
                {companion.cases.map((item, index) => (
                  <article key={index} className="public-case">
                    <h3>{item.title}</h3>
                    <p>{item.description}</p>
                  </article>
                ))}
              </section>
            )}
          </div>
          {filters.help && !companion.availability.length && <>
            <RegisterHelp filters={filters} tasks={tasks} locale={locale} />
            <VisitResources copy={copy} tasks={tasks} />
          </>}
        </>
      )}
    </div>
  );
}
