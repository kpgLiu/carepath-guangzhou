import type { ReactNode } from 'react';

import { accountRoles } from './record-editor';
import { asObject, objects, showDate, strings, text, type Resource, type Row } from '@/services/admin-data';

export const moderationStatuses: Record<string, string> = {
  draft: '草稿',
  pending: '待审核',
  changes_requested: '需补充',
  rejected: '已拒绝',
  published: '已发布',
  paused: '已暂停',
};

export function rowTitle(resource: Resource, row: Row): string {
  const key = resource === 'users' ? 'email' : resource === 'companions' ? 'display_name' : 'name_zh';
  return text(row[key]) || row.id;
}

export function rowStatus(resource: Resource, row: Row): string {
  if (row.deleted_at) return '已删除';
  if (resource === 'users') return row.verified === true ? '已验证' : '待验证邀请';
  if (resource === 'companions') return moderationStatuses[text(row.status)] || text(row.status) || '—';
  return row.active === true ? '已启用' : '已停用';
}

export function rolesLabel(row: Row): string {
  return strings(row.roles).map((role) => accountRoles[role] || role).join('、') || '—';
}

function Detail({ label, children }: { label: string; children?: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children || '—'}</dd></div>;
}

export default function RecordDetails({ resource, row, options }: {
  resource: Resource;
  row: Row;
  options: Row[];
}) {
  const point = asObject(row.meeting_point);
  const caseItems = objects(row.cases);
  const slots = objects(row.availability);

  function relatedName(id: string): string {
    return text(options.find((item) => item.id === id)?.name_zh) || id;
  }

  return (
    <>
      <dl className="record-details">
        <Detail label="编号">{row.id}</Detail>
        <Detail label="状态">{rowStatus(resource, row)}</Detail>
        {row.deleted_at ? <Detail label="删除时间（广州）">{showDate(row.deleted_at)}</Detail> : null}
        {resource === 'users' && (
          <>
            <Detail label="登录邮箱">{text(row.email)}</Detail>
            <Detail label="角色">{rolesLabel(row)}</Detail>
            <Detail label="创建时间（广州）">{showDate(row.created_at)}</Detail>
          </>
        )}
        {(resource === 'hospitals' || resource === 'campuses') && (
          <>
            <Detail label="中文名称">{text(row.name_zh)}</Detail>
            <Detail label="英文名称">{text(row.name_en)}</Detail>
          </>
        )}
        {resource === 'campuses' && (
          <>
            <Detail label="所属医院">{relatedName(text(row.hospital_id))}</Detail>
            <Detail label="中文地址">{text(row.address_zh)}</Detail>
            <Detail label="英文地址">{text(row.address_en)}</Detail>
            <Detail label="预约入口">{row.booking_enabled === true ? '开放' : '关闭'}</Detail>
            <Detail label="中文会合点">{text(point?.landmark_zh)}</Detail>
            <Detail label="英文会合点">{text(point?.landmark_en)}</Detail>
            <Detail label="楼栋与楼层">{[text(point?.building), text(point?.floor)].filter(Boolean).join(' · ')}</Detail>
            <Detail label="中文会合指引">{text(point?.note_zh)}</Detail>
            <Detail label="英文会合指引">{text(point?.note_en)}</Detail>
          </>
        )}
        {resource === 'companions' && (
          <>
            <Detail label="关联账户">{text(row.user_id)}</Detail>
            <Detail label="公开简介">{text(row.bio)}</Detail>
            <Detail label="服务能力">{strings(row.skills).join('、')}</Detail>
            <Detail label="服务院区">{strings(row.campus_ids).map(relatedName).join('、')}</Detail>
            <Detail label="语言">{strings(row.languages).join('、')}</Detail>
            <Detail label="AI 沟通协助">{row.ai_translation === true ? '支持' : '未启用'}</Detail>
            <Detail label="收费">{typeof row.hourly_rate_cents === 'number' ? `¥${(row.hourly_rate_cents / 100).toFixed(2)} / 小时` : ''}</Detail>
            <Detail label="资料版本">{typeof row.revision === 'number' ? String(row.revision) : ''}</Detail>
            <Detail label="保留已发布版本">{row.has_published_version === true ? '有' : '无'}</Detail>
            <Detail label="当前公开目录">{row.is_public === true ? '可查看' : '不可查看'}</Detail>
            <Detail label="最近审核意见">{text(row.review_reason)}</Detail>
          </>
        )}
      </dl>
      {resource === 'companions' && (
        <div className="record-extras">
          <div>
            <h3>可约时段（广州）</h3>
            {slots.length ? <ul>{slots.map((slot, index) => (
              <li key={index}>{showDate(slot.start_at)} 至 {showDate(slot.end_at)}</li>
            ))}</ul> : <p>暂无已填写的时段。</p>}
          </div>
          <div>
            <h3>服务案例</h3>
            {caseItems.length ? <ul>{caseItems.map((item, index) => (
              <li key={index}><strong>{text(item.title)}</strong><p>{text(item.description)}</p></li>
            ))}</ul> : <p>暂无已填写的案例。</p>}
          </div>
        </div>
      )}
    </>
  );
}
