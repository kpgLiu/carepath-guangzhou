import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useParams } from 'umi';

import Pagination, { pageSize } from '@/components/pagination';
import RecordDetails, { moderationStatuses, rolesLabel, rowStatus, rowTitle } from '@/components/record-details';
import RecordEditor from '@/components/record-editor';
import { AdminApiError, describeAdminError } from '@/services/admin-api';
import {
  getRow, listOptions, listRows, objects, removeRow, resources, restoreRow, reviewRow, saveRow, showDate, strings, text, typeLabels,
  type Payload, type Query, type Resource, type ReviewAction, type Row, type RowPage,
} from '@/services/admin-data';

const reviewLabels: Record<ReviewAction, string> = {
  approve: '审核通过',
  request_changes: '要求补充',
  reject: '拒绝',
  pause: '暂停展示',
};

const reviewStatuses = ['draft', 'pending', 'changes_requested', 'rejected', 'published', 'paused'];

function VolunteerReview({ row, campuses }: { row: Row; campuses: Row[] }) {
  const sites = strings(row.campus_ids).map((id) => campuses.find((campus) => campus.id === id));
  const checks = {
    languages: '已通过现场或远程对话核实所列语言的日常沟通能力，未将翻译工具作为口语证明。',
    campuses: '已与本人确认能到场的广州服务院区，至少一个院区开放预约。',
    availability: '已确认广州当地可服务日期、时段及实际到场意愿。',
    boundaries: '本人已承诺免费协助、保护隐私，不代诊、不推荐医院、不提供专业导诊或医疗口译。公开资料不含个人联系方式或患者信息。',
  };
  return (
    <fieldset className="editor-fields">
      <legend>公益陪诊核验 · 第 {String(row.revision)} 版</legend>
      <p className="field-hint">须逐项完成核验后再勾选。需要补充时请取消并选择「要求补充」。</p>
      <dl className="record-details">
        <div><dt>自报口语</dt><dd>{strings(row.languages).join('、') || '未填写'}</dd></div>
        <div><dt>服务院区</dt><dd>{sites.map((campus) => !campus ? '待核对院区'
          : text(campus.name_zh) + (campus.booking_enabled === true ? '' : '（未开放）')).join('、') || '未选择'}</dd></div>
        <div><dt>可服务时段（广州）</dt><dd>{objects(row.availability).map((slot, index) => (
          <div key={index}>{showDate(slot.start_at)} 至 {showDate(slot.end_at)}</div>
        ))}</dd></div>
        <div><dt>服务能力</dt><dd>{strings(row.skills).join('、') || '未填写'}</dd></div>
      </dl>
      {Object.entries(checks).map(([key, label]) => (
        <label className="check-label" key={key}>
          <input type="checkbox" required name="volunteer_checks" value={key} />
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  );
}

type Selection =
  | { mode: 'new' }
  | { mode: 'loading' | 'details' | 'edit' | 'delete' | 'restore'; row: Row }
  | { mode: 'review'; row: Row; action: ReviewAction };

const initialFilters = { search: '', deleted: false, type: '', status: '', hospitalId: '', offset: 0 };

function allowedActions(row: Row): ReviewAction[] {
  const status = text(row.status);
  const actions: ReviewAction[] = [];
  const approvable = row.service_type === 'volunteer'
    ? status === 'pending' && row.volunteer_pledged === true
    : status === 'pending' || status === 'paused' || (status === 'draft' && row.managed_by_admin === true);
  if (row.user_id && approvable) {
    actions.push('approve');
  }
  if (status === 'pending') actions.push('request_changes', 'reject');
  if (row.has_published_version === true && (status === 'published' || row.is_public === true)) {
    actions.push('pause');
  }
  return actions;
}

function managementQuery(resource: Resource, filters: typeof initialFilters): Query {
  const pagination = { q: filters.search, offset: filters.offset, limit: pageSize };
  return {
    ...pagination,
    ...(resource === 'users' ? { deleted: filters.deleted } : { include_deleted: filters.deleted }),
    ...(resource === 'campuses' ? { hospital_id: filters.hospitalId } : {}),
    ...(resource === 'companions' ? { type: filters.type, status: filters.status } : {}),
  };
}

function summary(resource: Resource, row: Row, choices: Row[]): string {
  switch (resource) {
    case 'users':
      return rolesLabel(row);
    case 'companions':
      return [typeLabels[text(row.service_type)], strings(row.campus_ids).length ? `${strings(row.campus_ids).length} 个院区` : ''].filter(Boolean).join(' · ') || '—';
    case 'campuses':
      return text(choices.find((choice) => choice.id === row.hospital_id)?.name_zh) || text(row.address_zh) || '—';
    case 'hospitals':
      return text(row.name_en) || '—';
  }
}

function Management({ resource }: { resource: Resource }) {
  const { title, auditType } = resources[resource];
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState<RowPage>();
  const [listError, setListError] = useState('');
  const [operationError, setOperationError] = useState('');
  const [reloadRecord, setReloadRecord] = useState(false);
  const [choices, setChoices] = useState<Row[]>();
  const [optionsError, setOptionsError] = useState('');
  const [selection, setSelection] = useState<Selection>();
  const [notice, setNotice] = useState('');
  const [expired, setExpired] = useState(false);
  const [changed, setChanged] = useState(0);
  const [busy, setBusy] = useState(false);
  const detail = useRef<HTMLElement>(null);
  const optionsResource = resource === 'campuses' ? 'hospitals' : resource === 'companions' ? 'campuses' : undefined;

  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setListError('');
    listRows(resource, managementQuery(resource, filters), controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (filters.offset > 0 && filters.offset >= result.total) {
          setFilters((previous) => ({ ...previous, offset: Math.max(0, Math.ceil(result.total / pageSize) - 1) * pageSize }));
          return;
        }
        setPage(result);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) setExpired(true);
        else setListError(describeAdminError(error));
      },
    );
    return () => controller.abort();
  }, [changed, resource, filters]);

  useEffect(() => {
    if (!optionsResource) return;
    const controller = new AbortController();
    setChoices(undefined);
    setOptionsError('');
    listOptions(optionsResource, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setChoices(result); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) setExpired(true);
        else setOptionsError(describeAdminError(error));
      },
    );
    return () => controller.abort();
  }, [optionsResource, changed]);

  useEffect(() => {
    if (selection?.mode !== 'loading') return;
    const controller = new AbortController();
    getRow(resource, selection.row.id, Boolean(selection.row.deleted_at), controller.signal).then(
      (row) => { if (!controller.signal.aborted) setSelection({ mode: 'details', row }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AdminApiError && error.status === 401) setExpired(true);
        else {
          setSelection(undefined);
          setOperationError(describeAdminError(error));
        }
      },
    );
    return () => controller.abort();
  }, [resource, selection]);

  const selectionMode = selection?.mode;
  useEffect(() => {
    if (selectionMode) detail.current?.focus();
  }, [selectionMode]);

  function select(next?: Selection) {
    setOperationError('');
    setReloadRecord(false);
    setNotice('');
    setSelection(next);
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setFilters({
      search: text(fields.get('search')).trim(),
      deleted: fields.has('deleted'),
      type: text(fields.get('type')),
      status: text(fields.get('status')),
      hospitalId: text(fields.get('hospital_id')),
      offset: 0,
    });
  }

  async function mutate(operation: () => Promise<Row | void>, message: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setOperationError('');
    setReloadRecord(false);
    try {
      const updated = await operation();
      setSelection(updated ? { mode: 'details', row: updated } : undefined);
      setNotice(message);
      setChanged((count) => count + 1);
    } catch (error) {
      if (error instanceof AdminApiError && error.status === 401) setExpired(true);
      else {
        setOperationError(describeAdminError(error));
        if (error instanceof AdminApiError && error.code === 'revision_conflict') setReloadRecord(true);
      }
    } finally {
      setBusy(false);
    }
  }

  function save(payload: Payload) {
    if (!selection || (selection.mode !== 'edit' && selection.mode !== 'new')) return;
    if (!Object.keys(payload).length) {
      setNotice('没有需要保存的变更。');
      setOperationError('');
      return;
    }
    const id = selection.mode === 'edit' ? selection.row.id : undefined;
    void mutate(() => saveRow(resource, payload, id), id ? '已保存变更。' : '已新增记录。');
  }

  function applyDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection || !('row' in selection)) return;
    const fields = new FormData(event.currentTarget);
    const reason = text(fields.get('reason')).trim();
    if (!reason && (selection.mode !== 'review' || selection.action === 'request_changes' || selection.action === 'reject')) {
      setOperationError('请填写操作原因。');
      return;
    }
    const { row } = selection;
    if (selection.mode === 'delete') {
      void mutate(() => removeRow(resource, row.id, reason), '已软删除。可以从已删除范围恢复。');
    } else if (selection.mode === 'restore') {
      void mutate(() => restoreRow(resource, row.id, reason), '已恢复记录。');
    } else if (selection.mode === 'review') {
      const { action } = selection;
      const checks = strings(fields.getAll('volunteer_checks'));
      void mutate(() => reviewRow(row.id, action, reason, row.revision, checks), '已记录审核结果。');
    }
  }

  if (expired) return <Navigate to="/login" replace />;

  const picked = selection && 'row' in selection ? selection.row : undefined;
  const isReadOnly = resource === 'users' && strings(picked?.roles).includes('admin');
  const underReview = resource === 'companions' && picked?.status === 'pending';
  const isEditor = selection?.mode === 'new' || selection?.mode === 'edit';
  const actionLabel = selection?.mode === 'review' ? reviewLabels[selection.action]
    : selection?.mode === 'restore' ? '恢复记录'
    : selection?.mode === 'delete' ? '软删除' : '';
  const panelTitle = isEditor ? `${selection?.mode === 'new' ? '新增' : '编辑'}${title}`
    : actionLabel || (picked ? rowTitle(resource, picked) : title);
  const descriptions = { users: '角色', companions: '服务类型与院区', hospitals: '英文名称', campuses: '所属医院或地址' };

  return (
    <>
      <div className="page-heading">
        <h1>{title}</h1>
        <button type="button" onClick={() => select({ mode: 'new' })} disabled={busy}>新增{title}</button>
      </div>
      {notice && <p className="notice" role="status">{notice}</p>}
      {!selection && operationError && <p className="feedback" role="alert">{operationError}</p>}
      {selection && (
        <section ref={detail} className="panel record-panel" tabIndex={-1} aria-labelledby="record-heading">
          <div className="page-heading">
            <h2 id="record-heading">{panelTitle}</h2>
            <button type="button" className="secondary" disabled={busy} onClick={() => select()}>关闭</button>
          </div>
          {operationError && <p role="alert" className="feedback">{operationError}</p>}
          {reloadRecord && picked && (
            <button className="secondary" type="button" onClick={() => select({ mode: 'loading', row: picked })}>
              放弃未保存改动并读取最新版本
            </button>
          )}
          {selection.mode === 'loading' && <p role="status">正在读取详情…</p>}
          {isEditor && optionsResource && !choices && (
            optionsError ? (
              <>
                <p className="feedback" role="alert">{optionsError}</p>
                <button className="secondary" type="button" onClick={() => setChanged((count) => count + 1)}>重新读取关联资料</button>
              </>
            ) : <p role="status">正在读取关联资料…</p>
          )}
          {isEditor && (!optionsResource || choices) && (
            <RecordEditor key={`${selection.mode}:${picked?.id || 'new'}`} resource={resource} row={picked}
              options={choices || []} busy={busy} onSave={save}
              onCancel={() => select(picked ? { mode: 'details', row: picked } : undefined)} />
          )}
          {selection.mode === 'details' && picked && (
            <>
              <RecordDetails resource={resource} row={picked} options={choices || []} />
              {isReadOnly && <p className="field-hint">管理员身份由授权人员通过后台命令维护。</p>}
              {underReview && <p className="field-hint">审核中的资料可先处理审核，再进行编辑。</p>}
              {resource === 'companions' && picked.service_type === 'volunteer' && !picked.deleted_at
                && !picked.volunteer_pledged && picked.status !== 'published' && (
                <p className="field-hint">{underReview ? '请先选择「要求补充」，让申请人重新提交。' : ''}
                  志愿者须本人登录并同意公益承诺后提交，后台代录、暂停恢复也需本人确认。
                </p>
              )}
              <div className="toolbar-actions">
                {!isReadOnly && picked.deleted_at ? (
                  <button type="button" onClick={() => select({ mode: 'restore', row: picked })}>恢复记录</button>
                ) : null}
                {!isReadOnly && !picked.deleted_at && (
                  <>
                    {!underReview && <button type="button" onClick={() => select({ mode: 'edit', row: picked })}>编辑</button>}
                    {resource === 'companions' && allowedActions(picked).map((action) => (
                      <button className="secondary" type="button" key={action}
                        onClick={() => select({ mode: 'review', row: picked, action })}>{reviewLabels[action]}</button>
                    ))}
                    <button className="danger" type="button" onClick={() => select({ mode: 'delete', row: picked })}>软删除</button>
                  </>
                )}
                <Link to={`/audit?${new URLSearchParams({ resource_type: auditType, resource_id: picked.id })}`}>查看操作记录</Link>
              </div>
            </>
          )}
          {actionLabel && picked && (
            <form key={`${actionLabel}:${picked.id}:${picked.revision}`} method="post" onSubmit={applyDecision} aria-busy={busy}>
              <fieldset className="editor-fields" disabled={busy}>
                <p className="field-hint">{rowTitle(resource, picked)}</p>
                {selection.mode === 'review' && selection.action === 'approve' && picked.service_type === 'volunteer' && (
                  <VolunteerReview row={picked} campuses={choices || []} />
                )}
                {selection.mode === 'review' ? (
                  <label className="editor-field">
                    <span>审核意见</span>
                    <textarea name="reason" required={selection.action === 'request_changes' || selection.action === 'reject'}
                      maxLength={500} rows={3} />
                    <small>申请人可见。请说明需补充的具体事项，避免写入私人资料。</small>
                  </label>
                ) : (
                  <label className="editor-field">
                    <span>操作原因</span>
                    <select name="reason" required defaultValue="">
                      <option value="">选择原因</option>
                      {selection.mode === 'delete' ? (
                        <>
                          <option value="duplicate_record">重复录入</option>
                          <option value="incorrect_record">资料错误</option>
                          <option value="no_longer_available">停止使用</option>
                          <option value="operator_request">经核实的运营请求</option>
                        </>
                      ) : (
                        <>
                          <option value="corrected_record">资料已更正</option>
                          <option value="restored_availability">恢复服务</option>
                          <option value="operator_request">经核实的运营请求</option>
                        </>
                      )}
                    </select>
                  </label>
                )}
                <div className="toolbar-actions">
                  <button type="submit" className={selection.mode === 'delete' ? 'danger' : undefined}>
                    {busy ? '正在提交…' : `确认${actionLabel}`}
                  </button>
                  <button type="button" className="secondary" onClick={() => select({ mode: 'details', row: picked })}>取消</button>
                </div>
              </fieldset>
            </form>
          )}
        </section>
      )}
      <section className="panel records-list" aria-label={`${title}列表`}>
        <form className="filter-bar" method="get" onSubmit={applyFilters}>
          <label className="editor-field">
            <span>{resource === 'users' ? '完整邮箱或用户编号' : `搜索${title}`}</span>
            <input type="search" name="search" maxLength={resource === 'users' ? 254 : 160} />
          </label>
          {resource === 'companions' && (
            <>
              <label className="editor-field">
                <span>服务类型</span>
                <select name="type">
                  <option value="">全部</option>
                  <option value="volunteer">免费义工</option>
                  <option value="paid">有偿陪诊</option>
                </select>
              </label>
              <label className="editor-field">
                <span>审核状态</span>
                <select name="status">
                  <option value="">全部</option>
                  {reviewStatuses.map((status) => <option key={status} value={status}>{moderationStatuses[status]}</option>)}
                </select>
              </label>
            </>
          )}
          {resource === 'campuses' && choices?.length ? (
            <label className="editor-field">
              <span>所属医院</span>
              <select name="hospital_id">
                <option value="">全部医院</option>
                {choices.map((hospital) => <option key={hospital.id} value={hospital.id}>{text(hospital.name_zh)}</option>)}
              </select>
            </label>
          ) : null}
          <label className="check-label">
            <input type="checkbox" name="deleted" />
            {resource === 'users' ? '仅已删除' : '含已删除'}
          </label>
          <button type="submit" className="secondary" disabled={busy}>查询</button>
        </form>
        {listError && (
          <div className="toolbar-actions">
            <p className="feedback" role="alert">{listError}</p>
            <button type="button" className="secondary" onClick={() => setChanged((count) => count + 1)}>重试</button>
          </div>
        )}
        {!page && !listError && <p role="status">正在读取列表…</p>}
        {page && (
          <>
            {page.items.length ? (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>名称</th><th>{descriptions[resource]}</th><th>状态</th><th>操作</th></tr></thead>
                  <tbody>
                    {page.items.map((row) => (
                      <tr key={row.id}>
                        <th scope="row">{rowTitle(resource, row)}</th>
                        <td>{summary(resource, row, choices || [])}</td>
                        <td>
                          <span className={row.deleted_at ? 'status-pill muted' : 'status-pill'}>{rowStatus(resource, row)}</span>
                          {row.deleted_at ? <small className="table-note">{showDate(row.deleted_at)}</small> : null}
                        </td>
                        <td><button type="button" className="secondary" disabled={busy}
                          onClick={() => select({ mode: 'loading', row })}>查看</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p>没有符合条件的记录。</p>}
            <Pagination offset={filters.offset} total={page.total} onChange={(offset) => setFilters({ ...filters, offset })} />
          </>
        )}
      </section>
    </>
  );
}

export default function ManagementPage() {
  const { resource } = useParams();
  if (resource && Object.hasOwn(resources, resource)) {
    return <Management key={resource} resource={resource as Resource} />;
  }
  return <Navigate to="/" replace />;
}
