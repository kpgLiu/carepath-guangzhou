import { useState, type FormEvent } from 'react';
import { useNavigate } from 'umi';

import { describeAdminError, logIn } from '@/services/admin-api';

export default function Login() {
  const navigate = useNavigate();
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitted) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const email = String(fields.get('email') ?? '').trim();
    const password = String(fields.get('password') ?? '');
    const totpCode = String(fields.get('totp_code') ?? '').trim();

    setSubmitted(true);
    setError('');
    try {
      await logIn({ email, password, totp_code: totpCode });
      form.reset();
      navigate('/', { replace: true });
    } catch (caught) {
      setError(describeAdminError(caught));
      const code = form.elements.namedItem('totp_code');
      if (code instanceof HTMLInputElement) code.value = '';
    } finally {
      setSubmitted(false);
    }
  }

  return (
    <main className="centered login-view">
      <section className="panel compact" aria-labelledby="login-title">
        <div className="brand">
          <img src="/favicon.svg" width="44" height="44" alt="" />
          <strong>穗医通行</strong>
        </div>
        <h1 id="login-title">登录运营后台</h1>
        <p>使用管理员账户及验证器中的当前验证码登录。</p>
        <form method="post" onSubmit={submit} aria-busy={submitted}>
          <label htmlFor="email">管理员邮箱</label>
          <input id="email" name="email" type="email" autoComplete="username" required />
          <label htmlFor="password">密码</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
          <label htmlFor="totp_code">验证器验证码</label>
          <input
            id="totp_code"
            name="totp_code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            aria-describedby="code-hint"
            required
          />
          <small id="code-hint">输入 6 位动态验证码。</small>
          {error && <p className="feedback" role="alert">{error}</p>}
          <button type="submit" disabled={submitted}>{submitted ? '正在登录…' : '登录'}</button>
        </form>
      </section>
    </main>
  );
}
