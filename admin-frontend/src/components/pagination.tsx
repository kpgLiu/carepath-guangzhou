export const pageSize = 20;

export default function Pagination({
  offset,
  total,
  onChange,
}: {
  offset: number;
  total: number;
  onChange: (offset: number) => void;
}) {
  return (
    <nav className="pagination" aria-label="列表分页">
      <span>{total ? `第 ${offset + 1}–${Math.min(total, offset + pageSize)} 条，共 ${total} 条` : '共 0 条'}</span>
      <button className="secondary" type="button" disabled={offset === 0}
        onClick={() => onChange(Math.max(0, offset - pageSize))}>上一页</button>
      <button className="secondary" type="button" disabled={offset + pageSize >= total}
        onClick={() => onChange(offset + pageSize)}>下一页</button>
    </nav>
  );
}
