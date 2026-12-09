import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, type LucideIcon } from 'lucide-react';

export type DashboardColor = 'blue' | 'pink' | 'yellow' | 'green';

export function DashboardPage({ title, icon: Icon, color = 'blue', className = '', action, children }: {
  title: string; icon: LucideIcon; color?: DashboardColor; className?: string; action?: ReactNode; children: ReactNode;
}) {
  return (
    <div className={`dash-page dash-theme-${color}${className ? ' ' + className : ''}`}>
      <header className="dash-page-title">
        <div><Icon aria-hidden="true" /><h1>{title}</h1></div>
        {action}
      </header>
      {children}
    </div>
  );
}

export function DashboardTabs<T extends string>({ tabs, selected, onSelect, label }: {
  tabs: readonly { id: T; label: string }[]; selected: T; onSelect: (tab: T) => void; label: string;
}) {
  return <nav className="dash-tabs" aria-label={label}>
    {tabs.map((tab) => (
      <button type="button" key={tab.id} aria-current={selected === tab.id ? 'page' : undefined} onClick={() => onSelect(tab.id)}>
        {tab.label}
      </button>
    ))}
  </nav>;
}

function subscribeToViewport(listener: () => void) {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

function getPageSize() {
  if (window.innerWidth < 720 || window.innerHeight < 610) return 1;
  return window.innerHeight < 815 ? 2 : 4;
}

function isNarrowViewport() {
  return window.innerWidth < 720;
}

export function DashboardPages<T>({ items, renderItem, empty, label, limit, desktopSize, compact = false }: {
  items: readonly T[]; renderItem: (item: T) => ReactNode; empty?: ReactNode; label: string; limit?: number; desktopSize?: number; compact?: boolean;
}) {
  const preferredSize = useSyncExternalStore(subscribeToViewport, getPageSize, () => desktopSize ?? 2);
  const narrow = useSyncExternalStore(subscribeToViewport, isNarrowViewport, () => false);
  const effectivePreferred = desktopSize && !narrow ? desktopSize : preferredSize;
  const pageSize = Math.min(effectivePreferred, limit ?? effectivePreferred);
  const [index, setIndex] = useState(0);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(index, pageCount - 1);
  if (!items.length) return empty ? <div className="dash-empty">{empty}</div> : null;
  return (
    <div className="dash-pages">
      <div className={`dash-cards${compact ? ' dash-cards-single' : ''}`}>
        {items.slice(page * pageSize, (page + 1) * pageSize).map(renderItem)}
      </div>
      {pageCount > 1 && <nav className="dash-pagination" aria-label={label + ' pagination'}>
        <button type="button" className="dash-button" onClick={() => setIndex(page - 1)} disabled={page === 0} aria-label={`Previous ${label} page`}><ArrowLeft aria-hidden="true" /></button>
        <span aria-live="polite">{page + 1} / {pageCount}</span>
        <button type="button" className="dash-button" onClick={() => setIndex(page + 1)} disabled={page === pageCount - 1} aria-label={`Next ${label} page`}><ArrowRight aria-hidden="true" /></button>
      </nav>}
    </div>
  );
}

export function dashboardError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : '';
  return message && !message.includes('\n') && !message.includes('prisma.') ? message : fallback;
}
