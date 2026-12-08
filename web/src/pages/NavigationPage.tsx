import { CampusMapEmbed } from '../components/CampusMapEmbed.tsx';
import { DashboardLayout } from '../components/DashboardLayout.tsx';

/**
 * Full-bleed Navigation Dashboard route.
 * Shares the exact same uniform DashboardLayout sidebar and top bar as every other tab.
 */
export function NavigationPage() {
  return (
    <DashboardLayout fullBleed>
      <div id="vit-map-frame" className="h-full w-full">
        <CampusMapEmbed hideTopBar />
      </div>
    </DashboardLayout>
  );
}
