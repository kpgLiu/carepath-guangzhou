import { DeepSeekNotice } from "./DeepSeekNotice";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FormEvent } from "react";
import { getCareCapabilities } from "./careTransport";
import { VoiceInput } from "./VoiceInput";
import { canRecord } from "./voiceCapture";
import { consult, urgentCue } from "./careApi";
import type { CareMode, CareResult } from "./careApi";
import type { Locale } from "./copy";
import { Icon } from "./Icons";
import { departmentQuestion, detailText, emptyDetail, knownSymptoms, symptomLabels, validDuration } from "./visitCardData";
import type { Pair, Symptom, SymptomDetail } from "./visitCardData";
import { SymptomFields } from "./VisitCard";
import { staffQuestion, suggestedDetail } from "./visitNeeds";
import { playLine, supportsSiteVoice } from "./chatPlayback";
import { readOnDevice } from "./speech";
import "./care.css";

export type LookupProps = {
  locale: Locale;
  startCard: (symptoms: Symptom[], description: string, detail?: SymptomDetail) => void;
  startChat: (phrase: Pair) => void;
};

const departments = new Map<string, Pair>([
  ["dental", ["Dentistry", "口腔科"]], ["ent", ["Ear, nose and throat (ENT)", "耳鼻咽喉科"]],
  ["skin", ["Dermatology", "皮肤科"]], ["digestive", ["Gastroenterology", "消化内科"]],
  ["respiratory", ["Respiratory medicine", "呼吸内科"]], ["orthopedics", ["Orthopedics", "骨科"]],
]);
export const examples = ["toothache", "rash", "sore_throat", "cough"] as const;
const notices = {
  private: ["Remove personal details, allergies and medicines. Only describe the symptom.",
    "请移除个人信息、过敏史及药物信息，只填写症状。"],
  unavailable: ["Lookup is unavailable. Ask medical staff directly. You can still show a bilingual card.",
    "暂时无法查询。请直接询问医护人员，仍可使用双语就诊卡。"],
  uncertain: ["We can’t safely match a single department. Please ask a triage nurse directly.",
    "无法可靠匹配一个科室，请直接向分诊护士确认。"],
  blocked: ["This tool only looks up department names. It can’t diagnose, treat, suggest hospitals or give directions.",
    "这里只提供科室名称参考，不提供诊断、治疗、医院推荐或路线指引。"],
} as const;

export function Emergency({ locale, urgent }: { locale: Locale; urgent: boolean }) {
  const en = locale === "en";
  return <section className={"emergency-line" + (urgent ? " is-urgent" : "")} role={urgent ? "alert" : undefined}>
    <Icon name="aid" size={22} />
    <div>
      <strong>{en ? "Medical emergency?" : "遇到紧急情况？"} <a href="tel:120">{en ? "Call 120 now" : "立即拨打 120"}</a></strong>
      {urgent && <>
        <p>{en ? "For current warning signs, get emergency help now. Don’t wait for this tool or a companion."
          : "如正出现危险症状，请立即求助，不要等查询结果或陪诊员。"}</p>
        <p lang={en ? "zh-CN" : "en"}>{en ? "请帮我拨打 120，我需要急救。" : "Please call 120 for me. I need emergency help."}</p>
      </>}
    </div>
  </section>;
}


function StaffQuestion({ pair, voice, locale }: { pair: Pair; voice: boolean; locale: Locale }) {
  const en = locale === "en";
  const [playing, setPlaying] = useState<Locale>();
  const [silent, setSilent] = useState(false);
  const cancel = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    const hide = () => { if (document.hidden) { cancel.current?.(); setPlaying(undefined); } };
    document.addEventListener("visibilitychange", hide);
    return () => { cancel.current?.(); document.removeEventListener("visibilitychange", hide); };
  }, []);
  function speak(language: Locale) {
    cancel.current?.();
    if (playing === language) { setPlaying(undefined); return; }
    setPlaying(language);
    setSilent(false);
    const value = pair[language === "en" ? 0 : 1];
    cancel.current = playLine(value, language, voice && supportsSiteVoice(value, language),
      ok => { setPlaying(undefined); setSilent(!ok); }, readOnDevice);
  }
  return <div className="staff-question">
    <p lang="zh-CN">{pair[1]}</p>
    <p lang="en">{pair[0]}</p>
    <div className="sample-options">{(["zh-CN", "en"] as const).map(lang =>
      <button key={lang} type="button" aria-pressed={playing === lang} onClick={() => speak(lang)}>
        <Icon name={playing === lang ? "stop" : "speaker"} size={17} />
        {playing === lang ? (en ? "Stop" : "停止") : lang === "zh-CN" ? (en ? "Play Chinese" : "朗读中文") : (en ? "Play English" : "朗读英文")}
      </button>)}</div>
    {silent ? <small role="status">{en ? "Audio unavailable. Please show the text." : "无法播放，请直接出示文字。"}</small>
      : voice && <small>{en ? "Tap to send just that line to CarePath for speech." : "点读时仅将该行发至本站合成语音。"}</small>}
  </div>;
}

export function LookupResult({ result, locale, startCard, startChat, original, revise, voice }: LookupProps & {
  result: CareResult; original: string; revise: () => void; voice: boolean;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [carry, setCarry] = useState(false);
  const [detail, setDetail] = useState(() => ({ ...emptyDetail(), ...suggestedDetail(original) }));
  const answer = useRef<HTMLElement>(null);
  useEffect(() => { answer.current?.scrollIntoView({ block: "nearest" }); }, [confirmed]);
  const en = locale === "en";
  const t = (a: string, b: string) => en ? a : b;
  const terms = knownSymptoms(result.phrases);
  const single = terms.length === 1;
  const name = single && result.kind === "department" && departments.get(result.department || "");
  const checkedQuestion = name && staffQuestion(terms[0], result.department, name);
  const department = checkedQuestion && name;
  const notice = result.kind === "blocked" || result.kind === "unavailable" || result.kind === "private"
    ? result.kind : "uncertain";
  const again = <button className="button secondary" type="button" onClick={revise}>
    {t("Edit my description", "修改描述")}
  </button>;
  if (terms.length && !confirmed) return <section ref={answer} className="lookup-answer">
    <small>{result.source === "ai" ? t("AI extraction", "AI 提取") : t("CarePath dictionary", "本站词表")}</small>
    <h2>{t("Did we understand you?", "请核对识别结果")}</h2>
    <p className="lookup-original" dir="auto">{original}</p>
    <p>{t("Check the symptom. You can correct or leave out details for your card.",
      "请核对症状。就诊卡所需的时间和部位可以修改或留空。")}</p>
    {single ? <SymptomFields locale={locale} id={terms[0]} detail={detail} update={setDetail} /> :
      terms.map(id => <strong key={id} className="lookup-term">
        <span lang="en">{symptomLabels[id][0]}</span> · <span lang="zh-CN">{symptomLabels[id][1]}</span>
      </strong>)}
    <button className="button primary" type="button" disabled={single && !validDuration(detail.duration)}
      onClick={() => setConfirmed(true)}>
      {department ? t("Confirm and see department", "确认并查看科室") : t("Confirm symptoms", "确认症状")}
    </button>
    {again}
  </section>;

  const question = checkedQuestion || departmentQuestion;
  const extra = single && detailText(detail);
  return <section ref={answer} className="lookup-answer">
    {department ? <>
      <small>{t("Ask staff about", "向分诊人员核实")}</small>
      <h2>{department[en ? 0 : 1]} <span>{department[en ? 1 : 0]}</span></h2>
      <p>{t("Show this question to staff. They can confirm the department and urgency.",
        "请出示以下问句，由医护人员确认科室与紧急程度。")}</p>
    </> : <strong role="status">{notices[notice][en ? 0 : 1]}</strong>}
    {notice !== "private" && <>
      <StaffQuestion pair={question} locale={locale} voice={voice}/>
      {confirmed ? <div className="lookup-carry">
        {extra && <small>{t("Details for your card", "就诊卡补充信息")} · {extra[en ? 0 : 1]}</small>}
        <label className="check"><input type="checkbox" checked={carry} onChange={e => setCarry(e.target.checked)} />
          {t("Include my original words on the card", "同时带入我的原话")}
        </label>
        <button type="button" className="button primary" onClick={() => startCard(terms, carry ? original : "", single ? detail : undefined)}>
          <Icon name="card" />{t("Create my bilingual card", "生成双语就诊卡")}
        </button>
        <button type="button" className="button secondary" onClick={() => setConfirmed(false)}>
          {t("Edit symptom details", "修改症状详情")}
        </button>
      </div> : <a className="button secondary" href="/card">{t("Make a bilingual card", "制作双语就诊卡")}</a>}
      <button className="button secondary" type="button" onClick={() => startChat(question)}>
        <Icon name="phrases"/>{t("Draft this question in chat", "将此问句带入对话草稿")}
      </button>
      <a className="button secondary" href="/companions?help=1"><Icon name="companions"/>{t("Find a free volunteer", "寻找免费陪诊志愿者")}</a>
      <small>{t("Leaving clears this page. No symptoms are sent to volunteers.", "离开即清空本页。不会把症状发送给志愿者。")}</small>
    </>}
    {again}
  </section>;
}

function DepartmentLookup({ locale, startCard, startChat }: LookupProps) {
  const en = locale === "en";
  const [text, setText] = useState("");
  const [mode, setMode] = useState<CareMode>("local");
  const [voice, setVoice] = useState(false);
  const [recordable, setRecordable] = useState(false);
  const [recording, setRecording] = useState(false);
  const [voiceHint, setVoiceHint] = useState<string>();
  const [authorized, setAuthorized] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<CareResult | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  const tooLong = text.length > 240;
  const urgent = urgentCue(text) || result?.kind === "emergency";
  const [offline, setOffline] = useState(!navigator.onLine);

  useEffect(() => {
    const controller = new AbortController();
    void getCareCapabilities(controller.signal).then(({ provider, deepseekVoice, kokoro }) => {
      if (controller.signal.aborted) return;
      setMode(provider);
      setVoice(kokoro);
      setRecordable(deepseekVoice && canRecord());
    }).catch(() => {});
    const suspend = () => {
      if (document.hidden || !navigator.onLine) flushSync(() => {
        setRecording(false);
        setAuthorized(false);
      });
    };
    const track = () => { suspend(); setOffline(!navigator.onLine); };
    document.addEventListener("visibilitychange", suspend);
    const clear = () => flushSync(() => edit(""));
    window.addEventListener("pagehide", clear);
    window.addEventListener("online", track);
    window.addEventListener("offline", track);
    return () => {
      controller.abort();
      request.current?.abort();
      document.removeEventListener("visibilitychange", suspend);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("online", track);
      window.removeEventListener("offline", track);
    };
  }, []);

  function edit(value: string) {
    request.current?.abort();
    setText(value);
    setRecording(false);
    setVoiceHint(undefined);
    setResult(null);
    setPending(false);
    setAuthorized(false);
  }

  async function lookup(event: FormEvent) {
    event.preventDefault();
    if (recording || urgent || tooLong || pending || !text.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setAuthorized(false);
    setPending(true);
    setVoiceHint(undefined);
    setResult(null);
    try {
      const data = await consult("department", text.trim(), controller.signal, authorized ? mode : "local");
      if (!controller.signal.aborted) setResult(data);
    } catch {
      if (!controller.signal.aborted) setResult({ kind: "unavailable", source: "local", department: null, phrases: [] });
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <div className="lookup">
    <div className="lookup-intro">
      <p className="place">{en ? "Guangzhou · Adult outpatient visits" : "广州 · 成人普通门诊"}</p>
      <h1>{en ? "Which department should I ask for?" : "我该挂什么科？"}</h1>
      <p>{en ? "Look up a department name in Chinese and English, then confirm it with a triage nurse."
        : "查找中英文科室名称，向分诊护士出示并确认。"}</p>
    </div>
    <Emergency locale={locale} urgent={urgent} />
    <form className="lookup-form" onSubmit={lookup}>
      <div className="lookup-label">
        <label htmlFor="concern">{en ? "Describe one symptom" : "请描述一种症状"}</label>
        {text && <button type="button" onClick={() => edit("")}>{en ? "Clear" : "清空"}</button>}
      </div>
      <textarea ref={input} id="concern" readOnly={recording} rows={2} value={text} aria-invalid={tooLong} spellCheck={false} autoComplete="off"
        aria-describedby="lookup-privacy" onChange={e => edit(e.currentTarget.value)}
        placeholder={en ? "My tooth has been hurting for two days." : "例如，我这两天牙疼"} />
      {tooLong && <p role="alert" className="notice">{en ? "Limit your description to 240 characters. If symptoms are complex, ask staff directly."
        : "请将描述限制在 240 字以内，情况复杂请直接向医护人员求助。"}</p>}
      {voiceHint && !urgent && <p className="talk-status" role="status">{voiceHint}</p>}
      {recording ? <VoiceInput language={locale} deepseek={recordable} onCancel={() => edit(text)}
        onDraft={(value, ai) => {
          edit(value);
          setVoiceHint((ai ? "DeepSeek · " : "") + (en
            ? "Check the wording, side and timing before continuing." : "请核对措辞、左右侧和时间后再查询。"));
        }}
        onFailure={issue => {
          edit(text);
          if (issue === "micError" || issue === "empty" || issue === "denied") {
            setVoiceHint(en ? "Voice input failed. Check microphone access or type your symptom."
              : "语音录入失败，请检查麦克风权限或直接输入症状。");
            return;
          }
          const kind = issue === "review" ? "uncertain" : issue;
          setResult({ kind, source: "local", department: null, phrases: [] });
        }} /> : <>
        <div className="sample-options">
          {recordable && !offline && !urgent && <button type="button" disabled={pending}
            onClick={() => { edit(text); setRecording(true); }}>
            <Icon name="mic" size={16} /> {en ? "Speak" : "说普通话"}
          </button>}
          {examples.map(id => {
            const label = symptomLabels[id][en ? 0 : 1];
            return <button type="button" key={id} aria-pressed={text === label} onClick={() => edit(label)}>{label}</button>;
          })}
        </div>
        <p className="field-hint" id="lookup-privacy">{en
          ? "Send only symptoms to CarePath. Omit names and IDs. This cannot diagnose or assess urgency."
          : "仅向本站提交症状，请勿填写姓名和证件号。此工具不能诊断或判断缓急。"}</p>
        {mode === "deepseek" && !urgent && <DeepSeekNotice en={en} />}
        {mode !== "local" && !urgent && <label className="check">
          <input type="checkbox" checked={authorized} disabled={pending || !text.trim()}
            onChange={e => setAuthorized(e.currentTarget.checked)} />
          <span>{en ? "I agree to share this full sentence with " : "同意本次将这一句症状原文发给 "}
            {mode === "deepseek" ? "DeepSeek" : "OpenAI"}{en ? " for symptom extraction this time." : " 提取症状。"}</span>
        </label>}
        {!urgent && <button className="button primary" type="submit" disabled={tooLong || !text.trim() || pending}>
          {pending ? (en ? "Checking…" : "正在查询…") : authorized ? (en ? "Identify symptoms with AI" : "用 AI 提取症状")
            : (en ? "Check my description" : "识别症状")}<Icon name="arrow" size={18} />
        </button>}
      </>}
    </form>
    {offline && !urgent && <p role="status">{en ? "Offline. You can still use " : "网络已断开，仍可使用"}
      <a href="/phrases">{en ? "hospital phrases" : "现场问句"}</a></p>}
    {!urgent && result && <LookupResult startChat={startChat} voice={voice} result={result} locale={locale} startCard={startCard}
      original={text.trim()} revise={() => { edit(text); input.current?.focus(); }} />}
  </div>;
}

export function DepartmentPage({ locale, startCard, startChat }: LookupProps) {
  const en = locale === "en";
  const resources = [
    ["phrases", "/phrases", "Hospital phrases", "现场常用问句", "Show a question in Chinese", "向工作人员出示大字问句"],
    ["mic", "/conversation", "Talk with staff", "医患沟通", "English and Mandarin", "英语与普通话互译"],
    ["companions", "/companions?help=1", "Find a free volunteer", "寻找免费陪诊志愿者", "Filter by language and availability", "按语言和可约时间筛选"],
  ] as const;
  return <div className="care-home">
    <DepartmentLookup locale={locale} startCard={startCard} startChat={startChat} />
    <aside className="care-tools">
      <a className="care-card" href="/card">
        <span className="card-heading"><Icon name="card" size={32} /><Icon name="arrow" size={24} /></span>
        <h2>{en ? "Bilingual visit card" : "双语就诊卡"}</h2>
        <p>{en ? "Show your symptoms, allergies and medicines to a clinician." : "把症状、过敏史和用药情况出示给医生。"}</p>
        <span className="card-pair"><span>English</span><span lang="zh-CN">中文</span></span>
      </a>
      <div className="care-links">
        {resources.map(([icon, href, label, zh, sub, subZh]) => <a key={href} href={href}>
          <span className="link-icon"><Icon name={icon} size={23} /></span>
          <span><strong>{en ? label : zh}</strong><small>{en ? sub : subZh}</small></span>
          <Icon name="arrow" size={18} />
        </a>)}
      </div>
    </aside>
  </div>;
}
