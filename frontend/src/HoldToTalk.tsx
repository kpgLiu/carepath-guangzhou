import { useId, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { DeepSeekNotice } from "./DeepSeekNotice";
import { Icon } from "./Icons";
import { Preview, VoiceInput } from "./VoiceInput";
import { transcribe } from "./careTransport";
import type { Locale } from "./copy";
import { holdRecording } from "./holdRecording";
import type { RecordingView, VoiceFailure } from "./holdRecording";
import { getRecognition } from "./speech";
import { canRecord, recordSpeech } from "./voiceCapture";
import "./holdToTalk.css";

type Props = {
  language: Locale;
  disabled: boolean;
  deepseek: boolean;
  onBusy: (active: boolean) => void;
  onDraft: (value: string, ai: boolean) => void;
  onFailure: (reason: VoiceFailure) => void;
};

export function HoldToTalk({ language, disabled, deepseek, onBusy, onDraft, onFailure }: Props) {
  const en = language === "en";
  const recordable = deepseek && canRecord();
  const [view, show] = useState<"choice" | RecordingView>();
  const active = view !== undefined;
  const recording = useRef<ReturnType<typeof holdRecording> | undefined>(undefined);
  const pointer = useRef<number | undefined>(undefined);
  const handled = useRef(false);
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const mic = useRef<HTMLButtonElement>(null);

  function dispose() {
    pointer.current = undefined;
    recording.current?.dispose();
    recording.current = undefined;
  }

  function close() {
    dispose();
    if (panel.current?.contains(document.activeElement)) mic.current?.focus({ preventScroll: true });
    show(undefined);
  }

  function choose() {
    dispose();
    if (!disabled && navigator.onLine && !document.hidden) show("choice");
    else close();
  }

  function fail(reason: VoiceFailure) {
    close();
    onFailure(reason);
  }

  function draft(value: string, ai: boolean) {
    close();
    onDraft(value, ai);
  }

  useLayoutEffect(() => {
    if (!active) return;
    onBusy(true);
    return () => onBusy(false);
  }, [active]);

  useLayoutEffect(() => {
    const visibility = () => { if (document.hidden) close(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    close();
    window.addEventListener("offline", close);
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("keydown", escape);
    return () => {
      dispose();
      window.removeEventListener("offline", close);
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("keydown", escape);
    };
  }, [disabled, language, recordable]);

  useLayoutEffect(() => {
    if (view === "choice" || typeof view === "object") panel.current?.focus({ preventScroll: true });
  }, [view]);

  function press(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || active || pointer.current !== undefined) return;
    handled.current = false;
    if (!recordable || disabled || !navigator.onLine || document.hidden) return;
    // Only start if we can detect a release outside the button.
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { return; }
    pointer.current = event.pointerId;
    handled.current = true;
    recording.current = holdRecording(event.clientY, {
      record: recordSpeech, upload: transcribe, show, tap: choose, cancel: close, fail,
      draft: text => draft(text, true),
    });
  }

  function interrupt(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerId === pointer.current) close();
  }

  const status = {
    opening: en ? "Starting microphone…" : "正在开启麦克风…",
    listening: en ? "Recording · Release to preview. Slide up to discard. Stop within 30 seconds."
      : "正在录音 · 松开预览，上滑丢弃。请在 30 秒内结束。",
    discard: en ? "Release to discard. Slide back down to keep recording." : "松开丢弃，下滑继续录音。",
    stopping: en ? "Preparing preview…" : "正在准备录音预览…",
    sending: en ? "Transcribing… Cancelling cannot recall audio already sent." : "正在转写，取消无法撤回已发送的录音。",
  };

  return <>
    <button ref={mic} type="button" className="hold-mic" disabled={disabled}
      aria-label={recordable ? (en ? "Hold to record or tap for voice options" : "按住录音，轻点选择语音输入方式")
        : (en ? "Voice input options" : "语音输入方式")}
      aria-expanded={active} aria-controls={active ? panelId : undefined}
      data-recording={view === "listening"} data-discard={view === "discard"}
      onContextMenu={event => event.preventDefault()} onPointerDown={press}
      onPointerMove={event => { if (event.pointerId === pointer.current) recording.current?.move(event.clientY); }}
      onPointerUp={event => {
        if (event.pointerId !== pointer.current) return;
        pointer.current = undefined; // A normal release also fires lostpointercapture.
        recording.current?.release(event.clientY);
      }}
      onPointerCancel={interrupt} onLostPointerCapture={interrupt}
      onClick={event => {
        // Do not reopen the menu on the synthetic click after a swipe or hold.
        if (!active && !recording.current && (!handled.current || event.detail === 0)) choose();
      }}>
      <Icon name="mic" size={23} />
    </button>
    {view && <div className="hold-panel" lang={language} role="group" ref={panel} id={panelId} tabIndex={-1}
      aria-label={en ? "Voice input" : "语音输入"}>
      {view === "choice" ? <>
        {!recordable && <p role="status">{en ? "Hold-to-record is unavailable. You can still type."
          : "暂时无法长按录音，您仍可打字。"}</p>}
        {recordable || getRecognition() ? <VoiceInput language={language} deepseek={recordable}
          onCancel={close} onFailure={fail} onDraft={draft} />
          : <button type="button" className="button secondary" onClick={close}>{en ? "Close" : "关闭"}</button>}
      </> : <>
        {typeof view === "object" ? <>
          <Preview clip={view.clip} />
          <p>{en ? "Listen for personal details. Only this clip goes through CarePath to DeepSeek. The transcript replaces your draft."
            : "请回听并确认不含个人信息。仅将本段录音经本站发给 DeepSeek，转写结果会替换草稿。"}</p>
          <DeepSeekNotice en={en} />
          <button type="button" className="button primary" onClick={() => {
            if (recordable && !disabled && navigator.onLine && !document.hidden) void recording.current?.consent();
          }}>{en ? "Agree and send clip to DeepSeek" : "同意将本段录音发送给 DeepSeek"}</button>
        </> : <p role="status" className="hold-status" data-discard={view === "discard"}>{status[view]}</p>}
        <button type="button" className="button secondary" onClick={close}>
          {typeof view === "object" ? (en ? "Discard recording" : "丢弃录音") : (en ? "Cancel" : "取消")}
        </button>
      </>}
    </div>}
  </>;
}
