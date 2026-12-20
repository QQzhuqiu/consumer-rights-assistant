import assert from 'node:assert/strict';
import test from 'node:test';
import { DESIGNS, appearanceShortcut, resolveTheme, type AppearanceShortcutContext } from '@/lib/appearance';

test('C根首页跟随设计时为浅海盐，B与D保留各自原配色', () => {
  assert.equal(resolveTheme('C', 'auto'), 'sea');
  assert.equal(resolveTheme('B', 'auto'), 'air');
  assert.equal(resolveTheme('D', 'auto'), 'linen');
  assert.deepEqual(DESIGNS.map(item => item.key), ['A', 'B', 'C', 'D']);
});

test('主动选定的外观不因首页款式改变而失效', () => {
  for (const entry of DESIGNS) {
    assert.equal(resolveTheme(entry.key, 'air'), 'air');
    assert.equal(resolveTheme(entry.key, 'sea'), 'sea');
    assert.equal(resolveTheme(entry.key, 'linen'), 'linen');
  }
});

test('换款快捷键只在首页非输入和非模态状态生效', () => {
  const context: AppearanceShortcutContext = { homeVisible: true, typing: false, dialogOpen: false, composing: false, modified: false };
  assert.equal(appearanceShortcut('b', context), 'B');
  assert.equal(appearanceShortcut('Enter', context), null);
  for (const key of ['typing', 'dialogOpen', 'composing', 'modified'] as const) {
    assert.equal(appearanceShortcut('C', { ...context, [key]: true }), null);
  }
  assert.equal(appearanceShortcut('D', { ...context, homeVisible: false }), null);
});
