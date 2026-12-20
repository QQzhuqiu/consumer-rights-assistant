'use client';

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { APPEARANCES, DESIGNS, appearanceShortcut, type Design, type ThemePreference } from '@/lib/appearance';
import './appearance.css';

type Props = {
  design: Design;
  onDesignChange: (design: Design) => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  onHome: () => void;
  onDemo: () => void;
  demo?: boolean;
  homeVisible?: boolean;
};

function PaletteIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.4-3.4 1.5 1.5 0 0 1 1.1-2.6H18a3 3 0 0 0 3-3c0-5-4-9-9-9Z" /><circle cx="7.5" cy="10" r=".8" /><circle cx="10" cy="6.8" r=".8" /><circle cx="14.5" cy="7" r=".8" /><circle cx="17.6" cy="10" r=".8" /></svg>;
}

function ExpandIcon({ expanded = false }: { expanded?: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true">{expanded
    ? <path d="M4 8h4V4m12 4h-4V4M4 16h4v4m12-4h-4v4" />
    : <path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4h4v-4" />}</svg>;
}

function ThemeDialog({ theme, onThemeChange, collapsed, onCollapsedChange, onClose }: Pick<Props, 'theme' | 'onThemeChange' | 'collapsed' | 'onCollapsedChange'> & {
  onClose: () => void;
}) {
  const headingId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closeLatest = useRef(onClose);
  closeLatest.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus({ preventScroll: true });
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        closeLatest.current();
      } else if (event.key === 'Tab') {
        const items = [...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const first = items[0];
        const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', keydown, true);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener('keydown', keydown, true);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  const colors: Record<ThemePreference, string> = {
    auto: 'linear-gradient(115deg,#b4ded5 33%,#b5d3f5 33% 66%,#f9e2c7 66%)',
    sea: 'linear-gradient(115deg,#f3faf8 36%,#b4ded5 36% 70%,#167a76 70%)',
    air: 'linear-gradient(115deg,#f4f8ff 36%,#b5d3f5 36% 70%,#386eaa 70%)',
    linen: 'linear-gradient(115deg,#fbf7f1 36%,#f0d8b6 36% 70%,#426d97 70%)',
  };
  return createPortal(<div className="appearance-overlay" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="appearance-dialog" ref={panel} role="dialog" aria-modal="true" aria-labelledby={headingId}>
      <div className="appearance-dialog-heading"><h2 id={headingId}>外观</h2>
        <button type="button" className="appearance-close" ref={closeButton} aria-label="关闭外观" onClick={onClose}>×</button></div>
      <div className="appearance-options" role="group" aria-label="配色">
        {APPEARANCES.map(item => <button type="button" key={item.key} className="appearance-swatch" aria-pressed={theme === item.key}
          onClick={() => onThemeChange(item.key)}>
          <i aria-hidden="true" style={{ '--swatch': colors[item.key] } as CSSProperties} />
          <span><strong>{item.label}</strong><span>{item.description}</span></span>
          <b aria-hidden="true">{theme === item.key ? '✓' : ''}</b>
        </button>)}
      </div>
      <p className="appearance-fine">换色会应用到首页和工作区，已有文字、材料与确认不变。</p>
      <button type="button" className="appearance-collapse-option" onClick={() => { onCollapsedChange(!collapsed); onClose(); }}>
        <ExpandIcon expanded={collapsed} />{collapsed ? '恢复 A / B / C / D 切换栏' : '收起 A / B / C / D 切换栏'}
      </button>
      <p className="appearance-fine">收起后可按 Esc 或点“外观”恢复。首页非输入状态下，按 A、B、C、D 可换款。</p>
    </div>
  </div>, document.body);
}

export default function AppearanceControls({
  design, onDesignChange, theme, onThemeChange, collapsed, onCollapsedChange, onHome, onDemo, demo = false, homeVisible = true,
}: Props) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      const typing = target instanceof Element && !!target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]');
      const modal = open || !!document.querySelector('[role="dialog"][aria-modal="true"]');
      if (event.key === 'Escape' && collapsed && !typing && !modal && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault(); onCollapsedChange(false); setNotice('已恢复首页切换栏。'); return;
      }
      const selected = appearanceShortcut(event.key, {
        homeVisible, typing, dialogOpen: modal, composing: event.isComposing || event.keyCode === 229,
        modified: event.altKey || event.ctrlKey || event.metaKey,
      });
      if (!selected || selected === design) return;
      event.preventDefault(); onDesignChange(selected);
      setNotice(`已切换到 ${selected} ${DESIGNS.find(item => item.key === selected)?.name}。`);
      requestAnimationFrame(() => bar.current?.querySelector<HTMLButtonElement>(`[data-design="${selected}"]`)?.focus({ preventScroll: true }));
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [collapsed, design, homeVisible, onCollapsedChange, onDesignChange, open]);
  return <>
    <header className={`appearance-bar${collapsed ? ' appearance-bar-collapsed' : ''}`} ref={bar}>
      <button type="button" className="appearance-brand" onClick={onHome} aria-label="凭证明白，返回首页">
        <span className="appearance-pearl" aria-hidden="true">明</span><span>凭证明白</span>
      </button>
      {!collapsed && <nav className="appearance-switcher" aria-label="切换首页设计">
        {DESIGNS.map(item => <button type="button" key={item.key} data-design={item.key}
          aria-pressed={design === item.key} aria-label={`${item.key} ${item.label}`} title={`${item.key} · ${item.name}`}
          onClick={() => { if (item.key !== design) { onDesignChange(item.key); setNotice(`已切换到 ${item.key} ${item.name}。`); } }}>
          <b>{item.key}</b><span>{item.label}</span>
        </button>)}
      </nav>}
      <div className="appearance-tools">
        {demo ? <span className="appearance-demo-state">合成示例</span> : <button type="button" className="appearance-tool" onClick={onDemo}>试用示例</button>}
        <button type="button" className="appearance-tool" onClick={() => setOpen(true)} aria-haspopup="dialog"><PaletteIcon /><span>外观</span></button>
        <button type="button" className="appearance-tool appearance-collapse" onClick={() => {
          onCollapsedChange(!collapsed); setNotice(collapsed ? '已恢复首页切换栏。' : '已收起切换栏，可按 Esc 或通过外观恢复。');
        }} aria-label={collapsed ? '恢复首页切换栏' : '收起首页切换栏'} title={collapsed ? '恢复首页切换栏' : '收起切换栏 · Esc 恢复'}>
          <ExpandIcon expanded={collapsed} />
        </button>
      </div>
    </header>
    <span className="appearance-live" role="status" aria-live="polite">{notice}</span>
    {open && <ThemeDialog theme={theme} onThemeChange={onThemeChange} collapsed={collapsed} onCollapsedChange={onCollapsedChange} onClose={() => setOpen(false)} />}
  </>;
}
