import { DeepSeekNotice } from "./DeepSeekNotice";
import { useLayoutEffect, useRef, useState } from "react";
import type { Locale } from "./copy";
import { transcribe } from "./careTransport";
import { dictation, getRecognition } from "./speech";
import { recordSpeech } from "./voiceCapture";

type State = "choice" | "opening" | "listening" | "stopping" | "preview" | "sending";
type Failure = "denied" | "empty" | "micError" | "emergency" | "blocked" | "private" | "review";
type Props = {
  language: Locale;
  deepseek: boolean;
  onCancel: () => void;
  onFailure: (reason: Failure) => void;
  onDraft: (draft: string, deepseek: boolean) => void;
};

export function Preview({ clip }: { clip: Blob }) {
  const audio = useRef<HTMLAudioElement>(null);
  useLayoutEffect(() => {
    const player = audio.current!;
    const url = URL.createObjectURL(clip);
    player.src = url;
    return () => {
      player.pause();
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(url);
    };
  }, [clip]);
  return <audio ref={audio} controls controlsList="nodownload" />;
}

export function VoiceInput({ language, deepseek, onCancel, onFailure, onDraft }: Props) {
  const en = language === "en";
  const [stage, setStage] = useState<State>("choice");
  const [clip, setClip] = useState<Blob>();
  const capture = useRef<{ stop(): void; cancel(): void } | undefined>(undefined);
  const upload = useRef<AbortController | undefined>(undefined);
  const Engine = getRecognition();

  // Cancel before a new speaker, page or draft can receive stale callbacks.
  useLayoutEffect(() => () => {
    capture.current?.cancel();
    upload.current?.abort();
  }, []);

  function failed(reason: "denied" | "empty" | "unavailable") {
    onFailure(reason === "unavailable" ? "micError" : reason);
  }

  function start(localRecording: boolean) {
    if (stage !== "choice" || capture.current || !navigator.onLine || document.hidden) return;
    const started = () => setStage("listening");
    setStage("opening");
    if (localRecording && deepseek) {
      capture.current = recordSpeech({
        started, failed,
        ready: wav => { setClip(wav); setStage("preview"); },
      });
    } else if (!localRecording && Engine) {
      const task = dictation(Engine, language, {
        listening: started, result: draft => onDraft(draft, false), error: failed,
      });
      capture.current = task;
      task.start();
    } else onFailure("micError");
  }

  async function send() {
    if (stage !== "preview" || !clip || upload.current || !deepseek || !navigator.onLine || document.hidden) return;
    const controller = new AbortController();
    upload.current = controller;
    setStage("sending");
    setClip(undefined);
    try {
      const result = await transcribe(clip, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind === "draft") onDraft(result.text, true);
      else onFailure(result.kind === "unavailable" ? "micError" : result.kind);
    } catch {
      if (!controller.signal.aborted) onFailure("micError");
    }
  }

  return <div className="talk-consent">
    {stage === "choice" && <>
      <p>{en ? "Ask everyone for permission. Leave out names, IDs and other personal details. The transcript replaces your draft."
        : "请先征得在场人员同意，勿说出姓名、证件号等个人信息。转写会替换草稿。"}</p>
      {deepseek && <>
        <p>{en ? "Record on this device, then review before sending to DeepSeek. Stop within 30 seconds or the recording will be discarded."
          : "先在本机录音，回听后再决定是否发给 DeepSeek。请在 30 秒内结束，否则录音会被丢弃。"}</p>
        <DeepSeekNotice en={en} />
        <button className="button primary" type="button" onClick={() => start(true)}>
          {en ? "Record on device" : "同意并在本机录音"}
        </button>
      </>}
      {Engine && <details open={!deepseek}>
        <summary>{en ? "Use browser dictation" : "使用浏览器语音转写"}</summary>
        <p>{en ? "Your browser may send audio directly to its speech service as you speak."
          : "浏览器可能在您说话时直接把音频发送给其语音服务。"}</p>
        <button className="button secondary" type="button" onClick={() => start(false)}>
          {en ? "Agree and dictate once" : "同意并开始本次浏览器转写"}
        </button>
      </details>}
    </>}
    {stage === "preview" && clip && <>
      <Preview clip={clip} />
      <p>{en ? "Check the audio for personal details. Only this clip will go through CarePath to DeepSeek for transcription. Review the draft before using it."
        : "请回听并确认没有个人信息。仅将这段录音经本站发给 DeepSeek 转写，请先核对转写草稿。"}</p>
      <DeepSeekNotice en={en} />
      <button className="button primary" type="button" onClick={send}>
        {en ? "Agree and send clip to DeepSeek" : "同意将本段录音发送给 DeepSeek"}
      </button>
    </>}
    {stage === "sending" && <p role="status">{en ? "Transcribing… Cancelling cannot recall sent audio."
      : "转写中… 取消无法撤回已发送的音频。"}</p>}
    {stage === "listening" && <p role="status">{en ? "Listening… Stop within 30 seconds." : "正在录音，请在 30 秒内结束。"}</p>}
    <div className="talk-controls">
      {["opening", "listening", "stopping"].includes(stage) &&
        <button className="button primary" disabled={stage !== "listening"} type="button"
          onClick={() => { setStage("stopping"); capture.current?.stop(); }}>
          {stage === "opening" ? (en ? "Starting…" : "正在启动…") :
            stage === "stopping" ? (en ? "Finishing…" : "正在处理…") : (en ? "Stop listening" : "结束录音")}
        </button>}
      <button className="button secondary" type="button" onClick={onCancel}>
        {stage === "preview" ? (en ? "Discard recording" : "丢弃录音") : (en ? "Cancel" : "取消")}
      </button>
    </div>
  </div>;
}
