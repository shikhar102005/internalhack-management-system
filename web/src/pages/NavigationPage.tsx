import { useState } from 'react';
import { ExternalLink, Layers, RefreshCw } from 'lucide-react';
import { CampusMapEmbed } from '../components/CampusMapEmbed.tsx';
import { DashboardLayout } from '../components/DashboardLayout.tsx';
import { CAMPUS_MAP_URL } from '../lib/constants.ts';

/**
 * Full-bleed Navigation Dashboard route.
 * Shares the exact same uniform DashboardLayout sidebar and top bar as every other tab.
 */
export function NavigationPage() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [mapUrl, setMapUrl] = useState(CAMPUS_MAP_URL);

  const navActions = (
    <>
      <button
        type="button"
        onClick={() => setDrawerOpen((prev) => !prev)}
        aria-expanded={drawerOpen}
        className={`vitsy-btn inline-flex h-8 cursor-pointer items-center gap-1.5 rounded border px-2.5 text-xs font-semibold ${
          drawerOpen
            ? 'border-[#2b6be0] bg-[#0d1f3a] text-[#90c7ff]'
            : 'border-[#3f3f4d] bg-[#0c0c0f] text-white hover:border-[#2b6be0]'
        }`}
      >
        <Layers className="h-3.5 w-3.5 text-[#4ca1fe]" aria-hidden="true" />
        <span className="hidden sm:inline">Indoor A* Assist</span>
        <span className="sm:hidden">A*</span>
      </button>

      <button
        type="button"
        onClick={() => setIframeKey((k) => k + 1)}
        aria-label="Reload campus map"
        title="Reload map"
        className="vitsy-btn inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded border border-[#3f3f4d] bg-[#0c0c0f] text-[#d4d4dc] hover:border-white hover:text-white"
      >
        <RefreshCw className="h-3.5 w-3.5" />
      </button>

      <a
        href={mapUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="vitsy-btn hidden h-8 cursor-pointer items-center gap-1.5 rounded border border-[#3f3f4d] bg-[#0c0c0f] px-2.5 text-xs font-semibold text-white hover:border-[#fdd633] sm:inline-flex"
      >
        <span>Open in New Tab</span>
        <ExternalLink className="h-3.5 w-3.5 text-[#fdd633]" aria-hidden="true" />
      </a>
    </>
  );

  return (
    <DashboardLayout fullBleed topBarActions={navActions}>
      <div id="vit-map-frame" className="h-full w-full">
        <CampusMapEmbed
          hideTopBar
          drawerOpenExternal={drawerOpen}
          iframeKeyExternal={iframeKey}
          onMapUrlChange={setMapUrl}
        />
      </div>
    </DashboardLayout>
  );
}
