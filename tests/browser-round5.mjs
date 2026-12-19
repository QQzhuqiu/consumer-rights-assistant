#!/usr/bin/env node
// Synthetic browser acceptance. No model calls. Artifacts stay out of source control.
import assert from 'node:assert/strict';
import { reveal } from './browser-visibility.mjs';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
const output = resolve(process.env.PZ_BROWSER_ARTIFACT_DIR ?? 'tests/artifacts/round5');
mkdirSync(output, { recursive: true });
const base = process.env.PZ_BROWSER_BASE_URL ?? 'http://127.0.0.1:3105';
process.env.PZ_NODE_TEST_HOOKS = '1';
await import('../scripts/run-tests.mjs');
const server = await import('../src/lib/ai-summary-prompt.ts');
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
const { chromium } = await import(pathToFileURL(process.env.PZ_PLAYWRIGHT_MODULE ??
  join(homedir(), 'AppData/Roaming/npm/node_modules/tianshu-tui/node_modules/playwright-core/index.mjs')).href);
const cache = join(homedir(), 'AppData/Local/ms-playwright');
const executablePath = process.env.PZ_CHROMIUM_EXECUTABLE ?? readdirSync(cache).filter(n => /^chromium-\d+$/.test(n)).sort().reverse()
  .map(n => join(cache, n, 'chrome-win64/chrome.exe')).find(existsSync);
const browser = await chromium.launch({ headless: true, executablePath });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
const report = { startedAt: new Date().toISOString(), base, browser: browser.version(),
  method: 'Chromium automation; clicks/fills counted explicitly, not human timing; real TXT downloads and print PDFs.',
  cases: [], downloads: [], requests: [], blocked: [], errors: [], summaryRequests: [] };
await context.route('**/*', route => {
  const u = new URL(route.request().url());
  if (['http:', 'https:'].includes(u.protocol)) {
    report.requests.push({ method: route.request().method(), origin: u.origin, path: u.pathname });
    if (u.origin !== base || /^\/api(?:\/|$)/.test(u.pathname)) { report.blocked.push(u.origin + u.pathname); return route.abort(); }
  }
  return route.continue();
});
const save = () => writeFileSync(join(output, 'browser-round5.json'), JSON.stringify(report, null, 2) + '\n');
let page, current;
async function click(locator, label) { await locator.click(); current.actions.push({ kind: 'click', label }); }
async function fill(locator, text, label) { await locator.fill(text); current.actions.push({ kind: 'fill', label, text }); }
const step = name => click(page.getByRole('navigation', { name: '流程步骤', exact: true }).getByRole('button', { name: new RegExp(name) }), name);
async function start(name, viewport) {
  current = { name, actions: [], checkpoints: [] }; report.cases.push(current);
  page = await context.newPage(); page.setDefaultTimeout(10000);
  if (viewport) await page.setViewportSize(viewport);
  page.on('pageerror', e => report.errors.push(e.message));
  await page.goto(base, { waitUntil: 'networkidle' });
  await click(page.locator('[data-testid="new-transaction"]:visible'), '开始整理');
}
async function checkpoint(label) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
  current.checkpoints.push({ label, actions: current.actions.length, clicks: current.actions.filter(a => a.kind === 'click').length,
    fills: current.actions.filter(a => a.kind === 'fill').length, visible: await page.locator('[data-step-panel]:not([hidden])').innerText() });
  await page.screenshot({ path: join(output, `${current.name}-${label}.png`), fullPage: true }); save();
}
async function add(text, title = '') {
  await step('凭证'); await click(page.getByTestId('input-kind-text'), '粘贴文字');
  if (title) await fill(page.getByTestId('text-material-title'), title, '标题');
  await fill(page.getByTestId('text-material-text'), text, '凭证原文');
  await click(page.getByTestId('add-text-material'), '添加原文');
}
async function file(name = 'synthetic-local-merchant.png') {
  await click(page.getByTestId('input-kind-file'), '选择截图');
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1000; c.height = 380;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#102c42'; ctx.font = '30px sans-serif';
    ['合成订单 · 仅用于测试', '商家：林间茶具旗舰店', '商品：白瓷盖碗', '交易日期：2026-12-10', '整单实付：129.00 元'].forEach((s, i) => ctx.fillText(s, 25, 55 + i * 65));
    return c.toDataURL().split(',')[1];
  });
  const buffer = Buffer.from(data, 'base64'); writeFileSync(join(output, name), buffer);
  await page.getByTestId('evidence-file-input').setInputFiles({ name, mimeType: 'image/png', buffer });
  current.actions.push({ kind: 'file', label: '选择合成截图' });
  await page.getByAltText(`本地预览：${name}`, { exact: true }).waitFor();
}
const normalize = s => s.replace(/[^\p{L}\p{N}]+/gu, '');
async function download(name, required, forbidden, pdf = false) {
  await step('整理结果');
  const preview = page.getByTestId('fact-sheet-preview'); await preview.waitFor();
  const visible = await preview.innerText();
  const [d] = await Promise.all([page.waitForEvent('download'), click(page.getByTestId('fact-sheet-download'), '下载TXT')]);
  const path = join(output, `${name}.txt`); await d.saveAs(path);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  for (const expression of required) assert.match(text, expression);
  assert.doesNotMatch(text, forbidden); assert.equal(normalize(text), normalize(visible));
  await page.emulateMedia({ media: 'print' }); const print = await page.locator('body').innerText();
  assert.equal(normalize(print), normalize(text));
  if (pdf) await page.pdf({ path: join(output, `${name}.pdf`), preferCSSPageSize: true });
  await page.emulateMedia({ media: 'screen' });
  report.downloads.push({ name, path, text, print, actions: current.actions.length }); save();
}
async function blocked(label, aiHold = false) {
  await step('整理结果'); assert.ok(await page.getByTestId('fact-sheet-download').isDisabled());
  if (aiHold) {
    const summary = page.getByText('可选：核对记录、经过与 AI 整理', { exact: true });
    if (await summary.locator('..').getAttribute('open') === null) await summary.click();
    assert.ok(await page.getByTestId('summary-open-remote').isDisabled());
    assert.ok(await page.getByTestId('summary-open-local').isDisabled());
    await page.getByTestId('summary-blocked').waitFor();
  }
  await page.emulateMedia({ media: 'print' }); assert.equal(normalize(await page.locator('body').innerText()), '');
  await page.emulateMedia({ media: 'screen' }); await checkpoint(label);
}
async function run(name, action, viewport) {
  try { await start(name, viewport); await action(); current.passed = true; console.log(`PASS ${name}`); }
  catch (e) { current.passed = false; current.error = e.stack; console.error(`FAIL ${name}: ${e.message}`); await page?.screenshot({ path: join(output, `${name}-failed.png`), fullPage: true }); }
  finally { save(); await page?.close(); }
}
const order = '青源平台｜林间茶具旗舰店｜白瓷盖碗\n订单号 ORDER-1290｜支付流水 PAY-1290\n支付完成 2026-12-10 12:20:00｜人民币\n整单实付总额129.00元';
await run('A-story', async () => {
  await click(page.getByTestId('input-kind-story'), '说情况');
  await fill(page.getByTestId('buyer-narrative'), '客服说耳机退299，我还没收到。', '自述');
  await click(page.getByTestId('narrative-feedback'), '本地反馈'); await checkpoint('feedback');
  assert.match(await page.getByTestId('buyer-advice').innerText(), /退款详情页/);
  await blocked('no-confirmed-fact');
  await step('凭证');
  await fill(page.getByTestId('buyer-narrative'), '快递还没收到', '物流自述'); await click(page.getByTestId('narrative-feedback'), '反馈');
  assert.match(await page.getByTestId('buyer-advice').innerText(), /物流详情/);
});
await run('B-file', async () => {
  await file(); await fill(page.getByTestId('file-fact-value'), '林间茶具旗舰店', '对照店名');
  await click(page.getByTestId('file-fact-confirm'), '本人对照确认'); await checkpoint('confirmed');
  await download('B-image-only', [/林间茶具旗舰店/, /对照截图手填/], /129|ORDER|PAY|synthetic|合成订单/, true);
  await step('凭证'); await click(page.getByTestId('evidence-remove'), '移除截图'); await blocked('removed');
});
await run('B-text', async () => {
  await add(order); await click(page.getByTestId('evidence-to-fields'), '前进核对');
  assert.match(await page.getByTestId('text-fact-quote-1-0').innerText(), /林间茶具旗舰店/);
  for (const key of ['merchantName', 'itemName', 'transactionDate']) await click(page.getByTestId(`text-fact-confirm-1-${key}`), `确认${key}`);
  await checkpoint('three-facts');
  await download('B-text-only', [/林间茶具旗舰店/, /白瓷盖碗/, /2026-12-10/, /由文本提取后本人确认/], /129|ORDER-1290|PAY-1290/, true);
  await step('字段核对'); await fill(page.getByTestId('text-fact-value-1-merchantName'), '', '清空未保存草稿'); await blocked('empty-draft', true);
  await step('字段核对'); await click(page.getByTestId('text-fact-cancel-1-merchantName'), '取消恢复');
  await download('B-text-restored', [/林间茶具旗舰店/], /129/);
  await step('字段核对'); await fill(page.getByTestId('text-fact-value-1-merchantName'), '无关商店', '错误依据');
  assert.ok(await page.getByTestId('text-fact-confirm-1-merchantName').isDisabled());
  await click(page.getByTestId('text-fact-cancel-1-merchantName'), '恢复原句');
  await step('凭证'); await click(page.getByTestId('material-target-1'), '明确订单');
  await step('字段核对'); await page.locator('[data-testid^="payment-choice-1-"]').check(); current.actions.push({ kind: 'click', label: '选129' });
  assert.equal(await page.getByTestId('payment-reason').inputValue(), '');
  await click(page.getByTestId('payment-confirm'), '不写理由明确确认');
  await download('B-single-paid-no-reason', [/129.00 CNY/], /ORDER-1290|PAY-1290/);
});
await run('C-orders-refunds', async () => {
  await add(order); await click(page.getByTestId('material-target-1'), '建立订单'); await step('字段核对');
  await click(page.getByTestId('text-fact-confirm-1-merchantName'), '商家确认');
  await add(order.replace('129.00', '119.00')); await click(page.getByTestId('material-assign-2'), '归入冲突回执'); await step('字段核对');
  await page.getByTestId('payment-conflict').waitFor(); assert.ok(await page.getByTestId('payment-confirm').isDisabled());
  await click(page.getByTestId('payment-defer'), '搁置冲突');
  await download('C-conflict-deferred', [/林间茶具旗舰店/, /实付金额待核对/], /129|119|10.00/);
  await add('青源平台｜订单号 ORDER-1290\n客服承诺退299元\n退款申请299元｜处理中\n退款到账199元\n退款到账99元｜失败\n退款未到账\n预计退款到账99元\n退款到账199元');
  await step('字段核对'); assert.match(await page.getByTestId('refund-review').innerText(), /待归属/);
  await step('凭证'); await click(page.getByTestId('material-assign-3'), '归入退款材料');
  await step('字段核对'); const refunds = await page.getByTestId('refund-review').innerText();
  for (const re of [/承诺/, /申请/, /到账文字记录/, /可能重复/, /失败/, /否定/]) assert.match(refunds, re);
  await checkpoint('refunds');
  await download('C-refunds-excluded', [/林间茶具旗舰店/], /299|199|99|退款|119|129/);
  await add(order.replace('ORDER-1290', 'ORDER-1291'));
  await click(page.getByTestId('material-target-4'), '同额新订单'); await blocked('new-order-no-confirm');
  await step('字段核对'); await click(page.getByTestId('text-fact-confirm-4-merchantName'), '新订单逐项确认');
  await download('C-new-order', [/文本材料 4/, /林间茶具旗舰店/], /文本材料 1|129/);
});
await run('C-missing-mobile', async () => {
  await add('商家：林间茶具店\n商品：盖碗'); await add('商家：江岸花店\n商品：鲜花');
  await step('字段核对'); await click(page.getByTestId('text-standalone-1'), '核对页直接单独选择材料1');
  await click(page.getByTestId('text-fact-confirm-1-merchantName'), '确认所选材料商家');
  assert.ok(await page.getByTestId('text-fact-confirm-2-merchantName').isDisabled()); await checkpoint('standalone');
  await download('C-no-order-partial', [/林间茶具店/, /文本材料 1/], /江岸花店|鲜花/, true);
  await step('凭证'); await click(page.getByTestId('material-standalone-2'), '切换独立材料');
  await blocked('standalone-switched');
  await step('字段核对'); await click(page.getByTestId('text-fact-confirm-2-merchantName'), '确认材料2');
  await download('C-no-order-other', [/江岸花店/, /文本材料 2/], /林间茶具店/);
}, { width: 390, height: 844 });
await run('static-review-source-and-holds', async () => {
  await add('商家：青禾书店 订单号：QH123456 实付：289元');
  await step('字段核对'); await click(page.getByTestId('text-fact-confirm-1-merchantName'), '只确认单行店名');
  await download('static-adjacent-merchant', [/青禾书店/], /289|QH123456|订单号|实付：/, true);
  await click(page.getByText('可选：核对记录、经过与 AI 整理', { exact: true }), '展开可选整理');
  await click(page.getByTestId('summary-open-remote'), '只预览AI输入');
  const preview = await page.getByTestId('summary-input-preview').innerText();
  assert.match(preview, /青禾书店/); assert.doesNotMatch(preview, /289|QH123456/);
  current.aiPreview = preview;
  await click(page.getByTestId('summary-cancel'), '取消发送');
  await context.route(`${base}/api/summarize`, async route => {
    const body = route.request().postDataJSON();
    const validation = server.validateAISummaryInput(body);
    report.summaryRequests.push({ body, validation, userPrompt: validation.ok ? server.buildUserPrompt(validation.input) : null });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, result: {
      source: 'ai', summary: 'SYNTHETIC_REVIEW_ONLY', knownInfo: ['青禾书店'], unknownInfo: [], suggestions: [],
    } }) });
  });
  await click(page.getByTestId('summary-open-remote'), '预览后显式发送到本机截获');
  await click(page.getByTestId('summary-confirm'), '明确授权测试发送');
  await page.getByTestId('summary-result').waitFor();
  const request = report.summaryRequests.at(-1);
  assert.equal(request.validation.ok, true);
  assert.doesNotMatch(JSON.stringify(request.body) + request.userPrompt, /289|QH123456|materialId|quote|range|订单号/);
  assert.equal(request.body.confirmedFields[0].sourceKind, 'rule-text');
  await step('字段核对');
  await reveal(page, page.getByTestId('field-edit-merchantName'));
  await click(page.getByTestId('field-edit-merchantName'), '打开普通字段编辑');
  await blocked('ordinary-field-editing', true);
  await step('字段核对'); await click(page.getByRole('button', { name: '取消修改', exact: true }), '取消普通编辑');
  await add('商品：保温杯，蓝色，500ml，2件，订单号：QH123456，实付：289元');
  await click(page.getByTestId('material-standalone-2'), '独立商品材料'); await step('字段核对');
  await click(page.getByTestId('text-fact-confirm-2-itemName'), '保留真实规格');
  await download('static-item-specifications', [/保温杯，蓝色，500ml，2件/], /289|QH123456/);
});
await run('static-review-locate-and-payment', async () => {
  await add(order); await click(page.getByTestId('material-target-1'), '指定订单'); await step('字段核对');
  await page.locator('[data-testid^="payment-choice-1-"]').check();
  await click(page.getByTestId('payment-confirm'), '确认实付');
  await step('凭证'); await click(page.getByTestId('input-kind-story'), '留在口述入口'); await step('字段核对');
  await page.locator('[data-testid^="payment-source-1-"]').click();
  assert.equal(await page.getByTestId('input-kind-text').getAttribute('aria-pressed'), 'true');
  await page.getByTestId('located-candidate').waitFor();
  await step('凭证'); await file(); await step('字段核对'); await page.locator('[data-testid^="payment-source-1-"]').click();
  await page.getByTestId('located-candidate').waitFor();
  await step('字段核对'); await fill(page.getByTestId('payment-reason'), '改了但尚未确认', '未确认理由');
  await blocked('payment-reason-hold', true);
  await step('字段核对'); await click(page.getByTestId('payment-restore'), '恢复理由');
  await download('static-payment-restored', [/129.00 CNY/], /改了但尚未确认/);
});
await run('refund-language-regression', async () => {
  await add(order); await click(page.getByTestId('material-target-1'), '建立订单');
  await add('青源平台｜订单号 ORDER-1290\n客服：可以帮您申请退款310元\n退款未入账199元\n退款没入账198元\n退款待入账197元\n已退款196元\n退款入账195元\n状态：失败');
  await click(page.getByTestId('material-assign-2'), '归入退款'); await step('字段核对');
  const text = await page.getByTestId('refund-review').innerText();
  for (const re of [/客服承诺 \/ 拟办理，尚非已提交/, /否定记录 \/ 未到账/, /待到账 \/ 待入账，尚在处理/,
    /退款操作文字，尚不能说明账户到账/, /退款失败 \/ 撤销记录/]) assert.match(text, re);
  assert.equal(await page.getByRole('heading', { name: '比较前还需核对', exact: true }).count(), 0);
  await page.getByRole('heading', { name: '其他材料的补充提示（不阻塞当前可比实付确认）', exact: true }).waitFor();
  await page.getByTestId('refund-review').getByRole('button', { name: '回查这份原文', exact: true }).first().click();
  assert.match(await page.getByTestId('refund-review').locator('pre').innerText(), /可以帮您申请/);
  await checkpoint('negative-and-pending');
  await add('日期2026-12-01\n商户：林间茶具\n入账199元\n摘要：退款');
  await step('字段核对');
  const bank = await page.getByTestId('refund-review').innerText();
  assert.match(bank, /入账199元\n摘要：退款/); assert.match(bank, /待归属，不支持当前订单/);
  await checkpoint('unassigned-bank-lines');
});
report.finishedAt = new Date().toISOString();
report.passed = report.cases.every(c => c.passed) && !report.blocked.length && !report.errors.length;
save(); await browser.close(); process.exitCode = report.passed ? 0 : 1;
console.log(JSON.stringify({ passed: report.passed, cases: report.cases.length, downloads: report.downloads.length, output }));
