import { useEffect, useState } from 'react';
import { Navigate } from 'umi';

import { AdminApiError, describeAdminError } from '@/services/admin-api';
import { showDate } from '@/services/admin-data';
import { listReconciliation, retrySimulatedRefund, type ReconciliationItem } from '@/services/reconciliation-api';

import './reconciliation.css';

const pageSize = 20;
const reasons: Record<string, string> = {
  booking_cancelled: '预约已取消',
  amount_or_currency_mismatch: '金额或币种不符',
  superseded_capture: '已被替代的支付尝试入账',
  closed_booking_capture: '预约关闭后入账',
  slot_unavailable: '预约时段已不可用',
};
const statuses: Record<string, string> = {
  queued: '待退款', processing: '退款处理中', refunded: '已退款', failed: '退款失败',
};
const refundStatus = (status: string) => statuses[status] || status;

function amount(cents: number, currency: string): string {
  return `${currency} ${(cents / 100).toFixed(2)}`;
}

export default function ReconciliationPage() {
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [rows, setRows] = useState<ReconciliationItem[]>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState<string>();
  const [disabled, setDisabled] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setRows(undefined);
    setError('');
    setDisabled(false);
    listReconciliation(offset, pageSize + 1, controller.signal).then(
      (result) => { if (!controller.signal.aborted) setRows(result); },
      (caught: unknown) => {
        if (controller.signal.aborted) return;
        if (caught instanceof AdminApiError && caught.status === 401) setExpired(true);
        else if (caught instanceof AdminApiError && caught.code === 'payment_unavailable') setDisabled(true);
        else setError(describeAdminError(caught));
      },
    );
    return () => controller.abort();
  }, [offset, reload]);

  async function retry(id: string) {
    setSending(id);
    setError('');
    setNotice('');
    try {
      const refund = await retrySimulatedRefund(id);
      setRows((previous) => previous?.map((item) => item.refund.id === refund.id ? { ...item, refund } : item));
      setNotice(`模拟退款已核对，当前状态为${refundStatus(refund.status)}。`);
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 401) setExpired(true);
      else setError(describeAdminError(caught));
    } finally {
      setSending(undefined);
    }
  }

  if (expired) return <Navigate to="/login" replace />;

  return (
    <>
      <div className="page-heading">
        <h1>模拟订金对账</h1>
        <button className="secondary" type="button" disabled={Boolean(sending)} onClick={() => {
          setNotice('');
          setReload((current) => current + 1);
        }}>刷新记录</button>
      </div>
      <p className="reconciliation-intro">核对模拟订金金额、退款原因和处理结果。金额均为测试数据。</p>
      <section className="panel records-list" aria-label="模拟订金退款明细">
        {error && <p className="feedback" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {disabled && <p role="status">当前环境未启用模拟订金。</p>}
        {!rows && !error && !disabled && <p role="status">正在读取模拟订金记录…</p>}
        {rows && (
          <>
            {rows.length > 0 ? (
              <div className="table-scroll">
                <table className="reconciliation-table">
                  <thead><tr><th scope="col">预约与订单</th><th scope="col">订金核对</th><th scope="col">退款原因</th>
                    <th scope="col">模拟退款</th><th scope="col">操作</th></tr></thead>
                  <tbody>{rows.slice(0, pageSize).map((item) => {
                    const { refund } = item;
                    return (
                      <tr key={refund.id}>
                        <th scope="row">预约 {item.booking_id}
                          <small className="table-note">订单 {item.order_id}</small>
                          <small className="table-note">支付尝试 {item.intent_id}</small>
                        </th>
                        <td>应付 {amount(item.expected_amount_cents, item.expected_currency)}
                          <small className="table-note">模拟入账 {amount(item.captured_amount_cents, item.captured_currency)}</small>
                        </td>
                        <td>{reasons[item.reason] || item.reason}</td>
                        <td>
                          <span className="status-pill">{refundStatus(refund.status)}</span>
                          <small className="table-note">{amount(refund.amount_cents, refund.currency)}</small>
                          {refund.refunded_at && <small className="table-note">{showDate(refund.refunded_at)}（广州）</small>}
                        </td>
                        <td>{refund.status === 'failed' || refund.status === 'queued' ? (
                          <button type="button" className="secondary" disabled={Boolean(sending)}
                            onClick={() => void retry(refund.id)}>
                            {sending === refund.id ? '核对中…' : '重试模拟退款'}
                          </button>
                        ) : '—'}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            ) : <p>{offset ? '本页没有记录。' : '暂无需要核对的模拟退款。'}</p>}
            {(offset > 0 || rows.length > pageSize) && (
              <nav className="pagination" aria-label="模拟订金记录分页">
                <button className="secondary" type="button" disabled={!offset || Boolean(sending)}
                  onClick={() => { setNotice(''); setOffset(Math.max(0, offset - pageSize)); }}>上一页</button>
                <button className="secondary" type="button" disabled={rows.length <= pageSize || Boolean(sending)}
                  onClick={() => { setNotice(''); setOffset(offset + pageSize); }}>下一页</button>
              </nav>
            )}
          </>
        )}
      </section>
    </>
  );
}
