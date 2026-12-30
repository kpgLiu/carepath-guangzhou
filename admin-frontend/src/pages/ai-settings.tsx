import { useEffect, useState } from 'react';
import { Link, Navigate } from 'umi';

import { AdminApiError, describeAdminError } from '@/services/admin-api';
import {
  loadSettings, providerNames, providers, updateSettings,
  type Preferences, type Provider, type Settings,
} from '@/services/care-settings';

function summary(choice: Preferences) {
  return choice.provider === 'local'
    ? '本地词表'
    : `${providerNames[choice.provider]} · ${choice.model} · ${choice.timeout_seconds} 秒`;
}

export default function AISettings() {
  const [settings, setSettings] = useState<Settings>();
  const [draft, setDraft] = useState<Preferences>();
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function receive(value: Settings) {
    setSettings(value);
    setDraft(value.selected);
  }

  function failed(reason: unknown) {
    if (reason instanceof AdminApiError) {
      if (reason.status === 401) return setExpired(true);
      if (reason.code === 'revision_conflict') return setError('其他管理员已更改设置。请刷新后重新核对。');
      if (reason.code === 'provider_disabled') return setError('此部署未允许该服务商。请刷新设置。');
      if (reason.status === 422) return setError('请核对服务商、模型和超时时间。');
    }
    setError(describeAdminError(reason));
  }

  useEffect(() => {
    const controller = new AbortController();
    setSettings(undefined);
    setError('');
    setNotice('');
    loadSettings(controller.signal).then(
      (value) => { if (!controller.signal.aborted) receive(value); },
      (reason) => { if (!controller.signal.aborted) failed(reason); },
    );
    return () => controller.abort();
  }, [refresh]);

  function edit(next: Preferences) {
    setDraft(next);
    setNotice('');
  }

  async function submit(value: Preferences | null) {
    if (!settings || saving) return;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const saved = await updateSettings(settings.revision, value);
      receive(saved);
      setNotice(`${value ? '设置已保存' : '已恢复部署默认值'}。当前使用${summary(saved.effective)}。`);
    } catch (reason) {
      failed(reason);
    } finally {
      setSaving(false);
    }
  }

  if (expired) return <Navigate to="/login" replace />;
  return (
    <>
      <div className="page-heading">
        <h1>AI 服务设置</h1>
        <button type="button" className="secondary" disabled={saving} onClick={() => setRefresh((n) => n + 1)}>
          刷新设置
        </button>
      </div>
      <p>用于症状提取和中英对话。用户单次授权后才发送当前一句原文，就诊卡查词只发送词组。无可用服务时保留本站词表和常用语。可单独启用 DeepSeek 录音转写，每段录音需另行确认发送。浏览器转写由浏览器自行处理。</p>
      {error && <p role="alert" className="feedback">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {!settings && !error && <p role="status">正在读取设置…</p>}
      {settings && draft && (
        <div className="dashboard-grid">
          <section className="panel record-panel">
            <h2>咨询服务</h2>
            <form onSubmit={(event) => { event.preventDefault(); void submit(draft); }}>
              <fieldset className="editor-fields" disabled={saving}>
                <label className="editor-field">
                  <span>服务商</span>
                  <select value={draft.provider} onChange={(event) => {
                    const provider = event.currentTarget.value as Provider;
                    const timeout = provider === 'local' ? settings.defaults.timeout_seconds : draft.timeout_seconds;
                    edit({ provider, model: settings.providers[provider].models[0], timeout_seconds: timeout });
                  }}>
                    {providers.map((id) => (
                      <option value={id} key={id} disabled={!settings.providers[id].allowed}>
                        {providerNames[id]}{!settings.providers[id].allowed ? '（未开放）' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.provider === 'local' ? (
                  <p className="field-hint">仅在应用内匹配固定词表，不调用外部模型。</p>
                ) : (
                  <>
                    <label className="editor-field">
                      <span>模型</span>
                      <select value={draft.model} onChange={(event) => edit({ ...draft, model: event.currentTarget.value })}>
                        {settings.providers[draft.provider].models.map((model) => <option key={model}>{model}</option>)}
                      </select>
                    </label>
                    <label className="editor-field">
                      <span>超时时间（秒）</span>
                      <input type="number" min={2} max={15} step={1} required
                        value={draft.timeout_seconds || ''} onChange={(event) =>
                          edit({ ...draft, timeout_seconds: event.currentTarget.valueAsNumber })} />
                      <small>可设置为 2 至 15 秒。</small>
                    </label>
                    {!settings.providers[draft.provider].allowed ? (
                      <p className="feedback">部署未开放此服务商，当前只能使用本地词表。</p>
                    ) : !settings.providers[draft.provider].key_configured && (
                      <p className="field-hint">后端未配置可用密钥。保存后仍使用本地词表，密钥配置生效后才可调用模型。</p>
                    )}
                  </>
                )}
                <div className="toolbar-actions">
                  <button type="submit" disabled={!settings.providers[draft.provider].allowed}>
                    {saving ? '正在保存…' : '保存设置'}
                  </button>
                  {settings.overridden && (
                    <button className="secondary" type="button" onClick={() => void submit(null)}>恢复部署默认值</button>
                  )}
                </div>
                <p className="field-hint">部署默认值为 {summary(settings.defaults)}。更改后从下一次请求生效。</p>
              </fieldset>
            </form>
          </section>
          <section className="panel record-panel">
            <h2>当前运行配置</h2>
            <dl className="details">
              <div><dt>实际使用</dt><dd>{summary(settings.effective)}</dd></div>
              <div><dt>配置来源</dt><dd>{settings.overridden ? '后台设置' : '部署默认值'} · 版本 {settings.revision}</dd></div>
              {providers.filter((id) => id !== 'local').map((id) => (
                <div key={id}>
                  <dt>{providerNames[id]}</dt>
                  <dd>{settings.providers[id].key_configured ? '已配置密钥' : '未配置可用密钥'}
                    {!settings.providers[id].allowed && ' · 未开放'}</dd>
                </div>
              ))}
            </dl>
            <p>密钥仅在后端环境中管理。配置状态不代表已通过服务商认证。</p>
            <p>中国大陆部署请勿启用 OpenAI。切换前请核对
              <a href="https://help.openai.com/zh-hans-cn/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories"
                target="_blank" rel="noopener noreferrer">服务地区</a>和数据处理要求。</p>
            <Link to="/audit?resource_type=care_preferences">查看设置变更记录</Link>
          </section>
        </div>
      )}
    </>
  );
}
