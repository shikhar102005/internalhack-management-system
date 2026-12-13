import { Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DashboardPage } from '../components/DashboardPage.tsx';
import { HostelWhatsAppDevice } from '../components/HostelWhatsAppDevice.tsx';

export function HostelReconnectPage() {
  return (
    <main className="dashboard-shell hostel-reconnect-page">
      <DashboardPage title="Reconnect WhatsApp" icon={Smartphone} color="green">
        <HostelWhatsAppDevice qrOnly />
        <Link className="dash-button justify-self-start" to="/dashboard/hostel">Back to Hostel</Link>
      </DashboardPage>
    </main>
  );
}
