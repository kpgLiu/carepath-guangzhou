import { DeepSeekNotice } from "./DeepSeekNotice";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { consult, getCareMode, urgentCue } from "./careApi";
import type { CareMode, CareResult } from "./careApi";
import type { Locale } from "./copy";
import { Icon } from "./Icons";
import {
  blankDraft, bodyAreas, bodySides, cardLines, departmentQuestion, detailText, emptyDetail, hasInvalidDuration, historyLabels,
  knownSymptoms, phraseGroups, symptomChanges, symptomIDs, symptomLabels, timeUnits, toggleSymptom, validDuration,
} from "./visitCardData";
import type { CardLine, HistoryField, HistoryKey, Pair, Symptom, SymptomDetail, TimeUnit } from "./visitCardData";
import { canConfirm, checkReply, confirmedReply, emptyReply, replyOptions, reviseReply, validReplyDate } from "./visitReplyData";
import type { ReplyTopic } from "./visitReplyData";
import "./visitCard.css";

type Props = { locale: Locale };
const wording = (locale: Locale) => (en: string, zh: string) => locale === "en" ? en : zh;
const localize = (pair: Pair, locale: Locale) => pair[locale === "en" ? 0 : 1];

function EmergencyLink() {
  return <a className="vc-emergency" href="tel:120">
    <span lang="en">Emergency? Call 120 now</span>
    <span lang="zh-CN">紧急情况请立即拨打 120</span>
  </a>;
}

function EmergencyAlert({ locale }: Props) {
  return (
    <div className="vc-urgent" role="alert">
      <strong>{wording(locale)("This may be an emergency. Get help now. Do not wait for a translation.",
        "可能是紧急情况。请立即求助，不要等待翻译。")}</strong>
      <EmergencyLink />
    </div>
  );
}

function PairText({ pair, locale }: Props & { pair: Pair }) {
  const english = <span lang="en">{pair[0]}</span>;
  const chinese = <span lang="zh-CN">{pair[1]}</span>;
  return locale === "en" ? <>{english}{chinese}</> : <>{chinese}{english}</>;
}

function FieldLimit({ locale, value, limit }: Props & { value: string; limit: number }) {
  if (value.length < limit) return null;
  return <p className="notice" role="alert">
    {wording(locale)(`Limit reached (${limit}). Check for missing text.`, `已达 ${limit} 字符上限，请核对是否有遗漏。`)}
  </p>;
}

function ReplyEditor({ topic, scrollTop }: { topic: ReplyTopic; scrollTop: () => void }) {
  const [reply, setReply] = useState(emptyReply);
  const message = confirmedReply(reply, topic);
  const missingDate = !reply.date && (reply.choice === "followUp" || !!reply.time);
  const select = (choice: string) => setReply(reviseReply(reply, { choice }));

  return (
    <section className="vc-reply vc-stack">
      <div className="page-heading">
        <h2>工作人员回复 · Staff reply</h2>
        <button type="button" className="vc-clear" onClick={() => setReply(emptyReply())}>清空 · Clear</button>
      </div>
      {message ? (
        <>
          <div className="vc-confirmed" role="status">
            <p>{reply.patientChecked ? "双方已核对 · Checked together" : "工作人员已确认 · Staff confirmed"}</p>
            <div className="vc-pair"><PairText pair={message} locale="zh-CN" /></div>
          </div>
          {!reply.patientChecked && (
            <button type="button" className="button primary" onClick={() => setReply(checkReply(reply, topic))}>
              I’ve checked the reply · 患者已核对回复
            </button>
          )}
          <button type="button" className="button secondary" onClick={() => setReply(reviseReply(reply, {}))}>
            修改回复 · Edit reply
          </button>
        </>
      ) : (
        <>
          <div className="vc-replies" role="group" aria-label="请点选一项 · Choose one">
            {Object.entries(replyOptions(topic)).map(([choice, words]) =>
              <button key={choice} type="button" aria-pressed={reply.choice === choice}
                onClick={() => select(reply.choice === choice ? "" : choice)}>
                <span className="vc-pair"><PairText pair={words} locale="zh-CN" /></span>
                {reply.choice === choice && <span aria-hidden="true">✓</span>}
              </button>)}
          </div>
          <div className="vc-when">
            <label className="field">
              <span>日期 · Date</span>
              <input type="date" autoComplete="off" value={reply.date} required={reply.choice === "followUp" || !!reply.time}
                onChange={(e) => setReply(reviseReply(reply, { date: e.currentTarget.value }))} />
            </label>
            <label className="field">
              <span>时间 · Time</span>
              <input type="time" autoComplete="off" value={reply.time}
                onChange={(e) => setReply(reviseReply(reply, { time: e.currentTarget.value }))} />
            </label>
          </div>
          <p className="field-hint">广州时间，可选 · Optional, Guangzhou time (UTC+8)</p>
          {missingDate ? <p role="status" className="notice">请同时填写日期 · Please include the date</p>
            : !validReplyDate(reply.date, reply.time) &&
              <p role="alert" className="notice">请核对日期和时间 · Check the date and time</p>}
          <button type="button" className="button primary" disabled={!canConfirm(reply, topic)} onClick={() => {
            setReply({ ...reply, confirmed: true });
            scrollTop();
          }}>
            确认回复 · Confirm reply
          </button>
        </>
      )}
      <p className="field-hint">
        <span lang="zh-CN">仅供当面沟通，不办理预约。关闭即清空。</span><br />
        <span lang="en">For conversation only. No booking is made. Closing clears the reply.</span>
      </p>
    </section>
  );
}

export function StaffQuestion({ locale, question, topic = "registration", triggerLabel }:
  Props & { question: Pair; topic?: ReplyTopic; triggerLabel?: string }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    const current = dialog.current;
    if (current && !current.open) current.showModal();
    const forget = () => {
      current?.close();
      flushSync(() => setOpen(false));
    };
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, [open]);

  return (
    <>
      <button type="button" className={triggerLabel ? "button secondary vc-trigger" : "vc-ask"}
        aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {triggerLabel || <>
          <span className="vc-pair"><PairText pair={question} locale={locale} /></span>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5" />
          </svg>
        </>}
      </button>
      {open && <dialog className="vc-display vc-question" aria-label={wording(locale)("Question in large print", "大字问句")}
        ref={dialog} onClose={() => setOpen(false)}>
        <div className="vc-toolbar">
          <EmergencyLink />
          <button type="button" className="button secondary" onClick={() => dialog.current?.close()}>
            关闭 · Close
          </button>
        </div>
        <div className="vc-pair"><PairText pair={question} locale="zh-CN" /></div>
        <ReplyEditor topic={topic} scrollTop={() => dialog.current?.scrollTo(0, 0)} />
      </dialog>}
    </>
  );
}

function PhraseBook({ locale }: Props) {
  const t = wording(locale);
  const [group, setGroup] = useState(0);
  return (
    <div className="vc-stack">
      <div className="vc-groups" role="group" aria-label={t("Topics", "主题")}>
        {phraseGroups.map(({ name }, i) =>
          <button type="button" key={name[0]} aria-pressed={i === group} onClick={() => setGroup(i)}>
            {localize(name, locale)}
          </button>)}
      </div>
      <div className="vc-questions">
        {phraseGroups[group].phrases.map((pair) =>
          <StaffQuestion key={pair[0]} locale={locale} question={pair} topic={phraseGroups[group].topic} />)}
      </div>
    </div>
  );
}

type MatchProps = Props & {
  description: string;
  change: (description: string) => void;
  selected: Symptom[];
  toggle: (id: Symptom) => void;
};

function MatchSymptoms({ locale, description, change, selected, toggle }: MatchProps) {
  const t = wording(locale);
  const [mode, setMode] = useState<CareMode | null>();
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CareResult | null>(null);
  const urgent = urgentCue(description) || result?.kind === "emergency";
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getCareMode(controller.signal).then((value) => {
      if (!controller.signal.aborted) setMode(value);
    }).catch(() => {
      if (!controller.signal.aborted) setMode(null);
    });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, []);

  function changeDescription(next: string) {
    request.current?.abort();
    setPending(false);
    setResult(null);
    setConsent(false);
    change(next);
  }

  async function match() {
    if (urgent || !mode || pending || !description.trim() || description.length > 240) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setResult(null);
    setConsent(false);
    try {
      const response = await consult("phrases", description.trim(), controller.signal, consent ? mode : "local");
      if (!controller.signal.aborted) setResult(response);
    } catch {
      if (!controller.signal.aborted) {
        setResult({ kind: "unavailable", department: null, phrases: [], source: "local" });
      }
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const ids = result?.kind === "phrases" ? knownSymptoms(result.phrases) : [];
  const provider = mode === "deepseek" ? "DeepSeek" : mode === "openai" ? "OpenAI" : null;
  return (
    <div className="vc-stack vc-match">
      <div className="field">
        <label htmlFor="vc-description">{t("Symptoms in your words", "用自己的话描述症状")}</label>
        <p className="field-hint" id="vc-description-hint">
          {t("Only describe symptoms. Leave out names, ID numbers, medical records, allergies and medicines.",
            "仅填写症状。请勿输入姓名、证件号、病历、过敏史或药物信息。")}
        </p>
        <textarea id="vc-description" rows={2} autoComplete="off" spellCheck={false} maxLength={240}
          aria-describedby="vc-description-hint" value={description}
          placeholder={t("For example, I have a sore throat", "例如，我喉咙痛")}
          onChange={(e) => changeDescription(e.currentTarget.value)} />
        <FieldLimit locale={locale} value={description} limit={240} />
      </div>
      {urgent && <EmergencyAlert locale={locale} />}
      {!urgent && mode === null && <p className="field-hint">
        {t("Matching unavailable. You can still choose phrases and show your original text.",
          "暂时无法匹配。仍可手动选择双语短语并出示自述原文。")}
      </p>}
      {!urgent && mode && <p className="field-hint">{t("Matching sends only this description to CarePath’s dictionary.",
        "点击匹配仅将上方症状自述提交给本站词典。")}</p>}
      {!urgent && mode === "deepseek" && <DeepSeekNotice en={locale === "en"} />}
      {!urgent && provider && (
        <label className="check">
          <input type="checkbox" checked={consent} disabled={pending || !description.trim()}
            onChange={(e) => setConsent(e.currentTarget.checked)} />
          <span>{t(`I agree to also send recognized symptom phrases to ${provider} for this request only.`,
            `我同意本次将识别出的症状短语提交给 ${provider} 核对。`)}</span>
        </label>
      )}
      {!urgent && mode && <button type="button" className="button secondary"
        disabled={pending || !description.trim() || description.length > 240}
        onClick={match}>
        {pending ? t("Matching…", "匹配中…") : consent ? t("Match with AI review", "匹配并用 AI 核对")
          : t("Use dictionary only", "仅用本站词典匹配")}
      </button>}
      {!urgent && result && (
        <div role="status" className="vc-stack">
          {ids.length ? (
            <>
              <p>{result.source === "ai" ? t("AI suggestions", "AI 匹配结果") : t("Dictionary matches", "词典匹配结果")}
                {" · "}{t("Check each meaning. Tap to add only what applies.", "逐项核对含义，仅点选符合的症状。")}</p>
              <SymptomChoices locale={locale} ids={ids} selected={selected} toggle={toggle} />
            </>
          ) : result.kind === "private" ?
            t("Remove private details before matching. You can use the checklist instead.",
              "请移除隐私信息后再匹配，也可手动选择症状。")
            : result.kind === "unavailable" ?
              t("Matching unavailable. Select phrases manually.", "暂时无法匹配，请手动选择短语。")
            : result.kind === "blocked" ?
              t("This tool only matches symptom phrases. Ask a clinician for medical advice.",
                "仅支持匹配症状短语。医疗问题请咨询医生。")
            : t("No clear match. Choose phrases manually or show your original words.",
              "没有明确匹配项。请手动选择短语，或直接出示原文。")}
        </div>
      )}
    </div>
  );
}

function SymptomChoices({ ids, selected, toggle, locale }: Omit<MatchProps, "description" | "change"> & { ids: Symptom[] }) {
  return (
    <div className="vc-choices">
      {ids.map((id) =>
        <button key={id} type="button" aria-pressed={selected.includes(id)} onClick={() => toggle(id)}>
          <span className="vc-pair"><PairText pair={symptomLabels[id]} locale={locale} /></span>
          {selected.includes(id) && <span aria-hidden="true">✓</span>}
        </button>)}
    </div>
  );
}

function Timing({ locale, duration, unit, change }: Props & {
  duration: string; unit: TimeUnit; change: (value: Pick<SymptomDetail, "duration" | "unit">) => void;
}) {
  const t = wording(locale);
  const badTime = !validDuration(duration);
  return (
    <>
      <div className="vc-time">
        <label className="field">
          <span>{t("How long?", "持续多久？")}</span>
          <input autoComplete="off" inputMode="numeric" placeholder={t("Optional", "选填")}
            aria-invalid={badTime} value={duration} onChange={(e) => change({ duration: e.currentTarget.value, unit })} />
        </label>
        <label className="field">
          <span>{t("Unit", "单位")}</span>
          <select autoComplete="off" value={unit}
            onChange={(e) => change({ duration, unit: e.currentTarget.value as TimeUnit })}>
            {Object.entries(timeUnits).map(([item, label]) =>
              <option key={item} value={item}>{localize(label, locale)}</option>)}
          </select>
        </label>
      </div>
      {badTime && <p className="notice" role="alert">
        {t("Enter a whole number from 1 to 999 or leave blank.", "请输入 1 至 999 的整数或留空。")}
      </p>}
    </>
  );
}

function DetailChoice<T extends string>({ locale, label, options, value, change, disabled }: Props & {
  label: string; options: Record<T, Pair>; value: T | ""; change: (value: T | "") => void; disabled?: boolean;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select autoComplete="off" value={value} disabled={disabled}
        onChange={(e) => change(e.currentTarget.value as T | "")}>
        <option value="">{wording(locale)("Leave blank", "留空")}</option>
        {(Object.keys(options) as T[]).map((id) =>
          <option key={id} value={id}>{localize(options[id], locale)}</option>)}
      </select>
    </label>
  );
}

export function SymptomFields({ locale, id, detail, update }: Props & {
  id: Symptom; detail: SymptomDetail; update: (value: SymptomDetail) => void;
}) {
  const t = wording(locale);
  const [expanded, setExpanded] = useState(true);
  const summary = detailText(detail);
  const name = symptomLabels[id];
  return (
    <div className="vc-detail vc-stack">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <strong>{localize(name, locale)} · {localize(name, locale === "en" ? "zh-CN" : "en")}</strong>
        <span aria-hidden="true">{expanded ? "−" : "+"}</span>
      </button>
      {expanded ? (
        <div className="vc-stack" role="group" aria-label={localize(name, locale)}>
          <Timing locale={locale} duration={detail.duration} unit={detail.unit}
            change={(value) => update({ ...detail, ...value })} />
          <div className="vc-sites">
            <DetailChoice locale={locale} label={t("Body area", "身体部位")} value={detail.area} options={bodyAreas}
              change={(area) => update({ ...detail, area, side: area === "all" ? "" : detail.side })} />
            <DetailChoice locale={locale} label={t("Side", "左右侧")} value={detail.side} options={bodySides}
              disabled={detail.area === "all"} change={(side) => update({ ...detail, side })} />
          </div>
          <DetailChoice locale={locale} label={t("How has it changed?", "症状变化")} value={detail.change}
            options={symptomChanges} change={(change) => update({ ...detail, change })} />
        </div>
      ) : !validDuration(detail.duration) ?
        <p className="notice">{t("Check the duration.", "请检查持续时间。")}</p> :
        summary && <p className="field-hint">{localize(summary, locale)}</p>}
    </div>
  );
}

function HistoryInput({ locale, field, value, change }: Props & {
  field: HistoryKey;
  value: HistoryField;
  change: (value: HistoryField) => void;
}) {
  const t = wording(locale);
  const labels = historyLabels[field];
  return (
    <div className="field">
      <label htmlFor={field}>{localize(labels.name, locale)}</label>
      <select id={field} autoComplete="off" value={value.choice} onChange={(e) =>
        change({ choice: e.currentTarget.value as HistoryField["choice"], text: "" })}>
        <option value="">{t("Leave blank", "留空")}</option>
        {(["list", "none", "unsure"] as const).map((item) =>
          <option key={item} value={item}>{localize(labels[item], locale)}</option>)}
      </select>
      {value.choice === "list" && <textarea autoComplete="off" spellCheck={false} rows={2} maxLength={300}
        aria-label={localize(labels.list, locale)} placeholder={t("Enter exact names", "请输入准确名称")}
        value={value.text} onChange={(e) => change({ ...value, text: e.currentTarget.value })} />}
      <FieldLimit locale={locale} value={value.text} limit={300} />
    </div>
  );
}

function Summary({ lines }: { lines: CardLine[] }) {
  return (
    <dl className="vc-summary">
      {lines.map(({ label, value }) =>
        <div key={label[0]}>
          <dt><span lang="zh-CN">{label[1]}</span> · <span lang="en">{label[0]}</span></dt>
          <dd className="vc-pair">
            {typeof value === "string" ?
              <><span dir="auto">{value}</span><span>原文 · Original text</span></>
              : <PairText pair={value} locale="zh-CN" />}
          </dd>
        </div>)}
    </dl>
  );
}

type CardProps = Props & {
  initialSymptoms?: Symptom[];
  initialDescription?: string;
  initialDetail?: SymptomDetail;
  startChat?: (phrase: Pair) => void;
};

function CardHelp({ locale, startChat }: Pick<CardProps, "locale" | "startChat">) {
  const t = wording(locale);
  return (
    <div className="vc-help vc-stack">
      <h3>{t("Need help at the hospital?", "还需要现场帮助吗？")}</h3>
      <p id="vc-leaving" className="field-hint">
        {t("Leaving clears the card. No card details go to chat or volunteers.",
          "离开本页将清空卡片。卡片内容不会带入对话或分享给志愿者。")}
      </p>
      {startChat ? (
        <button className="button secondary vc-chat" type="button" onClick={() => startChat(departmentQuestion)}
          aria-describedby="vc-leaving">
          <span><Icon name="phrases" />{t("Draft a question in chat", "带入对话草稿")}</span>
          <span className="vc-pair"><PairText pair={departmentQuestion} locale={locale} /></span>
        </button>
      ) : <a className="button secondary" href="/conversation" aria-describedby="vc-leaving">
        {t("Open bilingual conversation", "打开双语对话")}
      </a>}
      <a className="button secondary" href="/companions?help=1" aria-describedby="vc-leaving">
        <Icon name="companions" />{t("Find a free volunteer", "寻找免费陪诊志愿者")}
      </a>
    </div>
  );
}

function CardEditor({ locale, initialSymptoms, initialDescription, initialDetail, startChat }: CardProps) {
  const t = wording(locale);
  const [draft, setDraft] = useState(() => blankDraft(initialSymptoms, initialDescription, initialDetail));
  const [choosing, setChoosing] = useState(!draft.symptoms.length);
  const [version, setVersion] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const review = useRef<HTMLElement>(null);
  const lines = cardLines(draft);
  const badTime = hasInvalidDuration(draft);
  const urgent = urgentCue(draft.description) || urgentCue(draft.notes);
  const missingDetails = [draft.allergies, draft.medicines].some((field) => field.choice === "list" && !field.text.trim());

  function clear() {
    dialog.current?.close();
    setVersion((current) => current + 1);
    setDraft(blankDraft());
    setChoosing(true);
  }

  useEffect(() => {
    // A browser may keep this page alive when the user navigates away.
    const forget = () => flushSync(clear);
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, []);

  function toggle(id: Symptom) {
    setChoosing(true);
    setDraft((prev) => toggleSymptom(prev, id));
  }

  return (
    <div className="vc-layout">
      <div className="panel vc-editor vc-stack">
        <div className="page-heading">
          <h2>{choosing ? t("Choose your symptoms", "选择符合的症状") : t("Check your symptoms", "核对已带入的症状")}</h2>
          <div className="page-actions">
            <button className="button secondary vc-jump" type="button" disabled={!lines.length} onClick={() => {
              review.current?.focus({ preventScroll: true });
              review.current?.scrollIntoView({ block: "start" });
            }}>{t("Review card", "核对卡片")}</button>
            <button type="button" className="vc-clear" onClick={clear}>{t("Clear all", "全部清空")}</button>
          </div>
        </div>
        {choosing
          ? <SymptomChoices locale={locale} ids={symptomIDs} selected={draft.symptoms} toggle={toggle} />
          : <button className="button secondary" type="button" onClick={() => setChoosing(true)}>
            {t("Add or remove symptoms", "增减症状")}
          </button>}
        {draft.symptoms.length > 0 && (
          <p className="field-hint">{t("Add only what applies to each symptom. Use your own left and right.",
            "以下各项均可选填。请分别描述每个症状，左右以您本人为准。")}</p>
        )}
        {draft.symptoms.map((id) => (
          <SymptomFields key={id} id={id} locale={locale} detail={draft.details[id] ?? emptyDetail()}
            update={(value) => setDraft({ ...draft, details: { ...draft.details, [id]: value } })} />
        ))}
        <MatchSymptoms key={version} locale={locale} description={draft.description}
          change={(description) => setDraft({ ...draft, description })} selected={draft.symptoms} toggle={toggle} />
        {(draft.duration || (!draft.symptoms.length && draft.description.trim())) && (
          <div className="vc-stack">
            <h2>{t("Since symptoms began", "自首次出现症状至今")}</h2>
            <Timing locale={locale} duration={draft.duration} unit={draft.unit}
              change={(value) => setDraft({ ...draft, ...value })} />
          </div>
        )}
        <h2>{t("Details for the clinician", "补充给医生的信息")}</h2>
        <p className="field-hint">
          {t("These fields stay on this page. Your own words appear as entered, without translation.",
            "以下内容只在本页显示。自行输入的文字保留原文，不自动翻译。")}
        </p>
        <div className="vc-history">
          {(["allergies", "medicines"] as const).map((field) =>
            <HistoryInput key={field} locale={locale} field={field} value={draft[field]}
              change={(value) => setDraft({ ...draft, [field]: value })} />)}
        </div>
        {missingDetails && <p className="notice" role="status">
          {t("Add the names or choose another option.", "请填写名称或选择其他选项。")}
        </p>}
        <div className="field">
          <label htmlFor="vc-notes">{t("Anything else?", "其他说明")}</label>
          <textarea id="vc-notes" autoComplete="off" spellCheck={false} rows={2} maxLength={400}
            value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.currentTarget.value })} />
          <FieldLimit locale={locale} value={draft.notes} limit={400} />
          {urgentCue(draft.notes) && <EmergencyAlert locale={locale} />}
        </div>
      </div>
      <section ref={review} tabIndex={-1} className="panel vc-review vc-stack">
        <h2>{t("Review your card", "核对沟通卡")}</h2>
        {lines.length ? (
          <>
            <Summary lines={lines} />
            <p className="field-hint">{t("Check every detail with the clinician, especially allergies and medicines.",
              "请与医生逐项核对，尤其是过敏史和正在使用的药物。")}</p>
          </>
        ) : <p className="field-hint">{t("Your selections and original wording will appear here.",
          "您选择的双语短语和输入的原文会在这里显示。")}</p>}
        {(badTime || missingDetails) && <p className="notice" role="status">
          {t("Check the highlighted fields before showing the card.", "请先核对有提示的字段，再出示卡片。")}
        </p>}
        <button type="button" className="button primary" aria-haspopup="dialog"
          disabled={!lines.length || badTime || missingDetails} onClick={() => {
            dialog.current?.showModal();
            dialog.current?.scrollTo(0, 0);
          }}>
          {t("Show in large print", "大字出示")}
        </button>
        {urgent ? <EmergencyAlert locale={locale} /> : <CardHelp locale={locale} startChat={startChat} />}
      </section>
      <dialog className="vc-display" ref={dialog} aria-label={t("Visit card in large print", "大字就诊沟通卡")}>
        <div className="vc-toolbar">
          <button type="button" className="button secondary" onClick={() => dialog.current?.close()}>
            {t("Back to edit", "返回编辑")}
          </button>
          <button type="button" className="vc-clear" onClick={clear}>{t("Clear all", "全部清空")}</button>
        </div>
        <h2><span lang="zh-CN">就诊沟通卡</span> · <span lang="en">Visit card</span></h2>
        {urgent && <EmergencyAlert locale={locale} />}
        <p lang="zh-CN">以下为患者自述，请与患者核对。</p>
        <p lang="en">Patient-reported information. Please confirm together.</p>
        <Summary lines={lines} />
        <EmergencyLink />
      </dialog>
    </div>
  );
}

export function VisitCard({ locale, phrasesOnly = false, ...cardProps }:
  CardProps & { phrasesOnly?: boolean }) {
  const t = wording(locale);
  return (
    <div className="vc-page page-stack">
      <div className="page-heading">
        <h1>{phrasesOnly ? t("At the hospital", "现场沟通常用语") : t("Bilingual visit card", "双语就诊沟通卡")}</h1>
        <EmergencyLink />
      </div>
      {phrasesOnly ? (
        <>
          <p>{t("Tap to show a question in both languages. Staff can select and confirm a reply on this screen.",
            "点选问句即可大字出示双语内容，工作人员可在同一屏幕选择并确认回复。")}</p>
          <PhraseBook locale={locale} />
          <a className="back-link" href="/card">{t("Make a bilingual visit card", "制作双语就诊沟通卡")}</a>
          <a className="back-link" href="/conversation">{t("Open bilingual conversation", "打开双语对话")}</a>
        </>
      ) : (
        <>
          <p>{t("Select what applies, then show your screen. Leaving or reloading this page clears your card.",
            "选择符合的内容，核对后向医生出示屏幕。离开或刷新本页就会清空卡片。")}</p>
          <CardEditor locale={locale} {...cardProps} />
          <details className="panel vc-extra">
            <summary>{t("Questions to show hospital staff", "向医护人员出示常用问句")}</summary>
            <PhraseBook locale={locale} />
          </details>
        </>
      )}
    </div>
  );
}
