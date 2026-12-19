#!/usr/bin/env node
// Use only synthetic records. Start the local web app before running this script.
import assert from 'node:assert/strict';
import { reveal, openResultDetails } from './browser-visibility.mjs';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { group5 } from './round3-payment-fixtures.mjs';

// Both orders are at the same shop. Only the first two records share a payment.
const [order, receipt, otherOrder] = [group5[0], group5[2], group5[3]].map(({ raw }) => ({
  raw: raw.replace('晴川旗舰店｜空气炸锅 4.5 L', '海棠纸品社｜手账套装')
    .replace('青屿集市｜订单号', '青屿集市｜海棠纸品社｜订单号'),
}));

const base = new URL(process.env.PZ_BROWSER_BASE_URL ?? 'http://127.0.0.1:3104');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Local browser target required.');
const artifacts = resolve(process.env.PZ_BROWSER_ARTIFACT_DIR ??
  fileURLToPath(new URL('./artifacts/round4/', import.meta.url)));
await mkdir(artifacts, { recursive: true });

// Reuse the browser installed by the developer, without changing app dependencies.
const require = createRequire(import.meta.url);
function playwrightEntry() {
  const configured = process.env.PZ_PLAYWRIGHT_MODULE;
  if (configured) return require.resolve(resolve(configured));
  for (const name of ['playwright', 'playwright-core']) {
    try { return require.resolve(name); } catch {}
  }
  return join(homedir(), 'AppData/Roaming/npm/node_modules/tianshu-tui/node_modules/playwright-core/index.mjs');
}
function browserPath() {
  if (process.env.PZ_CHROMIUM_EXECUTABLE) return process.env.PZ_CHROMIUM_EXECUTABLE;
  const cache = join(homedir(), 'AppData/Local/ms-playwright');
  if (!existsSync(cache)) return undefined;
  return readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse()
    .map((name) => join(cache, name, 'chrome-win64/chrome.exe')).find(existsSync);
}
const module = await import(pathToFileURL(playwrightEntry()).href);
const { chromium } = module.default ?? module;
const browser = await chromium.launch({ headless: true, executablePath: browserPath() });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', serviceWorkers: 'block',
});
const report = {
  startedAt: new Date().toISOString(), browser: browser.version(), url: base.origin,
  method: 'Synthetic files via setInputFiles, actual UTF-8 downloads, stubbed print button, Chromium print CSS and PDF. No native print dialog.',
  cases: [], exports: [], blocked: [], errors: [],
};
await context.route('**/*', (route) => {
  const url = new URL(route.request().url());
  if (['http:', 'https:'].includes(url.protocol) &&
      (url.origin !== base.origin || /^\/api(?:\/|$)/.test(url.pathname))) {
    report.blocked.push(`${url.origin}${url.pathname}`);
    return route.abort('blockedbyclient');
  }
  return route.continue();
});
await context.addInitScript(() => {
  window.printCalls = 0;
  window.print = () => { window.printCalls += 1; };
});

async function run(name, action) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => report.errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') report.errors.push(message.text());
  });
  try {
    await page.goto(base.href, { waitUntil: 'networkidle' });
    await page.locator('[data-testid="new-transaction"]:visible').click();
    await action(page);
    report.cases.push({ name, passed: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    report.cases.push({ name, passed: false, error: error.stack });
    console.error(`FAIL ${name}: ${error.message}`);
    await page.screenshot({ path: join(artifacts, `${name}-failed.png`) });
  } finally {
    await page.close();
  }
}
async function step(page, name) {
  await page.getByRole('navigation', { name: '流程步骤', exact: true }).getByRole('button', { name: new RegExp(name) }).click();
  if (name === '凭证') await page.getByTestId('input-kind-text').click();
  if (name === '整理结果') await openResultDetails(page);
  if (name === '字段核对') await reveal(page, page.getByTestId('field-edit-merchantName'));
}
async function edit(page, key, value, basis = 'material', confirm = true) {
  await step(page, '字段核对');
  await reveal(page, page.getByTestId(`field-edit-${key}`));
  await page.getByTestId(`field-edit-${key}`).click();
  await page.getByTestId(`field-input-${key}`).fill(value);
  await page.getByTestId(`field-basis-choice-${key}`).selectOption(basis);
  await page.getByTestId(`field-save-${key}`).click();
  await reveal(page, page.getByTestId(`field-confirm-${key}`));
  if (confirm) await page.getByTestId(`field-confirm-${key}`).click();
}
async function attach(page, amount) {
  await step(page, '凭证');
  await page.getByTestId('input-kind-file').click();
  const name = `PRIVATE_FILE_${amount}.png`;
  const buffer = await page.evaluate((amount) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = '18px sans-serif';
    ctx.fillText('合成凭证 · 海棠纸品社', 10, 35);
    ctx.fillText(amount ? `金额 ${amount} 元` : '商家名称对照凭证 · 手账套装', 10, 75);
    return canvas.toDataURL().split(',')[1];
  }, amount);
  await page.getByTestId('input-kind-file').click();
  await page.getByTestId('evidence-file-input').setInputFiles({
    name, mimeType: 'image/png', buffer: Buffer.from(buffer, 'base64'),
  });
  await page.getByAltText(`本地预览：${name}`, { exact: true }).waitFor();
}
async function add(page, index, fixture) {
  await step(page, '凭证');
  await page.getByTestId('input-kind-text').click();
  await page.getByTestId('text-material-title').fill(`PRIVATE_TITLE_${index}`);
  await page.getByTestId('text-material-text').fill(`${fixture.raw}\n备注 PRIVATE_ORIGINAL_${index}`);
  await page.getByTestId('add-text-material').click();
  await page.getByTestId(`material-${index}`).waitFor();
}
async function selectPayment(page, index) {
  await step(page, '字段核对');
  await page.locator(`[data-testid^="payment-choice-${index}-"]`).check();
  await page.getByTestId('payment-reason').fill('PRIVATE_REASON 已对照交易回执，保留另一笔待核对记录。');
  await page.getByTestId('payment-confirm').click();
  await page.getByTestId('payment-current-decision').waitFor();
}

const privateData = /PRIVATE_|QC0521|P0521|QC0508|P0508|青屿集市|399\.00|100\.00|199\.00/;
// Compare document content in reading order, ignoring presentational bullets, whitespace and rules.
const content = (text) => text.replace(/[^\p{L}\p{N}]+/gu, '');
async function inPrint(page, action) {
  await page.emulateMedia({ media: 'print' });
  try {
    await action(await page.locator('body').innerText());
  } finally {
    await page.emulateMedia({ media: 'screen' });
  }
}
async function blocked(page, forbidden) {
  await step(page, '整理结果');
  const card = page.getByTestId('fact-sheet');
  await card.waitFor();
  for (const key of ['fact-sheet-download', 'fact-sheet-print']) {
    assert.ok(await page.getByTestId(key).isDisabled(), `${key} must be disabled`);
  }
  const preview = card.getByTestId('fact-sheet-preview');
  if (await preview.isVisible()) assert.doesNotMatch(await preview.innerText(), forbidden);
  await inPrint(page, async (text) => assert.doesNotMatch(text, forbidden));
}
async function verify(page, name, required, forbidden, capture = false) {
  await step(page, '整理结果');
  const preview = page.getByTestId('fact-sheet-preview');
  await preview.waitFor();
  const visible = await preview.innerText();
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByTestId('fact-sheet-download').click(),
  ]);
  const filename = download.suggestedFilename();
  assert.match(filename, /\.txt$/i);
  assert.doesNotMatch(filename, privateData);
  const file = join(artifacts, `${name}.txt`);
  await download.saveAs(file);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
  assert.equal(content(text), content(visible), `${name}: download differs from preview`);
  const before = await page.evaluate(() => window.printCalls);
  await page.getByTestId('fact-sheet-print').click();
  await page.waitForFunction((count) => window.printCalls === count + 1, before);
  await inPrint(page, async (printed) => {
    assert.equal(content(printed), content(visible), `${name}: unexpected or missing print content`);
    for (const output of [visible, text, printed]) {
      assert.match(output, /消费纠纷事实单/);
      for (const expected of required) assert.match(output, expected, `${name}: missing ${expected}`);
      assert.doesNotMatch(output, privateData);
      assert.doesNotMatch(output, forbidden);
    }
    if (capture) await page.pdf({ path: join(artifacts, `${name}.pdf`), format: 'A4', preferCSSPageSize: true });
  });
  if (capture) await page.getByTestId('fact-sheet').screenshot({ path: join(artifacts, `${name}.png`) });
  report.exports.push({ name, filename, chars: text.length, viewport: page.viewportSize(), capture });
  return text;
}

try {
  await run('print-outside-result', async (page) => {
    await add(page, 1, order);
    await page.getByTestId('material-target-1').click();
    for (const location of ['凭证', '字段核对', '事实陈述']) {
      await step(page, location);
      await inPrint(page, async (text) => {
        assert.equal(content(text), '', `${location}: keyboard printing must not expose the workbench`);
      });
    }
  });

  await run('saved-product-draft-switch-order', async (page) => {
    await attach(page, '');
    await add(page, 1, order);
    await page.getByTestId('material-target-1').click();
    await add(page, 2, { raw: otherOrder.raw.replace('299.00', '389.30') });
    await step(page, '字段核对');
    await reveal(page, page.getByTestId('field-edit-itemName'));
    await page.getByTestId('field-edit-itemName').click();
    await page.getByTestId('field-input-itemName').fill('订单A保存的旧商品草稿');
    await page.getByTestId('field-basis-choice-itemName').selectOption('material');
    await step(page, '凭证');
    assert.ok(await page.getByTestId('material-target-2').isDisabled());
    await step(page, '字段核对');
    await page.getByTestId('field-save-itemName').click();
    await step(page, '凭证');
    assert.ok(await page.getByTestId('material-target-2').isEnabled());
    await page.getByTestId('material-target-2').click();
    await selectPayment(page, 2);
    await reveal(page, page.getByTestId('fields-confirm-all'));
    const batch = page.getByTestId('fields-confirm-all');
    assert.ok(await batch.isEnabled(), 'Batch must run, not pass by remaining disabled.');
    await batch.click();
    await reveal(page, page.getByTestId('field-confirm-itemName'));
    assert.ok(await page.getByTestId('field-confirm-itemName').isEnabled());
    await verify(page, 'saved-draft-order-b', [/389\.30/, /材料\s*2/], /订单A保存的旧商品草稿|299/);
    await step(page, '字段核对');
    await reveal(page, page.getByTestId('field-edit-itemName'));
    await page.getByTestId('field-edit-itemName').click();
    assert.equal(await page.getByTestId('field-input-itemName').inputValue(), '订单A保存的旧商品草稿');
    await page.getByRole('button', { name: '取消修改', exact: true }).click();
  });

  await run('memory-only', async (page) => {
    await edit(page, 'merchantName', '记忆中的海棠纸品社', 'memory');
    await verify(page, 'memory-only', [/本人回忆/, /未关联凭证/, /记忆中的海棠纸品社/],
      /本人已对照材料确认|299|289/);
  });

  await run('empty-and-demo', async (page) => {
    await blocked(page, /299|蓝牙耳机/);
    await page.locator('[data-testid="try-demo"]:visible').click();
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await blocked(page, /299|蓝牙耳机/);
    await page.locator('[data-testid="new-transaction"]:visible').click();
    await page.getByRole('button', { name: '确认替换', exact: true }).click();
    await blocked(page, /299|蓝牙耳机/);
  });

  await run('file-edit-and-replacement', async (page) => {
    await attach(page, '899');
    await edit(page, 'merchantName', '海棠纸品社');
    await edit(page, 'orderId', 'PRIVATE_ORDER_62781');
    await edit(page, 'amount', '899', 'material', false);
    await step(page, '事实陈述');
    await page.getByLabel('事情经过', { exact: true }).fill('PRIVATE_STATEMENT 陈述中出现 899 和其他订单。');
    await verify(page, 'pending', [/海棠纸品社/, /金额|实付/], /899|62781/);
    await step(page, '字段核对');
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await verify(page, 'confirmed', [/海棠纸品社/, /899/, /手填|手动/], /62781/);
    await step(page, '字段核对');
    await reveal(page, page.getByTestId('field-edit-amount'));
    await page.getByTestId('field-edit-amount').click();
    await page.getByTestId('field-input-amount').fill('869');
    await blocked(page, /899|869|PRIVATE_/);
    await step(page, '字段核对');
    assert.equal(await page.getByTestId('field-input-amount').inputValue(), '869');
    await page.getByRole('button', { name: '取消修改', exact: true }).click();
    await verify(page, 'cancelled', [/899/], /869|62781/);
    // Hold the browser's actual decode promise while moving to the export screen.
    await step(page, '凭证');
    await page.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = async function () {
        await decode.call(this);
        await new Promise((release) => { window.finishReceiptCheck = release; });
      };
    });
    const replacement = attach(page, '869');
    await page.waitForFunction(() => typeof window.finishReceiptCheck === 'function');
    await blocked(page, /899|869|PRIVATE_|海棠纸品社/);
    await page.evaluate(() => window.finishReceiptCheck());
    await step(page, '凭证');
    await page.getByTestId('input-kind-file').click();
    await replacement;
    await blocked(page, /899|869|PRIVATE_|海棠纸品社/);
    await edit(page, 'amount', '869');
    await verify(page, 'reconfirmed', [/869/], /899|海棠纸品社|62781/);
    await step(page, '字段核对');
    await page.getByTestId('field-unconfirm-amount').click();
    await blocked(page, /899|869|PRIVATE_/);
  });

  await run('conflict-to-withdrawal', async (page) => {
    await attach(page, '899');
    await edit(page, 'merchantName', '海棠纸品社');
    await edit(page, 'amount', '899');
    await add(page, 1, order);
    await page.getByTestId('material-target-1').click();
    await selectPayment(page, 1);
    await add(page, 2, receipt);
    await verify(page, 'unassigned', [/海棠纸品社/, /299/], /899|289/);
    await step(page, '凭证');
    await page.getByTestId('material-assign-2').click();
    await step(page, '字段核对');
    await page.getByTestId('payment-conflict').waitFor();
    await verify(page, 'conflict', [/海棠纸品社/, /核对|冲突/], /899|299|289|10\.00/);
    await step(page, '字段核对');
    await page.getByTestId('payment-defer').click();
    await verify(page, 'deferred', [/海棠纸品社/, /核对|冲突/], /899|299|289|10\.00/, true);
    await selectPayment(page, 2);
    await verify(page, 'selected', [/海棠纸品社/, /289/, /材料\s*2/], /899|299|10\.00/, true);
    for (const change of ['candidate', 'reason']) {
      await step(page, '字段核对');
      if (change === 'candidate') {
        await page.locator('[data-testid^="payment-choice-1-"]').check();
      } else {
        await page.getByTestId('payment-reason').fill('PRIVATE_DRAFT 仅修改理由，尚未再次确认。');
      }
      await blocked(page, /899|299|289|PRIVATE_/);
      await step(page, '字段核对');
      await page.getByTestId('payment-restore').click();
      await step(page, '整理结果');
      assert.ok(await page.getByTestId('fact-sheet-download').isEnabled(), `Restore after ${change}`);
      assert.ok(await page.getByTestId('fact-sheet-print').isEnabled());
      const restored = await page.getByTestId('fact-sheet-preview').innerText();
      assert.match(restored, /289/);
      assert.doesNotMatch(restored, /899|299|PRIVATE_/);
    }
    await add(page, 3, otherOrder);
    assert.ok(await page.getByTestId('material-assign-3').isDisabled());
    await verify(page, 'unrelated', [/289/, /材料\s*2/], /899|299|10\.00/);
    await step(page, '凭证');
    await page.getByTestId('material-unassign-2').click();
    await verify(page, 'withdrawn', [/海棠纸品社/, /核对|实付/], /899|299|289|10\.00/);
  });

  await run('narrow-screen-and-memory', async (page) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await attach(page, '899');
    await edit(page, 'merchantName', '海棠纸品社');
    const item = `合成商品${'ABCD'.repeat(25)}`;
    await edit(page, 'itemName', item, 'memory');
    const text = await verify(page, 'mobile', [/海棠纸品社/, /记忆|回忆/, new RegExp(item)], /899/, true);
    assert.ok(text.indexOf(item) > text.search(/记忆|回忆/), 'The memory section should precede its value.');
    const overflow = await page.getByTestId('fact-sheet').evaluate((card) =>
      [card, ...card.querySelectorAll('button, [data-testid="fact-sheet-preview"]')].some((node) => {
        const bounds = node.getBoundingClientRect();
        return node.scrollWidth > node.clientWidth + 1 || bounds.left < -1 || bounds.right > innerWidth + 1;
      }));
    assert.equal(overflow, false, 'The mobile fact sheet or its controls overflow.');
  });

  await run('switch-order-and-edit-material', async (page) => {
    await attach(page, '');
    await add(page, 1, order);
    await page.getByTestId('material-target-1').click();
    await edit(page, 'merchantName', '海棠纸品社');
    await selectPayment(page, 1);
    await verify(page, 'order-one', [/海棠纸品社/, /299/, /材料\s*1/], /389\.30/);
    await add(page, 2, { raw: otherOrder.raw.replace('299.00', '389.30') });
    const switchOrder = page.getByTestId('material-target-2');
    assert.ok(await switchOrder.isEnabled());
    await step(page, '字段核对');
    await reveal(page, page.getByTestId('field-edit-itemName'));
    await page.getByTestId('field-edit-itemName').click();
    const itemDraft = page.getByTestId('field-input-itemName');
    assert.equal(await itemDraft.inputValue(), '');
    await itemDraft.fill('旧商品草稿');
    await step(page, '凭证');
    assert.ok(await switchOrder.isDisabled(), 'Do not change the order beneath an unsaved product.');
    await step(page, '字段核对');
    assert.equal(await itemDraft.inputValue(), '旧商品草稿');
    await page.getByRole('button', { name: '取消修改', exact: true }).click();
    await step(page, '凭证');
    assert.ok(await switchOrder.isEnabled());
    await switchOrder.click();
    await selectPayment(page, 2);
    await verify(page, 'order-two', [/389\.30/, /材料\s*2/], /海棠纸品社|旧商品草稿|299/);

    // Make an ordinary field eligible so the batch action actually runs.
    await edit(page, 'itemName', '手账套装', 'material', false);
    await reveal(page, page.getByTestId('fields-confirm-all'));
    await page.getByTestId('fields-confirm-all').click();
    await reveal(page, page.getByTestId('field-confirm-merchantName'));
    assert.ok(await page.getByTestId('field-confirm-merchantName').isEnabled());
    await verify(page, 'order-two-batch', [/389\.30/, /手账套装/], /海棠纸品社|299/);
    await step(page, '字段核对');
    await reveal(page, page.getByTestId('field-confirm-merchantName'));
    await page.getByTestId('field-confirm-merchantName').click();
    await verify(page, 'order-two-individual', [/海棠纸品社/, /389\.30/], /299/);

    await step(page, '凭证');
    await reveal(page, page.getByTestId('material-replace-2'));
    await page.getByTestId('material-replace-2').click();
    const draft = otherOrder.raw.replace('299.00', '385.60');
    await page.getByTestId('replace-material-text').fill(draft);
    await blocked(page, /389\.30|385\.60|299|PRIVATE_/);
    await step(page, '凭证');
    assert.equal(await page.getByTestId('replace-material-text').inputValue(), draft);
    await page.getByTestId('cancel-material-edit').click();
    await verify(page, 'order-two-cancelled', [/海棠纸品社/, /389\.30/], /385\.60|299/);
  });
  assert.ok(report.cases.every((entry) => entry.passed), 'Some browser cases failed.');
  assert.deepEqual(report.blocked, [], 'The workflow attempted to contact a service.');
  assert.deepEqual(report.errors, []);
  console.log(`PASS ${report.exports.length} actual downloads and print views, no API or external requests.`);
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(join(artifacts, 'browser-round4.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
