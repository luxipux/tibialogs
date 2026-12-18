import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One HTML file with everything inside, so it also opens from disk.
// modulePreload is off because there is nothing to preload, and its helper would put a fetch() in the page.
// The demo log goes into the page packed with gzip: 500 KB becomes about 60 KB.
const demo = {
  name: 'demo-log',
  transformIndexHtml: (html: string) =>
    html.replace('%DEMO%', () => gzipSync(readFileSync(new URL('./demo/banners-nemesis.log', import.meta.url)), { level: 9 }).toString('base64')),
};
// STANDALONE=1 is the GitHub Pages build: no link back to the tibia-changes site.
export default defineConfig({
  base: './', build: { modulePreload: false }, plugins: [demo, viteSingleFile()],
  define: { __STANDALONE__: JSON.stringify(process.env.STANDALONE === '1') },
});
