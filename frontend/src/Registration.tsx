import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError, register, requestVerification } from "./api";
import type { Copy } from "./copy";

type RegistrationError = "codeSendFailed" | "requestLimited" | "registrationFailed" | "passwordHint";

export function Registration({
  copy,
  onComplete,
}: {
  copy: Copy;
  onComplete: () => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [requestedAddress, setRequestedAddress] = useState<string | null>(null);
  const [pending, setPending] = useState<"send" | "register" | null>(null);
  const [notice, setNotice] = useState<RegistrationError | null>(null);
  const codeRequested = requestedAddress === email.trim();

  async function handleRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const address = email.trim();
    setPending("send");
    setNotice(null);
    try {
      await requestVerification(address);
      setRequestedAddress(address);
    } catch (error) {
      setNotice(error instanceof ApiError && error.status === 429 ? "requestLimited" : "codeSendFailed");
    } finally {
      setPending(null);
    }
  }

  async function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !codeRequested) return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const code = fields.get("code");
    const password = fields.get("password");
    if (typeof code !== "string" || typeof password !== "string") return;
    const passwordLength = Array.from(password).length;
    if (passwordLength < 12 || passwordLength > 128) {
      setNotice("passwordHint");
      return;
    }

    setPending("register");
    setNotice(null);
    try {
      await register(email.trim(), password, code);
      form.reset();
      await onComplete();
    } catch {
      setNotice("registrationFailed");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="registration">
      <form className="signin-form" onSubmit={handleRequest}>
        <label htmlFor="register-email">{copy.email}</label>
        <input
          id="register-email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => {
            setEmail(event.currentTarget.value);
            setNotice(null);
          }}
          readOnly={pending !== null}
          required
        />
        <button className="button secondary" type="submit" disabled={pending !== null}>
          {pending === "send" ? copy.sendingCode : codeRequested ? copy.sendAgain : copy.sendCode}
        </button>
        <div role="status">{codeRequested && copy.codeSent}</div>
      </form>
      {codeRequested && (
        <form className="signin-form" onSubmit={handleRegister}>
          <label htmlFor="register-code">{copy.code}</label>
          <input
            id="register-code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
          />
          <label htmlFor="new-password">{copy.password}</label>
          <p className="field-hint" id="password-hint">{copy.passwordHint}</p>
          <input
            id="new-password"
            name="password"
            type="password"
            autoComplete="new-password"
            aria-describedby="password-hint"
            required
          />
          <button className="button primary" type="submit" disabled={pending !== null}>
            {pending === "register" ? copy.creatingAccount : copy.createAccount}
          </button>
        </form>
      )}
      {notice && <p className="notice" role="alert">{copy[notice]}</p>}
    </div>
  );
}
