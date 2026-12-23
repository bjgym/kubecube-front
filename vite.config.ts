import { fileURLToPath, URL } from 'node:url'
import { Agent } from 'node:https'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const cubeTarget = env.VITE_CUBE_TARGET || 'https://127.0.0.1:30443'
  const monitoringTarget = env.VITE_MONITORING_TARGET || 'http://127.0.0.1:31090'
  const logseerTarget = env.VITE_LOGSEER_TARGET || 'http://127.0.0.1:31043'
  const webconsoleTarget = env.VITE_WEBCONSOLE_TARGET || 'http://127.0.0.1:30010'
  const auditTarget = env.VITE_AUDIT_TARGET || 'http://127.0.0.1:30008'
  const agentenvTarget = env.VITE_AGENTENV_TARGET || 'http://127.0.0.1:9090'
  const netmgmtTarget = env.VITE_NETMGMT_TARGET || 'http://127.0.0.1:8082'
  const pluginCenterTarget = env.VITE_PLUGIN_CENTER_TARGET || 'http://127.0.0.1:3456'
  const cubeAgent = new Agent({ keepAlive: false })

  return {
    base: '/',
    plugins: [react(), tailwindcss()],
    publicDir: 'static',
    define: { global: 'globalThis' },
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    build: {
      outDir: 'public',
      emptyOutDir: true,
      sourcemap: mode !== 'production',
      // Monaco remains a lazy chunk; the editor runtime is expected to exceed
      // the default application-chunk budget.
      chunkSizeWarningLimit: 3000,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/echarts')) return 'charts'
            if (id.includes('node_modules/antd') || id.includes('node_modules/@ant-design')) return 'antd'
            if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react'
          },
        },
      },
    },
    server: {
      port: 4330,
      host: '0.0.0.0',
      allowedHosts: true,
      proxy: {
        '/api/v1/cube': { target: cubeTarget, secure: false, changeOrigin: true, agent: cubeAgent },
        '/api/v1/logseer': { target: logseerTarget, secure: false, changeOrigin: true },
        '/api/v2/logseer': { target: logseerTarget, secure: false, changeOrigin: true },
        '/api/v1/label': { target: monitoringTarget, secure: false, changeOrigin: true },
        '/api/v1/series': { target: monitoringTarget, secure: false, changeOrigin: true },
        '/api/v1/query': { target: monitoringTarget, secure: false, changeOrigin: true },
        '/api/v1/query_range': { target: monitoringTarget, secure: false, changeOrigin: true },
        '/api/v1/webconsole': {
          target: webconsoleTarget,
          secure: false,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/v1\/webconsole/, '/api/v1'),
        },
        '/webconsole/api/sockjs': {
          target: webconsoleTarget,
          secure: false,
          ws: true,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/webconsole\/api\/sockjs/, '/api/sockjs'),
        },
        '/api/v1/audit': {
          target: auditTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/v1\/audit/, '/api/v1/cube/audit'),
        },
        '/api/v1/agentenv': {
          target: agentenvTarget,
          changeOrigin: true,
          ws: true,
        },
        '/api/v1/netmgmt': {
          target: netmgmtTarget,
          changeOrigin: true,
          ws: true,
        },
        '/mcp/platform': {
          target: cubeTarget,
          secure: false,
          changeOrigin: true,
          agent: cubeAgent,
        },
        '/mcp': {
          target: agentenvTarget,
          changeOrigin: true,
        },
        '/plugin-center': {
          target: pluginCenterTarget,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/plugin-center/, ''),
        },
      },
    },
  }
})
