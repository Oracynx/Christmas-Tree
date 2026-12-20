// Build design/art-preview.html (font inlined) and screenshot it full-page.
// Run: node design/art-src/build_preview.mjs
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const root = process.cwd();
const font = fs.readFileSync(path.join(root, 'apps/web/public/assets/fonts/noto-serif-sc-display.woff2')).toString('base64');
const tpl = fs.readFileSync(path.join(root, 'design/art-src/art-preview.template.html'), 'utf8');
const html = tpl.replace('__FONT_B64__', font);
const htmlPath = path.join(root, 'design/art-preview.html');
fs.writeFileSync(htmlPath, html, 'utf8');
console.log('wrote', htmlPath, (html.length / 1024).toFixed(0) + ' KB');

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--allow-file-access-from-files', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('file:///' + htmlPath.replace(/\\/g, '/'), { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
const info = await page.evaluate(() => ({
  height: document.documentElement.scrollHeight,
  heroOrns: document.querySelectorAll('#heroStage .orn').length,
  covOrns: document.querySelectorAll('#coverageStage .orn').length,
  gridCells: document.querySelectorAll('#ornGrid .orn-cell').length,
  strip40: document.querySelectorAll('#ornRow40 img').length,
  strip32: document.querySelectorAll('#ornRow32 img').length,
  imgs: [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).length,
}));
console.log('info', JSON.stringify(info));
if (errors.length) console.log('page errors:', errors.slice(0, 6));
await page.screenshot({ path: path.join(root, 'design/art-preview.png'), fullPage: true });
console.log('screenshot done');
await browser.close();
