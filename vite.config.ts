import { readFile } from 'node:fs/promises';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, transformWithEsbuild } from 'vite';

export default defineConfig({
  root: 'web',
  plugins: [
    react(),
    {
      name: 'autis-service-worker',
      async generateBundle() {
        const source = await readFile('web/src/autis/service-worker.ts', 'utf8');
        const { code } = await transformWithEsbuild(source, 'service-worker.ts', {
          loader: 'ts',
          target: 'es2022',
          minify: true,
        });
        this.emitFile({ type: 'asset', fileName: 'autis/sw.js', source: code });
      },
    },
  ],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    rolldownOptions: {
      input: { os: path.resolve('web/index.html'), autis: path.resolve('web/autis.html') },
    },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
