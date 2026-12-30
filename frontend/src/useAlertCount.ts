import { useEffect, useState } from "react";
import { ApiError, request } from "./api";

// Only a count belongs in the shared navigation. The inbox loads private details
// itself and publishes the count from the same response after a change.
export function useAlertCount(path: string) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let current: AbortController | undefined;
    let signedOut = false;
    const update = (event: Event) => setCount((event as CustomEvent<number>).detail);
    async function refresh() {
      if (path === "/assistance" || path === "/conversation" || document.hidden || !navigator.onLine) return;
      current?.abort();
      const controller = new AbortController();
      current = controller;
      try {
        const response = await request("/assistance/unread", { signal: controller.signal });
        const { unread } = await response.json();
        if (!controller.signal.aborted && Number.isSafeInteger(unread)) {
          signedOut = false;
          setCount(unread);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        signedOut = error instanceof ApiError && error.status === 401;
        setCount(0);
      }
    }
    function reset() {
      current?.abort();
      setCount(0);
      void refresh();
    }
    void refresh();
    const timer = window.setInterval(() => { if (!signedOut) void refresh(); }, 30_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("assistance-unread", update);
    window.addEventListener("session-change", reset);
    return () => {
      current?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("assistance-unread", update);
      window.removeEventListener("session-change", reset);
    };
  }, [path]);
  return count;
}
