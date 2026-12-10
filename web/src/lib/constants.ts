export const CAMPUS_MAP_URL = '/campus-map/index.html';

export interface NavItem {
  id: string;
  label: string;
  to: string;
  description: string;
}

export const DASHBOARD_NAV_ITEMS: NavItem[] = [
  {
    id: 'overview',
    label: 'Overview',
    to: '/dashboard',
    description: 'Live campus modules & status summary',
  },
  {
    id: 'navigation',
    label: 'Navigation',
    to: '/dashboard/navigation',
    description: 'Interactive 3D VIT campus map, indoor TT/SJT/PRP & search',
  },
  {
    id: 'dining',
    label: 'Dining & Credits',
    to: '/dashboard/dining',
    description: 'Mess credit wallet, QR meal pass & menus',
  },
  {
    id: 'academics',
    label: 'Academics',
    to: '/dashboard/academics',
    description: 'CGPA, exam venues & faculty lookup',
  },
  {
    id: 'utilities',
    label: 'Utilities',
    to: '/dashboard/utilities',
    description: 'Marketplace, lost & found, collaborators & campus directory',
  },
  {
    id: 'transport',
    label: 'Transport',
    to: '/dashboard/transport',
    description: 'Airport & station cab fare comparison',
  },
  {
    id: 'events',
    label: 'Events & Clubs',
    to: '/dashboard/events',
    description: 'Club directory, RSVPs & OD passes',
  },
  {
    id: 'services',
    label: 'Laundry',
    to: '/dashboard/services',
    description: 'Hostel laundry room status & machine alerts',
  },
  {
    id: 'hostel',
    label: 'Hostel',
    to: '/dashboard/hostel',
    description: 'Hostel room cleaning & maintenance dispatch',
  },
  {
    id: 'ns-autofill',
    label: 'NS Autofill',
    to: '/dashboard/ns-autofill',
    description: 'Scan notice photos and autofill NS late-hour forms via Playwright',
  },
  {
    id: 'notifications',
    label: 'Alerts & Account',
    to: '/dashboard/notifications',
    description: 'Live announcements, VTOP sync & account session',
  },
];
