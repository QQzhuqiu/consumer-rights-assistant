'use client';

import { useEffect, useId, useState } from 'react';
import type { BuyerScenario } from '@/lib/buyer-guidance';
import { ServiceIcon, type BuyerService } from './service-icon';
import './home-designs.css';

export type HomeDesign = 'A' | 'B' | 'C' | 'D';

type Props = {
  design: HomeDesign;
  story: string;
  onStoryChange: (value: string) => void;
  hasProgress: boolean;
  lastService: BuyerService;
  onService: (service: BuyerService) => void;
  onPaste: () => void;
  onFile: () => void;
  onHelp: () => void;
  onResume: () => void;
  onReset: () => void;
  onDemo: () => void;
  onScenario?: (scenario: BuyerScenario) => void;
  /** Increment when returning home, so existing work is offered as a real continuation. */
  visitKey?: number;
};

const services: { key: BuyerService; label: string; detail: string }[] = [
  { key: 'story', label: '说明情况', detail: '说说你的经历' },
  { key: 'materials', label: '整理材料', detail: '放入订单或截图' },
  { key: 'fields', label: '核对事实', detail: '对照不同记录' },
  { key: 'result', label: '获取结果', detail: '留存或询问客服' },
];

function Arrow() {
  return <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6" /></svg>;
}

function Glyph({ kind }: { kind: 'receipt' | 'image' | 'wallet' | 'spark' }) {
  return <svg className="ico" viewBox="0 0 24 24" aria-hidden="true">
    {kind === 'receipt' ? <path d="M6 3h12v18l-3-2-3 2-3-2-3 2Zm3 4h6m-6 4h6m-6 4h4" />
      : kind === 'image' ? <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m4 17 5-5 4 4 3-3 4 4M8 8h.01" /></>
      : kind === 'wallet' ? <><path d="M4 7V5a2 2 0 0 1 2-2h12v4M3 7h18v13H3Z" /><path d="M17 12h4v4h-4Zm0 2h.01" /></>
      : <path d="m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6Z" />}
  </svg>;
}

function Pearl({ className = '' }: { className?: string }) {
  return <span className={`pearl ${className}`} aria-hidden="true">明</span>;
}

function Shell({ className }: { className: string }) {
  return <svg className={`legend-shell ${className}`} viewBox="872 86 286 251" aria-hidden="true" strokeWidth="1.6">
    <path d="M915 104C1014 74 1107 125 1145 212C1092 204 1045 210 1001 237C968 257 940 287 921 326C883 273 878 218 895 164C900 142 907 122 915 104Z" />
    <path d="M916 142C978 141 1032 162 1081 202M902 178C969 175 1024 193 1066 229M899 217C956 214 1003 229 1041 256M906 258C948 254 979 264 1003 282" />
  </svg>;
}

/** The original decorative motif; no synthetic transaction state lives in this component. */
function Horizon({ soft = false }: { soft?: boolean }) {
  const key = useId().replaceAll(':', '');
  return <svg aria-hidden="true" className={soft ? 'home-coast' : 'b-sea'} viewBox="0 0 1440 400" preserveAspectRatio="none">
    <defs>
      <linearGradient id={`${key}-wash`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--wave)" stopOpacity=".33" /><stop offset="1" stopColor="var(--sky)" stopOpacity=".13" /></linearGradient>
      <linearGradient id={`${key}-foam`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="white" stopOpacity=".62" /><stop offset="1" stopColor="var(--sky)" stopOpacity=".03" /></linearGradient>
    </defs>
    <path fill={`url(#${key}-wash)`} d="M0 75C168 52 307 226 598 205S1102 205 1440 80V400H0Z" />
    <path fill={`url(#${key}-foam)`} d="M0 48C337 145 365 256 810 180S1210 266 1440 89V400H0Z" />
    <path fill={`url(#${key}-wash)`} d="M0 142C318 275 343 74 741 210S1235 217 1440 124V400H0Z" />
    <g stroke="white" opacity=".82" strokeWidth="1.35" fill="none">{Array.from({ length: 16 }, (_, index) =>
      <path key={index} d={`M-40 ${206 + index * 6}C185 ${115 + index * 7} 370 ${300 - index * 2} 680 ${211 + index * 5}S1100 ${139 + index * 7} 1480 ${218 + index * 5}`} />)}</g>
    <path fill={`url(#${key}-foam)`} d="M0 202C300 155 550 379 914 235S1362 213 1440 260V400H0Z" />
    <path d="M0 255C158 193 503 327 777 278S1170 136 1440 222" fill="none" stroke="var(--wave)" opacity=".53" />
  </svg>;
}

export default function HomeDesigns({
  design, story, onStoryChange, hasProgress, lastService, onService, onPaste, onFile,
  onHelp, onResume, onReset, onDemo, onScenario, visitKey = 0,
}: Props) {
  const storyId = useId();
  const [isWriting, setIsWriting] = useState(false);
  useEffect(() => { setIsWriting(false); }, [visitKey]);
  const showResume = hasProgress && !isWriting;
  const lastServiceLabel = services.find(service => service.key === lastService)?.label ?? '说明情况';

  const shortcuts = <nav className="variant-links" aria-label="直接进入服务">{services.map(service =>
    <button type="button" key={service.key} onClick={() => onService(service.key)}><ServiceIcon service={service.key} />{service.label}</button>)}</nav>;

  const resume = <div className="c-keep">
    <h2>上次停在「{lastServiceLabel}」</h2><p>已填内容还在本页。</p>
    <div className="row"><button type="button" className="btn primary" onClick={onResume}>继续处理<Arrow /></button>
      <button type="button" className="start-new" onClick={onReset}>新建一笔</button></div>
  </div>;

  const composer = <div className="c-bubble">
    <label htmlFor={storyId}>你遇到了什么问题？</label>
    <textarea id={storyId} rows={3} maxLength={500} value={story}
      placeholder="比如：订单和支付记录上的金额对不上……"
      onFocus={() => setIsWriting(true)} onChange={event => { setIsWriting(true); onStoryChange(event.target.value); }} />
    <div className="compose-actions"><div className="row">
      <button type="button" className="text" onClick={onPaste}><Glyph kind="receipt" />粘贴订单</button>
      <button type="button" className="text" onClick={onFile}><Glyph kind="image" />截图 / PDF</button>
    </div><button type="button" className="btn primary" disabled={!story.trim()} onClick={onHelp}>帮我看看<Arrow /></button></div>
  </div>;

  function slip(side: 'a' | 'b', amount: number, name: string, kind: 'receipt' | 'wallet') {
    return <button type="button" className={`slip slip-${side}`} onClick={onDemo} aria-label={`查看合成示例：${name} ${amount} 元`}>
      <span className={`ticket ${side}`}><span className="ticket-head"><Glyph kind={kind} />{name}</span>
        <span className="ticket-type">整单实付</span><span className="ticket-num"><small>¥</small>{amount}<span className="ticket-decimal">.00</span></span>
        <span className="ticket-line" /><span className="stripes" aria-hidden="true" /></span>
      <span className="slip-label">合成示例<Arrow /></span>
    </button>;
  }

  return <div className={`home-designs v${design}`} data-home-design={design}>
    {design === 'B' ? <Horizon /> : design === 'D' ? null : <Horizon soft />}
    {design === 'A' ? <main className="orb-home" aria-label="珍珠环绕首页">
      <div className="orb-intro"><h1>凭证明白</h1><p>让每一份凭证，都说得明白。</p></div>
      <div className="orb-map">
        <div className="orb-scene" aria-hidden="true"><Shell className="orb-shell orb-shell-left" /><Shell className="orb-shell orb-shell-right" />
          <svg className="orb-traces" viewBox="0 0 1000 390" preserveAspectRatio="none" fill="none"><g stroke="currentColor" strokeWidth="1.15">
            <path d="M170 100C326 2 635 9 818 91M158 299C332 381 650 390 843 290" />
            <path opacity=".55" d="M182 109C311 10 655-12 826 122M185 271C340 394 664 352 831 274" /></g>
            <g fill="white" stroke="currentColor" strokeWidth="1.4"><circle cx="306" cy="47" r="4" /><circle cx="704" cy="53" r="3" /><circle cx="670" cy="346" r="4" /><circle cx="369" cy="354" r="3" /></g>
          </svg>
        </div>
        <div className="orb-center"><span className="orb-glints" aria-hidden="true"><Glyph kind="spark" /><Glyph kind="spark" /><Glyph kind="spark" /></span>
          <button type="button" className="orb-gem" onClick={hasProgress ? onResume : () => onService('story')}>
            <span aria-hidden="true" className="orb-monogram">明</span><span className="orb-call">{hasProgress ? '继续处理' : '开始处理'}<Arrow /></span>
          </button></div>
        {services.map(service => <button type="button" key={service.key} className={`orb-door orb-${service.key}`} onClick={() => onService(service.key)}>
          <span className="orb-glyph"><ServiceIcon service={service.key} /></span><span className="orb-copy"><strong>{service.label}</strong><span>{service.detail}</span></span>
          <span className="orb-out"><Arrow /></span>
        </button>)}
      </div>
    </main> : design === 'B' ? <main className="b-landing" aria-label="沉浸品牌首页">
      <div className="b-sign" aria-hidden="true"><Pearl /><Glyph kind="spark" /></div>
      <h1>让消费纠纷，<wbr /><em>变得清楚一点。</em></h1><p>从一段经历、一张截图或一份订单开始。</p>
      <div className="b-cta"><button type="button" className="btn primary" onClick={hasProgress ? onResume : () => onService('story')}>{hasProgress ? '继续处理' : '开始处理'}<Arrow /></button>
        {hasProgress ? <button type="button" className="start-new" onClick={onReset}>新建一笔</button>
          : <button type="button" className="b-sample" onClick={onDemo}>体验示例</button>}</div>
      {shortcuts}
    </main> : design === 'C' ? <main className="c-center" aria-label="珍珠与凭证首页">
      <div className="c-title"><Pearl /><h1>凭证明白</h1><p>让每一份凭证，都说得明白。</p></div>
      <div className="c-stage"><div className="c-compose">{showResume ? resume : composer}</div>
        {slip('a', 168, '订单详情', 'receipt')}{slip('b', 158, '支付回执', 'wallet')}
        <div className="c-stars" aria-hidden="true"><Glyph kind="spark" /><Glyph kind="spark" /><Glyph kind="spark" /></div>
      </div>
      <button type="button" className="c-mobile" onClick={onDemo}><span>合成示例</span><strong>¥168 和 ¥158，怎么核对？</strong><Arrow /></button>
      {shortcuts}
    </main> : <main className="d-cover" aria-label="信纸首页">
      <div className="d-title"><i aria-hidden="true" /><h1>凭证明白</h1><i aria-hidden="true" /></div>
      <p className="d-promise">把消费材料整理成可核对的事实线索，<wbr />帮你看清楚发生了什么。</p>
      {showResume && <div className="d-saved"><span><ServiceIcon service={lastService} />上次停在「{lastServiceLabel}」</span>
        <div><button type="button" className="d-continue" onClick={onResume}>继续处理<Arrow /></button><button type="button" className="d-reset" onClick={onReset}>新建一笔</button></div></div>}
      <div className="d-intake"><div className="d-topline"><label htmlFor={storyId}>你遇到了什么问题？</label>
        <div className="d-words" role="group" aria-label="选择求助方向">
          {([['refund', '钱没到账'], ['quality', '东西有问题'], ['payment', '数字对不上']] as const).map(([scenario, label]) =>
            <button type="button" key={scenario} className="d-word" onClick={() => onScenario ? onScenario(scenario) : onService('story')}>{label}</button>)}
        </div></div>
        <div className="d-leaf"><textarea id={storyId} rows={3} maxLength={500} value={story} placeholder="比如：客服说能退款，钱还没到。"
          onFocus={() => setIsWriting(true)} onChange={event => { setIsWriting(true); onStoryChange(event.target.value); }} /></div>
        <button type="button" className="d-submit" disabled={!story.trim()} onClick={onHelp}>帮我看看<Arrow /></button>
      </div>
      <div className="d-direct"><span>或直接开始</span><button type="button" className="d-link" onClick={onPaste}><Glyph kind="receipt" />粘贴订单文字</button><i aria-hidden="true" />
        <button type="button" className="d-link" onClick={onFile}><Glyph kind="image" />选截图 / PDF</button></div>
    </main>}
  </div>;
}
