import { useState, type FormEvent, type ReactNode } from 'react';

import { asObject, objects, strings, text, type Payload, type Resource, type Row } from '@/services/admin-data';

export const accountRoles: Record<string, string> = {
  patient: '患者',
  companion: '陪诊人员',
  admin: '管理员',
};

interface CaseFields {
  title: string;
  description: string;
}

interface SlotFields {
  start_at: string;
  end_at: string;
}

const inputDateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'medium',
  hourCycle: 'h23',
});

function forDateInput(value: unknown): string {
  const millis = Date.parse(text(value));
  return Number.isNaN(millis) ? '' : inputDateFormat.format(millis).replace(' ', 'T');
}

function guangzhouTime(value: string): string {
  return value ? `${value.length === 16 ? `${value}:00` : value}+08:00` : '';
}

function readField(fields: FormData, key: string): string {
  return text(fields.get(key)).trim();
}

function readLabels(fields: FormData, key: string): string[] {
  return [...new Set(readField(fields, key).split(/[,，、\n]/).map((part) => part.trim()).filter(Boolean))];
}

function InputField({
  name, label, value, required, disabled, maxLength, type = 'text', children,
}: {
  name: string;
  label: string;
  value?: unknown;
  required?: boolean;
  disabled?: boolean;
  maxLength?: number;
  type?: string;
  children?: ReactNode;
}) {
  return (
    <label className="editor-field">
      <span>{label}</span>
      <input name={name} type={type} defaultValue={text(value)} required={required} disabled={disabled} maxLength={maxLength} />
      {children}
    </label>
  );
}

function AccountFields({ row }: { row?: Row }) {
  const roles = row ? strings(row.roles) : ['patient'];
  return (
    <>
      <InputField name="email" label="登录邮箱" required type="email" value={row?.email} disabled={row?.verified === true} maxLength={254}>
        {row?.verified === true && <small>已验证账号由账户本人更改登录邮箱。</small>}
      </InputField>
      <fieldset className="choice-set">
        <legend>账号角色</legend>
        {['patient', 'companion'].map((role) => (
          <label key={role}>
            <input type="checkbox" name="roles" value={role} defaultChecked={roles.includes(role)} />
            {accountRoles[role]}
          </label>
        ))}
      </fieldset>
    </>
  );
}

function CatalogFields({
  resource, row, hospitals,
}: {
  resource: 'hospitals' | 'campuses';
  row?: Row;
  hospitals: Row[];
}) {
  const meetingPoint = asObject(row?.meeting_point);
  const parentId = text(row?.hospital_id);
  return (
    <>
      {resource === 'campuses' && (
        <label className="editor-field">
          <span>所属医院</span>
          <select name="hospital_id" required defaultValue={parentId}>
            <option value="">选择所属医院</option>
            {parentId && !hospitals.some((hospital) => hospital.id === parentId) && (
              <option value={parentId}>当前医院（不在可用列表）</option>
            )}
            {hospitals.map((hospital) => (
              <option key={hospital.id} value={hospital.id}>
                {text(hospital.name_zh)}{hospital.active === false ? '（停用）' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="editor-columns">
        <InputField name="name_zh" label="中文名称" value={row?.name_zh} required maxLength={160} />
        <InputField name="name_en" label="英文名称" value={row?.name_en} maxLength={160} />
      </div>
      <label className="check-label">
        <input type="checkbox" name="active" defaultChecked={row?.active !== false} />
        启用
      </label>
      {resource === 'campuses' && (
        <>
          <div className="editor-columns">
            <InputField name="address_zh" label="中文地址" value={row?.address_zh} maxLength={300} />
            <InputField name="address_en" label="英文地址" value={row?.address_en} maxLength={300} />
          </div>
          <fieldset className="editor-group">
            <legend>默认会合点</legend>
            <p className="field-hint">填写两种语言的地标后，系统才会将此位置识别为会合点。清空会合点会关闭该院区的预约入口。</p>
            <div className="editor-columns">
              <InputField name="landmark_zh" label="中文地标" value={meetingPoint?.landmark_zh} maxLength={160} />
              <InputField name="landmark_en" label="英文地标" value={meetingPoint?.landmark_en} maxLength={160} />
              <InputField name="building" label="楼栋" value={meetingPoint?.building} maxLength={160} />
              <InputField name="floor" label="楼层" value={meetingPoint?.floor} maxLength={80} />
              <InputField name="note_zh" label="中文指引" value={meetingPoint?.note_zh} maxLength={300} />
              <InputField name="note_en" label="英文指引" value={meetingPoint?.note_en} maxLength={300} />
            </div>
          </fieldset>
        </>
      )}
    </>
  );
}

function CompanionFields({
  row, campuses, cases, slots, onCases, onSlots,
}: {
  row?: Row;
  campuses: Row[];
  cases: CaseFields[];
  slots: SlotFields[];
  onCases: (items: CaseFields[]) => void;
  onSlots: (items: SlotFields[]) => void;
}) {
  const [serviceType, setServiceType] = useState(text(row?.service_type) || 'volunteer');
  const chosenCampuses = strings(row?.campus_ids);
  return (
    <>
      <div className="editor-columns">
        <InputField name="display_name" label="公开称呼" value={row?.display_name} required maxLength={80} />
        {row?.has_published_version !== true && (
          <InputField name="user_id" label="关联账号编号（选填）" value={row?.user_id} maxLength={36}>
            <small>发布前请关联已验证的账号。</small>
          </InputField>
        )}
      </div>
      <div className="editor-columns">
        <label className="editor-field">
          <span>服务类型</span>
          <select name="service_type" value={serviceType} onChange={(event) => setServiceType(event.target.value)}>
            <option value="volunteer">免费义工</option>
            <option value="paid">有偿陪诊</option>
          </select>
        </label>
        {serviceType === 'paid' && (
          <label className="editor-field">
            <span>每小时费用（人民币）</span>
            <input name="hourly_rate" type="number" min="0.01" max="1000000" step="0.01" required
              defaultValue={typeof row?.hourly_rate_cents === 'number' && row.hourly_rate_cents > 0
                ? (row.hourly_rate_cents / 100).toFixed(2)
                : undefined} />
          </label>
        )}
      </div>
      <label className="editor-field">
        <span>公开简介</span>
        <textarea name="bio" defaultValue={text(row?.bio)} maxLength={1200} rows={3} />
      </label>
      <div className="editor-columns">
        <InputField name="skills" label="服务能力" value={strings(row?.skills).join('、')}>
          <small>多项可用顿号或逗号分隔。</small>
        </InputField>
        <InputField name="languages" label="语言（选填）" value={strings(row?.languages).join('、')} />
      </div>
      <label className="check-label">
        <input type="checkbox" name="ai_translation" defaultChecked={row?.ai_translation === true} />
        支持使用 AI 协助沟通
      </label>
      <fieldset className="choice-set">
        <legend>服务院区</legend>
        <div className="checkbox-options">
          {campuses.map((campus) => (
            <label key={campus.id}>
              <input type="checkbox" name="campus_ids" value={campus.id} defaultChecked={chosenCampuses.includes(campus.id)} />
              {text(campus.name_zh)}{campus.active === false ? '（停用）' : ''}
            </label>
          ))}
          {chosenCampuses.filter((id) => !campuses.some((campus) => campus.id === id)).map((id) => (
            <label key={id}><input type="checkbox" name="campus_ids" value={id} defaultChecked />已关联但不可用 · {id}</label>
          ))}
          {!campuses.length && !chosenCampuses.length && <small>目前没有可关联的院区。</small>}
        </div>
      </fieldset>
      <fieldset className="editor-group">
        <legend>可约时段 · 广州时间</legend>
        {slots.map((slot, index) => (
          <div className="repeat-row" key={index}>
            <label className="editor-field">
              <span>时段 {index + 1} 开始</span>
              <input type="datetime-local" step="1" required value={slot.start_at}
                onChange={(event) => onSlots(slots.map((item, itemIndex) => itemIndex === index ? { ...item, start_at: event.target.value } : item))} />
            </label>
            <label className="editor-field">
              <span>时段 {index + 1} 结束</span>
              <input type="datetime-local" step="1" required value={slot.end_at}
                onChange={(event) => onSlots(slots.map((item, itemIndex) => itemIndex === index ? { ...item, end_at: event.target.value } : item))} />
            </label>
            <button type="button" className="secondary" onClick={() => onSlots(slots.filter((_, itemIndex) => itemIndex !== index))}>
              移除时段 {index + 1}
            </button>
          </div>
        ))}
        <button type="button" className="secondary" disabled={slots.length >= 100}
          onClick={() => onSlots([...slots, { start_at: '', end_at: '' }])}>添加时段</button>
      </fieldset>
      <fieldset className="editor-group">
        <legend>服务案例</legend>
        <p className="field-hint">填写脱敏案例。请勿录入患者姓名、联系方式或健康资料。</p>
        {cases.map((item, index) => (
          <div className="case-editor" key={index}>
            <label className="editor-field">
              <span>案例 {index + 1} 标题</span>
              <input required maxLength={100} value={item.title}
                onChange={(event) => onCases(cases.map((entry, itemIndex) => itemIndex === index ? { ...entry, title: event.target.value } : entry))} />
            </label>
            <label className="editor-field">
              <span>案例 {index + 1} 说明</span>
              <textarea required maxLength={600} rows={3} value={item.description}
                onChange={(event) => onCases(cases.map((entry, itemIndex) => itemIndex === index ? { ...entry, description: event.target.value } : entry))} />
            </label>
            <button type="button" className="secondary" onClick={() => onCases(cases.filter((_, itemIndex) => itemIndex !== index))}>
              移除案例 {index + 1}
            </button>
          </div>
        ))}
        <button type="button" className="secondary" disabled={cases.length >= 8}
          onClick={() => onCases([...cases, { title: '', description: '' }])}>添加案例</button>
      </fieldset>
    </>
  );
}

class InvalidForm extends Error {}

function accountPayload(fields: FormData, row?: Row): Payload {
  const email = row?.verified === true ? text(row.email) : readField(fields, 'email');
  const roles = strings(fields.getAll('roles'));
  if (!roles.length) throw new InvalidForm('请至少选择一种账号角色。');
  return {
    ...(email !== row?.email ? { email } : {}),
    ...(roles.slice().sort().join(',') !== strings(row?.roles).sort().join(',') ? { roles } : {}),
  };
}

function catalogPayload(resource: 'hospitals' | 'campuses', fields: FormData): Payload {
  const common = {
    name_zh: readField(fields, 'name_zh'),
    name_en: readField(fields, 'name_en'),
    active: fields.has('active'),
  };
  if (resource === 'hospitals') return common;

  const meetingPoint = Object.fromEntries(
    ['landmark_zh', 'landmark_en', 'building', 'floor', 'note_zh', 'note_en'].map((key) => [key, readField(fields, key)]),
  );
  const hasMeetingPoint = Object.values(meetingPoint).some(Boolean);
  if (hasMeetingPoint && (!meetingPoint.landmark_zh || !meetingPoint.landmark_en)) {
    throw new InvalidForm('请同时填写会合点的中文和英文地标。');
  }
  return {
    ...common,
    hospital_id: readField(fields, 'hospital_id'),
    address_zh: readField(fields, 'address_zh'),
    address_en: readField(fields, 'address_en'),
    meeting_point: hasMeetingPoint ? meetingPoint : null,
  };
}

function companionPayload(fields: FormData, cases: CaseFields[], slots: SlotFields[], row?: Row): Payload {
  const intervals = slots.map(({ start_at, end_at }) => ({
    start: Date.parse(guangzhouTime(start_at)),
    end: Date.parse(guangzhouTime(end_at)),
  })).sort((a, b) => a.start - b.start);
  if (intervals.some(({ start, end }) => !(start < end))) {
    throw new InvalidForm('每个可约时段的结束时间必须晚于开始时间。');
  }
  if (intervals.some(({ start }, index) => index > 0 && start < intervals[index - 1].end)) {
    throw new InvalidForm('同一服务者的可约时段不能重叠。');
  }
  const activeCases = cases.map(({ title, description }) => ({ title: title.trim(), description: description.trim() }));
  if (activeCases.some(({ title, description }) => !title || !description)) {
    throw new InvalidForm('每条服务案例都需要标题和说明。');
  }
  const serviceType = readField(fields, 'service_type');
  const rate = Math.round(Number(readField(fields, 'hourly_rate')) * 100);
  if (serviceType === 'paid' && (!Number.isSafeInteger(rate) || rate <= 0)) {
    throw new InvalidForm('有偿陪诊需要填写有效的每小时费用。');
  }
  const accountId = readField(fields, 'user_id');
  const oldSlots = objects(row?.availability);
  const skills = readLabels(fields, 'skills');
  const languages = readLabels(fields, 'languages');
  const campusIds = fields.getAll('campus_ids');
  if (skills.length > 20 || languages.length > 10 || [...skills, ...languages].some((label) => label.length > 60)) {
    throw new InvalidForm('最多填写 20 项能力和 10 种语言，每项最多 60 个字符。');
  }
  if (campusIds.length > 30) throw new InvalidForm('每份档案最多关联 30 个院区。');
  return {
    ...(row?.has_published_version !== true && text(row?.user_id) !== accountId ? { user_id: accountId || null } : {}),
    ...(typeof row?.revision === 'number' ? { expected_revision: row.revision } : {}),
    display_name: readField(fields, 'display_name'),
    service_type: serviceType,
    bio: readField(fields, 'bio'),
    skills,
    languages,
    cases: activeCases,
    campus_ids: campusIds,
    ai_translation: fields.has('ai_translation'),
    hourly_rate_cents: serviceType === 'paid' ? rate : 0,
    availability: slots.map(({ start_at, end_at }, index) => {
      const previous = oldSlots[index];
      return {
        start_at: forDateInput(previous?.start_at) === start_at ? previous?.start_at : guangzhouTime(start_at),
        end_at: forDateInput(previous?.end_at) === end_at ? previous?.end_at : guangzhouTime(end_at),
      };
    }),
  };
}

export default function RecordEditor({
  resource, row, options, busy, onSave, onCancel,
}: {
  resource: Resource;
  row?: Row;
  options: Row[];
  busy: boolean;
  onSave: (payload: Payload) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState('');
  const [cases, setCases] = useState(() => objects(row?.cases).map((item) => ({
    title: text(item.title),
    description: text(item.description),
  })));
  const [slots, setSlots] = useState(() => objects(row?.availability).map((slot) => ({
    start_at: forDateInput(slot.start_at),
    end_at: forDateInput(slot.end_at),
  })));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setError('');
    try {
      if (resource === 'users') onSave(accountPayload(fields, row));
      else if (resource === 'companions') onSave(companionPayload(fields, cases, slots, row));
      else onSave(catalogPayload(resource, fields));
    } catch (caught) {
      if (caught instanceof InvalidForm) setError(caught.message);
      else throw caught;
    }
  }

  return (
    <form method="post" onSubmit={submit} aria-busy={busy}>
      <fieldset className="editor-fields" disabled={busy}>
        {resource === 'users' && <AccountFields row={row} />}
        {resource === 'companions' && (
          <CompanionFields row={row} campuses={options} cases={cases} slots={slots} onCases={setCases} onSlots={setSlots} />
        )}
        {(resource === 'hospitals' || resource === 'campuses') && (
          <CatalogFields resource={resource} row={row} hospitals={options} />
        )}
        {error && <p role="alert" className="feedback">{error}</p>}
        <div className="toolbar-actions">
          <button type="submit">{busy ? '正在保存…' : '保存'}</button>
          <button type="button" className="secondary" onClick={onCancel}>取消</button>
        </div>
      </fieldset>
    </form>
  );
}
