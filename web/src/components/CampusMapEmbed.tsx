import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Accessibility,
  Compass,
  Route,
  X,
} from 'lucide-react';
import {
  apiRequest,
  type BuildingRecord,
  type IndoorRouteResponse,
  type NavigationConfigResponse,
  type NavNodeRecord,
} from '../lib/api.ts';
import { CAMPUS_MAP_URL } from '../lib/constants.ts';

interface CampusMapEmbedProps {
  menuToggle?: ReactNode;
  onMapUrlChange?: (url: string) => void;
}

/**
 * Full-bleed navigation workspace embedding the local self-hosted VIT campus map,
 * paired with an optional collapsible Indoor A* Assist drawer backed by Fastify APIs.
 */
export function CampusMapEmbed({ menuToggle, onMapUrlChange }: CampusMapEmbedProps) {
  const [searchParams] = useSearchParams();
  const [mapUrl, setMapUrl] = useState<string>(CAMPUS_MAP_URL);
  const [loaded, setLoaded] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  // Indoor A* Assist state (optional drawer; never blocks the campus map viewport)
  const [buildings, setBuildings] = useState<BuildingRecord[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>('PRP');
  const [nodes, setNodes] = useState<NavNodeRecord[]>([]);
  const [fromNodeId, setFromNodeId] = useState<string>('');
  const [toNodeId, setToNodeId] = useState<string>('');
  const [accessibleOnly, setAccessibleOnly] = useState<boolean>(false);
  const [routeResult, setRouteResult] = useState<IndoorRouteResponse | null>(null);
  const [assistError, setAssistError] = useState<string>('');
  const [routingBusy, setRoutingBusy] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    apiRequest<NavigationConfigResponse>('/api/v1/navigation/config')
      .then((cfg) => {
        if (active && cfg.mapUrl) {
          setMapUrl(cfg.mapUrl);
          onMapUrlChange?.(cfg.mapUrl);
        }
      })
      .catch(() => {
        // Keep CAMPUS_MAP_URL default so map always opens immediately
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!drawerOpen || buildings.length > 0) return;
    let active = true;
    apiRequest<{ buildings: BuildingRecord[] }>('/api/v1/navigation/buildings')
      .then((res) => {
        if (!active) return;
        setBuildings(res.buildings);
        if (res.buildings[0]) {
          setSelectedCode(res.buildings[0].code);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setAssistError(err instanceof Error ? err.message : 'Unable to load indoor blocks');
        }
      });
    return () => {
      active = false;
    };
  }, [drawerOpen, buildings.length]);

  useEffect(() => {
    if (!drawerOpen || !selectedCode) return;
    let active = true;
    apiRequest<{
      building: Omit<BuildingRecord, 'floors'> & {
        floors: Array<{ floorNumber: number; label: string; nodes: NavNodeRecord[] }>;
      };
    }>(`/api/v1/navigation/buildings/${encodeURIComponent(selectedCode)}/floors`)
      .then((res) => {
        if (!active) return;
        const flattened = res.building.floors.flatMap((floor) =>
          (floor.nodes ?? []).map((n) => ({
            ...n,
            floorNumber: floor.floorNumber,
            floorLabel: floor.label,
          }))
        );
        setNodes(flattened);
        const defaultStart =
          flattened.find((n) => n.type === 'ENTRANCE') ?? flattened[0] ?? null;
        const defaultEnd =
          flattened.find((n) => ['ROOM', 'LAB', 'FACULTY_CABIN'].includes(n.type)) ??
          flattened[flattened.length - 1] ??
          null;
        setFromNodeId(defaultStart?.id ?? '');
        setToNodeId(defaultEnd?.id ?? '');
      })
      .catch((err: unknown) => {
        if (active) {
          setAssistError(err instanceof Error ? err.message : 'Unable to load floor nodes');
        }
      });
    return () => {
      active = false;
    };
  }, [drawerOpen, selectedCode]);

  async function handleComputeRoute() {
    if (!fromNodeId || !toNodeId) return;
    setRoutingBusy(true);
    setAssistError('');
    try {
      const result = await apiRequest<IndoorRouteResponse>(
        `/api/v1/navigation/route?fromNodeId=${encodeURIComponent(fromNodeId)}&toNodeId=${encodeURIComponent(toNodeId)}&accessibleOnly=${String(accessibleOnly)}`
      );
      setRouteResult(result);
    } catch (err: unknown) {
      setAssistError(err instanceof Error ? err.message : 'Could not compute indoor route');
    } finally {
      setRoutingBusy(false);
    }
  }

  const poiParam = searchParams.get('poi');
  const qParam = searchParams.get('q');
  const routeParam = searchParams.get('route');

  const effectiveMapUrl = (() => {
    const query = new URLSearchParams();
    if (poiParam) query.set('id', poiParam);
    if (qParam) query.set('q', qParam);
    if (routeParam) query.set('route', routeParam);
    const qs = query.toString();
    if (!qs) return mapUrl;
    return `${mapUrl}${mapUrl.includes('?') ? '&' : '?'}${qs}`;
  })();

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#08080a]">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[#272730] bg-[#08080a] px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {menuToggle}
          <div className="flex items-center gap-2">
            <Compass className="h-4 w-4 shrink-0 text-[#4ca1fe]" aria-hidden="true" />
            <span className="truncate text-sm font-semibold text-white">
              VIT Vellore Campus Map
            </span>
          </div>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!loaded && (
          <div
            aria-live="polite"
            className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#08080a]/95 p-6 text-center"
          >
            <div className="h-9 w-9 animate-pulse rounded-full border border-[#3f3f4d] bg-[#0c0c0f]" />
            <p className="text-sm font-medium text-white">
              Loading interactive VIT campus map…
            </p>
            <p className="max-w-md text-xs text-[#9e9eae]">
              3D buildings, classroom search, hostel layers, and mess markers load directly inside this view.
            </p>
          </div>
        )}

        <iframe
          key={effectiveMapUrl}
          src={effectiveMapUrl}
          title="VIT Map - Vellore campus"
          allow="geolocation; fullscreen; clipboard-write"
          loading="eager"
          referrerPolicy="no-referrer-when-downgrade"
          onLoad={() => setLoaded(true)}
          className="h-full w-full border-0 bg-[#08080a]"
        />

        {drawerOpen && (
          <aside
            aria-label="Indoor A* Pathfinding Assistant"
            className="vitsy-modal absolute right-3 top-3 bottom-3 z-20 flex w-[min(360px,calc(100%-24px))] flex-col overflow-hidden rounded-lg border-2 border-[#111] bg-[#fffdfa] text-[#111] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b-2 border-[#111] bg-[#ffdb40] px-4 py-3">
              <div className="flex items-center gap-2">
                <Route className="h-4 w-4 text-[#111]" aria-hidden="true" />
                <h2 className="font-anton text-sm tracking-wide text-[#111]">Indoor Floor A* Assist</h2>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close Indoor A* drawer"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border-2 border-[#111] bg-[#fffdfa] text-[#111] hover:bg-[#e8ebff]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              <p className="text-[#494556]">
                Query step-by-step lift or stair directions from our campus PostgreSQL graph alongside the live 3D map.
              </p>

              <div className="space-y-1.5">
                <label htmlFor="assist-block" className="block font-semibold text-[#111]">
                  Building
                </label>
                <select
                  id="assist-block"
                  value={selectedCode}
                  onChange={(e) => {
                    setAssistError('');
                    setRouteResult(null);
                    setSelectedCode(e.target.value);
                  }}
                  className="h-9 w-full rounded-md border-2 border-[#111] bg-white px-2.5 text-sm text-[#111]"
                >
                  {buildings.length > 0 ? (
                    buildings.map((b) => (
                      <option key={b.id} value={b.code}>
                        {b.code} — {b.name}
                      </option>
                    ))
                  ) : (
                    <option value="PRP">PRP — Pearl Research Park</option>
                  )}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="assist-from" className="block font-semibold text-[#111]">
                  Start Node
                </label>
                <select
                  id="assist-from"
                  value={fromNodeId}
                  onChange={(e) => setFromNodeId(e.target.value)}
                  className="h-9 w-full rounded-md border-2 border-[#111] bg-white px-2.5 text-sm text-[#111]"
                >
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.code} · {n.label} ({n.floorLabel})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="assist-to" className="block font-semibold text-[#111]">
                  Destination Node
                </label>
                <select
                  id="assist-to"
                  value={toNodeId}
                  onChange={(e) => setToNodeId(e.target.value)}
                  className="h-9 w-full rounded-md border-2 border-[#111] bg-white px-2.5 text-sm text-[#111]"
                >
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.code} · {n.label} ({n.floorLabel})
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-[#111]">
                <input
                  type="checkbox"
                  checked={accessibleOnly}
                  onChange={(e) => setAccessibleOnly(e.target.checked)}
                  className="h-4 w-4 rounded border-[#111] bg-white accent-[#2563eb]"
                />
                <Accessibility className="h-3.5 w-3.5 text-[#2563eb]" aria-hidden="true" />
                <span>Accessible lift-only route</span>
              </label>

              <button
                type="button"
                disabled={routingBusy || !fromNodeId || !toNodeId}
                onClick={handleComputeRoute}
                className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-md border-2 border-[#111] bg-[#4ca1fe] px-3 text-xs font-bold text-[#111] transition-colors duration-150 hover:bg-[#74b6ff] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {routingBusy ? 'Computing A* Route…' : 'Compute Indoor Route'}
              </button>

              {assistError && (
                <p role="alert" className="rounded border-2 border-[#b91c1c] bg-[#fef2f2] p-2.5 text-[#991b1b]">
                  {assistError}
                </p>
              )}

              {routeResult && (
                <div className="space-y-2.5 border-t-2 border-[#111] pt-3">
                  <div className="flex items-center justify-between font-mono-tabular font-semibold text-[#111]">
                    <span>{routeResult.totalDistanceMeters} m</span>
                    <span className="text-[#494556]">~{routeResult.estimatedWalkSeconds}s walk</span>
                  </div>
                  <ol className="list-decimal space-y-2 pl-4 text-[#374151]">
                    {routeResult.steps.map((step, idx) => (
                      <li key={`${step.fromNode.id}-${step.toNode.id}-${idx}`}>
                        <span className="font-medium text-[#111]">{step.instruction}</span>
                        <span className="ml-1.5 font-mono-tabular text-[11px] text-[#64748b]">
                          ({step.distanceMeters}m)
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
