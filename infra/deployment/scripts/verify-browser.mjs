import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { chromium, devices } from 'playwright';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'";
const OPAQUE_CSP = CSP + "; sandbox allow-scripts allow-downloads; worker-src 'none'";
const documentPaths = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/demo/incident', 'demo/incident/index.html'],
  ['/demo/incident/', 'demo/incident/index.html'],
]);
const assetPath = /^\/assets\/[A-Za-z0-9._-]+$/;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

async function serve(directory, opaque) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = documentPaths.get(pathname) ?? (assetPath.test(pathname) ? pathname.slice(1) : undefined);
    try {
      if (!file || request.method !== 'GET') {
        response.writeHead(404).end();
        return;
      }
      const content = await readFile(join(directory, file));
      response.writeHead(200, {
        'Content-Type': types[extname(file)] ?? 'application/octet-stream',
        'Content-Security-Policy': opaque ? OPAQUE_CSP : CSP,
        ...(opaque && assetPath.test(pathname) ? { 'Access-Control-Allow-Origin': '*' } : {}),
        'X-Content-Type-Options': 'nosniff',
      }).end(content);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error(error.code);
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
}

async function verify(browser, base, name, options, screenshots, opaque) {
  const context = await browser.newContext(options);
  const blocked = new Set();
  const errors = new Set();
  const seen = new Set();
  // Playwright's blocking init script reads navigator.serviceWorker, which throws in opaque documents.
  context.on('serviceworker', () => errors.add('unexpected service worker registration'));
  try {
    await context.route('**/*', async (route) => {
      const request = route.request();
      const { origin, pathname, search } = new URL(request.url());
      if (origin !== base.origin || search || request.method() !== 'GET' ||
          !(documentPaths.has(pathname) || assetPath.test(pathname) || pathname === '/version.json')) {
        blocked.add(origin === base.origin ? pathname : origin);
        await route.abort();
        return;
      }
      seen.add(request.resourceType());
      await route.continue();
    });

    const page = await context.newPage();
    page.on('pageerror', (error) => errors.add(error.name));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.add('browser console error');
    });
    page.on('response', (response) => {
      if (response.status() >= 400) errors.add(`HTTP ${response.status()} at ${new URL(response.url()).pathname}`);
    });
    const locate = (name) => page.locator(`[data-showcase-${name}]`);
    const verifyLayout = async (stage) => {
      const { clientWidth, scrollWidth } = await page.evaluate(() => {
        const { clientWidth, scrollWidth } = document.documentElement;
        return { clientWidth, scrollWidth };
      });
      const viewportWidth = Math.min(options.viewport.width, clientWidth);
      assert.ok(scrollWidth <= viewportWidth,
        `${name} ${stage} has horizontal overflow (${scrollWidth}px in a ${viewportWidth}px viewport)`);
    };
    const ready = await page.goto(base.href);
    assert.equal(ready.status(), 200, 'root document HTTP status');
    if (opaque) assert.equal(await page.evaluate(() => self.origin), 'null', 'sandboxed document origin');
    assert.ok(await page.getByRole('heading', { level: 1 }).first().isVisible(), 'missing application heading');
    await verifyLayout('overview');
    const incidentLink = locate('incident-link');
    if (name === 'mobile') {
      await locate('menu').click();
      await incidentLink.waitFor({ state: 'visible' });
      await verifyLayout('navigation');
      const bounds = await incidentLink.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= options.viewport.width,
        'mobile investigation link extends beyond the viewport');
    }
    await incidentLink.click();
    await page.waitForURL('**/demo/incident');
    assert.equal((await page.reload()).status(), 200, 'nested document HTTP status after refresh');
    await locate('investigation').waitFor({ state: 'visible' });
    await locate('run').click();
    await locate('result').waitFor({ state: 'visible' });
    await verifyLayout('investigation');
    await page.screenshot({ path: join(screenshots, `${name}.png`), fullPage: true });

    await locate('assistant-open').click();
    await locate('assistant').waitFor({ state: 'visible' });
    await locate('assistant-preset').click();
    await locate('assistant-reply').waitFor({ state: 'visible' });
    await verifyLayout('assistant');
    await locate('assistant-close').click();
    await locate('assistant').waitFor({ state: 'hidden' });

    assert.ok(seen.has('script') && seen.has('stylesheet'), 'site did not load both JavaScript and CSS');
    assert.deepEqual([...blocked], [], 'unexpected network requests');
    assert.deepEqual([...errors], [], 'browser errors');
    console.log(`Verified ${name} navigation, nested refresh, synthetic investigation, assistant and network`);
  } finally {
    await context.close();
  }
}

const [mode, value, screenshots] = process.argv.slice(2);
assert.ok(['local', 'local-opaque', 'public'].includes(mode) && value && screenshots,
  'usage: verify-browser.mjs local|local-opaque|public SITE SCREENSHOTS');
await mkdir(screenshots, { recursive: true });
const opaque = mode === 'local-opaque';
const server = mode === 'public' ? undefined : await serve(value, opaque);
const base = new URL(server ? `http://127.0.0.1:${server.address().port}/` : value);
const programs = [
  ['desktop', { viewport: { width: 1440, height: 900 } }],
  ['mobile', { ...devices['iPhone 13'], defaultBrowserType: undefined }],
];
let browser;
try {
  browser = await chromium.launch(process.env.SHOWCASE_CHROME_PATH ? { executablePath: process.env.SHOWCASE_CHROME_PATH } : {});
  for (const [name, options] of programs) {
    await verify(browser, base, name, options, screenshots, opaque);
  }
} finally {
  await browser?.close();
  server?.close();
}
