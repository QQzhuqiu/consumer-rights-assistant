#!/usr/bin/env node

import assert from 'node:assert/strict';
import { reveal, openResultDetails } from './browser-visibility.mjs';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const artifacts = process.env.PZ_BROWSER_ARTIFACT_DIR
  ? resolve(process.env.PZ_BROWSER_ARTIFACT_DIR)
  : join(projectRoot, 'tests', 'artifacts');
const targetedOnly = process.argv.includes('--targeted');
const baseURL = process.env.PZ_BROWSER_BASE_URL ?? 'http://127.0.0.1:3100';
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
assert.ok(localHosts.has(new URL(baseURL).hostname), 'Browser target must be local.');
await mkdir(artifacts, { recursive: true });

async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const name of ['playwright', 'playwright-core']) {
    try {
      return await import(pathToFileURL(require.resolve(name)).href);
    } catch {}
  }
  const configured = process.env.PZ_PLAYWRIGHT_MODULE;
  const localTool = join(
    homedir(), 'AppData', 'Roaming', 'npm', 'node_modules',
    'tianshu-tui', 'node_modules', 'playwright-core',
  );
  for (const modulePath of [configured, localTool].filter(Boolean)) {
    const entry = modulePath.endsWith('.mjs') || modulePath.endsWith('.js')
      ? modulePath : join(modulePath, 'index.mjs');
    if (existsSync(entry)) return import(pathToFileURL(entry).href);
  }
  throw new Error('Playwright is unavailable. Set PZ_PLAYWRIGHT_MODULE to an existing installation.');
}

function executablePath() {
  if (process.env.PZ_CHROMIUM_EXECUTABLE) return process.env.PZ_CHROMIUM_EXECUTABLE;
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright');
  if (!existsSync(cache)) return undefined;
  for (const name of readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse()) {
    const executable = join(cache, name, 'chrome-win64', 'chrome.exe');
    if (existsSync(executable)) return executable;
  }
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true, executablePath: executablePath() });
const results = {
  startedAt: new Date().toISOString(),
  environment: {
    node: process.version, browser: browser.version(), url: baseURL,
    viewport: { width: 1440, height: 1000 }, mode: 'local development server',
    scope: targetedOnly ? 'Unsaved draft retention and removing material' : 'Primary five acceptance cases',
    network: 'All /api/summarize intercepted; all non-local requests blocked.',
    fileChooser: 'Playwright sets file inputs and dispatches cancel; native OS chooser is not operated.',
  },
  cases: [], requests: [], runtimeErrors: [], blockedExternal: [], screenshots: [],
};
const context = await browser.newContext({
  viewport: results.environment.viewport,
  reducedMotion: 'reduce',
});
const responseQueue = [];
let activePage;

function mockBody(marker) {
  return {
    success: true,
    result: {
      source: 'ai', summary: marker,
      knownInfo: [marker], unknownInfo: [], suggestions: [],
      model: 'synthetic-browser-response',
      generatedAt: '2026-12-15T00:00:00.000Z',
    },
  };
}

await context.route('**/*', async (route) => {
  const url = new URL(route.request().url());
  if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
  if (!localHosts.has(url.hostname)) {
    results.blockedExternal.push(url.origin + url.pathname);
    return route.abort('blockedbyclient');
  }
  if (url.pathname === '/api/summarize') {
    const input = route.request().postDataJSON();
    results.requests.push(input);
    const plan = responseQueue.shift();
    if (!plan) {
      results.runtimeErrors.push('Unexpected summarize request blocked by acceptance harness.');
      return route.abort('blockedbyclient');
    }
    plan.resolveSeen?.(input);
    if (plan.wait) await plan.wait;
    try {
      if (plan.fail) {
        await route.fulfill({
          status: 503, contentType: 'application/json',
          body: JSON.stringify({ success: false, error: { code: 'SYNTHETIC_FAILURE' } }),
        });
      } else {
        await route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify(mockBody(plan.marker)),
        });
      }
    } catch (error) {
      // Closing or superseding a transaction may abort its request intentionally.
      if (!/closed|disposed|intercepted|cancelled|canceled/i.test(error.message)) throw error;
    } finally {
      plan.resolveDone?.();
    }
    return;
  }
  return route.continue();
});

context.on('page', (page) => {
  page.on('pageerror', (error) => results.runtimeErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' &&
        !/Failed to load resource.*503|Failed to fetch|net::ERR_ABORTED/i.test(message.text())) {
      results.runtimeErrors.push(message.text());
    }
  });
});

async function pageStart() {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="new-transaction"]:visible').waitFor();
  activePage = page;
  return page;
}

async function screenshot(page, name) {
  const filename = `${name}.png`;
  await page.screenshot({
    path: join(artifacts, filename),
    fullPage: !/dialog-\d+$/.test(name),
  });
  results.screenshots.push(filename);
}

async function step(page, name) {
  await page.getByRole('navigation', { name: '流程步骤', exact: true })
    .getByRole('button', { name: new RegExp(name) }).click();
  if (name === '凭证') await page.getByTestId('input-kind-file').click();
  if (name === '整理结果') await openResultDetails(page);
  if (name === '字段核对') await reveal(page, page.getByTestId('field-edit-merchantName'));
}

async function home(page) {
  await page.getByRole('button', { name: '返回流程入口', exact: true }).click();
}

async function freshTransaction(page) {
  await page.locator('[data-testid="new-transaction"]:visible').click();
  const dialog = page.getByRole('dialog', { name: '替换当前工作', exact: true });
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: '确认替换', exact: true }).click();
}

async function editAmount(page, value, basis) {
  await reveal(page, page.getByTestId('field-edit-amount'));
  await page.getByTestId('field-edit-amount').click();
  await page.getByTestId('field-input-amount').fill(value);
  if (basis) await page.getByTestId('field-basis-choice-amount').selectOption(basis);
  await page.getByTestId('field-save-amount').click();
}

async function waitEvidence(page, name) {
  await page.locator(`[data-step-panel="evidence"] img[alt="本地预览：${name}"]`).waitFor();
  await page.waitForFunction((name) => [...document.images].some((image) =>
    image.alt === `本地预览：${name}` && image.naturalWidth > 0), name);
}

async function summaryDialog(page) {
  await reveal(page, page.getByTestId('summary-open-remote'));
  await page.getByTestId('summary-open-remote').click();
  const dialog = page.getByRole('dialog', { name: '确认将要发送的内容', exact: true });
  await dialog.waitFor();
  return dialog;
}

function queuedResponse({ marker, delayed = false, fail = false }) {
  let release;
  let resolveSeen;
  let resolveDone;
  const seen = new Promise((resolve) => { resolveSeen = resolve; });
  const done = new Promise((resolve) => { resolveDone = resolve; });
  const wait = delayed ? new Promise((resolve) => { release = resolve; }) : null;
  responseQueue.push({ marker, fail, wait, resolveSeen, resolveDone });
  return { seen, done, release };
}

async function awaitUI(page) {
  await page.evaluate(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function runCase(name, action) {
  if (targetedOnly !== name.startsWith('6 ')) return;
  const startedAt = Date.now();
  try {
    await action();
    results.cases.push({ name, status: 'passed', milliseconds: Date.now() - startedAt });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.cases.push({ name, status: 'failed', error: error.stack });
    if (activePage && !activePage.isClosed()) await screenshot(activePage, `failure-${results.cases.length}`);
    console.error(`FAIL ${name}: ${error.message}`);
    throw error;
  }
}

let image899;
let image869;
try {
  const canvas = await context.newPage();
  for (const amount of ['899', '869']) {
    await canvas.setViewportSize({ width: 720, height: 440 });
    await canvas.setContent(`<main style="font:28px Arial;padding:42px;border:6px solid #145b78;background:#edf8fb">
      <h1>合成订单 / SYNTHETIC</h1><p>测试商品 / TEST ITEM</p><h2>金额 CNY ${amount}</h2>
      <p>仅用于本地验收，无真实个人或订单信息</p></main>`);
    const buffer = await canvas.screenshot();
    const payload = { name: `synthetic-order-${amount}.png`, mimeType: 'image/png', buffer };
    await writeFile(join(artifacts, payload.name), buffer);
    if (amount === '899') image899 = payload; else image869 = payload;
  }
  await canvas.close();

  await runCase('1 blank direct entry, demo cancellation and transaction isolation', async () => {
    const page = await pageStart();
    await page.getByRole('button', { name: '字段核对：逐项确认凭证信息', exact: true }).click();
    assert.doesNotMatch(await page.locator('[data-step-panel="fields"]').innerText(), /299|某某电商旗舰店|蓝牙耳机/);
    assert.equal(await page.locator('[data-testid^="field-"]').filter({ hasText: '尚未填写' }).count() >= 5, true);
    await home(page);
    await page.getByRole('button', { name: '整理结果：核对并保存事实单', exact: true }).click();
    assert.doesNotMatch(await page.locator('[data-step-panel="result"]').innerText(), /299|某某电商旗舰店|蓝牙耳机/);
    await page.locator('[data-testid="try-demo"]:visible').click();
    await step(page, '字段核对');
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await step(page, '事实陈述');
    await page.getByLabel('事情经过', { exact: true }).fill('示例陈述：仅用于隔离验收');
    await awaitUI(page);
    assert.equal(await page.getByLabel('事情经过', { exact: true }).inputValue(), '示例陈述：仅用于隔离验收');
    await step(page, '整理结果');
    assert.equal(await page.locator('#user-case-incident').inputValue(), '示例陈述：仅用于隔离验收');
    await page.getByRole('checkbox').first().check();
    const demoPlan = queuedResponse({ marker: 'DEMO_SUMMARY_MARKER' });
    let dialog = await summaryDialog(page);
    await dialog.getByRole('checkbox', { name: /事情经过/ }).check();
    await dialog.getByRole('button', { name: '确认发送', exact: true }).click();
    await demoPlan.done;
    await page.getByTestId('summary-result').waitFor();
    await page.locator('[data-testid="new-transaction"]:visible').click();
    let replace = page.getByRole('dialog', { name: '替换当前工作', exact: true });
    await replace.getByRole('button', { name: '取消', exact: true }).click();
    assert.match(await page.getByTestId('confirmed-facts').innerText(), /299/);
    assert.match(await page.getByTestId('summary-result').innerText(), /DEMO_SUMMARY_MARKER/);
    await screenshot(page, '01-demo-cancel-retains');
    await freshTransaction(page);
    await step(page, '整理结果');
    assert.doesNotMatch(await page.locator('[data-step-panel="result"]').innerText(), /299|DEMO_SUMMARY_MARKER|示例陈述：/);
    assert.equal(await page.locator('[data-step-panel="result"] input[type="checkbox"]:checked').count(), 0);
    dialog = await summaryDialog(page);
    assert.doesNotMatch(await dialog.innerText(), /299|示例陈述：|某某电商旗舰店|蓝牙耳机/);
    assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 0);
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await step(page, '字段核对');
    assert.match(await page.getByTestId('field-amount').innerText(), /尚未填写/);
    assert.equal(await page.getByRole('button', { name: /恢复.*样例|重置为样例|本地 mock/ }).count(), 0);
    await screenshot(page, '01-own-blank-after-demo');
    await page.close();
  });

  await runCase('2 manual 899 is pending until confirmed; no-op and ordinary navigation preserve basis', async () => {
    const page = await pageStart();
    await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
    await page.getByTestId('input-kind-file').click();
    await page.getByTestId('evidence-file-input').setInputFiles(image899);
    await waitEvidence(page, image899.name);
    await step(page, '字段核对');
    await editAmount(page, '899', 'material');
    const basis = await page.getByTestId('field-basis-amount').innerText();
    assert.match(basis, /synthetic-order-899\.png/);
    await step(page, '整理结果');
    assert.match(await page.getByTestId('pending-amount').innerText(), /899/);
    assert.doesNotMatch(await page.getByTestId('confirmed-facts').innerText(), /899/);
    const beforeCancel = results.requests.length;
    let dialog = await summaryDialog(page);
    assert.doesNotMatch(await dialog.innerText(), /899|synthetic-order/);
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await awaitUI(page);
    assert.equal(results.requests.length, beforeCancel);
    await screenshot(page, '02-899-pending-only');
    await page.getByRole('button', { name: '回到字段核对', exact: true }).click();
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await editAmount(page, '899');
    assert.equal(await page.getByTestId('field-basis-amount').innerText(), basis);
    assert.equal(await page.getByTestId('field-unconfirm-amount').count(), 1);
    await step(page, '整理结果');
    assert.match(await page.getByTestId('confirmed-facts').innerText(), /899/);
    assert.equal(await page.getByTestId('pending-amount').count(), 0);
    await home(page);
    await page.getByRole('button', { name: '继续整理', exact: true }).click();
    await step(page, '字段核对');
    assert.equal(await page.getByTestId('field-basis-amount').innerText(), basis);
    assert.equal(await page.getByTestId('field-unconfirm-amount').count(), 1);
    await screenshot(page, '02-899-confirmed-basis');
    activePage = page;
  });

  await runCase('3 valid replacement withdraws 899, invalid and cancelled choices preserve state, 869 replaces it', async () => {
    const page = activePage;
    await step(page, '事实陈述');
    await page.getByLabel('事情经过', { exact: true }).fill('独立陈述，替换材料后应保留。');
    await awaitUI(page);
    await step(page, '凭证');
    const fileInput = page.getByTestId('evidence-file-input');
    await fileInput.dispatchEvent('cancel');
    assert.match(await page.locator('[data-step-panel="evidence"]').innerText(), /synthetic-order-899\.png/);
    await fileInput.setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid synthetic file') });
    assert.match(await page.locator('[data-step-panel="evidence"]').innerText(), /synthetic-order-899\.png/);
    await step(page, '字段核对');
    assert.equal(await page.getByTestId('field-unconfirm-amount').count(), 1);
    await step(page, '凭证');
    await fileInput.setInputFiles(image869);
    await waitEvidence(page, image869.name);
    await step(page, '字段核对');
    assert.match(await page.getByTestId('field-basis-amount').innerText(), /已替换/);
    assert.match(await page.getByTestId('field-basis-amount').innerText(), /899/);
    assert.doesNotMatch(await page.getByTestId('field-basis-amount').innerText(), /869/);
    await reveal(page, page.getByTestId('field-confirm-amount'));
    assert.equal(await page.getByTestId('field-confirm-amount').isDisabled(), true);
    await step(page, '整理结果');
    assert.match(await page.getByTestId('pending-amount').innerText(), /899/);
    assert.doesNotMatch(await page.getByTestId('confirmed-facts').innerText(), /899/);
    await screenshot(page, '03-replaced-899-draft');
    await step(page, '事实陈述');
    assert.equal(await page.getByLabel('事情经过', { exact: true }).inputValue(), '独立陈述，替换材料后应保留。');
    await step(page, '字段核对');
    await editAmount(page, '869', 'material');
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await step(page, '整理结果');
    const facts = await page.getByTestId('confirmed-facts').innerText();
    assert.match(facts, /869/);
    assert.doesNotMatch(facts, /899/);
    const plan = queuedResponse({ marker: 'CURRENT_869_SUMMARY' });
    const dialog = await summaryDialog(page);
    assert.match(await dialog.innerText(), /869/);
    assert.doesNotMatch(await dialog.innerText(), /899|synthetic-order/);
    const preview = await page.getByTestId('summary-input-preview').innerText();
    await dialog.getByRole('button', { name: '确认发送', exact: true }).click();
    const sent = await plan.seen;
    await plan.done;
    assert.equal(sent.confirmedFields.find((field) => field.key === 'amount')?.value, '869');
    assert.equal(sent.userContext.incidentDescription, undefined);
    assert.doesNotMatch(JSON.stringify(sent), /synthetic-order|materialId|materialName|objectUrl|899|独立陈述/);
    for (const field of sent.confirmedFields) {
      assert.ok(preview.includes(field.label) && preview.includes(field.value));
    }
    assert.ok(preview.includes('事情经过'), 'Preview discloses skipped statement column.');
    await page.getByTestId('summary-result').waitFor();
    await step(page, '字段核对');
    await editAmount(page, '869');
    await step(page, '整理结果');
    // Explicit editing blocks old AI snapshots even if the saved field value is unchanged.
    assert.equal(await page.getByTestId('summary-result').count(), 0);
    queuedResponse({ marker: 'CURRENT_869_SUMMARY' });
    const renewed = await summaryDialog(page);
    await renewed.getByRole('button', { name: '确认发送', exact: true }).click();
    await page.getByTestId('summary-result').waitFor();
    assert.match(await page.getByTestId('summary-result').innerText(), /CURRENT_869_SUMMARY/);
    await home(page);
    await page.getByRole('button', { name: '继续整理', exact: true }).click();
    assert.match(await page.getByTestId('summary-result').innerText(), /CURRENT_869_SUMMARY/);
    await screenshot(page, '03-only-869-confirmed');
    const beforeLocal = results.requests.length;
    await reveal(page, page.getByTestId('summary-open-local'));
    await page.getByTestId('summary-open-local').click();
    const localDialog = page.getByRole('dialog', { name: '确认本地整理的内容', exact: true });
    await localDialog.getByRole('button', { name: '确认本地整理', exact: true }).click();
    await page.getByTestId('summary-result').waitFor();
    assert.equal(results.requests.length, beforeLocal);
    assert.match(await page.getByTestId('summary-result').innerText(), /本地/);
    await page.close();
  });

  await runCase('4 cancelled sending makes no request and delayed success/failure cannot cross changed input or transaction', async () => {
    for (const action of ['changed-input', 'changed-material', 'new-transaction']) {
      for (const fail of [false, true]) {
        const page = await pageStart();
        await page.getByRole('button', { name: '字段核对：逐项确认凭证信息', exact: true }).click();
        if (action === 'changed-material') {
          await step(page, '凭证');
          await page.getByTestId('input-kind-file').click();
          await page.getByTestId('evidence-file-input').setInputFiles(image899);
          await waitEvidence(page, image899.name);
          await step(page, '字段核对');
        }
        await editAmount(page, '899', action === 'changed-material' ? 'material' : 'memory');
        await reveal(page, page.getByTestId('field-confirm-amount'));
        await page.getByTestId('field-confirm-amount').click();
        await step(page, '整理结果');
        const beforeCancel = results.requests.length;
        let dialog = await summaryDialog(page);
        await dialog.getByRole('button', { name: '取消', exact: true }).click();
        await awaitUI(page);
        assert.equal(results.requests.length, beforeCancel);
        const marker = `STALE_${action}_${fail ? 'FAIL' : 'SUCCESS'}`;
        const plan = queuedResponse({ marker, delayed: true, fail });
        dialog = await summaryDialog(page);
        await dialog.getByRole('button', { name: '确认发送', exact: true }).click();
        await plan.seen;
        if (action === 'changed-input') {
          await step(page, '字段核对');
          await editAmount(page, '869');
          await reveal(page, page.getByTestId('field-confirm-amount'));
          await page.getByTestId('field-confirm-amount').click();
        } else if (action === 'changed-material') {
          await step(page, '凭证');
          await page.getByTestId('input-kind-file').click();
          await page.getByTestId('evidence-file-input').setInputFiles(image869);
          await waitEvidence(page, image869.name);
        } else {
          await freshTransaction(page);
        }
        await step(page, '整理结果');
        plan.release();
        await plan.done;
        await awaitUI(page);
        assert.equal(await page.getByTestId('summary-result').count(), 0);
        assert.doesNotMatch(await page.locator('[data-step-panel="result"]').innerText(), new RegExp(marker));
        assert.doesNotMatch(await page.getByTestId('confirmed-facts').innerText(), /899/);
        await screenshot(page, `04-${action}-${fail ? 'failure' : 'success'}-ignored`);
        await page.close();
      }
    }
  });

  await runCase('5 desktop and mobile layout, labelled controls and runtime smoke', async () => {
    const page = await pageStart();
    await page.getByRole('button', { name: '整理结果：核对并保存事实单', exact: true }).click();
    const beforeBlankLocal = results.requests.length;
    await reveal(page, page.getByTestId('summary-open-local'));
    await page.getByTestId('summary-open-local').click();
    await page.getByRole('dialog', { name: '确认本地整理的内容', exact: true })
      .getByRole('button', { name: '确认本地整理', exact: true }).click();
    await page.getByTestId('summary-result').waitFor();
    assert.equal(results.requests.length, beforeBlankLocal);
    await page.locator('[data-testid="new-transaction"]:visible').click();
    await page.getByRole('dialog', { name: '替换当前工作', exact: true })
      .getByRole('button', { name: '取消', exact: true }).click();
    await home(page);
    await page.getByRole('button', { name: '字段核对：逐项确认凭证信息', exact: true }).click();
    await editAmount(page, '869', 'memory');
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await step(page, '整理结果');
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      let dialog = await summaryDialog(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      assert.equal(overflow, false, `Horizontal overflow at ${viewport.width}px`);
      const box = await dialog.boundingBox();
      assert.ok(box && box.x >= -1 && box.width <= viewport.width + 1);
      const sendBox = await dialog.getByRole('button', { name: '确认发送', exact: true }).boundingBox();
      assert.ok(sendBox && sendBox.y >= 0 && sendBox.y + sendBox.height <= viewport.height + 1);
      for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        assert.equal(await page.evaluate(() =>
          document.activeElement?.closest('[role="dialog"]') !== null), true);
      }
      await screenshot(page, `05-dialog-${viewport.width}`);
      const beforeEscape = results.requests.length;
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(results.requests.length, beforeEscape);
      assert.equal(await page.getByTestId('summary-open-remote').evaluate((element) =>
        document.activeElement === element), true);
    }
    await page.close();
    assert.deepEqual(results.runtimeErrors, []);
  });

  await runCase('6 unsaved-only drafts survive navigation and replacement cancellation; removing evidence invalidates 869', async () => {
    let page = await pageStart();
    await page.getByRole('button', { name: '字段核对：逐项确认凭证信息', exact: true }).click();
    await reveal(page, page.getByTestId('field-edit-amount'));
    await page.getByTestId('field-edit-amount').click();
    await page.getByTestId('field-input-amount').fill('899');
    await page.getByTestId('field-basis-choice-amount').selectOption('memory');
    await step(page, '整理结果');
    assert.equal(await page.getByTestId('pending-amount').count(), 0);
    assert.doesNotMatch(await page.getByTestId('confirmed-facts').innerText(), /899/);
    await home(page);
    await page.getByRole('button', { name: '继续整理', exact: true }).click();
    await step(page, '字段核对');
    assert.equal(await page.getByTestId('field-input-amount').inputValue(), '899');
    await page.locator('[data-testid="new-transaction"]:visible').click();
    let replace = page.getByRole('dialog', { name: '替换当前工作', exact: true });
    await replace.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await page.getByTestId('field-input-amount').inputValue(), '899');
    await screenshot(page, '06-unsaved-draft-after-cancel');
    await freshTransaction(page);
    await step(page, '字段核对');
    assert.equal(await page.getByTestId('field-input-amount').count(), 0);
    assert.match(await page.getByTestId('field-amount').innerText(), /尚未填写/);
    await page.close();

    page = await pageStart();
    await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
    await page.getByTestId('input-kind-file').click();
    await page.getByTestId('evidence-file-input').setInputFiles(image869);
    await waitEvidence(page, image869.name);
    await step(page, '字段核对');
    await editAmount(page, '869', 'material');
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await step(page, '事实陈述');
    await page.getByLabel('事情经过', { exact: true }).fill('独立陈述：删除凭证后继续保留。');
    await step(page, '整理结果');
    const beforeLocal = results.requests.length;
    await reveal(page, page.getByTestId('summary-open-local'));
    await page.getByTestId('summary-open-local').click();
    await page.getByTestId('summary-context-incidentDescription').check();
    await page.getByRole('dialog', { name: '确认本地整理的内容', exact: true })
      .getByRole('button', { name: '确认本地整理', exact: true }).click();
    await page.getByTestId('summary-result').waitFor();
    assert.match(await page.getByTestId('summary-result').innerText(), /869/);
    assert.equal(results.requests.length, beforeLocal);
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      const dialog = await summaryDialog(page);
      await screenshot(page, `06-dialog-${viewport.width}`);
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await step(page, '凭证');
    await page.getByTestId('evidence-remove').click();
    await step(page, '字段核对');
    assert.match(await page.getByTestId('field-basis-amount').innerText(), /已移除/);
    assert.match(await page.getByTestId('field-amount').innerText(), /869/);
    await reveal(page, page.getByTestId('field-confirm-amount'));
    assert.equal(await page.getByTestId('field-confirm-amount').isDisabled(), true);
    await step(page, '整理结果');
    assert.match(await page.getByTestId('pending-amount').innerText(), /869/);
    assert.doesNotMatch(await page.getByTestId('confirmed-facts').innerText(), /869/);
    assert.equal(await page.getByTestId('summary-result').count(), 0);
    assert.equal(await page.getByTestId('summary-expired').count(), 1);
    await screenshot(page, '06-removed-material-869-draft');
    await step(page, '事实陈述');
    assert.equal(await page.getByLabel('事情经过', { exact: true }).inputValue(), '独立陈述：删除凭证后继续保留。');
    assert.equal(results.requests.length, beforeLocal);
    await page.close();
    assert.deepEqual(results.runtimeErrors, []);
  });
} catch (error) {
  process.exitCode = 1;
  results.failure = error.stack;
} finally {
  results.completedAt = new Date().toISOString();
  results.summary = {
    passed: results.cases.filter((item) => item.status === 'passed').length,
    failed: results.cases.filter((item) => item.status === 'failed').length,
    interceptedSummaryRequests: results.requests.length,
    blockedExternalRequests: results.blockedExternal.length,
  };
  await writeFile(
    join(artifacts, targetedOnly ? 'browser-targeted.json' : 'browser-acceptance.json'),
    JSON.stringify(results, null, 2),
  );
  await browser.close();
  console.log(JSON.stringify(results.summary));
}
