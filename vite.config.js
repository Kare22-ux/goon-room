import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig } from 'vite';

/**
 * Writes dist/sw.js from src/pwa/service-worker.js and injects the complete
 * precache list (index, manifest, icons and every hashed bundle file).
 */
function serviceWorkerPlugin() {
  let root = process.cwd();
  let outDir = 'dist';

  return {
    name: 'roomsim-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const template = await readFile(path.join(root, 'src/pwa/service-worker.js'), 'utf8');
      const files = [];

      async function walk(dir, prefix = '') {
        const entries = await readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            await walk(path.join(dir, entry.name), rel);
          } else if (entry.name !== 'sw.js' && !entry.name.endsWith('.map')) {
            files.push(rel);
          }
        }
      }
      await walk(outDir);
      files.sort();

      const hash = createHash('sha256');
      for (const rel of files) {
        hash.update(rel);
        hash.update(await readFile(path.join(outDir, rel)));
      }
      const version = hash.digest('hex').slice(0, 12);
      const precache = ['./', ...files.map((rel) => `./${rel}`)];
      const sw = template
        .replaceAll("'__CACHE_NAME__'", JSON.stringify(`roomsim-v2-${version}`))
        .replaceAll('__PRECACHE__', JSON.stringify(precache, null, 2));
      if (sw.includes('__PRECACHE__') || sw.includes('__CACHE_NAME__')) {
        throw new Error('Service worker template still contains unreplaced placeholders.');
      }
      await writeFile(path.join(outDir, 'sw.js'), sw, 'utf8');
      console.log(`[sw] dist/sw.js  cache=roomsim-v2-${version}  precache=${precache.length} files`);
    },
  };
}

export default defineConfig({
  // Relative base keeps the build portable across GitHub Pages project sites,
  // Netlify, and Capacitor's capacitor://localhost origin.
  base: process.env.VITE_BASE || './',
  plugins: [serviceWorkerPlugin()],
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
  },
});
