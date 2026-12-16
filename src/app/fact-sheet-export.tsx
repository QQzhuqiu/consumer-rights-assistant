'use client';

import { useState } from 'react';
import { buildFactSheet, type FactSheet, type SheetRow } from '@/lib/fact-sheet';
import type { TransactionState } from '@/lib/transaction-state';
import './fact-sheet.css';

type Props = {
  transaction: TransactionState;
  pending: 'checking' | 'field' | 'material' | 'payment' | null;
  onReview: (target: 'fields' | 'evidence') => void;
};

const holds = {
  checking: '正在检查新凭证。检查完成后，事实单会自动更新。',
  field: '有字段正在编辑。请先保存或取消修改，再预览事实单。',
  payment: '实付选择或理由已修改。请重新确认或恢复原选择，再预览事实单。',
  material: '有材料正在编辑。请先保存或取消修改，再预览事实单。',
};
const title = '消费纠纷事实单';
const footer = '本单由本人核对整理，仅供参考，不替代专业法律意见。请保留原始凭证。';
const brand = '凭证明白';
const gapsHeading = '待核对与补充材料';

function sections(sheet: FactSheet) {
  return [
    { heading: '本人已对照材料确认', rows: sheet.facts },
    { heading: '本人回忆', rows: sheet.memories },
  ].filter(({ rows }) => rows.length > 0);
}

function textDocument(sheet: FactSheet, date: string) {
  const lines = [brand, title, date];
  for (const { heading, rows } of sections(sheet)) {
    lines.push('', `【${heading}】`);
    for (const row of rows) lines.push(`${row.label}　${row.value}`, `    ${row.basis}`);
  }
  if (sheet.gaps.length) lines.push('', `【${gapsHeading}】`, ...sheet.gaps.map((gap) => `- ${gap}`));
  lines.push('', footer);
  return lines.join('\r\n');
}

function DocumentRow({ row }: { row: SheetRow }) {
  return (
    <div className="sheet-row">
      <dt>{row.label}</dt>
      <dd>
        <bdi className={row.key === 'amount' ? 'sheet-amount' : undefined}>{row.value}</bdi>
        <span>{row.basis}</span>
      </dd>
    </div>
  );
}

export default function FactSheetExport({ transaction, pending, onReview }: Props) {
  // 切回结果页时重新生成。下载和打印只使用本次已经展示的内容。
  const [date] = useState(() => `整理日期　${new Date().toLocaleDateString('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric',
  })}`);
  const [notice, setNotice] = useState('');
  const sheet = buildFactSheet(transaction);
  const blocked = pending ? holds[pending] : sheet.blockedReason;
  const ready = !pending && sheet.canExport;
  const demo = transaction.mode === 'demo';

  function download() {
    if (!ready) return;
    try {
      const blob = new Blob(['\uFEFF', textDocument(sheet, date)], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${brand}-${title}.txt`;
      document.body.appendChild(link);
      try {
        link.click();
        setNotice('已发起下载。修改材料或确认内容后，请重新保存。');
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      setNotice('无法下载文本，请重试或使用打印功能另存为 PDF。');
    }
  }

  function print() {
    if (!ready) return;
    try {
      setNotice('');
      window.print();
    } catch {
      setNotice('浏览器无法打开打印窗口，请先下载文本。');
    }
  }

  return (
    <section className="sheet-export" data-testid="fact-sheet" aria-labelledby="sheet-heading">
      <div className="sheet-tools">
        <div>
          <h2 id="sheet-heading">事实单预览</h2>
          <p>{ready
            ? `有材料依据 ${sheet.facts.length} 项　本人回忆 ${sheet.memories.length} 项`
            : '确认内容后，可在本机保存一份副本。'}</p>
        </div>
        <div className="sheet-actions">
          <button className="field-action-button" type="button" data-testid="fact-sheet-download"
            onClick={download} disabled={!ready}>下载文本</button>
          <button className="field-action-button sheet-primary" type="button" data-testid="fact-sheet-print"
            onClick={print} disabled={!ready}>打印 / 另存为 PDF</button>
        </div>
      </div>
      {ready ? (
        <article className="sheet-document" data-testid="fact-sheet-preview" aria-label={title}>
          <header>
            <div>
              <p>{brand}</p>
              <h3>{title}</h3>
            </div>
            <p>{date}</p>
          </header>
          {sections(sheet).map(({ heading, rows }) => (
            <section key={heading}>
              <h4>{heading}</h4>
              <dl>{rows.map((row) => <DocumentRow key={row.key} row={row} />)}</dl>
            </section>
          ))}
          {sheet.gaps.length > 0 && (
            <section>
              <h4>{gapsHeading}</h4>
              <ul>{sheet.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
            </section>
          )}
          <footer>{footer}</footer>
        </article>
      ) : (
        <div className="sheet-empty" role="status">
          <p>{blocked}</p>
          {!demo && pending !== 'checking' && (
            <button type="button" onClick={() => onReview(pending === 'material' ? 'evidence' : 'fields')}>
              {pending === 'material' ? '返回凭证' : '前往字段核对'}
            </button>
          )}
        </div>
      )}
      {ready && (
        <div className="sheet-note">
          <p>仅保存上方单据。原文、文件名、订单号、流水号、选择理由、个人陈述和 AI 摘要均不附带。</p>
          <p>手填的商家、商品和日期会原样显示，分享前请检查个人信息。已保存的文件不会随修改更新。</p>
        </div>
      )}
      <p className="sheet-feedback" role="status">{ready && notice}</p>
    </section>
  );
}
