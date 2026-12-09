const storageKey = 'vitsy-dashboard-preview';

export function initializeDashboardPreview() {
  const flag = new URLSearchParams(window.location.search).get('preview');
  if (flag === '1') sessionStorage.setItem(storageKey, '1');
  if (flag === '0') sessionStorage.removeItem(storageKey);
}

export function isDashboardPreview(search = '') {
  if (typeof window === 'undefined') return false;
  const flag = new URLSearchParams(search).get('preview');
  return flag !== null ? flag === '1' : sessionStorage.getItem(storageKey) === '1';
}

const messes = [
  { id: 'preview-mess-1', code: 'MH-Q', name: 'Q Block Special Mess', block: 'MH-Q', type: 'SPECIAL',
    timings: { breakfast: '07:00–09:00', lunch: '12:00–14:30', snacks: '16:30–17:30', dinner: '19:00–21:00' },
    queue: { estimatedWaitMinutes: 7, crowdLevel: 'LOW', sampleCount: 4 }, ratingSummary: { average: 4.1, reviewCount: 12 } },
  { id: 'preview-mess-2', code: 'MH-H', name: 'H Block Veg Mess', block: 'MH-H', type: 'VEG',
    timings: { breakfast: '07:00–09:00', lunch: '12:00–14:00', dinner: '19:00–21:00' },
    queue: { estimatedWaitMinutes: 14, crowdLevel: 'MEDIUM', sampleCount: 5 }, ratingSummary: { average: 4.0, reviewCount: 8 } },
];
const student = { id: 'preview-student', fullName: 'Aarav Sharma', branch: 'CSE', regNo: null };
const laundry = [
  { id: 'preview-laundry-1', name: 'Q Block Laundry', blockCode: 'MH-Q', availableMachines: 4, totalMachines: 8, status: 'AVAILABLE', source: 'AUTOMATED' },
  { id: 'preview-laundry-2', name: 'H Block Laundry', blockCode: 'MH-H', availableMachines: 0, totalMachines: 6, status: 'BUSY', source: 'MANUAL' },
];
const directory = [
  { id: 'preview-place-1', name: 'Central Library', category: 'LIBRARY', locationText: 'Dr. Periyar Central Library', openHours: '08:00–22:00', isAvailable: true },
  { id: 'preview-place-2', name: 'Foodys', category: 'CAFE', locationText: 'Near the main academic blocks', openHours: '09:00–20:00', isAvailable: true },
  { id: 'preview-place-3', name: 'Indoor Sports Centre', category: 'SPORTS_COURT', locationText: 'Sports Complex', openHours: '06:00–20:00', isAvailable: true },
];
const routes = [
  { id: 'preview-route-1', name: 'Main Gate Loop', origin: 'Main Gate', destination: 'Technology Tower', scheduleTimes: ['08:00', '09:30', '12:00', '16:00'] },
  { id: 'preview-route-2', name: 'Hostel Connector', origin: 'Hostel Blocks', destination: 'PRP', scheduleTimes: ['08:15', '10:00', '14:30'] },
];
const courses = [
  { id: 'preview-course-1', code: 'BCSE302L', title: 'Database Systems' },
  { id: 'preview-course-2', code: 'BCSE306L', title: 'Artificial Intelligence' },
];
const notes = [
  { id: 'preview-note-1', title: 'SQL joins and indexing', facultyName: 'Dr. Kavitha Nair', moduleTag: 'Module 3', fileUrl: '', upvoteCount: 8, course: courses[0], uploader: student },
  { id: 'preview-note-2', title: 'Search strategies', facultyName: 'Prof. Arvind Krishnan', moduleTag: 'Module 2', fileUrl: '', upvoteCount: 4, course: courses[1], uploader: student },
];
const groups = [
  { id: 'preview-group-1', name: 'Database revision circle', description: 'Work through joins and indexing problems before the quiz.', dayOfWeek: 1, startMinute: 600, endMinute: 660,
    location: 'Central Library', maxMembers: 8, course: courses[0], _count: { members: 3 } },
];
const lostFound = [
  { id: 'preview-report-1', kind: 'LOST', title: 'Blue lab notebook', description: 'Blue spiral notebook with a name label on the inside cover.',
    category: 'BOOKS', locationNote: 'Central Library', status: 'OPEN', reporter: student, building: null },
  { id: 'preview-report-2', kind: 'FOUND', title: 'Black headphone case', description: 'Found beside the benches outside PRP 214.',
    category: 'ELECTRONICS', locationNote: 'PRP Auditorium', status: 'MATCHED', reporter: student, building: null },
];
const marketplace = [
  { id: 'preview-listing-1', title: 'Data structures textbook', description: 'Used textbook with a few notes in the margins.',
    category: 'BOOKS', condition: 'GOOD', priceInr: 450, status: 'AVAILABLE', isExchange: false, seller: student },
  { id: 'preview-listing-2', title: 'Arduino starter kit', description: 'Happy to swap for a smaller electronics kit.',
    category: 'ELECTRONICS', condition: 'LIKE_NEW', priceInr: 0, status: 'AVAILABLE', isExchange: true, seller: student },
];
const projects = [
  { id: 'preview-project-1', title: 'Campus accessibility map', description: 'Help map accessible entrances and routes between academic blocks.',
    domain: 'DESIGN', skillsNeeded: ['Figma', 'Mapping'], teamSizeMax: 4, author: student, isOpen: true, _count: { interests: 2 } },
  { id: 'preview-project-2', title: 'Robotics club prototype', description: 'Build a line-following rover for the next club showcase.',
    domain: 'ROBOTICS', skillsNeeded: ['CAD', 'Arduino'], teamSizeMax: 5, author: student, isOpen: true, _count: { interests: 1 } },
];
const clubs = [
  { id: 'preview-club-1', name: 'IEEE Computer Society VIT', category: 'Technical',
    description: 'Student projects, coding workshops, and hackathons.', admin: student, _count: { events: 1 } },
  { id: 'preview-club-2', name: 'Music Club', category: 'Arts',
    description: 'Student bands, open mic nights, and campus concerts.', admin: student, _count: { events: 1 } },
];

function upcoming(days: number, hours = 0) {
  return new Date(Date.now() + days * 86_400_000 + hours * 3_600_000).toISOString();
}

function filterItems<T extends { title: string; description: string; category: string }>(items: readonly T[], params: URLSearchParams) {
  const category = params.get('category');
  const q = params.get('q')?.toLowerCase();
  return items.filter((item) =>
    (!category || item.category === category) && (!q || `${item.title} ${item.description}`.toLowerCase().includes(q)));
}

export function dashboardPreviewResponse(path: string, options: RequestInit): object | undefined {
  if (!path.startsWith('/api/') || !isDashboardPreview()) return undefined;
  const url = new URL(path, window.location.origin);
  const params = url.searchParams;
  const method = (options.method ?? 'GET').toUpperCase();
  if (method === 'POST' && url.pathname === '/api/v1/transport/cabs/compare') {
    const { drop } = JSON.parse(String(options.body ?? '{}')) as { drop?: { label: string } };
    const isStation = drop?.label.includes('Railway');
    const dist = isStation ? 2.48 : 6.4;
    const mins = isStation ? 9 : 20;
    const base = isStation ? 52 : 95;
    return {
      distanceKm: dist,
      estimatedDurationMinutes: mins,
      quotes: [
        { provider: 'Rapido', rideTier: 'Bike', estimatedFareInr: base, etaMinutes: 5, surgeMultiplier: 1, pricingSource: 'ESTIMATED_TARIFF', redirectUrl: 'https://www.rapido.bike/', isLowest: true },
        { provider: 'Red Taxi', rideTier: 'Bike Taxi', estimatedFareInr: base + 8, etaMinutes: 6, surgeMultiplier: 1, pricingSource: 'LIVE_WEBSITE', redirectUrl: 'https://www.redtaxi.co.in/vellore-bike-taxi', isLowest: false },
        { provider: 'Rapido', rideTier: 'Auto', estimatedFareInr: base + 28, etaMinutes: 6, surgeMultiplier: 1, pricingSource: 'ESTIMATED_TARIFF', redirectUrl: 'https://www.rapido.bike/', isLowest: false },
        { provider: 'Red Taxi', rideTier: 'Red Mini', estimatedFareInr: base + 34, etaMinutes: 7, surgeMultiplier: 1, pricingSource: 'LIVE_WEBSITE', redirectUrl: 'https://www.redtaxi.co.in/taxi-services-in-vellore', isLowest: false },
        { provider: 'Red Taxi', rideTier: 'Red Sedan', estimatedFareInr: base + 56, etaMinutes: 8, surgeMultiplier: 1, pricingSource: 'LIVE_WEBSITE', redirectUrl: 'https://www.redtaxi.co.in/taxi-services-in-vellore', isLowest: false },
        { provider: 'Maya Call Taxi', rideTier: 'Wagon R / Swift (Non-A/C)', estimatedFareInr: isStation ? 120 : 170, etaMinutes: 12, surgeMultiplier: 1, pricingSource: 'LIVE_WEBSITE', redirectUrl: 'https://mayacalltaxi.com/', isLowest: false },
        { provider: 'Maya Call Taxi', rideTier: 'Wagon R / Swift (A/C)', estimatedFareInr: isStation ? 120 : 175, etaMinutes: 12, surgeMultiplier: 1, pricingSource: 'LIVE_WEBSITE', redirectUrl: 'https://mayacalltaxi.com/', isLowest: false },
        { provider: 'Maya Call Taxi', rideTier: 'Tavera / Xylo (A/C)', estimatedFareInr: isStation ? 300 : 365, etaMinutes: 15, surgeMultiplier: 1, pricingSource: 'LIVE_WEBSITE', redirectUrl: 'https://mayacalltaxi.com/', isLowest: false },
      ],
    };
  }
  if (method !== 'GET') {
    if (/^\/api\/v1\/(academics|utilities|dining|services|events)(\/|$)/.test(url.pathname)) {
      throw new Error('This action is unavailable with preview data.');
    }
    return undefined;
  }
  switch (url.pathname) {
    case '/api/v1/dining/messes': return { messes };
    case '/api/v1/dining/mess-credits/listings': return { listings: [
      { id: 'preview-credit-1', mealType: 'DINNER', validDate: upcoming(1), creditsCount: 1, askingPriceInr: 75,
        notes: 'Can meet near the Q Block gate.', status: 'OPEN', mess: messes[0], seller: student, _count: { inquiries: 1 } },
    ] };
    case '/api/v1/services/laundry': return { facilities: laundry };
    case '/api/v1/services/directory': return { facilities: directory.filter((item) => !params.get('category') || item.category === params.get('category')) };
    case '/api/v1/transport/routes': return { routes };
    case '/api/v1/academics/courses': return { courses };
    case '/api/v1/academics/notes': return { notes };
    case '/api/v1/academics/study-groups': return { groups };
    case '/api/v1/academics/timetable/free-slots': return {
      hasTimetable: true,
      occupiedSlots: [
        { id: 'preview-class-1', course: courses[0], slotCode: 'A1', dayOfWeek: 1, startMinute: 480, endMinute: 530, roomCode: 'PRP-214', facultyName: 'Dr. Kavitha Nair' },
        { id: 'preview-class-2', course: courses[1], slotCode: 'D1', dayOfWeek: 1, startMinute: 660, endMinute: 710, roomCode: 'SJT-G04', facultyName: null },
      ],
      freeSlots: Number(params.get('minDurationMinutes') ?? 40) <= 130 ? [
        { dayOfWeek: 1, startMinute: 530, endMinute: 660, startLabel: '08:50', endLabel: '11:00',
          durationMinutes: 130, suggestedStudyGroups: groups, suggestedFacilities: directory.slice(0, 1) },
      ] : [],
    };
    case '/api/v1/utilities/lost-found': return { items: params.get('mine') ? [] :
      filterItems(lostFound, params).filter((item) => (!params.get('kind') || item.kind === params.get('kind')) && (!params.get('status') || item.status === params.get('status'))) };
    case '/api/v1/utilities/marketplace': return { items: params.get('mine') ? [] :
      filterItems(marketplace, params).filter((item) => (!params.get('kind') || item.isExchange === (params.get('kind') === 'EXCHANGE')) &&
        (!params.get('status') || item.status === params.get('status'))) };
    case '/api/v1/utilities/collaborators': return { posts: params.get('mine') ? [] : projects };
    case '/api/v1/events/clubs': return { clubs };
    case '/api/v1/events/meetups': return { meetups: [
      { id: 'preview-meetup-1', title: 'Library study circle', category: 'STUDY', location: 'Central Library', meetupAt: upcoming(2),
        maxPeople: 8, notes: 'Bring practice questions or a topic you want to review.', creator: student, _count: { participants: 3 } },
      { id: 'preview-meetup-2', title: 'Weekend football', category: 'HOBBY', location: 'Sports Complex', meetupAt: upcoming(4),
        maxPeople: 12, notes: 'Casual five-a-side for all skill levels.', creator: student, _count: { participants: 6 } },
    ] };
    case '/api/v1/events': return { events: [
      { id: 'preview-event-1', title: 'Campus Innovation Showcase', venue: 'PRP Auditorium', description: 'Student projects and live demos from campus teams.',
        startsAt: upcoming(2), endsAt: upcoming(2, 2), capacity: 120, seatsRemaining: 36, club: clubs[0], isInternalRegistration: true },
      { id: 'preview-event-2', title: 'An evening of live music', venue: 'Anna Auditorium', description: 'An open stage for student bands and solo performers.',
        startsAt: upcoming(3), endsAt: upcoming(3, 2), capacity: 160, seatsRemaining: 82, club: clubs[1], isInternalRegistration: true },
    ] };
    default: return undefined;
  }
}
