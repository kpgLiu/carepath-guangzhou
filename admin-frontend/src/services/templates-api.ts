import { AdminApiError, request } from './admin-api';
import { asObject, text } from './admin-data';

export const scopeLabels = { global: '全局默认', hospital: '医院', campus: '院区' } as const;
export type TemplateScope = keyof typeof scopeLabels;

export interface FlowStep {
  id: string;
  title_zh: string;
  title_en: string;
  note_zh: string;
  note_en: string;
}

export interface TemplateContent {
  title_zh: string;
  title_en: string;
  steps: FlowStep[];
}

interface ScopeBinding {
  scope: TemplateScope;
  scope_id: string | null;
}

export interface TemplateRecord extends TemplateContent, ScopeBinding {
  id: string;
  revision: number;
  published_revision: number | null;
  deleted_at: string | null;
}

export type TemplateBody = TemplateContent & ScopeBinding;

export interface TemplatePreview {
  source: ScopeBinding;
  template: TemplateContent & { revision: number };
}

function invalidTemplate(): never {
  throw new AdminApiError('后台返回的模板格式错误。', 200);
}

function readScope(value: Record<string, unknown> | undefined): ScopeBinding {
  const scope = value?.scope;
  if (scope !== 'global' && scope !== 'hospital' && scope !== 'campus') invalidTemplate();
  const scopeId = text(value?.scope_id) || null;
  if (scope !== 'global' && scopeId === null) invalidTemplate();
  return { scope, scope_id: scopeId };
}

function readContent(item: Record<string, unknown> | undefined): TemplateContent & { revision: number } {
  if (!item || typeof item.title_zh !== 'string' || typeof item.title_en !== 'string' ||
      typeof item.revision !== 'number' || !Array.isArray(item.steps)) invalidTemplate();
  const steps = item.steps.map((value: unknown): FlowStep => {
    const step = asObject(value);
    if (!step || typeof step.id !== 'string') invalidTemplate();
    return {
      id: step.id,
      title_zh: text(step.title_zh),
      title_en: text(step.title_en),
      note_zh: text(step.note_zh),
      note_en: text(step.note_en),
    };
  });
  return { title_zh: item.title_zh, title_en: item.title_en, revision: item.revision, steps };
}

function readTemplate(value: unknown): TemplateRecord {
  const item = asObject(value);
  if (!item || typeof item.id !== 'string') invalidTemplate();
  return {
    id: item.id,
    ...readScope(item),
    ...readContent(item),
    published_revision: typeof item.published_revision === 'number' ? item.published_revision : null,
    deleted_at: text(item.deleted_at) || null,
  };
}

function templatePath(id: string) {
  return `/templates/${encodeURIComponent(id)}`;
}

export async function listTemplates({
  scope, includeDeleted, limit, offset, signal,
}: {
  scope: TemplateScope | '';
  includeDeleted: boolean;
  limit: number;
  offset: number;
  signal: AbortSignal;
}): Promise<{ items: TemplateRecord[]; total: number }> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (scope) params.set('scope', scope);
  if (includeDeleted) params.set('include_deleted', 'true');
  const page = asObject(await request(`/templates?${params}`, { signal }));
  if (!Array.isArray(page?.items) || typeof page.total !== 'number') invalidTemplate();
  return { items: page.items.map(readTemplate), total: page.total };
}

export async function getTemplate(id: string, deleted: boolean, signal: AbortSignal): Promise<TemplateRecord> {
  const suffix = deleted ? '?include_deleted=true' : '';
  return readTemplate(await request(`${templatePath(id)}${suffix}`, { signal }));
}

export async function saveTemplate(template: TemplateRecord | undefined, body: TemplateBody): Promise<TemplateRecord> {
  const content: TemplateContent = {
    title_zh: body.title_zh,
    title_en: body.title_en,
    steps: body.steps,
  };
  const fields = template ? { ...content, expected_revision: template.revision } : body;
  return readTemplate(await request(template ? templatePath(template.id) : '/templates', {
    method: template ? 'PUT' : 'POST',
    body: JSON.stringify(fields),
  }));
}

export async function publishTemplate(template: TemplateRecord): Promise<TemplateRecord> {
  return readTemplate(await request(`${templatePath(template.id)}/publish`, {
    method: 'POST',
    body: JSON.stringify({ expected_revision: template.revision }),
  }));
}

export async function removeTemplate(id: string, reason: string): Promise<void> {
  await request(`${templatePath(id)}?${new URLSearchParams({ reason })}`, { method: 'DELETE' });
}

export async function restoreTemplate(id: string, reason: string): Promise<TemplateRecord> {
  return readTemplate(await request(`${templatePath(id)}/restore`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  }));
}

export async function previewTemplate(campusId: string, signal: AbortSignal): Promise<TemplatePreview | null> {
  const data = await request(`/templates/preview?${new URLSearchParams({ campus_id: campusId })}`, { signal });
  if (data === null || data === undefined) return null;
  const preview = asObject(data);
  return { source: readScope(asObject(preview?.source)), template: readContent(asObject(preview?.template)) };
}
