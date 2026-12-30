import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useSearchParams } from 'umi';

import Pagination, { pageSize } from '@/components/pagination';
import { AdminApiError, describeAdminError } from '@/services/admin-api';
import { listRows, resources, showDate, text, type RowPage } from '@/services/admin-data';

const resourceTypes = [
  ...Object.values(resources),
  { auditType: 'flow_templates', title: '流程模板' },
  { auditType: 'care_preferences', title: 'AI 服务设置' },
];
const reasonLabels: Record<string, string> = {
  duplicate_record: '重复录入',
  incorrect_record: '资料错误',
  no_longer_available: '停止使用',
  operator_request: '经核实的运营请求',
  corrected_record: '资料已更正',
  restored_availability: '恢复服务',
  approve: '审核通过',
  request_changes: '要求补充',
  reject: '拒绝',
  pause: '暂停展示',
};

const actionLabels: Record<string, string> = {
  volunteer_verified: '核验志愿者语言、院区、时段和职责',
  volunteer_pledge: '申请人承诺公益服务',
  volunteer_paused: '志愿者主动暂停',
};

export default function AuditPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const resourceType = searchParams.get('resource_type') || '';
  const resourceId = searchParams.get('resource_id') || '';
  const queryOffset = Number(searchParams.get('offset'));
  const offset = Number.isSafeInteger(queryOffset) && queryOffset > 0 ? queryOffset : 0;
  const [page, setPage] = useState<RowPage>();
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setError('');
    listRows('audit-events', { resource_type: resourceType, resource_id: resourceId, offset, limit: pageSize }, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setPage(result); },
      (caught: unknown) => {
        if (controller.signal.aborted) return;
        if (caught instanceof AdminApiError && caught.status === 401) setExpired(true);
        else setError(describeAdminError(caught));
      },
    );
    return () => controller.abort();
  }, [resourceId, resourceType, offset, tries]);

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const params = new URLSearchParams();
    const type = text(fields.get('resource_type')).trim();
    const id = text(fields.get('resource_id')).trim();
    if (type) params.set('resource_type', type);
    if (id) params.set('resource_id', id);
    if (params.toString() === searchParams.toString()) setTries((count) => count + 1);
    else setSearchParams(params);
  }

  function paginate(next: number) {
    const params = new URLSearchParams(searchParams);
    if (next) params.set('offset', String(next));
    else params.delete('offset');
    setSearchParams(params);
  }

  if (expired) return <Navigate to="/login" replace />;

  return (
    <>
      <h1>操作记录</h1>
      <section className="panel records-list" aria-label="操作记录列表">
        <form method="get" className="filter-bar" key={`${resourceType}:${resourceId}`} onSubmit={filter}>
          <label className="editor-field">
            <span>资源类型</span>
            <select name="resource_type" defaultValue={resourceType}>
              <option value="">全部</option>
              {resourceType && !resourceTypes.some(({ auditType }) => auditType === resourceType) && (
                <option value={resourceType}>{resourceType}</option>
              )}
              {resourceTypes.map(({ auditType, title }) => <option key={auditType} value={auditType}>{title}</option>)}
            </select>
          </label>
          <label className="editor-field">
            <span>资源编号</span>
            <input name="resource_id" defaultValue={resourceId} maxLength={36}
              pattern="[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}" />
          </label>
          <button type="submit" className="secondary">查询</button>
        </form>
        {error && (
          <div className="toolbar-actions">
            <p className="feedback" role="alert">{error}</p>
            <button className="secondary" type="button" onClick={() => setTries((count) => count + 1)}>重试</button>
          </div>
        )}
        {!page && !error && <p role="status">正在读取操作记录…</p>}
        {page && (
          <>
            {page.items.length ? (
              <div className="table-scroll">
                <table className="audit-table">
                  <thead><tr><th>时间（广州）</th><th>动作与结果</th><th>资源</th><th>经办人</th><th>原因</th></tr></thead>
                  <tbody>{page.items.map((row) => {
                    const type = text(row.resource_type);
                    const reason = text(row.reason);
                    return (
                      <tr key={row.id}>
                        <th scope="row">{showDate(row.occurred_at)}</th>
                        <td>{actionLabels[text(row.action)] || text(row.action) || '—'}<small className="table-note">{text(row.result) || '—'}</small></td>
                        <td>{resourceTypes.find(({ auditType }) => auditType === type)?.title || type || '—'}
                          <small className="table-note">{text(row.resource_id)}</small></td>
                        <td>{text(row.actor_id) || '系统 / 未记录'}</td>
                        <td>{reasonLabels[reason] || reason || '—'}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            ) : <p>没有符合条件的操作记录。</p>}
            <Pagination offset={offset} total={page.total} onChange={paginate} />
          </>
        )}
      </section>
    </>
  );
}
