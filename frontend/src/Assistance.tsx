import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./api";
import { claimNeed, getAssistance, readAlerts, withdrawNeed } from "./assistanceApi";
import type { Alert, Board, Need } from "./assistanceApi";
import { failureLabel, noticeLabel, stateLabel, waitLabel } from "./assistanceCopy";
import { alertLink, bookingLink, loginLink } from "./assistanceDisplay";
import { AssistanceForm, RequestSummary } from "./AssistanceForm";
import { bookingCopy } from "./bookingCopy";
import { bookingDateTime } from "./bookingDisplay";
import { companionCopy } from "./companionCopy";
import type { Locale } from "./copy";
import { Icon } from "./Icons";
import "./assistance.css";

function signIn() {
  window.location.replace(loginLink(window.location.search, window.location.hash));
}

// Poll while the page is visible. An old response must never undo a later user action.
function useBoard() {
  const [board, setBoard] = useState<Board>();
  const [failed, setFailed] = useState(false);
  const current = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    try {
      const next = await getAssistance(controller.signal);
      if (controller.signal.aborted) return;
      setBoard(next);
      setFailed(false);
      window.dispatchEvent(new CustomEvent("assistance-unread", { detail: next.unread }));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        setBoard(undefined);
        return signIn();
      }
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const check = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      current.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [refresh]);
  return { board, failed, refresh };
}

type ResponseAction = { action: "withdraw" | "claim"; id: string } | { action: "read"; ids: string[] };
type Actions = { locale: Locale; disabled: boolean; respond: (event: ResponseAction) => void };

function RequestItem({ need, volunteer, locale, disabled, respond }: Actions & { need: Need; volunteer: boolean }) {
  const en = locale === "en";
  const copy = bookingCopy(locale);
  const [confirming, setConfirming] = useState(false);
  const active = need.status === "open" || (!volunteer && need.status === "unavailable");
  return (
    <article className="assist-item">
      <div className="page-heading">
        <span className="service-kind" data-state={active && !volunteer ? "waiting" : "other"}>
          {volunteer ? copy.free : stateLabel(need, locale)}
        </span>
        <small>{en ? "Posted" : "登记于"} {bookingDateTime(need.created_at, locale)}</small>
      </div>
      <RequestSummary details={need} site={need.campus_name} locale={locale} />
      {need.status === "unavailable" && <p className="small-copy">{en
        ? "Matching may resume if the campus reopens or your schedule clears. Withdraw if you no longer need help."
        : "院区恢复服务或时间冲突解除后可能继续匹配。如已无需协助，请撤回登记。"}</p>}
      {need.responded_at && <p className="small-copy">{waitLabel(need, locale)} · {bookingDateTime(need.responded_at, locale)}</p>}
      {need.booking_id && (need.booking_status === "confirmed" || need.booking_status === "in_progress") &&
        <p className="small-copy">{en
          ? "Open your booking to check the latest time, chat or cancel."
          : "请在预约中核对最新时段、联系志愿者或取消预约。"}</p>}
      {need.booking_id && <a className="button secondary" href={bookingLink(need.booking_id)}>
        {en ? "View booking" : "查看预约"}<Icon name="next" size={18}/>
      </a>}
      {active && !confirming && <>
        <p className="small-copy">{!volunteer && <>{waitLabel(need, locale)} · </>}
          {en ? "Respond by" : "接单截止"} {bookingDateTime(need.starts_at, locale)}</p>
        <button className={volunteer ? "button primary" : "button secondary"} type="button"
          onClick={() => setConfirming(true)} disabled={disabled}>
          {volunteer ? (en ? "Review & accept" : "核对并接单") : (en ? "Withdraw" : "撤回登记")}
        </button>
      </>}
      {active && confirming && <div className="assist-confirm">
        <p>{volunteer
          ? (en ? "Accepting confirms a free booking. Can you help in this language at the campus and time shown? Medical interpreting is outside the volunteer role."
            : "接单即确认免费预约。请确认您能按时到达该院区，并以所选语言提供协助。公益陪同不含专业医学口译。")
          : (en ? "Withdraw this request? Volunteers will no longer see it." : "确认撤回这份登记？志愿者将不再看到它。")}</p>
        <div className="page-actions">
          <button className="button secondary" type="button" disabled={disabled}
            onClick={() => setConfirming(false)}>{copy.backToActions}</button>
          <button className="button primary" type="button" disabled={disabled} onClick={() => {
            setConfirming(false);
            respond({ action: volunteer ? "claim" : "withdraw", id: need.id });
          }}>
            {volunteer ? (en ? "Confirm free booking" : "确认免费接单") : (en ? "Confirm withdrawal" : "确认撤回")}
          </button>
        </div>
      </div>}
    </article>
  );
}

function Inbox({ alerts, locale, disabled, respond }: Actions & { alerts: Alert[] }) {
  const en = locale === "en";
  const unseen = alerts.filter((alert) => !alert.read).slice(0, 100).map((alert) => alert.id);
  return (
    <>
      {!!unseen.length && <button className="button secondary" type="button" disabled={disabled}
        onClick={() => respond({ action: "read", ids: unseen })}>
        {en ? "Mark as read" : "批量标为已读"} ({unseen.length})
      </button>}
      {alerts.length === 0 && <p>{en ? "No alerts yet." : "暂无通知。"}</p>}
      {alerts.map((item) => (
        <article key={item.id} className="assist-alert" data-unread={!item.read}>
          <div>
            <a href={alertLink(item)}>{noticeLabel(item.kind, locale)}<Icon name="next" size={16}/></a>
            <p className="small-copy">{!item.read && <strong>{en ? "Unread · " : "未读 · "}</strong>}
              {bookingDateTime(item.created_at, locale)}</p>
          </div>
          {!item.read && <button type="button" disabled={disabled} className="assist-text-button"
            onClick={() => respond({ action: "read", ids: [item.id] })}>
            {en ? "Mark read" : "标为已读"}
          </button>}
        </article>
      ))}
    </>
  );
}

function section() {
  return location.hash === "#alerts" ? "alerts" : location.hash === "#matches" ? "matches" : "requests";
}

export function Assistance({ locale }: { locale: Locale }) {
  const en = locale === "en";
  const copy = bookingCopy(locale);
  const companion = companionCopy(locale);
  const { board, failed, refresh } = useBoard();
  const [editing, setEditing] = useState(() => new URLSearchParams(location.search).get("help") === "1");
  const [tab, setTab] = useState(section);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [result, setResult] = useState<"posted" | "withdrawn">();
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const change = () => {
      setTab(section());
      setResult(undefined);
      setFailure(undefined);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    if (failure || result) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [failure, result]);

  async function respond(event: ResponseAction) {
    if (working || failed) return;
    setWorking(true);
    setFailure(undefined);
    setResult(undefined);
    try {
      if (event.action === "read") await readAlerts(event.ids);
      else if (event.action === "withdraw") {
        await withdrawNeed(event.id);
        setResult("withdrawn");
      } else {
        const booking = await claimNeed(event.id);
        window.location.assign(bookingLink(booking.id));
        return;
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return signIn();
      setFailure(error instanceof ApiError ? error.code ?? "unknown" : "unknown");
    }
    await refresh();
    setWorking(false);
  }

  function posted() {
    history.replaceState(null, "", "/assistance#requests");
    setTab("requests");
    setEditing(false);
    setResult("posted");
    void refresh();
  }

  const actions = { locale, respond, disabled: working || failed };
  const tabs = [
    ["requests", en ? "My requests" : "我的登记", null],
    ["matches", en ? "Volunteer" : "志愿接单", board?.matches.length],
    ["alerts", en ? "Alerts" : "站内通知", board?.unread],
  ] as const;
  return (
    <div className="page-stack assistance">
      <div className="page-heading">
        <h1>{en ? "Volunteer support" : "公益陪诊"}</h1>
        <a href="tel:120" className="emergency-line"><Icon name="aid"/>{companion.urgentHelp}</a>
      </div>
      <p className="assist-intro">{en
        ? "Free accompaniment in Guangzhou. A volunteer may not respond. Book your doctor separately and don’t delay care while waiting."
        : "广州公益陪诊免费，无法保证有人接单。挂号需另行办理，请勿因等待志愿者而延误就医。"}</p>
      {failed && <div className="page-actions">
        <p role="alert">{en ? "Couldn’t refresh. Details may be out of date." : "刷新失败，当前内容可能已过期。"}</p>
        <button className="button secondary" type="button" onClick={() => void refresh()}>{copy.retry}</button>
      </div>}
      {!board && !failed && <p role="status">{copy.loading}</p>}
      {board && (editing ? (
        <>
          <a className="back-link" href="/assistance">{en ? "Back to my requests" : "返回我的登记"}</a>
          <section className="panel"><AssistanceForm locale={locale} onPosted={posted} onExpired={signIn} /></section>
        </>
      ) : (
        <section className="panel assist-workspace">
          <nav className="assist-tabs" aria-label={en ? "Volunteer support" : "公益陪诊"}>
            {tabs.map(([id, label, count]) => <a href={`#${id}`} key={id} aria-current={tab === id ? "page" : undefined}>
              {label}{!!count && <span>{count}</span>}
            </a>)}
          </nav>
          <div className="page-heading">
            <p className="small-copy">{copy.timezone}</p>
            <button type="button" className="assist-text-button" disabled={working} onClick={() => void refresh()}>{copy.refresh}</button>
          </div>
          <div ref={feedback} aria-live="polite">
            {working && <p>{copy.updating}</p>}
            {failure && <p role="alert" className="notice">{failureLabel(failure, locale)}</p>}
            {result === "posted" && <p className="assist-feedback">{en
              ? "Request recorded. Check its status below. Your booking starts only when a volunteer accepts."
              : "登记已提交，请查看下方状态。志愿者接单后，陪诊预约才会生效。"}</p>}
            {result === "withdrawn" && <p className="assist-feedback">{en ? "Request withdrawn." : "登记已撤回。"}</p>}
          </div>
          {tab === "requests" && <>
            <div className="page-heading">
              <h2>{en ? "My requests" : "我的公益登记"}</h2>
              <a className="button primary" href="/assistance?help=1"><Icon name="plus" size={18}/>
                {en ? "Post a free request" : "登记公益陪诊需求"}</a>
            </div>
            {!board.mine.length && <p>{en ? "You haven’t posted a request yet." : "您还没有登记公益陪诊需求。"}</p>}
            {board.mine.map((need) => <RequestItem key={need.id} {...actions} volunteer={false} need={need} />)}
          </>}
          {tab === "matches" && <>
            <h2>{en ? "Requests you can accept" : "可接单的公益需求"}</h2>
            <p>{!board.eligible
              ? (en ? "You need an approved volunteer profile and available times to see requests." : "档案通过公益审核并开放服务时段后，您可查看匹配的登记。")
              : (en ? "These requests match your campuses, languages, tasks and available hours." : "仅展示与您的服务院区、语言、协助事项和可用时段匹配的登记。")}</p>
            {board.eligible && !board.matches.length && <p>{en ? "No matching requests right now." : "暂时没有匹配的登记。"}</p>}
            <a className="back-link" href="/account/companion-profile">{en ? "Volunteer application & schedule" : "志愿申请与服务时段"}</a>
            {board.matches.map((need) => <RequestItem key={need.id} {...actions} volunteer need={need} />)}
          </>}
          {tab === "alerts" && <>
            <h2>{en ? "In-app alerts" : "站内通知"}</h2>
            <Inbox {...actions} alerts={board.alerts} />
          </>}
          <p className="small-copy assist-updates">{en
            ? "This page checks every 30 seconds while visible. Alerts are in-app only. We don’t send texts or email."
            : "页面打开且可见时每 30 秒刷新一次。仅提供站内通知，不发送短信或邮件。"}</p>
        </section>
      ))}
      <div className="assistance-links">
        <a href="/bookings"><Icon name="bookings"/>{copy.bookings}</a>
        <a href="/companions?help=1"><Icon name="companions"/>{companion.volunteerTitle}</a>
        <a href="/conversation"><Icon name="phrases"/>{companion.chat}</a>
        <a href="/card"><Icon name="card"/>{companion.visitCard}</a>
      </div>
    </div>
  );
}
