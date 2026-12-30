import { DeepSeekNotice } from "./DeepSeekNotice";
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "./Icons";
import type { Locale } from "./copy";
import type { CareMode } from "./careApi";
import { translate, urgentCue } from "./careApi";
import { makePhrasebook, patientPhrases, splitNumbers, staffPhrases } from "./conversationPhrases";
import { getCareCapabilities } from "./careTransport";
import { HoldToTalk } from "./HoldToTalk";
import { playLine, supportsSiteVoice } from "./chatPlayback";
import { chatLimit, detectLanguage, emptyDesk, lineLimit, other, updateDesk } from "./visitChat";
import type { Action, Chat, Desk, Message } from "./visitChat";
import { canRecord } from "./voiceCapture";
import { readOnDevice } from "./speech";
import { phraseGroups, symptomLabels } from "./visitCardData";
import type { Pair } from "./visitCardData";
import "./conversation.css";

const groups = [
  { name: ["Patient", "患者"], phrases: patientPhrases },
  { name: ["Staff", "医护人员"], phrases: staffPhrases },
  ...phraseGroups,
  { name: ["Symptoms", "症状"], phrases: Object.values(symptomLabels) },
];
const lookup = makePhrasebook(groups.flatMap(group => group.phrases));
const sources = {
  phrasebook: ["Offline phrase", "离线常用语"],
  local: ["CarePath dictionary", "本站词表"],
  deepseek: ["DeepSeek translation", "DeepSeek 翻译"],
  openai: ["OpenAI translation", "OpenAI 翻译"],
} satisfies Record<CareMode | "phrasebook", Pair>;

const messages = {
  denied: ["Microphone access is off. Type or pick a phrase, or enable it in browser settings.", "麦克风权限已关闭。请打字、选择常用语，或在浏览器设置中开启权限。"],
  empty: ["No speech detected. Try again or type.", "没听清，请重试或打字。"],
  micError: ["Voice input isn’t available. Type or pick a phrase.", "语音输入暂不可用，请打字或选择常用语。"],
  playback: ["No local voice is available. Show the text instead.", "本机暂时无法朗读，请出示文字。"],
  deepseekDraft: ["DeepSeek transcript. Check the wording, numbers and timing before translating.", "DeepSeek 转写草稿。请先核对措辞、数字和时间，再翻译。"],
  draft: ["Check the transcript and edit before translating.", "请核对转写文字，修改后再翻译。"],
  private: ["Remove identifying details such as names, phone numbers or ID numbers.", "请删除姓名、手机号、证件号等身份信息。"],
  blocked: ["No diagnosis, treatment advice, hospital suggestions or directions. Ask staff directly.", "不提供诊断、治疗意见、医院推荐或路线，请直接询问工作人员。"],
  review: ["Ask a clinician or an interpreter to check this in person. No translation shown.", "请医护人员或口译员当面核实这句话，此处不显示译文。"],
  unavailable: ["Couldn’t translate this sentence. Choose a phrase with + or ask for an interpreter.", "暂时无法翻译这句话，请点加号选择常用语或寻求口译帮助。"],
} satisfies Record<string, Pair>;
type Alert = keyof typeof messages | "emergency";

type Props = { locale: Locale; switchLanguage: () => void; initialQuestion?: Pair };
type Sheet = "chats" | "phrases" | "settings" | "confirm" | "remove";
type Capabilities = Awaited<ReturnType<typeof getCareCapabilities>>;
const local: Capabilities = { provider: "local", deepseekVoice: false, kokoro: false };

export function Conversation({ locale, switchLanguage, initialQuestion }: Props) {
  const [desk, dispatch] = useReducer(updateDesk, undefined, () => emptyDesk());
  const [cap, setCap] = useState(local);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [deviceOnly, setDeviceOnly] = useState(false);

  useEffect(() => {
    let load: AbortController | undefined;
    function refresh() {
      load?.abort();
      setOffline(!navigator.onLine);
      setCap(local);
      if (!navigator.onLine) return;
      const controller = new AbortController();
      load = controller;
      void getCareCapabilities(controller.signal).then(data => {
        if (!controller.signal.aborted) setCap(data);
      }).catch(() => {});
    }
    const wipe = () => flushSync(() => dispatch({ type: "clearAll" }));
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    window.addEventListener("pagehide", wipe);
    return () => {
      load?.abort();
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      window.removeEventListener("pagehide", wipe);
    };
  }, []);

  const chat = desk.chats.find(c => c.id === desk.selected)!;
  return <VisitThread key={chat.id} {...{ locale, switchLanguage, initialQuestion, chat, desk, dispatch, cap, offline, deviceOnly, setDeviceOnly }} />;
}

function VoiceLine({ value, lang, playing, disabled, play, site }: {
  value: string; lang: Locale; playing: boolean; disabled: boolean; play: () => void; site: boolean;
}) {
  const english = lang === "en";
  const name = playing ? (english ? "Stop" : "停止朗读")
    : english ? (site ? "Read English via CarePath" : "Read English on device")
      : (site ? "通过本站朗读中文" : "本机朗读中文");
  return <button type="button" className="chat-line" lang={lang} onClick={play}
    disabled={disabled} aria-pressed={playing} title={name}>
    <span>{splitNumbers(value).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part)}</span>
    <span className="sound-icon"><span className="chat-sr">{name}</span>
      <Icon name={playing ? "stop" : "speaker"} size={18}/></span>
  </button>;
}

function VisitThread({ chat, desk, dispatch, locale, switchLanguage, initialQuestion, cap, offline, deviceOnly, setDeviceOnly }: Props & {
  chat: Chat; desk: Desk; dispatch: (value: Action) => void; cap: Capabilities;
  offline: boolean; deviceOnly: boolean; setDeviceOnly: (value: boolean) => void;
}) {
  const en = locale === "en";
  const t = (a: string, b: string) => en ? a : b;
  const latest = chat.lines.at(-1);
  const [language, setLanguage] = useState<Locale>(latest ? other(latest.language) : locale);
  const [manual, setManual] = useState(false);
  const [text, setText] = useState(() => initialQuestion?.[en ? 0 : 1] ?? "");
  const [suggestion, setSuggestion] = useState(initialQuestion);
  const [alert, setAlert] = useState<Alert>();
  const [sheet, setSheet] = useState<Sheet>();
  const [reading, setReading] = useState<string>();
  const [recording, setRecording] = useState(false);
  const [pending, setPending] = useState(false);
  const [category, setCategory] = useState(0);
  const request = useRef<AbortController | undefined>(undefined);
  const silence = useRef<(() => void) | undefined>(undefined);
  const scroll = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const shell = useRef<HTMLElement>(null);
  const urgent = urgentCue(text) || alert === "emergency";
  const original = text.trim();
  const english = language === "en";
  const say = (a: string, b: string) => english ? a : b;
  const tooLong = text.length > 240;
  const full = chat.lines.length >= lineLimit;
  // The visit summary can pass a reviewed bilingual question. Editing invalidates the paired text.
  const match = !urgent && !tooLong && (suggestion && text === suggestion[english ? 0 : 1]
    ? suggestion[english ? 1 : 0] : lookup(text, language));
  const site = !deviceOnly && cap.kokoro && !offline;
  const ai = cap.provider !== "local" && !offline && !match && !!original && !urgent && !tooLong;
  const provider = cap.provider === "deepseek" ? "DeepSeek" : "OpenAI";
  const disabled = pending || recording || !!sheet;
  const canSend = !disabled && !urgent && !tooLong && !full && original && (match || !offline);
  const name = (id: number) => t("Visit chat ", "就诊对话 ") + id;

  const stop = useCallback(() => {
    silence.current?.();
    silence.current = undefined;
    setReading(undefined);
  }, []);
  const cancel = useCallback(() => {
    request.current?.abort();
    request.current = undefined;
    setPending(false);
    stop();
  }, [stop]);

  useLayoutEffect(() => {
    const suspend = () => { if (document.hidden || !navigator.onLine) cancel(); };
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport || !shell.current) return;
      const log = scroll.current;
      const atEnd = log && log.scrollHeight - log.scrollTop - log.clientHeight < 30;
      shell.current.style.setProperty("--chat-height", viewport.height + "px");
      if (log && atEnd) log.scrollTop = log.scrollHeight;
      shell.current.style.setProperty("--chat-top", viewport.offsetTop + "px");
    };
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    document.addEventListener("visibilitychange", suspend);
    window.addEventListener("offline", suspend);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      document.removeEventListener("visibilitychange", suspend);
      window.removeEventListener("offline", suspend);
      request.current?.abort();
      silence.current?.();
    };
  }, [cancel]);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [chat.lines.length, pending, urgent]);
  useLayoutEffect(() => {
    const area = editor.current;
    if (area) {
      area.style.height = "auto";
      area.style.height = Math.min(104, area.scrollHeight) + "px";
    }
  }, [text]);
  useLayoutEffect(() => {
    if (sheet && !dialog.current?.open) dialog.current?.showModal();
    if (!sheet) dialog.current?.close();
  }, [sheet]);

  function open(which: Sheet) {
    cancel();
    setSheet(which);
  }
  function edit(value: string, selected?: Locale) {
    cancel();
    setSuggestion(undefined);
    setText(value);
    setAlert(undefined);
    if (selected || !manual) setLanguage(selected ?? detectLanguage(value, language));
    if (!value || selected) setManual(false);
  }
  function change(lang: Locale) {
    stop();
    setLanguage(lang);
    setManual(true);
    setAlert(undefined);
  }
  function play(key: string, value: string, lang: Locale) {
    stop();
    if (reading === key) return;
    setReading(key);
    setAlert(current => current === "playback" ? undefined : current);
    silence.current = playLine(value, lang, site, ok => {
      setReading(undefined);
      if (!ok) setAlert(current => current ?? "playback");
    }, readOnDevice);
  }
  async function send(useAI: boolean) {
    if (!canSend || request.current || (useAI && !ai)) return;
    const mode = useAI ? cap.provider : "local";
    stop();
    setAlert(undefined);
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    editor.current?.blur();
    try {
      const result = match ? { kind: "translated" as const, translation: match, source: "local" }
        : await translate(original, language, controller.signal, mode);
      if (controller.signal.aborted) return;
      if (result.kind !== "translated") { setAlert(result.kind); return; }
      if (!result.translation || urgentCue(result.translation)) { setAlert("review"); return; }
      const source = match ? "phrasebook" : result.source === "ai" ? mode : "local";
      dispatch({ type: "append", id: chat.id,
        line: { language, original, translated: result.translation, source, time: Date.now() } });
      setText("");
      setSuggestion(undefined);
      setManual(false);
      setLanguage(other(language));
    } catch {
      if (!controller.signal.aborted) setAlert("unavailable");
    } finally {
      if (controller === request.current) {
        request.current = undefined;
        setPending(false);
      }
    }
  }

  function bubble(line: Message, index: number) {
    const time = new Date(line.time);
    return <article key={index} className={"bubble " + (line.language === "en" ? "outgoing" : "incoming")}>
      {([line.language, other(line.language)] as const).map((lang, side) => {
        const key = index + "-" + side;
        const value = side ? line.translated : line.original;
        return <VoiceLine key={key} {...{ lang, value, disabled }} site={site && supportsSiteVoice(value, lang)} playing={reading === key}
          play={() => play(key, value, lang)} />;
      })}
      <footer><span>{sources[line.source][en ? 0 : 1]}</span>
        <time dateTime={time.toISOString()}>{time.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false })}</time>
      </footer>
    </article>;
  }
  const newChat = () => {
    cancel();
    if (desk.chats.length >= chatLimit) open("chats");
    else dispatch({ type: "new" });
  };
  const starters = english
    ? [patientPhrases[1], patientPhrases[2], patientPhrases[15]] : staffPhrases.slice(0, 3);
  const voiceTip = offline ? say("Offline · Choose a phrase with +", "离线 · 点加号选择常用语")
    : cap.deepseekVoice && canRecord() ? say("Ask permission first · Hold to record, release to review", "请先征得同意 · 按住录音，松开预览")
    : say("Tap the microphone for voice options", "轻点麦克风查看语音选项");

  return <section ref={shell} className="visit-chat">
    <header className="chat-head">
      <a className="chat-icon" href="/" aria-label={t("Home", "首页")}><Icon name="back" size={24}/></a>
      <button className="thread-title" type="button" onClick={() => open("chats")} disabled={recording}>
        <span className="chat-avatar"><Icon name="phrases" size={22}/></span>
        <span><strong>{name(chat.id)} <Icon name="down" size={15}/></strong><small>English ⇄ 中文</small></span>
      </button>
      <a className="chat-sos" href="tel:120" aria-label={t("Emergency call 120", "紧急求助拨打120")}>120</a>
      <button className="chat-icon" type="button" disabled={recording} onClick={newChat}
        aria-label={t("New chat", "新建对话")} title={t("New chat", "新建对话")}><Icon name="addChat" size={23}/></button>
      <button className="chat-icon chat-more" type="button" disabled={recording} onClick={() => open("settings")}
        aria-label={t("Chat settings", "对话设置")}><Icon name="more" size={22}/></button>
    </header>
    <div ref={scroll} className="chat-history" role="log" aria-label={t("Conversation", "对话记录")} aria-live="polite">
      <div className="chat-date">{new Date().toLocaleDateString(locale, { weekday: "long", month: "short", day: "numeric" })}</div>
      <div className="chat-safety"><Icon name="privacy" size={15}/>
        {t("Leaving clears all chats. Check numbers together.", "本页临时对话，离开即清空。请共同核对数字和时间。")}
        {site && <span>{t("Tap a line to send just that line to CarePath for speech.", "点读时仅将所点的这一行发至本站合成语音。")}</span>}
      </div>
      {!urgent && suggestion && <p className="chat-safety">{t("Check the draft below before sending.", "请核对下方问句草稿再发送。")}</p>}
      {!urgent && !chat.lines.length && !pending && !suggestion && <div className="chat-greeting">
        <div className="greeting-mark"><Icon name="language" size={30}/></div>
        <h1>{say("Talk with staff", "与患者沟通")}</h1>
        <p>{say("Send one sentence, then pass the phone.", "每次发一句，再把手机递给对方。")}</p>
        <div className="chat-starters">
          {starters.map(pair => <button key={pair[0]} type="button" disabled={disabled}
            onClick={() => edit(pair[english ? 0 : 1])}>{pair[english ? 0 : 1]}<Icon name="arrow" size={16}/></button>)}
        </div>
      </div>}
      {!urgent && chat.lines.map(bubble)}
      {pending && <p className="chat-wait" role="status">{say("Translating…", "正在翻译…")}</p>}
    </div>
    <div className="chat-composer" lang={language}>
      {urgent ? <div role="alert" className="chat-risk">
        <a href="tel:120">Call 120 now · 立即拨打 120</a>
        <p>请帮我拨打 120，我需要急救。</p><p>Please call 120 for me. I need emergency help.</p>
        <button type="button" onClick={() => edit("")}>{say("Clear", "清空")}</button>
      </div> : <>
        {alert && <p className="chat-warning" role="status">{messages[alert][english ? 0 : 1]}</p>}
        {tooLong && <p className="chat-warning" role="alert">{say("Limit one sentence to 240 characters.", "请将原文限制在 240 字以内。")}</p>}
        {full && <button type="button" className="chat-warning" onClick={newChat}>
          {say("60 messages reached. Start a new chat.", "已有 60 条消息，点此新建对话。")}</button>}
        <div className="chat-tools">
          <div role="group" aria-label={t("Speaker", "说话语言")}>
            {(["en", "zh-CN"] as const).map(lang => <button type="button" key={lang}
              disabled={disabled} onClick={() => change(lang)} aria-pressed={lang === language}>
              {lang === "en" ? "English" : "中文"}
            </button>)}
          </div>
          <button className="voice-choice" type="button" disabled={disabled} onClick={() => open("settings")}>
            <Icon name="speaker" size={16}/>{site ? say("Site voice", "本站人声") : say("Device", "本机朗读")}
          </button>
        </div>
      </>}
      {!urgent && ai && !pending && <div className="chat-authorization">
        {cap.provider === "deepseek" && <DeepSeekNotice en={english} />}
        <button type="button" className="chat-authorize" disabled={!canSend} onClick={() => send(true)}>
          {say("Send this line to " + provider + " for translation", "同意将本句发送给 " + provider + " 翻译")}<Icon name="send" size={17}/>
        </button>
      </div>}
      <div className="chat-input">
        <button className="chat-icon" type="button" disabled={disabled || urgent || full}
          aria-label={say("Common phrases", "常用语")} onClick={() => { setCategory(english ? 0 : 1); open("phrases"); }}>
          <Icon name="plus" size={24}/>
        </button>
        <textarea aria-label={say("Message in English", "中文消息")} placeholder={say("Message", "输入消息")}
          rows={1} ref={editor} autoComplete="off" spellCheck={false} readOnly={recording || full}
          value={text} onChange={e => edit(e.currentTarget.value)} aria-invalid={tooLong}
          onKeyDown={e => {
            if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey && !ai) {
              e.preventDefault(); void send(false);
            }
          }} />
        {pending || urgent || tooLong ? <button type="button" className="chat-icon" onClick={() => edit(pending ? text : "")}
          aria-label={say("Cancel", "取消")}><Icon name="close"/></button> :
          original ? <button className={ai ? "chat-dictionary" : "chat-send"} type="button" disabled={!canSend}
            aria-label={ai ? say("Use site dictionary only", "仅使用本站词表") : say("Send and translate", "发送并翻译")}
            onClick={() => send(false)}>{ai ? say("Dictionary", "词表") : <Icon name="send" size={21}/>}</button> :
          <HoldToTalk deepseek={cap.deepseekVoice} disabled={offline || pending || full || !!sheet} language={language}
            onBusy={busy => { if (busy) stop(); setRecording(busy); }}
            onFailure={reason => { edit(""); setAlert(reason); }}
            onDraft={(draft, ai) => { edit(draft, detectLanguage(draft, language)); setAlert(ai ? "deepseekDraft" : "draft"); }} />}
      </div>
      {!urgent && <p className="chat-tip">{!original ? voiceTip : match ? say("Translates on this device", "这句话在本机翻译")
        : offline ? say("Choose an offline phrase with +", "离线时请点加号选择常用语")
        : say("Omit personal details. Dictionary uses CarePath.", "请勿输入身份信息。词表由本站处理。")}</p>}
    </div>
    <dialog className="chat-dialog" ref={dialog} aria-labelledby="chat-dialog-title" onCancel={() => setSheet(undefined)}>
      <header><h2 id="chat-dialog-title">{sheet === "phrases" ? t("Common phrases", "常用语") : sheet === "chats" ? t("Your chats", "本次对话")
        : sheet === "remove" ? t("Delete this chat?", "删除当前对话？")
        : sheet === "confirm" ? t("Clear all chats?", "清空所有对话？") : t("Chat settings", "对话设置")}</h2>
        <button type="button" className="chat-icon" onClick={() => setSheet(undefined)} aria-label={t("Close", "关闭")}><Icon name="close"/></button>
      </header>
      {sheet === "chats" && <>
        <p>{t("Only sent messages are kept when switching chats. Leaving the page clears all chats.", "切换对话仅保留已发送的消息，离开此页即清空全部对话。")}</p>
        {desk.chats.map(c => <button type="button" key={c.id} aria-pressed={c.id === chat.id} onClick={() => {
          dispatch({ type: "select", id: c.id }); setSheet(undefined);
        }}>{name(c.id)} · {c.lines.length} {t("messages", "条消息")}</button>)}
        {desk.chats.length < chatLimit ? <button type="button" onClick={newChat}>＋ {t("New chat", "新建对话")}</button>
          : <p>{t("Delete a chat before starting another.", "已达上限，请先删除一个对话。")}</p>}
        <button type="button" className="chat-delete" onClick={() => open("remove")}>
          {t("Delete ", "删除")}{name(chat.id)}</button>
      </>}
      {sheet === "phrases" && <>
        <select aria-label={t("Category", "分类")} value={category} onChange={e => setCategory(Number(e.target.value))}>
          {groups.map((group, i) => <option key={i} value={i}>{group.name[en ? 0 : 1]}</option>)}
        </select>
        {groups[category].phrases.map(pair => <button type="button" key={pair[0]} onClick={() => {
          edit(pair[english ? 0 : 1], language); setSheet(undefined);
        }}>{pair[english ? 0 : 1]}<small>{pair[english ? 1 : 0]}</small></button>)}
      </>}
      {sheet === "settings" && <>
        <p>{t("Tap the original or translation to hear that language. Check medicines, instructions and consent with an interpreter.",
          "轻点原文或译文，分别朗读对应语言。用药、医嘱和知情同意请找口译人员当面核实。")}</p>
        {cap.kokoro && <button type="button" aria-pressed={!deviceOnly} onClick={() => setDeviceOnly(!deviceOnly)}>
          {t("CarePath natural voice", "本站自然人声")} · {deviceOnly ? t("Off", "关") : t("On", "开")}
          <small>{t("Sends only the line you tap to CarePath for Kokoro speech. Turn off for device voices only.",
            "开启后仅将点选的这一行发送到本站，由 Kokoro 合成。关闭后仅用设备声音。")}</small></button>}
        <button type="button" onClick={switchLanguage}>{en ? "切换为中文界面" : "Switch to English"}</button>
        <button type="button" onClick={() => open("chats")}>{t("Switch chat", "切换对话")}</button>
        <button type="button" className="chat-delete" onClick={() => open("confirm")}>{t("Clear all chats", "清空全部对话")}</button>
      </>}
      {sheet === "remove" && <>
        <p>{t("This will delete all messages in ", "将删除以下对话的全部消息 · ")}{name(chat.id)}</p>
        <button type="button" className="chat-delete" onClick={() => dispatch({ type: "remove", id: chat.id })}>
          {t("Delete this chat", "确认删除")}</button>
      </>}
      {sheet === "confirm" && <>
        <p>{t("Messages and drafts in every chat will be removed from this phone.", "将清除本页所有临时对话和草稿。")}</p>
        <button type="button" className="chat-delete" onClick={() => dispatch({ type: "clearAll" })}>{t("Clear all", "确认清空")}</button>
      </>}
    </dialog>
  </section>;
}
