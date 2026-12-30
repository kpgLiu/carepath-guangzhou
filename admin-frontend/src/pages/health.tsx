import { useEffect, useState } from 'react';
import { Navigate } from 'umi';

import { AdminApiError, checkAdminHealth, describeAdminError } from '@/services/admin-api';

type Health =
  | { status: 'checking' }
  | { status: 'checked'; value: string; checkedAt: Date }
  | { status: 'signed-out' }
  | { status: 'error'; message: string };

export default function HealthPage() {
  const [health, setHealth] = useState<Health>({ status: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    checkAdminHealth(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) {
          setHealth({ status: 'checked', value, checkedAt: new Date() });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) {
          setHealth({ status: 'signed-out' });
        } else {
          setHealth({ status: 'error', message: describeAdminError(error) });
        }
      },
    );
    return () => controller.abort();
  }, [attempt]);

  if (health.status === 'signed-out') return <Navigate to="/login" replace />;

  return (
    <>
      <h1>系统状态</h1>
      <section className="panel compact">
        <h2>后台 API</h2>
        {health.status === 'checking' && <p role="status">正在检查…</p>}
        {health.status === 'error' && <p className="feedback" role="alert">{health.message}</p>}
        {health.status === 'checked' && (
          <dl className="details" role="status">
            <div><dt>接口状态</dt><dd>{health.value === 'ok' ? '可用' : health.value}</dd></div>
            <div>
              <dt>检查时间</dt>
              <dd><time dateTime={health.checkedAt.toISOString()}>
                {health.checkedAt.toLocaleString('zh-CN')}
              </time></dd>
            </div>
          </dl>
        )}
        <button
          className="secondary"
          type="button"
          disabled={health.status === 'checking'}
          onClick={() => {
            setHealth({ status: 'checking' });
            setAttempt((count) => count + 1);
          }}
        >
          重新检查
        </button>
      </section>
    </>
  );
}
