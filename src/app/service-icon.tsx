export type BuyerService = 'story' | 'materials' | 'fields' | 'result';

export function ServiceIcon({ service }: { service: BuyerService }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {service === 'story' ? <path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Zm3 5h8M8 13h5" />
      : service === 'materials' ? <><path d="M4 7V4h6l2 3h8v13H4Z" /><path d="M8 11h8m-8 4h5" /></>
      : service === 'fields' ? <><path d="M5 3h14v18H5Zm3 5 1.5 1.5L12 7m1 2h3M8 15l1.5 1.5L12 14m1 2h3" /></>
      : <><path d="M6 3h9l4 4v14H6Zm9 0v5h4M9 12h7m-7 4h5" /></>}
  </svg>;
}
