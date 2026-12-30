import { Guangzhou } from "./Guangzhou";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Emergency, examples, LookupResult } from "./CareHome";
import type { LookupProps } from "./CareHome";
import { guide, urgentCue } from "./careApi";
import { getCareCapabilities } from "./careTransport";
import { DeepSeekNotice } from "./DeepSeekNotice";
import { Icon } from "./Icons";
import { VoiceInput } from "./VoiceInput";
import { canRecord } from "./voiceCapture";
import { getRecognition } from "./speech";
import { symptomLabels } from "./visitCardData";
import { askForHelp } from "./conversationPhrases";
import type { Guidance, Step } from "./visitNeeds";
import "./visitStart.css";

const needs = {
  symptom: { icon: "stethoscope", title: ["I need to see a doctor", "我想看医生"],
    hint: ["Check which department to ask for", "描述症状，核对挂号科室"], url: "" },
  companion: { icon: "companions", title: ["I need a companion", "我需要有人陪我去"],
    hint: ["Find a free volunteer", "按语言和时间找免费志愿者"], url: "/companions?help=1" },
  conversation: { icon: "phrases", title: ["I’m at the hospital", "我已经到医院了"],
    hint: ["Translate speech and text", "中英语音和文字双向翻译"], url: "/conversation" },
  registration: { icon: "guide", title: ["It’s my first visit in China", "我第一次在中国看病"],
    hint: ["Register with a passport", "了解护照建档、挂号和报到"], url: "/guide" },
} as const;

function Choices({ en, describe, choosing, offline }: { en: boolean; describe: () => void; choosing: boolean; offline: boolean }) {
  return <div className="needs-list">{Object.values(needs).map((item, index) => {
    const content = <>
      <span className="needs-symbol">{choosing ? index + 1 : <Icon name={item.icon} size={26}/>}</span>
      <span><strong>{item.title[en ? 0 : 1]}</strong><small>{item.hint[en ? 0 : 1]}</small></span>
      <Icon name="next" size={19}/>
    </>;
    if (offline && item === needs.companion) return <a key={item.icon} href="/phrases">
      <span className="needs-symbol"><Icon name="companions" size={26}/></span>
      <span><strong>{en ? "Ask staff for help" : "向现场人员求助"}</strong>
        <small>{en ? "Offline · Volunteer search needs a connection" : "离线可用求助问句，查询志愿者需要联网"}</small></span>
      <Icon name="next" size={19}/>
    </a>;
    return item.url ? <a key={item.icon} href={item.url}>{content}</a>
      : <button key={item.icon} type="button" onClick={describe}>{content}</button>;
  })}</div>;
}

function Tools({ en }: { en: boolean }) {
  return <div className="needs-tools">
    <a href="/card"><Icon name="card"/>{en ? "Bilingual visit card" : "双语就诊卡"}</a>
    <a href="/departments"><Icon name="department"/>{en ? "Department lookup" : "科室查询"}</a>
    <a href="/phrases"><Icon name="language"/>{en ? "Hospital phrases" : "现场问句"}</a>
  </div>;
}

type Capabilities = Awaited<ReturnType<typeof getCareCapabilities>>;
const local: Capabilities = { provider: "local", deepseekVoice: false, kokoro: false };
type Turn = { step: Step; quote?: string; answer?: Guidance };
const first: Turn = { step: "start" };

export function VisitStart(props: LookupProps) {
  const { locale } = props;
  const en = locale === "en";
  const t = (a: string, b: string) => en ? a : b;
  const [cap, setCap] = useState(local);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [turn, setTurn] = useState<Turn>(first);
  const [text, setText] = useState("");
  const [message, setMessage] = useState<"voice" | "draft" | "unavailable">();
  const [recording, setRecording] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [pending, setPending] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const current = useRef<AbortController | undefined>(undefined);
  const { step, quote, answer } = turn;
  const kind = answer?.kind;
  const urgent = urgentCue(text) || kind === "emergency";
  const tooLong = text.length > 240;
  const input = text.trim();
  const firstScreen = step === "start" && !answer;
  const route = kind === "registration" || kind === "conversation" || kind === "companion" ? needs[kind] : null;
  const result = answer && (kind === "review" || kind === "private" || kind === "blocked" ||
    (kind === "symptom" && answer.phrases.length)) ? answer : null;
  const providerName = cap.provider === "openai" ? "OpenAI" : "DeepSeek";
  const canSpeak = !offline && ((cap.deepseekVoice && canRecord()) || !!getRecognition());

  function cancel() {
    current.current?.abort();
    current.current = undefined;
    setPending(false);
    setAuthorized(false);
    setRecording(false);
  }
  function edit(text: string) {
    cancel();
    setText(text);
    setMessage(undefined);
  }
  function next(turn: Turn, draft = "") {
    edit(draft);
    setTurn(turn);
  }

  useEffect(() => {
    let load: AbortController | undefined;
    function refresh() {
      load?.abort();
      cancel();
      setOffline(!navigator.onLine);
      setCap(local);
      if (navigator.onLine) {
        const controller = new AbortController();
        load = controller;
        void getCareCapabilities(controller.signal).then(data => {
          if (!controller.signal.aborted) setCap(data);
        }).catch(() => {});
      }
    }
    function hide() { if (document.hidden) cancel(); }
    function clear() { flushSync(() => next(first)); }
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    window.addEventListener("pagehide", clear);
    document.addEventListener("visibilitychange", hide);
    return () => {
      load?.abort();
      current.current?.abort();
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      window.removeEventListener("pagehide", clear);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  useLayoutEffect(() => {
    if (!editor.current) return;
    editor.current.style.height = "auto";
    editor.current.style.height = Math.min(126, editor.current.scrollHeight) + "px";
  }, [text, recording, locale, turn]);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    if (panel.current && panel.current.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
  }, [turn]);
  useEffect(() => {
    if (urgent) panel.current?.scrollIntoView({ block: "start" });
  }, [urgent]);

  async function submit() {
    if (!input || tooLong || pending || current.current || recording || offline || urgent) return;
    const controller = new AbortController();
    current.current = controller;
    setPending(true);
    setMessage(undefined);
    setAuthorized(false);
    editor.current?.blur();
    try {
      const reply = await guide(input, step, controller.signal, authorized ? cap.provider : "local");
      if (controller.signal.aborted) return;
      next({
        step: reply.kind === "symptom" ? "symptom" : "need",
        answer: reply, quote: reply.kind === "private" || reply.kind === "emergency" ? "" : input,
      });
    } catch {
      if (!controller.signal.aborted) setMessage("unavailable");
    } finally {
      if (current.current === controller) { current.current = undefined; setPending(false); }
    }
  }
  const source = answer?.source === "ai" ? t("AI assisted", "AI 辅助") : t("CarePath", "穗医通行");
  const askSymptom = () => next({ step: "symptom" }, text);
  const prompt = firstScreen ? t("Not feeling well?", "身体不舒服？")
    : step === "symptom" ? t("What’s bothering you?", "哪里不舒服？")
      : t("What would help you most?", "您现在最需要什么帮助？");
  const placeholder = step === "symptom" ? t("Describe a symptom…", "例如，我牙疼两天了…")
    : firstScreen ? t("How can we help?", "需要什么帮助？") : t("Type your reply…", "输入回复或序号…");
  const choices = <Choices en={en} describe={askSymptom} choosing={step === "need"} offline={offline}/>;
  const composer = <form onSubmit={e => { e.preventDefault(); void submit(); }} className="needs-form">
    {recording ? <VoiceInput language={locale} deepseek={cap.deepseekVoice && canRecord()}
      onCancel={() => setRecording(false)} onDraft={draft => { edit(draft); setMessage("draft"); }}
      onFailure={reason => {
        setRecording(false);
        if (reason === "denied" || reason === "empty" || reason === "micError") setMessage("voice");
        else next({ step, answer: { kind: reason, source: "local", phrases: [], department: null } });
      }}/> :
      <div className="needs-entry">
        <textarea ref={editor} rows={1} dir="auto" autoComplete="off" spellCheck={false}
          value={text} onChange={e => edit(e.target.value)} placeholder={placeholder} aria-label={placeholder}
          aria-invalid={tooLong} onKeyDown={e => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.shiftKey) {
              e.preventDefault(); void submit();
            }
          }}/>
        {input && <button type="button" onClick={() => edit("")} aria-label={t("Clear input", "清空输入")}><Icon name="close" size={18}/></button>}
        {!input && !offline && <button type="button" className="needs-mic" aria-label={t("Speak", "语音输入")}
          onClick={() => { setMessage(canSpeak ? undefined : "voice"); if (canSpeak) setRecording(true); }}>
          <Icon name="mic" size={23}/></button>}
        {pending ? <button type="button" onClick={cancel} aria-label={t("Cancel", "取消")}><Icon name="stop"/></button>
          : <button className="needs-send" type="submit" disabled={!input || offline || tooLong || urgent}
              aria-label={t("Continue", "继续")}><Icon name="arrow" size={23}/></button>}
      </div>}
    {!recording && !urgent && <>
      {pending && <p role="status">{t("Checking your message…", "正在核对您的描述…")}</p>}
      {tooLong && <p role="alert">{t("Please keep this message within 240 characters.", "请将本句控制在 240 字以内。")}</p>}
      {offline ? <p role="status">{t("Offline. Use your visit card or saved phrases below.", "已离线，您可以使用下方就诊卡或已缓存的常用语。")}</p>
        : message === "unavailable" && <p role="status">{t("No response. Ask staff directly or use your card or phrases below.", "暂时无法识别，请向工作人员求助，或使用下方的就诊卡和常用语。")}</p>}
      {message === "voice" && <p role="status">{t("Voice unavailable. Type or choose an option below.", "无法录入语音，请打字或选择下方选项。")}</p>}
      {message === "draft" && <p role="status">{t("Check the transcript before continuing.", "请核对转写内容，再继续。")}</p>}
      {!pending && input && !tooLong && cap.provider !== "local" && !offline &&
        <div className="needs-privacy">
          <label className="check"><input type="checkbox" checked={authorized} onChange={e => setAuthorized(e.currentTarget.checked)}/>
            {t("Use " + providerName + " for this reply only", "同意仅将本句发给 " + providerName + " 辅助理解")}
          </label>
          {cap.provider === "deepseek" && <DeepSeekNotice en={en}/>}
        </div>}
      {input && !offline && !pending && <p className="needs-tip">{t("Omit names and IDs. CarePath receives only this reply and the current step.", "请勿输入姓名或证件信息。本站仅接收本句和当前步骤。")}</p>}
    </>}
  </form>;

  return <section className="visit-start">
    <div className="needs-panel" ref={panel} tabIndex={-1} aria-label={t("Visit help", "就医求助")}>
      {!firstScreen && <div className="needs-top">
        <button type="button" onClick={() => next(first)}><Icon name="back" size={17}/>{t("Start over", "重新开始")}</button>
        <span>{source}</span>
      </div>}
      {urgent ? <div className="needs-body">
        <Emergency locale={locale} urgent/>
        {kind !== "emergency" && composer}
      </div> : result ? <div className="needs-body">
        <LookupResult {...props} voice={cap.kokoro} original={quote || ""} revise={() => next({ step: "symptom" }, quote)}
          result={{ ...result, kind: kind === "private" || kind === "blocked" ? kind
            : result.department ? "department" : result.phrases.length ? "phrases" : "uncertain" }}/>
      </div> : route ? <div className="needs-body">
        {quote && <p className="needs-quote" dir="auto">{quote}</p>}
        <h1>{route.title[en ? 0 : 1]}</h1>
        <p>{route.hint[en ? 0 : 1]}</p>
        {kind === "companion" && <p>{t("We’ll check availability. A volunteer must accept before a visit is confirmed. This won’t book a doctor.",
          "先查询可约时段，志愿者接单后才算约好陪诊。医院挂号需另行办理。")}</p>}
        <a href={route.url} className="button primary">
          {kind === "conversation" ? t("Start bilingual chat", "开始双语对话") : kind === "companion"
            ? t("Check free volunteers", "查看可约志愿者") : t("Open registration checklist", "查看挂号清单")}<Icon name="arrow"/>
        </a>
        <button className="button secondary" onClick={() => next({ step: "need" })}>{t("I need different help", "我需要其他帮助")}</button>
      </div> : <>
        <div className={firstScreen ? "needs-hero" : "needs-body"}>
          {firstScreen && <Guangzhou/>}
          {quote && <p className="needs-quote" dir="auto">{quote}</p>}
          <div className="needs-copy">
            {firstScreen && <p className="needs-place"><span/>{t("Guangzhou · Visit support", "广州 · 公益就医助手")}</p>}
            <h1>{prompt}</h1>
            <p>{firstScreen ? t("Tell us what you need in English or Chinese.", "用中文或英文，告诉我们您需要什么帮助。")
              : step === "symptom" ? t("Describe one symptom and when it started. You can check the wording before asking staff about a department.",
                "请描述一种不适和持续时间。您可以先核对原话，再向分诊人员核实科室。")
                : t("Choose an option, type its number, or describe what you need.", "点选下方选项、输入序号，或直接说说您需要的帮助。")}</p>
          </div>
          {composer}
          {!recording && step === "symptom" && <div className="sample-options">{examples.map(id =>
            <button key={id} type="button" onClick={() => edit(symptomLabels[id][en ? 0 : 1])}>{symptomLabels[id][en ? 0 : 1]}</button>)}</div>}
          {!recording && step === "symptom" && <button className="needs-return" type="button" onClick={() => next({ step: "need" })}>
            {t("I’m not sure how to describe it", "我不知道怎么描述")}</button>}
        </div>
        {step !== "symptom" && !recording && !pending && choices}
        {!recording && !pending && (step === "need" || offline || message === "unavailable") &&
          <button className="needs-offer" type="button" onClick={() => props.startChat(askForHelp)}>
            <span>{t("Ask staff in chat", "用双语对话求助")}<Icon name="arrow" size={18}/></span>
            <strong lang="zh-CN">{askForHelp[1]}</strong>
            <span lang="en">{askForHelp[0]}</span>
          </button>}
      </>}
    </div>
    {!urgent && !recording && !pending && <Tools en={en}/>}
    <p className="needs-mission"><Icon name="heart" size={16}/>{t("Community pilot · No platform fee. Hospital and third-party fees are separate.",
      "公益试点 · 平台免费，医院及第三方服务费用另计。")}</p>
  </section>;
}
