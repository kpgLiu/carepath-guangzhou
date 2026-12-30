import { Link, useOutletContext } from 'umi';

import type { AdminUser } from '@/services/admin-api';

export default function Dashboard() {
  const user = useOutletContext<AdminUser>();

  return (
    <>
      <h1>工作台</h1>
      <div className="dashboard-grid">
        <section className="panel">
          <h2>管理员会话</h2>
          <dl className="details">
            <div><dt>账号</dt><dd>{user.email}</dd></div>
            <div><dt>已授予角色</dt><dd>{user.roles.join('、') || '无'}</dd></div>
          </dl>
        </section>
        <section className="panel">
          <h2>系统状态</h2>
          <p>检查后台服务是否可访问。</p>
          <Link to="/health">查看状态 <span aria-hidden="true">→</span></Link>
        </section>
      </div>
    </>
  );
}
