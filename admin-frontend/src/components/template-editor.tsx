import { useState, type FormEvent } from 'react';

import { text, type Row } from '@/services/admin-data';
import { scopeLabels, type FlowStep, type TemplateBody, type TemplateContent, type TemplateRecord, type TemplateScope } from '@/services/templates-api';

export interface TemplateSeed {
  scope: TemplateScope;
  scopeId: string;
  content?: TemplateContent;
}

interface TemplateEditorProps {
  template?: TemplateRecord;
  seed?: TemplateSeed;
  hospitals: Row[];
  campuses: Row[];
  busy: boolean;
  save: (value: TemplateBody) => void;
  cancel: () => void;
}

function newStep(content?: FlowStep): FlowStep {
  return {
    title_zh: content?.title_zh || '',
    title_en: content?.title_en || '',
    note_zh: content?.note_zh || '',
    note_en: content?.note_en || '',
    id: crypto.randomUUID(),
  };
}

export default function TemplateEditor({ template, seed, hospitals, campuses, busy, save, cancel }: TemplateEditorProps) {
  const [scope, setScope] = useState<TemplateScope>(template?.scope ?? seed?.scope ?? 'global');
  const [scopeId, setScopeId] = useState(template?.scope_id || seed?.scopeId || '');
  const [steps, setSteps] = useState(() => template?.steps ?? seed?.content?.steps.map(newStep) ?? []);
  const [error, setError] = useState('');
  const sources = scope === 'hospital' ? hospitals : campuses;

  function updateStep(id: string, field: keyof Omit<FlowStep, 'id'>, value: string) {
    setSteps((current) => current.map((step) => step.id === id ? { ...step, [field]: value } : step));
  }

  function move(index: number, delta: number) {
    setSteps((current) => {
      const order = [...current];
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      [order[index], order[target]] = [order[target], order[index]];
      return order;
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const titleZh = text(fields.get('title_zh')).trim();
    const titleEn = text(fields.get('title_en')).trim();
    const cleanSteps = steps.map((step) => ({
      id: step.id,
      title_zh: step.title_zh.trim(),
      title_en: step.title_en.trim(),
      note_zh: step.note_zh.trim(),
      note_en: step.note_en.trim(),
    }));
    if (!titleZh || !titleEn || cleanSteps.some((step) => !step.title_zh || !step.title_en)) {
      setError('请填写模板及每个步骤的中英文标题。');
      return;
    }
    if (scope !== 'global' && !scopeId) {
      setError('请选择应用此模板的目录条目。');
      return;
    }
    setError('');
    save({
      scope,
      scope_id: scope === 'global' ? null : scopeId,
      title_zh: titleZh,
      title_en: titleEn,
      steps: cleanSteps,
    });
  }

  return (
    <form method="post" onSubmit={submit} aria-busy={busy}>
      <fieldset className="editor-fields" disabled={busy}>
        <div className="editor-columns">
          <label className="editor-field">
            <span>适用范围</span>
            <select name="scope" value={scope} disabled={Boolean(template)} onChange={(event) => {
              setScope(event.target.value as TemplateScope);
              setScopeId('');
            }}>
              {Object.entries(scopeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {scope !== 'global' && (
            <label className="editor-field">
              <span>{scopeLabels[scope]}</span>
              <select name="scope_id" value={scopeId} disabled={Boolean(template)} required
                onChange={(event) => setScopeId(event.target.value)}>
                <option value="">选择{scopeLabels[scope]}</option>
                {scopeId && !sources.some((source) => source.id === scopeId) && (
                  <option value={scopeId}>当前绑定 · {scopeId}</option>
                )}
                {sources.map((source) => (
                  <option key={source.id} value={source.id}>{text(source.name_zh)}{source.active === false ? '（停用）' : ''}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="editor-columns">
          <label className="editor-field">
            <span>模板中文标题</span>
            <input name="title_zh" defaultValue={template?.title_zh ?? seed?.content?.title_zh} required maxLength={160} />
          </label>
          <label className="editor-field">
            <span>模板英文标题</span>
            <input name="title_en" defaultValue={template?.title_en ?? seed?.content?.title_en} required maxLength={160} />
          </label>
        </div>
        <div className="editor-fields">
          {steps.map((step, index) => (
            <fieldset className="editor-group" key={step.id}>
              <legend>步骤 {index + 1}</legend>
              <div className="editor-fields">
                <div className="editor-columns">
                  <label className="editor-field">
                    <span>中文标题</span>
                    <input required maxLength={160} value={step.title_zh} onChange={(event) => updateStep(step.id, 'title_zh', event.target.value)} />
                  </label>
                  <label className="editor-field">
                    <span>英文标题</span>
                    <input required maxLength={160} value={step.title_en} onChange={(event) => updateStep(step.id, 'title_en', event.target.value)} />
                  </label>
                  <label className="editor-field">
                    <span>中文说明</span>
                    <textarea rows={2} maxLength={500} value={step.note_zh} onChange={(event) => updateStep(step.id, 'note_zh', event.target.value)} />
                  </label>
                  <label className="editor-field">
                    <span>英文说明</span>
                    <textarea rows={2} maxLength={500} value={step.note_en} onChange={(event) => updateStep(step.id, 'note_en', event.target.value)} />
                  </label>
                </div>
                <div className="toolbar-actions" role="group" aria-label={`调整步骤 ${index + 1}`}>
                  <button className="secondary" type="button" disabled={index === 0} onClick={() => move(index, -1)}>上移</button>
                  <button className="secondary" type="button" disabled={index === steps.length - 1} onClick={() => move(index, 1)}>下移</button>
                  <button className="danger" type="button" onClick={() => setSteps((current) => current.filter(({ id }) => id !== step.id))}>移除</button>
                </div>
              </div>
            </fieldset>
          ))}
          <div><button className="secondary" type="button" disabled={steps.length >= 40}
            onClick={() => setSteps((current) => [...current, newStep()])}>添加步骤</button></div>
        </div>
        {error && <p className="feedback" role="alert">{error}</p>}
        <div className="toolbar-actions">
          <button type="submit">{busy ? '正在保存…' : '保存草稿'}</button>
          <button className="secondary" type="button" onClick={cancel}>取消</button>
        </div>
      </fieldset>
    </form>
  );
}
