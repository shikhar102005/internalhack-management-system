import { FluidGrid } from './landing/FluidGrid.tsx';
import '../route-loading.css';

export function RouteLoading({ standalone = false }: { standalone?: boolean }) {
  return (
    <div className={standalone ? 'route-loading-stage' : 'route-loading-inline'}>
      {standalone && <FluidGrid />}
      <div className="route-loading-panel" role="status">
        <span className="route-loading-tiles" aria-hidden="true"><i /><i /><i /></span>
        <strong>Loading VITSY…</strong>
      </div>
    </div>
  );
}
