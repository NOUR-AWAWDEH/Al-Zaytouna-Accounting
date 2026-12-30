import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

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
      '/api': {
        target: 'http://127.0.0.1:47821',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
