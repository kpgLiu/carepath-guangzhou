import { useEffect, useState } from "react";

type Resource<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "failed"; error: unknown };

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  const [resource, setResource] = useState<Resource<T>>({ state: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResource({ state: "ready", data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResource({ state: "failed", error });
      });
    return () => controller.abort();
  }, [load, attempt]);

  function retry() {
    setResource({ state: "loading" });
    setAttempt((value) => value + 1);
  }

  return { resource, retry };
}
