import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'umi';

import Pagination, { pageSize } from '@/components/pagination';
import TemplateEditor, { type TemplateSeed } from '@/components/template-editor';
import { AdminApiError, describeAdminError } from '@/services/admin-api';
import { listOptions, showDate, text, type Row } from '@/services/admin-data';
import {
  getTemplate, listTemplates, previewTemplate, publishTemplate, removeTemplate, restoreTemplate, saveTemplate, scopeLabels,
  type FlowStep, type TemplateBody, type TemplatePreview, type TemplateRecord, type TemplateScope,
} from '@/services/templates-api';
import './templates.css';

type Pane =
  | { mode: 'new'; seed?: TemplateSeed }
  | { mode: 'load' | 'details' | 'edit' | 'publish' | 'remove' | 'restore'; template: TemplateRecord };

type LoadResult<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; message: string };

const initialFilter = { scope: '' as TemplateScope | '', includeDeleted: false, offset: 0 };

function TemplateSteps({ steps }: { steps: FlowStep[] }) {
  return steps.length ? (
    <ol className="template-steps">
      {steps.map((step) => (
        <li key={step.id}>
          <strong>{step.title_zh}</strong>
          {step.title_en && <small>{step.title_en}</small>}
          {step.note_zh && <p>{step.note_zh}</p>}
          {step.note_en && <p lang="en">{step.note_en}</p>}
        </li>
      ))}
    </ol>
  ) : <p>此版本没有步骤。</p>;
}

function archiveLabel(template: TemplateRecord) {
  return template.scope === 'global' ? '停用模板' : '恢复上级继承';
}

function scopeDisplay(
  item: { scope: TemplateScope; scope_id: string | null },
  references: { hospitals: Row[]; campuses: Row[] },
) {
  if (!item.scope_id) return scopeLabels[item.scope];
  const rows = item.scope === 'hospital' ? references.hospitals : references.campuses;
  const label = text(rows.find((row) => row.id === item.scope_id)?.name_zh);
  return `${scopeLabels[item.scope]} · ${label || item.scope_id}`;
}

export default function TemplatesPage() {
  const [filter, setFilter] = useState(initialFilter);
  const [list, setList] = useState<LoadResult<{ items: TemplateRecord[]; total: number }>>({ status: 'loading' });
  const [references, setReferences] = useState({ hospitals: [] as Row[], campuses: [] as Row[] });
  const [referenceError, setReferenceError] = useState('');
  const [referenceReady, setReferenceReady] = useState(false);
  const [campusId, setCampusId] = useState('');
  const [preview, setPreview] = useState<LoadResult<TemplatePreview | null>>({ status: 'loading' });
  const [pane, setPane] = useState<Pane>();
  const [operationError, setOperationError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [change, setChange] = useState(0);
  const [expired, setExpired] = useState(false);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setList({ status: 'loading' });
    listTemplates({ ...filter, limit: pageSize, signal: controller.signal }).then(
      (data) => {
        if (controller.signal.aborted) return;
        if (filter.offset > 0 && filter.offset >= data.total) {
          setFilter((current) => ({ ...current, offset: Math.max(0, Math.ceil(data.total / pageSize) - 1) * pageSize }));
        } else setList({ status: 'ready', data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) setExpired(true);
        else setList({ status: 'failed', message: describeAdminError(error) });
      },
    );
    return () => controller.abort();
  }, [filter, change]);

  useEffect(() => {
    const controller = new AbortController();
    setReferenceError('');
    Promise.all([listOptions('hospitals', controller.signal), listOptions('campuses', controller.signal)]).then(
      ([hospitals, campuses]) => {
        if (controller.signal.aborted) return;
        setReferences({ hospitals, campuses });
        setReferenceReady(true);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) setExpired(true);
        else setReferenceError(describeAdminError(error));
      },
    );
    return () => controller.abort();
  }, [change]);

  useEffect(() => {
    if (!campusId) return;
    const controller = new AbortController();
    setPreview({ status: 'loading' });
    previewTemplate(campusId, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setPreview({ status: 'ready', data }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) setExpired(true);
        else setPreview({ status: 'failed', message: describeAdminError(error) });
      },
    );
    return () => controller.abort();
  }, [campusId, change]);

  useEffect(() => {
    if (pane?.mode !== 'load') return;
    const controller = new AbortController();
    getTemplate(pane.template.id, Boolean(pane.template.deleted_at), controller.signal).then(
      (template) => { if (!controller.signal.aborted) setPane({ mode: 'details', template }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) setExpired(true);
        else {
          setPane(undefined);
          setOperationError(describeAdminError(error));
        }
      },
    );
    return () => controller.abort();
  }, [pane]);

  const paneMode = pane?.mode;
  useEffect(() => {
    if (paneMode) section.current?.focus();
  }, [paneMode]);

  function open(next?: Pane) {
    setOperationError('');
    setConflict(false);
    setNotice('');
    setPane(next);
  }

  async function modify(operation: () => Promise<TemplateRecord | void>, message: string) {
    if (busy) return;
    setOperationError('');
    setConflict(false);
    setNotice('');
    setBusy(true);
    try {
      const result = await operation();
      setPane(result ? { mode: 'details', template: result } : undefined);
      setNotice(message);
      setChange((value) => value + 1);
    } catch (error) {
      if (error instanceof AdminApiError && error.status === 401) setExpired(true);
      else {
        setOperationError(describeAdminError(error));
        if (error instanceof AdminApiError && error.status === 409) setConflict(true);
      }
    } finally {
      setBusy(false);
    }
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setFilter({
      scope: text(values.get('scope')) as TemplateScope | '',
      includeDeleted: values.has('include_deleted'),
      offset: 0,
    });
  }

  function save(body: TemplateBody) {
    if (pane?.mode !== 'edit' && pane?.mode !== 'new') return;
    const original = pane.mode === 'edit' ? pane.template : undefined;
    void modify(() => saveTemplate(original, body), '已保存草稿。');
  }

  function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pane || !('template' in pane)) return;
    const { template } = pane;
    if (pane.mode === 'publish') {
      void modify(() => publishTemplate(template), '已发布新版本。');
      return;
    }
    const reason = text(new FormData(event.currentTarget).get('reason'));
    if (pane.mode === 'remove' && reason) void modify(() => removeTemplate(template.id, reason), '已停用模板。');
    if (pane.mode === 'restore' && reason) void modify(() => restoreTemplate(template.id, reason), '已恢复模板。');
  }

  if (expired) return <Navigate to="/login" replace />;
  const template = pane && 'template' in pane ? pane.template : undefined;
  const edit = pane?.mode === 'new' || pane?.mode === 'edit';
  const decision = pane?.mode === 'publish' ? '发布草稿' : pane?.mode === 'restore' ? '恢复模板'
    : pane?.mode === 'remove' && template ? archiveLabel(template) : '';
  const title = edit ? (template ? '编辑草稿' : '新增模板') : decision || template?.title_zh || '模板';
  const effective = campusId && preview.status === 'ready' ? preview.data : null;

  return (
    <>
      <div className="page-heading">
        <h1>流程模板</h1>
        <button type="button" disabled={busy} onClick={() => open({ mode: 'new' })}>新增模板</button>
      </div>
      {notice && <p role="status" className="notice">{notice}</p>}
      {operationError && !pane && <p role="alert" className="feedback">{operationError}</p>}
      {pane && (
        <section ref={section} tabIndex={-1} className="panel record-panel" aria-labelledby="template-pane">
          <div className="page-heading">
            <h2 id="template-pane">{title}</h2>
            <button className="secondary" type="button" disabled={busy} onClick={() => open()}>关闭</button>
          </div>
          {operationError && <p role="alert" className="feedback">{operationError}</p>}
          {conflict && template && (
            <button type="button" className="secondary" onClick={() => open({ mode: 'load', template })}>
              放弃未保存改动并读取最新版本
            </button>
          )}
          {pane.mode === 'load' && <p role="status">正在读取模板…</p>}
          {edit && (
            <TemplateEditor
              key={`${pane.mode}:${template?.id ?? 'new'}:${pane.mode === 'new' ? pane.seed?.scopeId ?? '' : ''}`}
              template={template} seed={pane.mode === 'new' ? pane.seed : undefined}
              hospitals={references.hospitals} campuses={references.campuses} busy={busy} save={save}
              cancel={() => open(template ? { mode: 'details', template } : undefined)}
            />
          )}
          {pane.mode === 'details' && template && (
            <>
              <dl className="record-details">
                <div><dt>适用范围</dt><dd>{scopeDisplay(template, references)}</dd></div>
                <div><dt>草稿版本</dt><dd>v{template.revision}</dd></div>
                <div><dt>最近发布版本</dt><dd>{template.published_revision === null ? '未发布' : `v${template.published_revision}`}</dd></div>
                {template.deleted_at && <div><dt>停用时间（广州）</dt><dd>{showDate(template.deleted_at)}</dd></div>}
              </dl>
              <h3>草稿步骤</h3>
              <TemplateSteps steps={template.steps} />
              <div className="toolbar-actions">
                {template.deleted_at ? (
                  <button type="button" onClick={() => open({ mode: 'restore', template })}>恢复模板</button>
                ) : (
                  <>
                    <button type="button" onClick={() => open({ mode: 'edit', template })}>编辑草稿</button>
                    <button className="secondary" type="button"
                      disabled={!template.steps.length || template.revision === template.published_revision}
                      onClick={() => open({ mode: 'publish', template })}>发布草稿</button>
                    <button className="danger" type="button" onClick={() => open({ mode: 'remove', template })}>{archiveLabel(template)}</button>
                  </>
                )}
                <Link to={`/audit?${new URLSearchParams({ resource_type: 'flow_templates', resource_id: template.id })}`}>查看操作记录</Link>
              </div>
            </>
          )}
          {decision && template && (
            <form method="post" onSubmit={decide} aria-busy={busy}>
              <fieldset className="editor-fields" disabled={busy}>
                <p><strong>{template.title_zh}</strong> · {scopeDisplay(template, references)}</p>
                {pane.mode === 'publish' ? (
                  <p>发布 v{template.revision} 后，新确认预约采用该生效版本。已有预约继续使用各自的流程快照。</p>
                ) : (
                  <>
                    {pane.mode === 'remove' && (
                      <p>{template.scope === 'global' ? '停用全局模板后，没有下级覆盖的院区将失去默认模板。'
                        : '停用后，新预约采用当前生效的上级模板。'} 已有预约仍保留原有流程。</p>
                    )}
                    <label className="editor-field">
                      <span>操作原因</span>
                      <select name="reason" defaultValue="" required>
                        <option value="">选择原因</option>
                        {pane.mode === 'remove' && template.scope !== 'global' && <option value="inherit_parent">采用上级模板</option>}
                        {pane.mode === 'remove' && <option value="incorrect_record">配置需要纠正</option>}
                        {pane.mode === 'restore' && <option value="corrected_record">配置已纠正</option>}
                        <option value="operator_request">经核实的运营请求</option>
                      </select>
                    </label>
                  </>
                )}
                <div className="toolbar-actions">
                  <button type="submit" className={pane.mode === 'remove' ? 'danger' : undefined}>
                    {busy ? '正在提交…' : `确认${decision}`}
                  </button>
                  <button className="secondary" type="button" onClick={() => open({ mode: 'details', template })}>取消</button>
                </div>
              </fieldset>
            </form>
          )}
        </section>
      )}
      <section className="panel record-panel" aria-labelledby="effective-heading">
        <h2 id="effective-heading">院区生效预览</h2>
        <label className="editor-field compact">
          <span>选择院区</span>
          <select value={campusId} onChange={(event) => {
            setPreview({ status: 'loading' });
            setCampusId(event.target.value);
          }}>
            <option value="">请选择</option>
            {references.campuses.map((campus) => <option key={campus.id} value={campus.id}>{text(campus.name_zh)}</option>)}
          </select>
        </label>
        {!referenceReady && !referenceError && <p role="status">正在读取院区…</p>}
        {referenceError && (
          <div className="toolbar-actions">
            <p role="alert" className="feedback">{referenceError}</p>
            <button type="button" className="secondary" onClick={() => setChange((count) => count + 1)}>重试</button>
          </div>
        )}
        {campusId && preview.status === 'loading' && <p role="status">正在读取生效版本…</p>}
        {campusId && preview.status === 'failed' && (
          <div className="toolbar-actions">
            <p className="feedback" role="alert">{preview.message}</p>
            <button type="button" className="secondary" onClick={() => setChange((count) => count + 1)}>重试</button>
          </div>
        )}
        {campusId && preview.status === 'ready' && !effective && <p>此院区暂无生效的已发布模板。</p>}
        {effective && (
          <>
            <p>{scopeDisplay(effective.source, references)} · v{effective.template.revision} · {effective.template.title_zh}</p>
            <TemplateSteps steps={effective.template.steps} />
            <button type="button" className="secondary" disabled={busy} onClick={() => open({
              mode: 'new',
              seed: { scope: 'campus', scopeId: campusId, content: effective.template },
            })}>复制为新草稿</button>
          </>
        )}
      </section>
      <section className="panel records-list" aria-labelledby="template-list">
        <h2 id="template-list">模板列表</h2>
        <form className="filter-bar" method="get" onSubmit={applyFilters}>
          <label className="editor-field">
            <span>适用范围</span>
            <select name="scope">
              <option value="">全部</option>
              {Object.entries(scopeLabels).map(([scope, label]) => <option key={scope} value={scope}>{label}</option>)}
            </select>
          </label>
          <label className="check-label"><input type="checkbox" name="include_deleted" />含已停用</label>
          <button className="secondary" type="submit">查询</button>
        </form>
        {list.status === 'loading' && <p role="status">正在读取模板…</p>}
        {list.status === 'failed' && (
          <div className="toolbar-actions">
            <p className="feedback" role="alert">{list.message}</p>
            <button type="button" className="secondary" onClick={() => setChange((count) => count + 1)}>重试</button>
          </div>
        )}
        {list.status === 'ready' && (
          <>
            {list.data.items.length ? (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>模板</th><th>范围</th><th>草稿</th><th>发布状态</th><th>操作</th></tr></thead>
                  <tbody>
                    {list.data.items.map((item) => (
                      <tr key={item.id}>
                        <th scope="row">{item.title_zh}<small className="table-note">{item.title_en}</small></th>
                        <td>{scopeDisplay(item, references)}</td>
                        <td>v{item.revision}</td>
                        <td>{item.deleted_at ? '已停用' : item.published_revision === null ? '未发布' : `已发布 v${item.published_revision}`}</td>
                        <td>
                          <button type="button" className="secondary" disabled={busy}
                            onClick={() => open({ mode: 'load', template: item })}>查看</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p>没有符合条件的模板。</p>}
            <Pagination offset={filter.offset} total={list.data.total} onChange={(offset) => setFilter({ ...filter, offset })} />
          </>
        )}
      </section>
    </>
  );
}
