import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'codex_collab', 'ui_dist');
const outFile = path.join(outDir, 'panel.html');

const bundled = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'app.ts')],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: ['es2022'],
  platform: 'browser',
});

const js = bundled.outputFiles[0].text;
const css = fs.readFileSync(path.join(__dirname, 'src', 'styles.css'), 'utf8');
const template = fs.readFileSync(path.join(__dirname, 'src', 'template.html'), 'utf8');

const html = template
  .replace('/*__STYLES__*/', () => css)
  .replace('/*__SCRIPT__*/', () => js);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, html, 'utf8');
console.log(`Built ${outFile} (${Buffer.byteLength(html, 'utf8')} bytes)`);
