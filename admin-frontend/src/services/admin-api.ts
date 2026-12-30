const API_PREFIX = '/api/admin/v1';

export interface AdminUser {
  id: string;
  email: string;
  roles: string[];
}

export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'AdminApiError';
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
}

export async function request(path: string, options: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`${API_PREFIX}${path}`, {
    ...options,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (response.status === 204) return undefined;

  const isJson = response.headers.get('Content-Type')?.includes('json');
  const payload: unknown = isJson ? await response.json().catch(() => undefined) : undefined;
  if (!response.ok) {
    const error = record(record(payload)?.error);
    throw new AdminApiError(
      typeof error?.message === 'string' ? error.message : '后台服务暂时无法完成请求。',
      response.status,
      typeof error?.code === 'string' ? error.code : undefined,
      typeof error?.request_id === 'string' ? error.request_id : undefined,
    );
  }
  if (payload === undefined) {
    throw new AdminApiError('后台服务返回了无法识别的响应。', response.status);
  }
  return payload;
}

export async function loadAdminSession(signal?: AbortSignal): Promise<AdminUser> {
  const user = record(record(await request('/auth/session', { signal }))?.user);
  if (
    typeof user?.id !== 'string' ||
    typeof user.email !== 'string' ||
    !Array.isArray(user.roles) ||
    !user.roles.every((role): role is string => typeof role === 'string')
  ) {
    throw new AdminApiError('后台会话响应格式错误。', 200);
  }
  return { id: user.id, email: user.email, roles: user.roles };
}

export async function logIn(credentials: {
  email: string;
  password: string;
  totp_code: string;
}): Promise<void> {
  await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  });
}

export async function logOut(): Promise<void> {
  await request('/auth/logout', { method: 'POST' });
}

export async function checkAdminHealth(signal?: AbortSignal): Promise<string> {
  const health = record(await request('/health', { signal }));
  if (typeof health?.status !== 'string') {
    throw new AdminApiError('后台状态响应格式错误。', 200);
  }
  return health.status;
}

export function describeAdminError(error: unknown): string {
  if (error instanceof AdminApiError) {
    const messages: Record<string, string> = {
      volunteer_languages: '需填写普通话或粤语，以及至少一种支持的外语，翻译工具不计入。',
      volunteer_campus: '请核对开放预约的服务院区。',
      volunteer_tasks: '请让申请人在服务能力中选择至少一项标准公益协助事项。',
      volunteer_checks: '请逐项完成公益陪诊核验。',
      volunteer_pledge: '需要志愿者本人重新确认公益承诺并提交审核。',
      self_review: '请由其他管理员审核自己的申请。',
      revision_conflict: '资料已变更，请重新加载最新版本。',
      profile_incomplete: '请检查服务能力、院区和可用时段。时段可能已过期。',
    };
    const message = messages[error.code || ''] || error.message;
    return error.requestId ? `${message} 请求编号 ${error.requestId}` : message;
  }
  return '暂时无法连接到后台服务，请稍后重试。';
}
