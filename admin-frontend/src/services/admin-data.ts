import { AdminApiError, request } from './admin-api';

export const resources = {
  users: { title: '用户', auditType: 'users' },
  companions: { title: '陪诊人员', auditType: 'companion_profiles' },
  hospitals: { title: '医院', auditType: 'hospitals' },
  campuses: { title: '院区', auditType: 'campuses' },
} as const;

export type Resource = keyof typeof resources;
export type Row = Record<string, unknown> & { id: string };
export type Query = Record<string, string | number | boolean | undefined>;
export type Payload = Record<string, unknown>;
export type ReviewAction = 'approve' | 'request_changes' | 'reject' | 'pause';

export interface RowPage {
  items: Row[];
  total: number;
}

export const typeLabels: Record<string, string> = {
  volunteer: '免费义工',
  paid: '有偿陪诊',
};

export function asObject(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];
}

export function objects(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.flatMap((entry) => {
    const item = asObject(entry);
    return item ? [item] : [];
  }) : [];
}

export function readRow(value: unknown): Row {
  const data = asObject(value);
  if (typeof data?.id !== 'string') {
    throw new AdminApiError('后台返回的记录格式错误。', 200);
  }
  return { ...data, id: data.id };
}

function withQuery(path: string, query: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

export async function listRows(resource: Resource | 'audit-events', query: Query, signal?: AbortSignal): Promise<RowPage> {
  const page = asObject(await request(withQuery(`/${resource}`, query), { signal }));
  if (!Array.isArray(page?.items) || typeof page.total !== 'number') {
    throw new AdminApiError('后台返回的列表格式错误。', 200);
  }
  return { items: page.items.map(readRow), total: page.total };
}

function rowPath(resource: Resource, id: string) {
  return `/${resource}/${encodeURIComponent(id)}`;
}

export async function getRow(resource: Resource, id: string, deleted: boolean, signal: AbortSignal): Promise<Row> {
  const query = deleted ? resource === 'users' ? { deleted: true } : { include_deleted: true } : {};
  return readRow(await request(withQuery(rowPath(resource, id), query), { signal }));
}

export async function saveRow(resource: Resource, payload: Payload, id?: string): Promise<Row> {
  return readRow(await request(id ? rowPath(resource, id) : `/${resource}`, {
    method: id ? 'PATCH' : 'POST',
    body: JSON.stringify(payload),
  }));
}

export async function removeRow(resource: Resource, id: string, reason: string): Promise<void> {
  await request(withQuery(rowPath(resource, id), { reason }), { method: 'DELETE' });
}

export async function restoreRow(resource: Resource, id: string, reason: string): Promise<Row> {
  const path = `${rowPath(resource, id)}/restore`;
  return readRow(await request(resource === 'users' ? path : withQuery(path, { reason }), {
    method: 'POST',
    ...(resource === 'users' ? { body: JSON.stringify({ reason }) } : {}),
  }));
}

export async function reviewRow(
  id: string, action: ReviewAction, reason: string, revision: unknown, checks: string[],
): Promise<Row> {
  return readRow(await request(`${rowPath('companions', id)}/review`, {
    method: 'POST',
    body: JSON.stringify({
      action,
      ...(checks.length ? { volunteer_checks: checks } : {}),
      ...(reason ? { reason } : {}),
      ...(typeof revision === 'number' ? { expected_revision: revision } : {}),
    }),
  }));
}

export async function listOptions(resource: 'hospitals' | 'campuses', signal: AbortSignal): Promise<Row[]> {
  const items: Row[] = [];
  const limit = 50;
  for (let offset = 0; ; offset += limit) {
    const page = await listRows(resource, { offset, limit }, signal);
    items.push(...page.items);
    if (offset + page.items.length >= page.total || page.items.length === 0) return items;
  }
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Shanghai',
});

export function showDate(value: unknown): string {
  const milliseconds = Date.parse(text(value));
  return Number.isNaN(milliseconds) ? '—' : dateFormat.format(milliseconds);
}
