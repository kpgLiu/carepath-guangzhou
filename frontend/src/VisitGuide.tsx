import { useEffect, useState } from "react";
import type { Locale } from "./copy";
import { Icon } from "./Icons";
import { StaffQuestion } from "./VisitCard";
import {
  campuses, guideSections, loadProgress, registrationHelp, saveChecks, visibleChecks,
} from "./visitGuideData";
import "./visitGuide.css";

type Props = { locale: Locale };

function CampusInfo({ locale }: Props) {
  const [campusId, setCampusId] = useState("");
  const campus = campuses.find((item) => item.id === campusId);
  const en = locale === "en";
  const lang = en ? 0 : 1;
  return (
    <section className="panel guide-campus" aria-labelledby="guide-campus-title">
      <h2 id="guide-campus-title">{en ? "Official registration details" : "院方建档与挂号说明"}</h2>
      <div className="field">
        <label htmlFor="guide-campus">{en ? "Which campus have you chosen?" : "您已选定哪个院区？"}</label>
        <select id="guide-campus" autoComplete="off" value={campusId} onChange={(event) => setCampusId(event.currentTarget.value)}>
          <option value="">{en ? "Select your campus" : "查看已选院区的手续"}</option>
          {campuses.map((item) => <option key={item.id} value={item.id}>{item.name[lang]}</option>)}
          <option value="other">{en ? "My campus isn’t listed" : "我的院区不在列表中"}</option>
        </select>
      </div>
      <div aria-live="polite">
        {campus ? (
          <div className="guide-info">
            <strong lang={en ? "zh-CN" : "en"}>{campus.name[en ? 1 : 0]}</strong>
            <p>{campus.identity[lang]}</p>
            <p>{campus.booking[lang]}</p>
            <p className="field-hint">
              {en ? "Official sources in Chinese, checked " : "院方资料核对日期为 "}
              <time dateTime={campus.checked}>{campus.checked}</time>
            </p>
            <div className="page-actions">
              {campus.sources.map(({ label, url }) => (
                <a key={url} href={url} hrefLang="zh-CN" target="_blank" rel="noopener noreferrer">
                  {label[lang]} <span aria-hidden="true">↗</span>
                </a>
              ))}
            </div>
          </div>
        ) : (
          <p className="field-hint">
            {campusId === "other"
              ? (en ? "Ask your hospital how to register with a passport. You can use the questions above."
                : "请向您选定的医院核实护照建档手续，可向工作人员出示上方问句。")
              : (en ? "This lookup covers two campuses. Check the latest requirements with your hospital."
                : "暂收录两个院区的公开办事说明。最新要求请向院方核实。")}
          </p>
        )}
      </div>
    </section>
  );
}

function RegistrationHelp({ locale }: Props) {
  const en = locale === "en";
  return (
    <section className="panel guide-help" id="guide-help" aria-labelledby="guide-help-title" tabIndex={-1}>
      <h2 id="guide-help-title">{en ? "Registration help" : "挂号遇到困难"}</h2>
      <p className="field-hint">{en ? "Choose a question to show staff in Chinese and English."
        : "选择遇到的问题，向工作人员出示中英双语问句。"}</p>
      <div className="guide-issues">
        {registrationHelp.map(({ title, question }) => (
          <StaffQuestion key={title[0]} locale={locale} question={question} triggerLabel={title[en ? 0 : 1]} />
        ))}
      </div>
      <div className="guide-actions">
        <a href="/conversation" className="button primary"><Icon name="phrases" size={18} />
          {en ? "Two-way conversation" : "中英双向对话"}</a>
        <a href="/phrases" className="button secondary">{en ? "More phrases" : "更多现场问句"}</a>
      </div>
    </section>
  );
}

function tabStorage() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function Checklist({ locale }: Props) {
  const en = locale === "en";
  const lang = en ? 0 : 1;
  const [storage] = useState(tabStorage);
  const [initial] = useState(() => loadProgress(storage));
  const [checked, setChecked] = useState(initial.checked);
  const [booked, setBooked] = useState(initial.booked);
  const [saved, setSaved] = useState(Boolean(storage));
  const sections = guideSections(booked);
  const total = sections.reduce((count, section) => count + section.steps.length, 0);
  const [initialSection] = useState(() => Math.max(0, sections.findIndex(
    ({ steps }) => steps.some(({ id }) => !checked.includes(id)),
  )));

  useEffect(() => {
    // A later visit may have cleared the checklist while this page was in the back-forward cache.
    function restore(event: PageTransitionEvent) {
      if (!event.persisted || !saved) return;
      const latest = loadProgress(storage);
      setChecked(latest.checked);
      setBooked(latest.booked);
    }
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [storage, saved]);

  function update(ids: number[], mode = booked) {
    setBooked(mode);
    setChecked(ids);
    setSaved(saveChecks(storage, ids, mode));
  }

  function selectBooking(next: boolean) {
    update(visibleChecks(checked, next), next);
  }

  return (
    <section className="panel guide-checklist" aria-labelledby="guide-start">
      <fieldset className="guide-choice">
        <legend id="guide-start">{en ? "Have you booked with the hospital?" : "您在医院挂号了吗？"}</legend>
        <div>
          {[false, true].map((choice) => (
            <label key={String(choice)} className={booked === choice ? "selected" : undefined}>
              <input type="radio" name="guide-booking" autoComplete="off" checked={booked === choice}
                onChange={() => selectBooking(choice)} />
              {choice ? (en ? "Already booked" : "已有预约") : (en ? "Not yet" : "还没挂号")}
            </label>
          ))}
        </div>
        <p className="field-hint">{en ? "Booking a companion is separate from booking a hospital visit."
          : "预约陪诊与医院挂号需要分开办理。"}</p>
      </fieldset>
      <a className="guide-jump" href="#guide-help">
        <Icon name="phrases" size={18} />{en ? "Passport, name or phone issues?" : "护照、姓名或手机号遇到问题？"}
      </a>
      <div className="guide-progress">
        <div className="page-heading">
          <span role="status" id="guide-count">{checked.length} / {total} {en ? "checked" : "项已核对"}</span>
          <button type="button" disabled={!checked.length && !booked} onClick={() => update([], false)}>
            {en ? "Clear progress" : "清空进度"}
          </button>
        </div>
        <progress value={checked.length} max={total} aria-labelledby="guide-count" />
        <p className="field-hint">{saved
          ? (en ? "This tab remembers your checklist and ticks. Skip steps that don’t apply."
            : "仅在当前标签页记住所选清单及勾选状态，可跳过不适用的步骤。")
          : (en ? "Storage unavailable. Checkmarks last only while this page is open."
            : "浏览器不允许保存进度，勾选仅在当前页面有效。")}</p>
      </div>
      {sections.map(({ title, steps }, index) => (
        <details key={title[0]} className="guide-section" open={index === initialSection}>
          <summary>
            <span className="guide-section-number">{index + 1}</span>
            <span>{title[lang]}</span>
            <small>{steps.filter(({ id }) => checked.includes(id)).length} / {steps.length}</small>
          </summary>
          {steps.map((step) => (
            <div key={step.id} className="guide-step" role="group" aria-labelledby={`guide-title-${step.id}`}>
              <label>
                <input type="checkbox" autoComplete="off" checked={checked.includes(step.id)} aria-labelledby={`guide-title-${step.id}`}
                  onChange={(e) => update(e.currentTarget.checked
                    ? [...checked, step.id] : checked.filter((id) => id !== step.id))} />
                <span>
                  <strong id={`guide-title-${step.id}`}>{step.title[lang]}</strong>
                  <span className="guide-second" lang={en ? "zh-CN" : "en"}>{step.title[en ? 1 : 0]}</span>
                  <span className="field-hint">{step.hint[lang]}</span>
                </span>
              </label>
              <StaffQuestion locale={locale} question={step.question} topic={step.topic}
                triggerLabel={en ? "Show question" : "出示问句"} />
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}

export function VisitGuide({ locale }: Props) {
  const en = locale === "en";
  return (
    <div className="visit-guide page-stack">
      <header className="page-heading">
        <div>
          <p>{en ? "Guangzhou · Adult outpatient visits" : "广州 · 成人普通门诊"}</p>
          <h1>{en ? "Your visit checklist" : "独自就诊清单"}</h1>
        </div>
        <a href="tel:120" className="guide-emergency">
          <Icon name="aid" size={20} />
          <span>{en ? "Emergency? Call 120 now" : "紧急情况请立即拨打 120"}</span>
        </a>
      </header>
      <div className="guide-columns">
        <Checklist locale={locale} />
        <div className="page-stack">
          <RegistrationHelp locale={locale} />
          <CampusInfo locale={locale} />
          <div className="guide-actions">
            <a href="/card" className="button secondary"><Icon name="card" size={18} />
              {en ? "Bilingual visit card" : "双语就诊卡"}</a>
            <a href="/departments" className="button secondary">
              {en ? "Department names" : "查询中英科室名称"}</a>
          </div>
        </div>
      </div>
    </div>
  );
}
