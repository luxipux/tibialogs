import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { DEMOS } from './src/demos.ts';

// One HTML file with everything inside, so it also opens from disk.
// modulePreload is off because there is nothing to preload, and its helper would put a fetch() in the page.
// The demo logs go into the page packed with gzip: 500 KB becomes about 60 KB. Each one is packed alone, so only the open one is unpacked.
const file = (name: string) => readFileSync(new URL(`./demo/${name}`, import.meta.url), 'utf8');
const pack = ({ id, chat }: (typeof DEMOS)[number]) =>
  gzipSync(JSON.stringify({ log: file(`${id}.log`).replace(/\r\n/g, '\n'), casts: chat ? JSON.parse(file(`${id}.casts.json`)) : [] }), { level: 9 }).toString('base64');
const demo = {
  name: 'demo-logs',
  transformIndexHtml: (html: string) =>
    html.replace('%DEMO%', () => JSON.stringify(Object.fromEntries(DEMOS.map(d => [d.id, pack(d)])))),
};
// STANDALONE=1 is the GitHub Pages build: no link back to the tibia-changes site, and a preview for shared links.
// og/card.png is the image card of the demo fight (open the demo, "Image card", "Show player names", "Download PNG").
const PAGE = 'https://luxipux.github.io/tibialogs/';
const preview = {
  name: 'link-preview',
  transformIndexHtml: () => Object.entries({
    'og:type': 'website', 'og:url': PAGE, 'og:title': 'tibialogs',
    'og:description': 'Damage and healing meter for Tibia Server Logs. Runs in your browser, uploads nothing.',
    'og:image': `${PAGE}og.png`, 'og:image:width': '1200', 'og:image:height': '630', 'twitter:card': 'summary_large_image',
  }).map(([key, content]) => ({ tag: 'meta', attrs: { [key.startsWith('og:') ? 'property' : 'name']: key, content, 'data-og': true }, injectTo: 'head' as const })),
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: Uint8Array }) => string }) {
    this.emitFile({ type: 'asset', fileName: 'og.png', source: readFileSync(new URL('./og/card.png', import.meta.url)) });
  },
};
export default defineConfig({
  base: './', build: { modulePreload: false }, plugins: [demo, ...(process.env.STANDALONE === '1' ? [preview] : []), viteSingleFile()],
  define: { __STANDALONE__: JSON.stringify(process.env.STANDALONE === '1') },
});
