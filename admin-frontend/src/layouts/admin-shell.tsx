import { useEffect, useState } from 'react';
import { Navigate, NavLink, Outlet } from 'umi';

import {
  AdminApiError,
  describeAdminError,
  loadAdminSession,
  logOut,
  type AdminUser,
} from '@/services/admin-api';
import { resources } from '@/services/admin-data';

type Session =
  | { status: 'checking' }
  | { status: 'signed-out' }
  | { status: 'error'; message: string }
  | { status: 'ready'; user: AdminUser };

export default function AdminShell() {
  const [session, setSession] = useState<Session>({ status: 'checking' });
  const [retryCount, setRetryCount] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');

  useEffect(() => {
    let current: AbortController | undefined;

    async function refresh() {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      setSession({ status: 'checking' });

      try {
        const user = await loadAdminSession(controller.signal);
        if (!controller.signal.aborted) setSession({ status: 'ready', user });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) {
          setSession({ status: 'signed-out' });
        } else {
          setSession({ status: 'error', message: describeAdminError(error) });
        }
      }
    }

    function restore(event: PageTransitionEvent) {
      if (event.persisted) void refresh();
    }

    void refresh();
    window.addEventListener('pageshow', restore);
    return () => {
      current?.abort();
      window.removeEventListener('pageshow', restore);
    };
  }, [retryCount]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError('');
    try {
      await logOut();
      setSession({ status: 'signed-out' });
    } catch (error) {
      if (error instanceof AdminApiError && error.status === 401) {
        setSession({ status: 'signed-out' });
      } else {
        setSignOutError(describeAdminError(error));
      }
    } finally {
      setSigningOut(false);
    }
  }

  if (session.status === 'signed-out') return <Navigate to="/login" replace />;

  if (session.status !== 'ready') {
    return (
      <main className="centered">
        <section className="panel compact" aria-labelledby="session-title">
          <h1 id="session-title">穗医通行运营后台</h1>
          {session.status === 'checking' ? (
            <p role="status">正在核实运营会话…</p>
          ) : (
            <>
              <p role="alert">{session.message}</p>
              <button type="button" onClick={() => setRetryCount((count) => count + 1)}>重试</button>
            </>
          )}
        </section>
      </main>
    );
  }

  return (
    <div className="admin-grid">
      <a className="skip-link" href="#admin-content">跳到主内容</a>
      <aside className="sidebar">
        <div className="brand">
          <img src="/favicon.svg" width="40" height="40" alt="" />
          <div><strong>穗医通行</strong><span>运营后台</span></div>
        </div>
        <nav className="primary-nav" aria-label="运营导航">
          <NavLink to="/" end>工作台</NavLink>
          {Object.entries(resources).map(([resource, { title }]) => (
            <NavLink key={resource} to={`/manage/${resource}`}>{title}</NavLink>
          ))}
          <NavLink to="/templates">流程模板</NavLink>
          <NavLink to="/ai-settings">AI 服务设置</NavLink>
          <NavLink to="/reconciliation">模拟订金对账</NavLink>
          <NavLink to="/audit">操作记录</NavLink>
          <NavLink to="/health">系统状态</NavLink>
        </nav>
      </aside>
      <div className="admin-body">
        <header className="topbar">
          <span className="account-email">{session.user.email}</span>
          <button className="secondary" type="button" onClick={signOut} disabled={signingOut}>
            {signingOut ? '正在退出…' : '退出登录'}
          </button>
        </header>
        <main id="admin-content" className="admin-content" tabIndex={-1}>
          {signOutError && <p role="alert" className="feedback">{signOutError}</p>}
          <Outlet context={session.user} />
        </main>
      </div>
    </div>
  );
}
