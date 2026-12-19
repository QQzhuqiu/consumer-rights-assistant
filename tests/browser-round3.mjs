#!/usr/bin/env node
// Third-round evidence is isolated from all second-round artifacts.
import assert from 'node:assert/strict';
import { reveal, openResultDetails } from './browser-visibility.mjs';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { group5, independent, refund, independentRefund } from './round3-payment-fixtures.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const artifacts = resolve(process.env.PZ_BROWSER_ARTIFACT_DIR ??
  join(projectRoot, 'tests', 'artifacts', 'round3'));
assert.ok(['round3', 'round4', 'round5'].some((round) => {
  const root = join(projectRoot, 'tests', 'artifacts', round);
  return artifacts === root || artifacts.startsWith(root + sep);
}), 'Regression evidence must stay under tests/artifacts/round3, round4 or round5.');
const before = process.argv.includes('--phase1-before');
const identityOnly = process.argv.includes('--multi-identity');
const manualOnly = process.argv.includes('--multi-manual') || identityOnly;
const multi = process.argv.includes('--multi') || manualOnly;
const phase = before ? 'phase1-before' : identityOnly ? 'multi-identity'
  : manualOnly ? 'multi-manual' : multi ? 'multi' : 'phase1-after';
const baseURL = process.env.PZ_BROWSER_BASE_URL ?? 'http://127.0.0.1:3103';
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
assert.ok(localHosts.has(new URL(baseURL).hostname));
await mkdir(artifacts, { recursive: true });
process.env.PZ_NODE_TEST_HOOKS = '1';
await import('../scripts/run-tests.mjs');
const server = await import('../src/lib/ai-summary-prompt.ts');

async function playwrightModule() {
  const require = createRequire(import.meta.url);
  for (const name of ['playwright', 'playwright-core']) {
    try { return import(pathToFileURL(require.resolve(name)).href); } catch {}
  }
  const configured = process.env.PZ_PLAYWRIGHT_MODULE ?? join(
    homedir(), 'AppData', 'Roaming', 'npm', 'node_modules',
    'tianshu-tui', 'node_modules', 'playwright-core', 'index.mjs',
  );
  return import(pathToFileURL(configured.endsWith('.mjs') || configured.endsWith('.js')
    ? configured : join(configured, 'index.mjs')).href);
}
function chromiumPath() {
  if (process.env.PZ_CHROMIUM_EXECUTABLE) return process.env.PZ_CHROMIUM_EXECUTABLE;
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright');
  for (const name of readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse()) {
    const executable = join(cache, name, 'chrome-win64', 'chrome.exe');
    if (existsSync(executable)) return executable;
  }
}
const { chromium } = await playwrightModule();
const browser = await chromium.launch({ headless: true, executablePath: chromiumPath() });
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce',
});
const report = {
  phase, startedAt: new Date().toISOString(), browser: browser.version(), baseURL,
  observations: [], requests: [], blocked: [], runtimeErrors: [], screenshots: [],
  method: 'Real Chromium; synthetic PNG; setInputFiles simulates file chooser; all summary requests intercepted.',
};
const delayedResponses = [];
await context.route('**/*', async (route) => {
  const url = new URL(route.request().url());
  if (!['http:', 'https:'].includes(url.protocol)) return route.continue();
  if (!localHosts.has(url.hostname)) {
    report.blocked.push(url.origin + url.pathname);
    return route.abort('blockedbyclient');
  }
  if (url.pathname === '/api/summarize') {
    const body = route.request().postDataJSON();
    const validation = server.validateAISummaryInput(body);
    report.requests.push({
      body, validation,
      userPrompt: validation.ok ? server.buildUserPrompt(validation.input) : null,
      systemPrompt: server.SYSTEM_PROMPT,
    });
    const delay = delayedResponses.shift();
    delay?.seen();
    if (delay) await delay.wait;
    try {
      return await route.fulfill({
        status: delay?.fail ? 503 : 200, contentType: 'application/json',
        body: JSON.stringify(delay?.fail ? { success: false } : { success: true, result: {
          source: 'ai', summary: delay?.marker ?? 'SYNTHETIC_CURRENT_SUMMARY',
          knownInfo: [delay?.marker ?? 'SYNTHETIC_CURRENT_SUMMARY'], unknownInfo: [], suggestions: [],
        } }),
      });
    } catch (error) {
      if (!/closed|disposed|intercepted|cancelled|canceled/i.test(error.message)) throw error;
    } finally {
      delay?.done();
    }
  }
  return route.continue();
});
context.on('page', (page) => {
  page.on('pageerror', (error) => report.runtimeErrors.push(error.message));
});
let activePage;
async function start() {
  const page = await context.newPage();
  activePage = page;
  page.setDefaultTimeout(10000);
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="new-transaction"]:visible').waitFor();
  return page;
}
async function step(page, name) {
  await page.getByRole('navigation', { name: '流程步骤', exact: true })
    .getByRole('button', { name: new RegExp(name) }).click();
  if (name === '凭证') await page.getByTestId(multi ? 'input-kind-text' : 'input-kind-file').click();
  if (name === '整理结果') await openResultDetails(page);
  if (name === '字段核对') await reveal(page, page.getByTestId('field-edit-merchantName'));
}
async function edit(page, key, value, basis) {
  await reveal(page, page.getByTestId(`field-edit-${key}`));
  await page.getByTestId(`field-edit-${key}`).click();
  await page.getByTestId(`field-input-${key}`).fill(value);
  if (basis) await page.getByTestId(`field-basis-choice-${key}`).selectOption(basis);
  await page.getByTestId(`field-save-${key}`).click();
}
async function screenshot(page, name) {
  const filename = `${phase}-${name}.png`;
  await page.screenshot({ path: join(artifacts, filename), fullPage: !multi });
  report.screenshots.push(filename);
}
async function paymentScreenshot(page, name) {
  const filename = `${phase}-${name}.png`;
  await page.getByTestId('payment-result').screenshot({ path: join(artifacts, filename) });
  report.screenshots.push(filename);
}
async function settle(page) {
  await page.evaluate(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
async function localSummary(page) {
  await reveal(page, page.getByTestId('summary-open-local'));
  await page.getByTestId('summary-open-local').click();
  await page.getByRole('button', { name: '确认本地整理', exact: true }).click();
  await page.getByTestId('summary-result').waitFor();
}
async function waitForPreview(page, name) {
  await page.locator(`[data-step-panel="evidence"] img[alt="本地预览：${name}"]`).waitFor();
  await page.waitForFunction((name) => {
    const image = [...document.images].find((image) => image.alt === `本地预览：${name}`);
    return image?.naturalWidth > 0;
  }, name);
}

function responseGate(marker, fail) {
  let release;
  let seen;
  let done;
  const waiting = new Promise((resolve) => { release = resolve; });
  const observed = new Promise((resolve) => { seen = resolve; });
  const completed = new Promise((resolve) => { done = resolve; });
  delayedResponses.push({ marker, fail, wait: waiting, seen, done });
  return { release, observed, completed };
}

async function sendSummary(page) {
  await reveal(page, page.getByTestId('summary-open-remote'));
  await page.getByTestId('summary-open-remote').click();
  const preview = await page.getByTestId('summary-input-preview').innerText();
  await page.getByRole('button', { name: '确认发送', exact: true }).click();
  await page.getByTestId('summary-result').waitFor();
  const captured = report.requests.at(-1);
  assert.equal(captured.validation.ok, true, 'Browser input must survive actual server validation.');
  return { preview, captured };
}

async function addTextMaterial(page, material, number) {
  await step(page, '凭证');
  await page.getByTestId('text-material-title').fill(material.title);
  await page.getByTestId('text-material-text').fill(material.raw);
  await page.getByTestId('add-text-material').click();
  await page.getByTestId(`material-${number}`).waitFor();
}

function materialCandidates(page, number, text) {
  return page.getByTestId(`material-${number}`)
    .locator('[data-testid^="candidate-"]')
    .filter({ hasText: text });
}

async function chooseCandidate(page, number, amount, reason) {
  await step(page, '字段核对');
  const candidates = materialCandidates(page, number,
    new RegExp(`整单实付.*${amount.replace('.', '\\.')}`));
  assert.equal(await candidates.count(), 1, `Unique whole-order payment candidate ${number}/${amount}`);
  const candidateId = (await candidates.getAttribute('data-testid')).slice('candidate-'.length);
  await page.getByTestId(`payment-choice-${candidateId}`).check();
  await page.getByTestId('payment-reason').fill(reason);
  await page.getByTestId('payment-confirm').click();
  await page.getByTestId('payment-current-decision').waitFor();
}

async function assertAmount(page, value, sourceKind = 'rule-text') {
  await step(page, '整理结果');
  const facts = await page.getByTestId('confirmed-facts').innerText();
  if (value === null) assert.doesNotMatch(facts, /299|289|687\.25|677\.25/);
  else {
    assert.match(facts, new RegExp(value.replace('.', '\\.')));
    const { captured, preview } = await sendSummary(page);
    const amount = captured.body.confirmedFields.filter((field) => field.key === 'amount');
    assert.equal(amount.length, 1);
    assert.equal(Number(amount[0].value), Number(value));
    assert.equal(amount[0].sourceKind, sourceKind);
    assert.doesNotMatch(JSON.stringify(captured.body), /QC0521|P0521|SL7782|TX8891|materialId|materialName|rawText|选择理由|核对了订单详情/);
    const sourceLabel = sourceKind === 'rule-text' ? /规则提取文本/ : /对照材料手填/;
    assert.match(preview, sourceLabel);
    assert.match(captured.userPrompt, sourceLabel);
  }
}

async function replaceText(page, number, material) {
  await step(page, '凭证');
  await reveal(page, page.getByTestId(`material-replace-${number}`));
  await page.getByTestId(`material-replace-${number}`).click();
  await page.getByTestId('replace-material-title').fill(material.title);
  await page.getByTestId('replace-material-text').fill(material.raw);
  await reveal(page, page.getByTestId('save-material-replacement'));
  await page.getByTestId('save-material-replacement').click();
}

async function runMulti() {
  let page;
  if (!manualOnly) {
  page = await start();
  await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
  await addTextMaterial(page, group5[0], 1);
  await page.getByTestId('material-target-1').click();
  await chooseCandidate(page, 1, '299', '已对照订单详情核对实付。');
  await reveal(page, page.getByTestId('field-edit-amount'));
  assert.equal(await page.getByTestId('field-edit-amount').count(), 0,
    'Managed payment must not expose a second independent amount editor.');
  await assertAmount(page, '299');
  await addTextMaterial(page, group5[1], 2);
  assert.equal(await page.getByTestId('material-assign-2').isVisible(), true);
  const matchingReason = await page.getByTestId('material-2').innerText();
  assert.match(matchingReason, /平台|青屿/);
  assert.match(matchingReason, /完整订单|订单号/);
  await page.getByTestId('material-assign-2').click();
  await step(page, '字段核对');
  assert.match(await page.getByTestId('payment-current-decision').innerText(), /299/);
  const splitState = await page.locator('[data-testid^="payment-"]').allTextContents();
  assert.equal(await page.getByTestId('payment-conflict').count(), 0);
  assert.match(splitState.join('\n'), /299/);
  await screenshot(page, 'split-no-conflict');
  await assertAmount(page, '299');

  await addTextMaterial(page, group5[2], 3);
  await step(page, '整理结果');
  assert.match(await page.getByTestId('confirmed-facts').innerText(), /299/);
  assert.equal(await page.getByTestId('summary-result').count(), 1);
  await step(page, '凭证');
  const assignWarning = await page.getByTestId('material-3').innerText();
  assert.match(assignWarning, /289/);
  await page.getByTestId('material-assign-3').click();
  await step(page, '字段核对');
  const paymentPanel = page.locator('section[aria-labelledby="payment-review-heading"]');
  assert.match(await paymentPanel.innerText(), /299/);
  assert.match(await paymentPanel.innerText(), /289/);
  assert.match(await page.getByTestId('payment-conflict').innerText(), /10/);
  assert.equal(await page.getByTestId('payment-current-decision').count(), 0);
  await reveal(page, page.getByTestId('fields-confirm-all'));
  if (await page.getByTestId('fields-confirm-all').isEnabled()) {
    await reveal(page, page.getByTestId('fields-confirm-all'));
    await page.getByTestId('fields-confirm-all').click();
  }
  await assertAmount(page, null);
  assert.equal(await page.getByTestId('summary-result').count(), 0);

  await step(page, '凭证');
  for (const [number, amount] of [[1, '299.00'], [3, '289.00']]) {
    const candidate = materialCandidates(page, number, new RegExp(`整单实付.*${amount.replace('.', '\\.')}`));
    assert.equal(await candidate.count(), 1);
    await candidate.click();
    const mark = page.getByTestId('located-candidate');
    assert.equal(await mark.innerText(), amount);
    const start = Number(await mark.getAttribute('data-start'));
    const end = Number(await mark.getAttribute('data-end'));
    const raw = group5[number - 1].raw;
    assert.equal(raw.slice(start, end), amount);
  }
  await step(page, '字段核对');
  const sourceLink = page.locator('[data-testid^="payment-source-1-"]').first();
  await sourceLink.click();
  await page.getByTestId('located-candidate').waitFor();
  assert.equal(await page.getByTestId('located-candidate').innerText(), '299.00');
  await settle(page);
  assert.equal(await page.getByTestId('located-candidate').evaluate((element) =>
    document.activeElement === element), true);
  await screenshot(page, 'conflict-original-location');
  await step(page, '字段核对');
  await page.getByTestId('payment-defer').click();
  await assertAmount(page, null);
  await paymentScreenshot(page, 'deferred-payment-record');
  const deferred = await sendSummary(page);
  assert.equal(deferred.captured.body.confirmedFields.some((field) => field.key === 'amount'), false);
  await chooseCandidate(page, 1, '299', '我核对了订单详情和两个支付渠道，199 加 100 与订单一致');
  await assertAmount(page, '299');
  await screenshot(page, 'selected-299');
  await paymentScreenshot(page, 'selected-299-payment-record');
  await addTextMaterial(page, group5[3], 4);
  assert.equal(await page.getByTestId('material-assign-4').isDisabled(), true);
  await step(page, '整理结果');
  assert.match(await page.getByTestId('confirmed-facts').innerText(), /299/);
  assert.equal(await page.getByTestId('summary-result').count(), 1);
  await step(page, '凭证');
  await page.getByTestId('material-unassign-1').click();
  await assertAmount(page, null);
  assert.equal(await page.getByTestId('summary-result').count(), 0);
  await screenshot(page, 'withdrawn-no-auto-289');
  report.observations.push({ name: 'Group 5 end to end, split payment, conflict, original positioning, defer, select and withdraw', matchingReason, assignWarning });
  await page.close();

  page = await start();
  await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
  await addTextMaterial(page, group5[0], 1);
  await page.getByTestId('material-target-1').click();
  await chooseCandidate(page, 1, '299', '先核对订单实付。');
  await assertAmount(page, '299');
  await addTextMaterial(page, refund, 2);
  await page.getByTestId('material-assign-2').click();
  await step(page, '字段核对');
  assert.equal(await page.locator('[data-testid^="payment-choice-"]').count(), 1);
  assert.match(await page.getByTestId('payment-current-decision').innerText(), /299/);
  const refundView = await page.locator('[data-step-panel="fields"]').innerText();
  assert.match(refundView, /退款申请/);
  assert.equal(await page.getByTestId('payment-conflict').count(), 0);
  assert.match(refundView, /退款申请不等于已经到账/);
  await screenshot(page, 'refund-is-request-only');
  await assertAmount(page, '299');
  report.observations.push({ name: 'Refund request does not become a paid total or money received', refundView });
  await page.close();

  page = await start();
  await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
  await addTextMaterial(page, independent[0], 1);
  await page.getByTestId('material-target-1').click();
  await step(page, '字段核对');
  await page.getByTestId('payment-reason').fill('核对理由草稿，切步骤仍保留。');
  await step(page, '整理结果');
  await step(page, '字段核对');
  assert.equal(await page.getByTestId('payment-reason').inputValue(), '核对理由草稿，切步骤仍保留。');
  await step(page, '凭证');
  const repeatedCandidates = materialCandidates(page, 1, /687\.25/);
  assert.equal(await repeatedCandidates.count(), 2);
  const repeatedRanges = [];
  for (const meaning of ['商品总额', '整单实付']) {
    await materialCandidates(page, 1, new RegExp(`${meaning}.*687\\.25`)).click();
    const mark = page.getByTestId('located-candidate');
    const start = Number(await mark.getAttribute('data-start'));
    const end = Number(await mark.getAttribute('data-end'));
    assert.equal(independent[0].raw.slice(start, end), '687.25');
    repeatedRanges.push([start, end]);
  }
  assert.notEqual(repeatedRanges[0][0], repeatedRanges[1][0]);
  await screenshot(page, 'repeated-number-correct-second-position');
  await chooseCandidate(page, 1, '687.25', '按独立订单原句核对。');
  await assertAmount(page, '687.25');
  await addTextMaterial(page, independent[1], 2);
  await page.getByTestId('material-assign-2').click();
  await step(page, '字段核对');
  assert.match(await page.getByTestId('payment-current-decision').innerText(), /687\.25/);
  await addTextMaterial(page, independent[2], 3);
  await page.getByTestId('material-assign-3').click();
  await assertAmount(page, null);
  await chooseCandidate(page, 1, '687.25', '500.00 加 187.25 与订单实付一致。');
  await assertAmount(page, '687.25');
  const usd = {
    title: '相同数字但币种不同',
    raw: independent[2].raw.replace('人民币', '美元').replace('677.25', '687.25'),
  };
  await addTextMaterial(page, usd, 4);
  assert.equal(await page.getByTestId('material-assign-4').isDisabled(), true);
  assert.match(await page.getByTestId('material-4').innerText(), /币种|矛盾/);
  await step(page, '整理结果');
  assert.equal(await page.getByTestId('summary-result').count(), 1);
  await addTextMaterial(page, {
    title: '相同数字但只有订单尾号',
    raw: '松岚商城｜订单尾号 6103｜整单实付总额 687.25 元',
  }, 5);
  assert.equal(await page.getByTestId('material-assign-5').isDisabled(), true);
  assert.match(await page.getByTestId('material-5').innerText(), /尾号|完整订单/);
  await step(page, '整理结果');
  assert.equal(await page.getByTestId('summary-result').count(), 1);
  await assertAmount(page, '687.25');
  report.observations.push({ name: 'Independent values and repeated-number offsets, exact split cents and currency contradiction', repeatedRanges, usd });
  await page.close();

  page = await start();
  await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
  await addTextMaterial(page, independent[0], 1);
  await page.getByTestId('material-target-1').click();
  await chooseCandidate(page, 1, '687.25', '首份原句确认。');
  await assertAmount(page, '687.25');
  const sameValue = {
    title: '独立E 同值另一依据',
    raw: independent[0].raw.replace('商品总额 687.25 元｜', ''),
  };
  await addTextMaterial(page, sameValue, 2);
  await page.getByTestId('material-assign-2').click();
  await step(page, '整理结果');
  assert.equal(await page.getByTestId('summary-result').count(), 1);
  await chooseCandidate(page, 2, '687.25', '同值改为第二份回执作为依据。');
  await step(page, '整理结果');
  assert.equal(await page.getByTestId('summary-result').count(), 0);
  await assertAmount(page, '687.25');
  await step(page, '凭证');
  await reveal(page, page.getByTestId('material-replace-2'));
  await page.getByTestId('material-replace-2').click();
  const revisedText = `${sameValue.raw}\n补充：已重新核对。`;
  await page.getByTestId('replace-material-text').fill(revisedText);
  await step(page, '整理结果');
  assert.equal(await page.getByTestId('summary-result').count(), 0);
  assert.ok(await page.getByTestId('summary-open-remote').isDisabled());
  await step(page, '凭证');
  assert.equal(await page.getByTestId('replace-material-text').inputValue(), revisedText);
  await reveal(page, page.getByTestId('save-material-replacement'));
  await page.getByTestId('save-material-replacement').click();
  await assertAmount(page, null);
  assert.equal(await page.getByTestId('summary-result').count(), 0);
  await step(page, '凭证');
  await page.getByTestId('material-assign-2').click();
  await assertAmount(page, null);
  await chooseCandidate(page, 2, '687.25', '重新对照修订版本确认。');
  await assertAmount(page, '687.25');
  report.observations.push({ name: 'Same-value alternative basis and replaced version both expire summary and require explicit confirmation' });
  await page.close();

  for (const fail of [false, true]) {
    page = await start();
    await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
    await addTextMaterial(page, independent[0], 1);
    await page.getByTestId('material-target-1').click();
    await chooseCandidate(page, 1, '687.25', '用于延迟摘要核对。');
    await step(page, '整理结果');
    const marker = `STALE_MULTI_${fail ? 'FAILURE' : 'SUCCESS'}`;
    const gate = responseGate(marker, fail);
    await reveal(page, page.getByTestId('summary-open-remote'));
    await page.getByTestId('summary-open-remote').click();
    await page.getByRole('button', { name: '确认发送', exact: true }).click();
    await gate.observed;
    await step(page, '凭证');
    await page.getByTestId('material-unassign-1').click();
    await step(page, '整理结果');
    gate.release();
    await gate.completed;
    await settle(page);
    assert.equal(await page.getByTestId('summary-result').count(), 0);
    assert.doesNotMatch(await page.getByTestId('confirmed-facts').innerText(), /687\.25/);
    report.observations.push({ name: `Late multi-material ${fail ? 'failure fallback' : 'success'} cannot publish after withdrawal` });
    await screenshot(page, `stale-multi-${fail ? 'failure' : 'success'}`);
    await page.close();
  }
  }
  if (!identityOnly) {
  page = await start();
  await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
  const manual = {
    title: '非固定标签的人工补充核对',
    raw: '自记账片段：收款数字 512.80，未按固定标签记载。\n备注：数字 512.80 第二次仅作重复定位验收。',
  };
  await addTextMaterial(page, manual, 1);
  assert.equal(await materialCandidates(page, 1, /512\.80/).count(), 0);
  await reveal(page, page.getByTestId('material-identity-edit-1'));
  await page.getByTestId('material-identity-edit-1').click();
  for (const [key, value] of Object.entries({
    platform: '雾岚平台', orderId: 'WL-NEW-8129', paymentId: 'PAY-MANUAL-392',
    paidAt: '2026-09-03 16:19:05', currency: 'CNY',
  })) await page.getByTestId(`identity-edit-${key}`).fill(value);
  await page.getByTestId('identity-order-complete').check();
  await page.getByTestId('save-material-correction').click();
  await reveal(page, page.getByTestId('material-add-candidate-1'));
  await page.getByTestId('material-add-candidate-1').click();
  const secondNumber = manual.raw.lastIndexOf('512.80');
  await page.getByTestId('candidate-original-selection').evaluate((element, start) => {
    element.focus();
    element.setSelectionRange(start, start + '512.80'.length);
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }, secondNumber);
  const manualSelection = await page.getByTestId('candidate-original-selection').evaluate((element) => ({
    start: element.selectionStart, end: element.selectionEnd,
    text: element.value.slice(element.selectionStart, element.selectionEnd),
    active: document.activeElement === element,
  }));
  report.observations.push({
    name: 'Manual selection DOM diagnostic',
    method: 'DOM setSelectionRange to exact second occurrence, followed by mouseup; not an OS mouse drag.',
    selection: manualSelection,
  });
  assert.equal(manualSelection.text, '512.80', 'Actual browser selection must be nonempty before testing range storage.');
  assert.match(await page.getByTestId('material-1').innerText(), /已记录准确选区.*512\.80/);
  await page.getByTestId('candidate-edit-amount').fill('512.80');
  await page.getByTestId('candidate-edit-meaning').selectOption('paid-total');
  await page.getByTestId('candidate-edit-currency').fill('CNY');
  await page.getByTestId('save-material-correction').click();
  await page.getByTestId('material-target-1').click();
  await materialCandidates(page, 1, /整单实付.*512\.80/).click();
  const manualMark = page.getByTestId('located-candidate');
  assert.equal(Number(await manualMark.getAttribute('data-start')), secondNumber);
  assert.equal(await manualMark.innerText(), '512.80');
  const manualImage = `${phase}-manual-exact-original-selection.png`;
  await page.getByTestId('material-1').screenshot({ path: join(artifacts, manualImage) });
  report.screenshots.push(manualImage);
  await chooseCandidate(page, 1, '512.80', '人工补齐身份并对照原文选区确认。');
  await assertAmount(page, '512.80', 'material-manual');
  report.observations.push({ name: 'Manual identity and candidate fallback preserves raw text and exact second occurrence', secondNumber, manual });
  await screenshot(page, 'manual-fallback-source');
  await page.close();
  }
  if (!manualOnly || identityOnly) {
    page = await start();
    await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
    const ambiguous = {
      title: '一段材料混入两个完整订单号',
      raw: `${independent[0].raw}\n补充订单号 OTHER-ORDER-9012`,
    };
    await addTextMaterial(page, ambiguous, 1);
    await page.getByTestId('material-target-1').click();
    await step(page, '字段核对');
    assert.equal(await page.locator('[data-testid^="payment-choice-"]').count(), 0);
    await step(page, '凭证');
    assert.match(await page.getByTestId('material-1').innerText(), /多个不同|矛盾|人工/);
    const identityBlockedImage = `${phase}-identity-blocked-material.png`;
    await page.getByTestId('material-1').screenshot({ path: join(artifacts, identityBlockedImage) });
    report.screenshots.push(identityBlockedImage);
    await reveal(page, page.getByTestId('material-identity-edit-1'));
    await page.getByTestId('material-identity-edit-1').click();
    assert.equal(await page.getByTestId('identity-edit-orderId').inputValue(), 'SL7782-6103');
    // Explicitly accepting the same first value must clear its ambiguity, without inventing a new value.
    await page.getByTestId('identity-order-complete').check();
    await page.getByTestId('save-material-correction').click();
    await page.getByTestId('material-target-1').click();
    const identityResolvedImage = `${phase}-identity-resolved-material.png`;
    await page.getByTestId('material-1').screenshot({ path: join(artifacts, identityResolvedImage) });
    report.screenshots.push(identityResolvedImage);
    await chooseCandidate(page, 1, '687.25', '已人工核对多个编号，明确采用当前完整订单。');
    await assertAmount(page, '687.25');
    await screenshot(page, 'ambiguous-identity-user-resolved');
    report.observations.push({ name: 'Multiple identities in one pasted material block attribution until explicit same-value correction', ambiguous });
    await page.close();
  }
  assert.deepEqual(report.runtimeErrors, []);
}

try {
  if (multi) {
    await runMulti();
    report.status = 'passed';
  } else {
  let page = await start();
  await page.getByRole('button', { name: '字段核对：逐项确认凭证信息', exact: true }).click();
  await edit(page, 'amount', '899', 'memory');
  await reveal(page, page.getByTestId('field-edit-amount'));
  await page.getByTestId('field-edit-amount').click();
  await page.getByTestId('field-input-amount').fill('869');
  await reveal(page, page.getByTestId('fields-confirm-all'));
  const batchEnabled = await page.getByTestId('fields-confirm-all').isEnabled();
  await reveal(page, page.getByTestId('fields-confirm-all'));
  if (batchEnabled) await page.getByTestId('fields-confirm-all').click();
  const editorCount = await page.getByTestId('field-input-amount').count();
  await step(page, '整理结果');
  const batchFacts = await page.getByTestId('confirmed-facts').innerText();
  await screenshot(page, 'batch');
  const batch = {
    name: 'Unsaved 869 must not permit confirming saved 899',
    batchEnabled, editorCount, facts: batchFacts,
    defectObserved: batchEnabled && /899/.test(batchFacts),
  };
  report.observations.push(batch);
  if (!before) {
    assert.equal(batchEnabled, false);
    assert.equal(editorCount, 1);
    assert.doesNotMatch(batchFacts, /899/);
    await step(page, '字段核对');
    assert.equal(await page.getByTestId('field-input-amount').inputValue(), '869');
    const merchantButton = page.getByTestId('field-edit-merchantName');
    if (await merchantButton.isEnabled()) await merchantButton.click();
    assert.equal(await page.getByTestId('field-input-amount').inputValue(), '869');
    await page.getByTestId('field-save-amount').click();
    assert.equal(await page.getByTestId('field-unconfirm-amount').count(), 0);
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
  }
  await page.close();

  page = await start();
  await page.getByRole('button', { name: '字段核对：逐项确认凭证信息', exact: true }).click();
  await edit(page, 'amount', '899', 'memory');
  await reveal(page, page.getByTestId('field-confirm-amount'));
  await page.getByTestId('field-confirm-amount').click();
  await edit(page, 'transactionDate', '2026-06-12', 'memory');
  await reveal(page, page.getByTestId('field-confirm-transactionDate'));
  await page.getByTestId('field-confirm-transactionDate').click();
  if (!before) {
    await edit(page, 'orderId', 'PRIVATE-STRUCTURED-ORDER', 'memory');
    await reveal(page, page.getByTestId('field-confirm-orderId'));
    await page.getByTestId('field-confirm-orderId').click();
    await step(page, '事实陈述');
    await page.getByLabel('事情经过', { exact: true }).fill('UNSELECTED_PRIVATE_STATEMENT');
  }
  await step(page, '整理结果');
  const facts = await page.getByTestId('confirmed-facts').innerText();
  const timeline = await page.locator('section[aria-labelledby="fact-timeline-heading"]').innerText();
  await localSummary(page);
  const local = await page.getByTestId('summary-result').innerText();
  await reveal(page, page.getByTestId('summary-open-remote'));
  await page.getByTestId('summary-open-remote').click();
  const preview = await page.getByTestId('summary-input-preview').innerText();
  await page.getByRole('button', { name: '确认发送', exact: true }).click();
  await page.getByTestId('summary-result').waitFor();
  const captured = report.requests.at(-1);
  assert.ok(captured, 'Request must be intercepted.');
  await screenshot(page, 'memory');
  report.observations.push({
    name: 'Memory provenance through browser input, server validation and prompts',
    facts, timeline, preview, local, captured,
    defectObserved: !captured.body.confirmedFields.some((field) => field.sourceKind === 'memory'),
  });
  if (!before) {
    assert.equal(captured.validation.ok, true);
    assert.ok(captured.body.confirmedFields.every((field) => field.sourceKind === 'memory'));
    assert.match(preview, /记忆/);
    assert.match(timeline, /记忆/);
    assert.match(local, /记忆/);
    assert.match(captured.userPrompt, /记忆/);
    assert.doesNotMatch(JSON.stringify(captured.body), /materialId|materialName|objectUrl|synthetic-order|PRIVATE-STRUCTURED-ORDER|UNSELECTED_PRIVATE_STATEMENT/);
  }

  const pngPage = await context.newPage();
  await pngPage.setViewportSize({ width: 600, height: 380 });
  await pngPage.setContent('<main style="font:32px Arial;padding:40px">SYNTHETIC ORDER<br>Amount CNY 899</main>');
  const image = {
    name: 'synthetic-order-899.png', mimeType: 'image/png', buffer: await pngPage.screenshot(),
  };
  await pngPage.close();
  await writeFile(join(artifacts, 'synthetic-order-899.png'), image.buffer);
  if (!before) {
    await step(page, '凭证');
    await page.getByTestId('input-kind-file').click();
    await page.getByTestId('evidence-file-input').setInputFiles(image);
    await waitForPreview(page, image.name);
    await step(page, '整理结果');
    await localSummary(page);
    assert.match(await page.getByTestId('summary-result').innerText(), /凭记忆填写/);
    await step(page, '字段核对');
    await edit(page, 'amount', '899', 'material');
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await step(page, '整理结果');
    assert.equal(await page.getByTestId('summary-result').count(), 0);
    await reveal(page, page.getByTestId('summary-open-remote'));
    await page.getByTestId('summary-open-remote').click();
    const materialPreview = await page.getByTestId('summary-input-preview').innerText();
    await page.getByRole('button', { name: '确认发送', exact: true }).click();
    await page.getByTestId('summary-result').waitFor();
    const materialCapture = report.requests.at(-1);
    assert.equal(materialCapture.validation.ok, true);
    assert.equal(materialCapture.body.confirmedFields.find((field) => field.key === 'amount').sourceKind, 'material-manual');
    assert.match(materialPreview, /对照材料手填/);
    assert.match(materialCapture.userPrompt, /对照材料手填/);
    assert.doesNotMatch(JSON.stringify(materialCapture.body), /materialId|materialName|objectUrl|synthetic-order|PRIVATE-STRUCTURED-ORDER|UNSELECTED_PRIVATE_STATEMENT/);
    report.observations.push({
      name: 'Same amount with changed basis expires summary and sends only anonymous category',
      preview: materialPreview, captured: materialCapture,
    });
  }
  await page.close();
  if (!before) {
    page = await start();
    await page.locator('[data-testid="try-demo"]:visible').click();
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await step(page, '整理结果');
    await reveal(page, page.getByTestId('summary-open-remote'));
    await page.getByTestId('summary-open-remote').click();
    const demoPreview = await page.getByTestId('summary-input-preview').innerText();
    await page.getByRole('button', { name: '确认发送', exact: true }).click();
    await page.getByTestId('summary-result').waitFor();
    const demoCapture = report.requests.at(-1);
    assert.equal(demoCapture.validation.ok, true);
    assert.equal(demoCapture.body.confirmedFields.find((field) => field.key === 'amount').sourceKind, 'synthetic');
    assert.match(demoPreview, /合成示例/);
    assert.match(demoCapture.userPrompt, /合成示例/);
    report.observations.push({ name: 'Synthetic category survives server validation and prompt', preview: demoPreview, captured: demoCapture });
    await page.close();
  }
  for (const invalid of [
    { name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) },
    { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('synthetic invalid PNG') },
  ]) {
    page = await start();
    await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
    await page.getByTestId('input-kind-file').click();
    await page.getByTestId('evidence-file-input').setInputFiles(image);
    await waitForPreview(page, image.name);
    await step(page, '字段核对');
    await edit(page, 'amount', '899', 'material');
    await reveal(page, page.getByTestId('field-confirm-amount'));
    await page.getByTestId('field-confirm-amount').click();
    await step(page, '整理结果');
    await localSummary(page);
    await step(page, '凭证');
    await page.getByTestId('input-kind-file').click();
    await page.getByTestId('evidence-file-input').setInputFiles(invalid);
    if (!before) await page.locator('#evidence-error').waitFor();
    await settle(page);
    const evidence = await page.locator('[data-step-panel="evidence"]').innerText();
    const imageDetails = await page.locator('[data-step-panel="evidence"] img').evaluateAll((images) =>
      images.map((image) => ({ alt: image.alt, width: image.naturalWidth, complete: image.complete })));
    await screenshot(page, invalid.name.replace('.png', ''));
    await step(page, '字段核对');
    const basis = await page.getByTestId('field-basis-amount').innerText();
    const confirmed = await page.getByTestId('field-unconfirm-amount').count();
    await step(page, '整理结果');
    const summary = await page.getByTestId('summary-result').count();
    report.observations.push({
      name: `${invalid.name} replacement`, evidence, imageDetails, basis, confirmed, summary,
      defectObserved: confirmed === 0 || summary === 0 || imageDetails.some((image) => image.width === 0),
    });
    if (!before) {
      assert.equal(confirmed, 1);
      // File validation temporarily blocks summary; even a rejected replacement expires its old snapshot.
      assert.equal(summary, 0);
      await localSummary(page);
      assert.equal(await page.getByTestId('summary-result').count(), 1);
      assert.match(basis, /synthetic-order-899/);
      assert.doesNotMatch(basis, /已替换|已移除/);
      assert.ok(imageDetails.every((image) => image.width > 0 && /synthetic-order-899/.test(image.alt)));
      assert.match(evidence, /保留|失败|无效|为空|损坏|解码/);
    }
    await page.close();
  }
  if (!before) {
    for (const action of ['newer-selection', 'remove', 'new-transaction']) {
      page = await start();
      await page.getByRole('button', { name: '凭证：选择并预览凭证文件', exact: true }).click();
      await page.getByTestId('input-kind-file').click();
      await page.getByTestId('evidence-file-input').setInputFiles(image);
      await waitForPreview(page, image.name);
      await page.evaluate(() => {
        const originalDecode = HTMLImageElement.prototype.decode;
        const originalCreate = URL.createObjectURL;
        const originalRevoke = URL.revokeObjectURL;
        window.__pzDecodeTest = { gates: [], created: [], revoked: [] };
        URL.createObjectURL = function (value) {
          const url = originalCreate.call(URL, value);
          window.__pzDecodeTest.created.push(url);
          return url;
        };
        URL.revokeObjectURL = function (url) {
          window.__pzDecodeTest.revoked.push(url);
          return originalRevoke.call(URL, url);
        };
        HTMLImageElement.prototype.decode = async function () {
          await originalDecode.call(this);
          const url = this.src;
          await new Promise((release) => window.__pzDecodeTest.gates.push({ url, release }));
        };
      });
      const pendingImage = { ...image, name: 'delayed-candidate.png' };
      await page.getByTestId('input-kind-file').click();
      await page.getByTestId('evidence-file-input').setInputFiles(pendingImage);
      await page.waitForFunction(() => window.__pzDecodeTest.gates.length === 1);
      const delayedURL = await page.evaluate(() => window.__pzDecodeTest.gates[0].url);
      if (action === 'newer-selection') {
        await page.getByTestId('input-kind-file').click();
        await page.getByTestId('evidence-file-input').setInputFiles({ ...image, name: 'newest-candidate.png' });
        await page.waitForFunction(() => window.__pzDecodeTest.gates.length === 2);
        await page.evaluate(() => window.__pzDecodeTest.gates[1].release());
        await waitForPreview(page, 'newest-candidate.png');
      } else if (action === 'remove') {
        await page.getByTestId('evidence-remove').click();
      } else {
        await page.locator('[data-testid="new-transaction"]:visible').click();
        await page.getByRole('dialog', { name: '替换当前工作', exact: true })
          .getByRole('button', { name: '确认替换', exact: true }).click();
      }
      await page.evaluate(() => window.__pzDecodeTest.gates[0].release());
      await settle(page);
      const previews = await page.locator('[data-step-panel="evidence"] img').evaluateAll((images) =>
        images.map((image) => ({ alt: image.alt, src: image.src, width: image.naturalWidth })));
      const lifecycle = await page.evaluate(() => ({
        created: window.__pzDecodeTest.created,
        revoked: window.__pzDecodeTest.revoked,
      }));
      assert.ok(lifecycle.revoked.includes(delayedURL), 'Stale decoded candidate URL must be revoked.');
      assert.equal(previews.some((image) => /delayed-candidate/.test(image.alt)), false);
      if (action === 'newer-selection') {
        assert.ok(previews.some((image) => /newest-candidate/.test(image.alt) && image.width > 0));
      } else {
        assert.equal(previews.length, 0);
      }
      report.observations.push({ name: `Delayed image decode versus ${action}`, previews, lifecycle });
      await screenshot(page, `decode-${action}`);
      await page.close();
    }
  }
  report.status = before ? 'baseline-observed-not-a-pass' : 'passed';
  }
} catch (error) {
  report.status = 'failed';
  report.failure = error.stack;
  process.exitCode = 1;
  if (activePage && !activePage.isClosed()) await screenshot(activePage, 'failure');
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(join(artifacts, `${phase}.json`), JSON.stringify(report, null, 2));
  await browser.close();
  console.log(JSON.stringify({
    phase, status: report.status, observations: report.observations.length,
    requestsIntercepted: report.requests.length, externalBlocked: report.blocked.length,
    failure: report.failure,
  }));
}
