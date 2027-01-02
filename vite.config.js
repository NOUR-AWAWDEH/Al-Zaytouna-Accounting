import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Reads the dev bridge's per-run secret (see server/dev-bridge.mjs). The
// browser never sees it: the dev proxy below injects it server-side.
function devBridgeSecret() {
  const fromEnv = (process.env.AZ_DEV_BRIDGE_SECRET || '').trim();
  if (fromEnv.length >= 32) return fromEnv;
  try {
    const file = process.env.AZ_DEV_BRIDGE_SECRET_FILE
      || join(tmpdir(), 'alzaytouna-dev-bridge.secret');
    const value = readFileSync(file, 'utf8').trim();
    return value.length >= 32 ? value : '';
  } catch {
    return '';
  }
}

function devBridgeProxy(target) {
  return {
    target,
    changeOrigin: true,
    configure(proxy) {
      proxy.on('proxyReq', (proxyReq) => {
        const secret = devBridgeSecret();
        if (secret) proxyReq.setHeader('x-az-dev-bridge-secret', secret);
      });
    },
  };
}

export default defineConfig({
  plugins: [vue()],
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    watch: {
      // Polling avoids Windows EBUSY crashes when an antivirus or another process locks
      // a watched file (Tauri build artifacts, images, etc.). Node_modules/target/dist
      // are excluded so polling stays cheap.
      usePolling: true,
      interval: 300,
      ignored: ['**/node_modules/**', '**/src-tauri/**', '**/dist/**', '**/.git/**'],
    },
    proxy: {
      '/api': devBridgeProxy('http://127.0.0.1:47821'),
      '/dev-session': devBridgeProxy('http://127.0.0.1:47821'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
