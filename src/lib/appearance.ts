export type Design = 'A' | 'B' | 'C' | 'D';
export type AppearanceTheme = 'sea' | 'air' | 'linen';
export type ThemePreference = 'auto' | AppearanceTheme;

export const DESIGNS: ReadonlyArray<{ key: Design; label: string; name: string; theme: AppearanceTheme }> = [
  { key: 'A', label: '环绕', name: '珍珠环绕', theme: 'sea' },
  { key: 'B', label: '沉浸', name: '沉浸品牌', theme: 'air' },
  { key: 'C', label: '凭证', name: '珍珠与凭证', theme: 'sea' },
  { key: 'D', label: '信纸', name: '封面即入口', theme: 'linen' },
];

export const APPEARANCES: ReadonlyArray<{ key: ThemePreference; label: string; description: string }> = [
  { key: 'auto', label: '跟随设计', description: '保留每款原有的柔和配色' },
  { key: 'sea', label: '浅海盐', description: '珍珠白与浅海绿' },
  { key: 'air', label: '晴空蓝', description: '晴空渐变与层叠海浪' },
  { key: 'linen', label: '暖杏白', description: '温暖纸色与克制蓝调' },
];

/** First-load C follows its sea palette. A later explicit palette choice survives design changes. */
export function resolveTheme(design: Design, preference: ThemePreference): AppearanceTheme {
  return preference === 'auto'
    ? DESIGNS.find(entry => entry.key === design)?.theme ?? 'sea'
    : preference;
}

export type AppearanceShortcutContext = {
  homeVisible: boolean;
  typing: boolean;
  dialogOpen: boolean;
  composing: boolean;
  modified: boolean;
};

/** A letter becomes a design shortcut only outside an active editing or modal interaction. */
export function appearanceShortcut(key: string, context: AppearanceShortcutContext): Design | null {
  if (!context.homeVisible || context.typing || context.dialogOpen || context.composing || context.modified) return null;
  const candidate = key.toUpperCase();
  return DESIGNS.some(entry => entry.key === candidate) ? candidate as Design : null;
}
