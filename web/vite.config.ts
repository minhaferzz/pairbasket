import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
// @ts-expect-error -- plain JavaScript shared with the mobile app's license generator
import { embeddedFor, formatNotices, packagesFromFiles } from '../scripts/oss-licenses.mjs';

/**
 * Writes dist/licenses.txt: the license and notice texts of every npm package the build
 * actually bundles, linked from Settings › About. The QR worker is bundled separately, so
 * its modules are collected into the same set.
 */
function thirdPartyNotices(): { main: Plugin; worker: () => Plugin } {
  const files = new Set<string>();
  const collect = (name: string): Plugin => ({
    name,
    apply: 'build',
    moduleParsed(info) {
      files.add(info.id);
    },
  });
  return {
    main: {
      ...collect('third-party-notices'),
      generateBundle() {
        const missing: string[] = [];
        // Plus code compiled into a package without its license file (zxing-cpp in zxing-wasm).
        const packages = [...packagesFromFiles([...files], { missing }), ...embeddedFor('web')];
        if (missing.length) this.warn(`No license file in: ${missing.join(', ')}`);
        this.emitFile({
          type: 'asset',
          fileName: 'licenses.txt',
          source: formatNotices('PairBasket web app: third-party notices', packages),
        });
      },
    },
    worker: () => collect('third-party-notices-worker'),
  };
}

const notices = thirdPartyNotices();

/**
 * The dev server has no licenses.txt (the build writes it from what it bundles), so Settings ›
 * Open source licenses would land on the app. Say where the file comes from instead.
 */
const devNotices: Plugin = {
  name: 'third-party-notices-dev',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use('/licenses.txt', (_req, res) => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(
        'PairBasket web app: third-party notices\n\n' +
          'This file is written by the production build, from the packages it bundles.\n' +
          'Run `npm run build -w web`, then open it from the server (or web/dist/licenses.txt).\n'
      );
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), notices.main, devNotices],
  optimizeDeps: {
    exclude: ['zxing-wasm'],
  },
  // The QR decode worker (src/lib/qrWorker.ts) is an ES module: zxing loads its parts on demand.
  worker: {
    format: 'es',
    plugins: () => [notices.worker()],
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
        // Passes on the address the browser used (X-Forwarded-Host). Over plain http to a LAN
        // address the browser sends no Sec-Fetch-Site, so the server's same-origin check
        // compares Origin with it: without this, it sees 127.0.0.1:3000 and refuses every change.
        xfwd: true,
      },
    },
  },
});
