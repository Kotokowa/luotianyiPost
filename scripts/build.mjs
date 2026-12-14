import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'dist');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const name of ['index.html', 'styles.css', 'hero.css', 'chat.css', 'friends.css', 'src', 'assets', 'licenses']) await cp(path.join(root, name), path.join(output, name), { recursive: true });
const page = path.join(output, 'index.html');
let html = await readFile(page, 'utf8');
for (const sheet of ['styles.css', 'hero.css', 'chat.css', 'friends.css']) {
  const css = await readFile(path.join(output, sheet), 'utf8');
  html = html.replace(`<link rel="stylesheet" href="./${sheet}">`, () => `<style>${css}</style>`);
}
const images = (await readdir(path.join(output, 'assets'))).filter(name => /\.(webp|png)$/.test(name)).sort();
const revision = createHash('sha256');
for (const name of images) revision.update(name).update(await readFile(path.join(output, 'assets', name)));
const worker = await readFile(path.join(root, 'scripts', 'image-cache.js'), 'utf8');
await writeFile(path.join(output, 'image-cache.js'), worker.replace('__REVISION__', revision.digest('hex').slice(0, 16)));
html = html.replace('</body>', `  <script>
    if ('serviceWorker' in navigator) window.addEventListener('load', () => {
      navigator.serviceWorker.register('./image-cache.js').catch(() => {});
    });
  </script>
</body>`);
await writeFile(page, html);
console.log('小天地准备好啦 → dist/');
