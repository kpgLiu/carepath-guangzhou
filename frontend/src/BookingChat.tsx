import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { ApiError } from "./api";
import {
  getBookingChat, markBookingChatRead, newRequestKey, revealBookingContact, sendBookingChat, shareBookingContact,
} from "./bookingApi";
import type { BookingView, ChatItem } from "./bookingApi";
import { bookingCopy } from "./bookingCopy";
import { bookingDateTime } from "./bookingDisplay";
import type { Locale } from "./copy";

type ChatNotice = "chatFailed" | "messageFailed" | "messagePrivate" | "messageTooLong"
  | "messageThrottled" | "readFailed";

function mergeMessages(previous: ChatItem[], next: ChatItem[]): ChatItem[] {
  const messages = new Map(previous.map((message) => [message.id, message]));
  for (const message of next) messages.set(message.id, message);
  return [...messages.values()].sort((left, right) => left.id - right.id);
}

function lostAccess(error: unknown): boolean {
  return error instanceof ApiError && [401, 404, 409].includes(error.status);
}

export function BookingChat({
  bookingId, locale, epoch, lock,
}: { bookingId: string; locale: Locale; epoch: number; lock: () => void }) {
  const copy = bookingCopy(locale);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [more, setMore] = useState(false);
  const [unread, setUnread] = useState(0);
  const [body, setBody] = useState("");
  const [fetching, setFetching] = useState(true);
  const [pending, setPending] = useState<"send" | "read" | null>(null);
  const [error, setError] = useState<ChatNotice | null>(null);
  const lastLoaded = useRef(0);
  const attempted = useRef<{ body: string; key: string } | null>(null);
  const reading = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setFetching(true);
    try {
      const page = await getBookingChat(bookingId, lastLoaded.current, controller.signal);
      if (controller.signal.aborted) return;
      setItems((earlier) => mergeMessages(earlier, page.items));
      if (page.items.length > 0) lastLoaded.current = page.items[page.items.length - 1].id;
      setMore(page.more);
      setUnread(page.unread);
      setError((previous) => previous === "chatFailed" ? null : previous);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (lostAccess(failure)) lock();
      else setError("chatFailed");
    } finally {
      if (!controller.signal.aborted) setFetching(false);
    }
  }, [bookingId, lock]);

  useEffect(() => {
    void load();
    return () => reading.current?.abort();
  }, [epoch, load]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const text = body.trim();
    if (!text || Array.from(text).length > 1500) {
      setError("messageTooLong");
      return;
    }

    const key = attempted.current?.body === text ? attempted.current.key : newRequestKey();
    attempted.current = { body: text, key };
    setPending("send");
    setError(null);
    try {
      const item = await sendBookingChat(bookingId, key, text);
      setItems((current) => mergeMessages(current, [item]));
      setBody("");
      attempted.current = null;
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "private_message_content") setError("messagePrivate");
      else if (failure instanceof ApiError && failure.status === 429) setError("messageThrottled");
      else if (lostAccess(failure)) lock();
      else setError("messageFailed");
    } finally {
      setPending(null);
    }
  }

  async function markRead() {
    if (pending || !lastLoaded.current) return;
    setPending("read");
    setError(null);
    try {
      await markBookingChatRead(bookingId, lastLoaded.current);
      await load();
    } catch (failure) {
      if (lostAccess(failure)) lock();
      else setError("readFailed");
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="panel booking-panel" aria-labelledby="booking-chat-title">
      <div className="booking-heading">
        <h2 id="booking-chat-title">{copy.chat}</h2>
        {unread > 0 && <span className="booking-badge" role="status">{unread} {copy.unread}</span>}
      </div>
      <p className="field-hint">{copy.chatHint}</p>
      <div className="booking-thread" role="log" aria-label={copy.chat} tabIndex={0}>
        {items.length === 0 && <p>{fetching ? copy.loading : copy.chatEmpty}</p>}
        {items.map((item) => (
          <article key={item.id} className={`booking-message${item.own ? " booking-message-own" : ""}`}>
            <div className="booking-message-meta">
              <strong>{item.own ? copy.chatYou : copy.chatOther}</strong>
              <time dateTime={item.created_at}>{bookingDateTime(item.created_at, locale)}</time>
            </div>
            <p>{item.body}</p>
          </article>
        ))}
      </div>
      <div className="page-actions">
        {more && <button className="button secondary" type="button" disabled={fetching}
          onClick={() => void load()}>{copy.loadMore}</button>}
        {unread > 0 && lastLoaded.current > 0 && <button className="button secondary" type="button" disabled={pending !== null}
          onClick={() => void markRead()}>{copy.markRead}</button>}
        {error === "chatFailed" && <button className="button secondary" type="button" disabled={fetching}
          onClick={() => void load()}>{copy.retry}</button>}
      </div>
      {error && <p className="notice" role="alert">{copy[error]}</p>}
      <form className="field booking-compose" onSubmit={send}>
        <label htmlFor="booking-message">{copy.message}</label>
        <textarea id="booking-message" rows={3} value={body} disabled={pending === "send"}
          onChange={(event) => setBody(event.currentTarget.value)} />
        <button className="button primary" type="submit" disabled={pending !== null || !body.trim()}>
          {pending === "send" ? copy.sending : copy.send}
        </button>
      </form>
    </section>
  );
}

export function BookingContacts({
  booking, locale, replace, lock,
}: {
  booking: BookingView; locale: Locale; replace: (next: BookingView) => void; lock: () => void;
}) {
  const copy = bookingCopy(locale);
  const [email, setEmail] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<"contactDenied" | "contactFailed" | null>(null);
  const controller = useRef<AbortController | null>(null);
  const visibleValue = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    const clear = () => {
      if (visibleValue.current) visibleValue.current.hidden = true;
      controller.current?.abort();
      setEmail(null);
    };
    const onVisibility = () => { if (document.hidden) clear(); };
    window.addEventListener("offline", clear);
    window.addEventListener("pagehide", clear);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.current?.abort();
      window.removeEventListener("offline", clear);
      window.removeEventListener("pagehide", clear);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  async function reveal() {
    if (pending || !booking.other_sharing_contact || document.hidden || !navigator.onLine) return;
    const request = new AbortController();
    controller.current = request;
    setPending(true);
    setNotice(null);
    try {
      const { email: address } = await revealBookingContact(booking.id, request.signal);
      if (request.signal.aborted || document.hidden || !navigator.onLine) return;
      if (address) setEmail(address);
      else setNotice("contactDenied");
    } catch (failure) {
      if (request.signal.aborted) return;
      if (lostAccess(failure)) lock();
      else setNotice("contactFailed");
    } finally {
      if (!request.signal.aborted) setPending(false);
    }
  }

  async function changeSharing() {
    if (pending) return;
    setEmail(null);
    setNotice(null);
    setPending(true);
    try {
      const next = await shareBookingContact(booking.id, !booking.sharing_contact);
      replace(next);
    } catch (failure) {
      if (lostAccess(failure)) lock();
      else setNotice("contactFailed");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel booking-panel" aria-labelledby="booking-contact-title">
      <h2 id="booking-contact-title">{copy.contact}</h2>
      <p className="field-hint">{copy.contactHint}</p>
      <p role="status">{booking.sharing_contact ? copy.shared : copy.notShared}</p>
      <div className="page-actions">
        <button className="button secondary" type="button" disabled={pending}
          onClick={() => void changeSharing()}>{booking.sharing_contact ? copy.revoke : copy.share}</button>
      </div>
      <p>{booking.other_sharing_contact ? copy.otherShared : copy.otherNotShared}</p>
      {booking.other_sharing_contact && (
        <>
          <div className="page-actions">
            <button className="button secondary" type="button" disabled={pending}
              onClick={() => email ? setEmail(null) : void reveal()}>{email ? copy.hide : copy.reveal}</button>
          </div>
          {email && <p className="booking-email" ref={visibleValue}>{email}</p>}
        </>
      )}
      {notice && <p className="notice" role="alert">{copy[notice]}</p>}
    </section>
  );
}
