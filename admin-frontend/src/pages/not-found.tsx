import { Link } from 'umi';

export default function NotFound() {
  return (
    <section className="panel compact">
      <h1>找不到页面</h1>
      <Link to="/">返回工作台</Link>
    </section>
  );
}
