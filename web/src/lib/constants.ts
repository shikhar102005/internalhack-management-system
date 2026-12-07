export const CAMPUS_MAP_URL = 'https://vit-map.vercel.app';

export interface NavSectionItem {
  id: string;
  label: string;
  to: string;
  description: string;
}

export const DASHBOARD_NAV_ITEMS: readonly NavSectionItem[] = [
  {
    id: 'navigation',
    label: 'Navigation',
    to: '/dashboard/navigation',
    description: 'Interactive 3D campus map & building search',
  },
  {
    id: 'overview',
    label: 'Overview',
    to: '/dashboard',
    description: 'Today across VIT Vellore modules',
  },
  {
    id: 'dining',
    label: 'Dining & Credits',
    to: '/dashboard/dining',
    description: 'Mess queues, menus, and Mess Credit coordination',
  },
  {
    id: 'academics',
    label: 'Academics',
    to: '/dashboard/academics',
    description: 'Shared notes, study groups, and free-slot detector',
  },
  {
    id: 'utilities',
    label: 'Utilities',
    to: '/dashboard/utilities',
    description: 'Lost & Found matcher, marketplace, and teammates',
  },
  {
    id: 'transport',
    label: 'Transport',
    to: '/dashboard/transport',
    description: 'Cab fare comparison and campus route timetables',
  },
  {
    id: 'events',
    label: 'Events & Clubs',
    to: '/dashboard/events',
    description: 'Campus events, registrations, and student meetups',
  },
  {
    id: 'services',
    label: 'Laundry & Directory',
    to: '/dashboard/services',
    description: 'Machine availability and campus facility directory',
  },
  {
    id: 'notifications',
    label: 'Alerts & Account',
    to: '/dashboard/notifications',
    description: '2-tier requirement alerts and Supabase session',
  },
];
