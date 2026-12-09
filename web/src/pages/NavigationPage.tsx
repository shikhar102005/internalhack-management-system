import { CampusMapEmbed } from '../components/CampusMapEmbed.tsx';
import { DashboardLayout } from '../components/DashboardLayout.tsx';

export function NavigationPage() {
  return (
    <DashboardLayout fullBleed>
      {(menuToggle) => <CampusMapEmbed menuToggle={menuToggle} />}
    </DashboardLayout>
  );
}
