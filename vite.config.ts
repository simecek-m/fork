import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// Tauri expects a fixed port and does not want Vite to clear the terminal output.
export default defineConfig({
  plugins: [preact()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: ['es2021', 'chrome105', 'safari15'],
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: 'index.html',
        settings: 'settings.html',
        branch: 'branch.html',
      },
    },
  },
});
