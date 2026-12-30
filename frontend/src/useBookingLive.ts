import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "./api";
import { getBooking, liveBookingUrl } from "./bookingApi";
import type { BookingStatus, BookingView } from "./bookingApi";

const terminal = new Set<BookingStatus>(["completed", "cancelled", "declined", "expired", "no_show"]);

type Connection = "opening" | "live" | "polling" | "offline";

export function isClosed(status: BookingStatus): boolean {
  return terminal.has(status);
}

function latestSnapshot(next: BookingView, current: BookingView | null): boolean {
  return current === null || (next.revision >= current.revision &&
    (!isClosed(current.status) || isClosed(next.status)));
}

export function useBookingLive(id: string) {
  const [booking, setBooking] = useState<BookingView | null>(null);
  const [verified, setVerified] = useState(false);
  const [connection, setConnection] = useState<Connection>("opening");
  const [error, setError] = useState<{ value: unknown } | null>(null);
  const [privacyEpoch, setPrivacyEpoch] = useState(0);
  const [passportEpoch, setPassportEpoch] = useState(0);
  const [chatEpoch, setChatEpoch] = useState(0);
  const [flowEpoch, setFlowEpoch] = useState(0);
  const request = useRef<AbortController | null>(null);
  const currentBooking = useRef<BookingView | null>(null);
  const denied = useRef(false);
  const watching = booking !== null && !isClosed(booking.status);

  const maskContact = useCallback(() => setPrivacyEpoch((value) => value + 1), []);

  const lockPrivate = useCallback(() => {
    setVerified(false);
    maskContact();
  }, [maskContact]);

  const refresh = useCallback(async (reloadChat = false) => {
    if (!navigator.onLine || document.hidden) return;

    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort("timeout"), 10_000);
    try {
      const next = await getBooking(id, controller.signal);
      if (controller.signal.aborted) return;
      const previous = currentBooking.current;
      if (!latestSnapshot(next, previous)) return;

      denied.current = false;
      currentBooking.current = next;
      setBooking(next);
      setError(null);
      const active = next.chat_available && Date.parse(next.deadline) > Date.now();
      setVerified(active);
      if (previous?.other_sharing_contact && !next.other_sharing_contact) maskContact();
      if (reloadChat && active) {
        setChatEpoch((value) => value + 1);
        setFlowEpoch((value) => value + 1);
      }
    } catch (failure) {
      if (controller.signal.aborted && controller.signal.reason !== "timeout") return;

      lockPrivate();
      if (failure instanceof ApiError && (failure.status === 401 || failure.status === 404)) {
        denied.current = true;
        currentBooking.current = null;
        setBooking(null);
      }
      setError({ value: failure });
    } finally {
      window.clearTimeout(timeout);
    }
  }, [id, lockPrivate, maskContact]);

  const replace = useCallback((next: BookingView) => {
    const previous = currentBooking.current;
    if (denied.current || !latestSnapshot(next, previous)) return;
    currentBooking.current = next;
    setBooking(next);
    setError(null);
    if (!next.chat_available || Date.parse(next.deadline) <= Date.now()) {
      request.current?.abort();
      lockPrivate();
    } else {
      if (previous?.other_sharing_contact && !next.other_sharing_contact) maskContact();
      void refresh(true);
    }
  }, [lockPrivate, maskContact, refresh]);

  useEffect(() => {
    void refresh();
    const offline = () => {
      request.current?.abort();
      setConnection("offline");
      lockPrivate();
    };
    const resume = () => {
      if (!navigator.onLine) {
        offline();
        return;
      }
      if (document.hidden) return;

      lockPrivate();
      setConnection((previous) => previous === "offline" ? "opening" : previous);
      void refresh(true);
    };
    const visibility = () => {
      if (document.hidden) {
        request.current?.abort();
        lockPrivate();
      } else {
        resume();
      }
    };
    const hide = () => {
      request.current?.abort();
      lockPrivate();
    };
    if (!navigator.onLine) offline();
    window.addEventListener("offline", offline);
    window.addEventListener("online", resume);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      request.current?.abort();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", resume);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [lockPrivate, refresh]);

  useEffect(() => {
    if (!watching) return;

    let streamOpen = false;
    let ticks = 0;
    let stream: EventSource | null = null;
    try {
      if (typeof EventSource === "function") stream = new EventSource(liveBookingUrl(id));
    } catch {
      // Some mobile browsers restrict event streams but still allow regular requests.
    }
    if (stream) {
      stream.onopen = () => {
        streamOpen = true;
        setConnection("live");
        void refresh(true);
      };
      stream.onerror = () => {
        streamOpen = false;
        if (navigator.onLine) {
          setConnection("polling");
          maskContact();
          void refresh(true);
        } else {
          setConnection("offline");
          lockPrivate();
        }
      };
      stream.addEventListener("booking", () => void refresh());
      stream.addEventListener("message", () => setChatEpoch((value) => value + 1));
      stream.addEventListener("passport", () => setPassportEpoch((value) => value + 1));
      stream.addEventListener("flow_updated", () => setFlowEpoch((value) => value + 1));
      stream.addEventListener("contact", () => {
        maskContact();
        void refresh();
      });
      stream.addEventListener("closed", () => {
        streamOpen = false;
        stream?.close();
        setConnection(navigator.onLine ? "polling" : "offline");
        lockPrivate();
        void refresh();
      });
    } else {
      setConnection("polling");
    }
    const poll = window.setInterval(() => {
      ticks += 1;
      if (!streamOpen || ticks % 2 === 0) void refresh(true);
    }, 5_000);
    return () => {
      stream?.close();
      window.clearInterval(poll);
    };
  }, [id, watching, lockPrivate, maskContact, refresh]);

  const deadline = booking?.chat_available ? booking.deadline : null;
  useEffect(() => {
    if (!deadline) return;

    const remaining = Date.parse(deadline) - Date.now();
    if (remaining <= 0) {
      lockPrivate();
      return;
    }
    const timer = window.setTimeout(() => {
      lockPrivate();
      void refresh();
    }, Math.min(remaining, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [deadline, lockPrivate, refresh]);

  return { booking, error, connection, privacyEpoch, passportEpoch, chatEpoch, flowEpoch, verified, refresh, replace, lockPrivate };
}
