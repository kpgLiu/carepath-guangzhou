import { AdminApiError, request } from './admin-api';
import { asObject } from './admin-data';

const path = '/care/preferences';
export const providerNames = { local: '本地词表', deepseek: 'DeepSeek', openai: 'OpenAI' };
export type Provider = keyof typeof providerNames;
export const providers = Object.keys(providerNames) as Provider[];
export type Preferences = { provider: Provider; model: string; timeout_seconds: number };
type ProviderOption = { models: string[]; allowed: boolean; key_configured: boolean };
export type Settings = {
  selected: Preferences;
  effective: Preferences;
  defaults: Preferences;
  overridden: boolean;
  revision: number;
  providers: Record<Provider, ProviderOption>;
};

function invalid(): never {
  throw new AdminApiError('服务设置响应格式错误。', 200);
}

function readSettings(value: unknown): Settings {
  const data = asObject(value);
  const choices = asObject(data?.providers);
  if (!data || !choices || typeof data.overridden !== 'boolean' ||
    typeof data.revision !== 'number' || !Number.isSafeInteger(data.revision) || data.revision < 0) invalid();
  const options = {} as Record<Provider, ProviderOption>;
  for (const provider of providers) {
    const item = asObject(choices[provider]);
    if (!item || !Array.isArray(item.models) || !item.models.length ||
      !item.models.every((model) => typeof model === 'string' && model.length > 0 && model.length <= 32) ||
      typeof item.allowed !== 'boolean' || typeof item.key_configured !== 'boolean') invalid();
    options[provider] = { models: item.models, allowed: item.allowed, key_configured: item.key_configured };
  }
  function preference(raw: unknown): Preferences {
    const row = asObject(raw);
    const provider = providers.find((id) => id === row?.provider);
    if (!row || !provider || typeof row.model !== 'string' || !options[provider].models.includes(row.model) ||
      typeof row.timeout_seconds !== 'number' || !Number.isInteger(row.timeout_seconds) ||
      row.timeout_seconds < 2 || row.timeout_seconds > 15) invalid();
    return { provider, model: row.model, timeout_seconds: row.timeout_seconds };
  }
  return {
    selected: preference(data.selected), effective: preference(data.effective), defaults: preference(data.defaults),
    overridden: data.overridden, revision: data.revision, providers: options,
  };
}

export async function loadSettings(signal: AbortSignal) {
  return readSettings(await request(path, { signal }));
}

export async function updateSettings(revision: number, selected: Preferences | null) {
  const body = selected ? {
    expected_revision: revision, provider: selected.provider, model: selected.model,
    timeout_seconds: selected.timeout_seconds,
  } : { expected_revision: revision };
  return readSettings(await request(selected ? path : path + '/reset', {
    method: selected ? 'PUT' : 'POST', body: JSON.stringify(body),
  }));
}
