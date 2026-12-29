// Bundles each entry point into out/, skipping the ones that do not exist yet.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const node = { platform: 'node', format: 'cjs', external: ['electron'] };
// Preloads are sandboxed and the renderer is a web page: neither may import Node modules.
const sandboxed = { platform: 'browser', format: 'cjs', external: ['electron'] };
const targets = [
  { entry: 'src/main/main.ts', out: 'out/main/main.js', ...node },
  { entry: 'src/preload/app.ts', out: 'out/preload/app.js', ...sandboxed },
  { entry: 'src/site/preload.ts', out: 'out/site/preload.js', ...sandboxed },
  { entry: 'src/renderer/main.ts', out: 'out/renderer/main.js', platform: 'browser', format: 'iife',
    loader: { '.md': 'text' } },
];

// a release build carries no source maps
const release = process.argv.includes('--release');

rmSync('out', { recursive: true, force: true });
await Promise.all(
  targets
    .filter(({ entry }) => existsSync(entry))
    .map(({ entry, out, ...options }) =>
      build({ entryPoints: [entry], outfile: out, bundle: true, sourcemap: !release, logLevel: 'warning', ...options })),
);
for (const file of ['index.html', 'styles.css']) cpSync(`src/renderer/${file}`, `out/renderer/${file}`);
// cytoscape is bundled into the page, so its licence has to travel with it
cpSync('node_modules/cytoscape/LICENSE', 'out/THIRD-PARTY-LICENSES.txt');
