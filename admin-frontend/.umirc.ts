import { defineConfig } from 'umi';

export default defineConfig({
  title: '穗医通行运营后台',
  metas: [{ name: 'robots', content: 'noindex, nofollow' }],
  links: [{ rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' }],
  mfsu: false,
  proxy: {
    '/api/admin/v1': {
      target: process.env.API_PROXY_TARGET || 'http://127.0.0.1:8000',
      changeOrigin: false,
    },
  },
  routes: [
    { path: '/login', component: 'login' },
    {
      path: '/',
      component: '@/layouts/admin-shell',
      routes: [
        { path: '/', component: 'index' },
        { path: '/manage/:resource', component: 'management' },
        { path: '/templates', component: 'templates' },
        { path: '/ai-settings', component: 'ai-settings' },
        { path: '/reconciliation', component: 'reconciliation' },
        { path: '/audit', component: 'audit' },
        { path: '/health', component: 'health' },
        { path: '*', component: 'not-found' },
      ],
    },
  ],
});
