// Existing regression intents stay unchanged; open newly optional controls with real clicks.
export async function reveal(page, locator) {
  for (const detail of (await locator.locator('xpath=ancestor::details').all()).reverse()) {
    if (!(await detail.getAttribute('open') !== null)) await detail.locator(':scope > summary').click();
  }
}
export async function openResultDetails(page) {
  const summary = page.getByText('可选：核对记录、经过与 AI 整理', { exact: true });
  if (await summary.isVisible() && await summary.locator('..').getAttribute('open') === null) await summary.click();
}
