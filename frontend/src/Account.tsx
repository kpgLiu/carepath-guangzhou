import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { ApiError, readSession, signIn, signOut } from "./api";
import type { SessionUser } from "./api";
import { companionCopy } from "./companionCopy";
import { profileReturn } from "./companionDisplay";
import { assistanceReturn } from "./assistanceDisplay";
import type { Copy, Locale } from "./copy";
import { Registration } from "./Registration";

type Session =
  | { status: "loading" | "unavailable" | "signedOut" }
  | { status: "signedIn"; user: SessionUser };

type Notice = "invalid" | "signinUnavailable" | "sessionMissing" | "signoutFailed";

export function Account({ copy, locale, mode }: { copy: Copy; locale: Locale; mode: "signin" | "register" }) {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<"signin" | "signout" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const query = new URLSearchParams(window.location.search);
  const back = profileReturn(query) ?? assistanceReturn(query) ?? (query.get("volunteer") === "1"
    ? { href: "/account/companion-profile", accountQuery: "?volunteer=1" } : null);
  const returnPath = back?.href;
  const en = locale === "en";

  useEffect(() => {
    if (session.status === "signedIn" || session.status === "signedOut") {
      window.dispatchEvent(new Event("session-change"));
    }
  }, [session.status]);

  useEffect(() => {
    const controller = new AbortController();
    void readSession(controller.signal)
      .then((user) => {
        if (!controller.signal.aborted) {
          if (user && returnPath) return window.location.replace(returnPath);
          setSession(user ? { status: "signedIn", user } : { status: "signedOut" });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSession({ status: "unavailable" });
        }
      });
    return () => controller.abort();
  }, [attempt, returnPath]);

  function retry() {
    setNotice(null);
    setSession({ status: "loading" });
    setAttempt((value) => value + 1);
  }

  async function confirmSession() {
    try {
      const user = await readSession();
      if (user) {
        if (returnPath) return window.location.replace(returnPath);
        setSession({ status: "signedIn", user });
      } else {
        setNotice("sessionMissing");
      }
    } catch {
      setSession({ status: "unavailable" });
    }
  }

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const email = fields.get("email");
    const password = fields.get("password");
    if (typeof email !== "string" || typeof password !== "string") return;

    setPending("signin");
    setNotice(null);
    try {
      await signIn(email.trim(), password);
    } catch (error) {
      setNotice(error instanceof ApiError && error.status === 401 ? "invalid" : "signinUnavailable");
      setPending(null);
      return;
    }

    form.reset();
    await confirmSession();
    setPending(null);
  }

  async function handleSignOut() {
    if (pending) return;

    setPending("signout");
    setNotice(null);
    try {
      await signOut();
      setSession({ status: "signedOut" });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSession({ status: "signedOut" });
      } else {
        setNotice("signoutFailed");
      }
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="panel account" aria-labelledby="account-title">
      <h1 id="account-title">
        {session.status === "signedOut" ? (mode === "register" ? copy.createAccount : copy.signin) : copy.account}
      </h1>
      {session.status === "loading" && <p role="status">{copy.loadingSession}</p>}
      {session.status === "signedOut" && returnPath?.startsWith("/assistance") && <p>
        {en ? "Sign in to manage free requests and alerts. Nothing has been posted." : "登录后可管理公益陪诊登记和通知，当前尚未发布新需求。"}
      </p>}
      {session.status === "unavailable" && (
        <>
          <p role="status">{copy.sessionUnavailable}</p>
          <button className="button secondary" type="button" onClick={retry}>{copy.retry}</button>
        </>
      )}
      {session.status === "signedOut" && mode === "signin" && (
        <>
          <form className="signin-form" onSubmit={handleSignIn}>
            <label htmlFor="email">{copy.email}</label>
            <input id="email" name="email" type="email" autoComplete="username" required />
            <label htmlFor="password">{copy.password}</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required />
            <button className="button primary" type="submit" disabled={pending !== null}>
              {pending === "signin" ? copy.signingin : copy.signin}
            </button>
          </form>
          <a className="account-switch" href={`/account/register${back?.accountQuery || ""}`}>{copy.createAccount}</a>
        </>
      )}
      {session.status === "signedOut" && mode === "register" && (
        <>
          <Registration copy={copy} onComplete={confirmSession} />
          <a className="account-switch" href={`/account${back?.accountQuery || ""}`}>{copy.signin}</a>
        </>
      )}
      {session.status === "signedIn" && (
        <>
          <p className="account-email">{copy.signedInAs} <strong>{session.user.email}</strong></p>
          <div className="page-actions">
            <a className="button primary" href="/assistance">{en ? "My volunteer requests" : "我的公益陪诊登记"}</a>
            <a className="button secondary" href="/assistance#alerts">{en ? "In-app alerts" : "站内通知"}</a>
          </div>
          <div className="page-actions">
            <a className="button secondary" href="/account/companion-profile">{companionCopy(locale).apply}</a>
            {session.user.roles.includes("companion") &&
              <a className="button secondary" href="/assistance#matches">{en ? "Volunteer requests" : "志愿接单"}</a>}
            <button className="button secondary" type="button" onClick={handleSignOut} disabled={pending !== null}>
              {pending === "signout" ? copy.signingout : copy.signout}
            </button>
          </div>
        </>
      )}
      {notice && <p className="notice" role="alert">{copy[notice]}</p>}
    </section>
  );
}
