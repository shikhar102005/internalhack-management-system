import * as cheerio from 'cheerio';

const infrastructure = 'https://vit.ac.in/about/infrastructure/';
const campusGuide = 'https://blogs.vit.ac.in/vit-vellore-campus-facilities-a-students-complete-guide/';
const libraryPolicy = 'https://vit.ac.in/wp-content/uploads/2024/11/library-policy-2024.pdf';
const health = 'https://vit.ac.in/campuslife/healthservices';
const sports = 'https://vit.ac.in/campuslife/sports';
const swimming = 'https://vit.ac.in/swimming';
const hostels = 'https://vit.ac.in/campuslife/hostels';
const amenities = 'https://ebooks.vit.ac.in/hr/Benefits-Extended/files/basic-html/page4.html';
const hoursUnpublished = 'Hours not published by VIT';

export const directoryCategories = [
  'CAFE', 'SPORTS_COURT', 'GYM', 'ATM', 'MEDICAL', 'LIBRARY', 'OTHER',
  'ACADEMIC', 'AUDITORIUM', 'STUDENT_SERVICES', 'HOSTEL',
] as const;
type Category = (typeof directoryCategories)[number];

function location(id: string, name: string, category: Category, locationText: string, sourceUrl: string, options?: {
  openHours?: string;
  isAvailable?: boolean;
  mapLabel?: string;
  aliases?: string[];
}) {
  return {
    id: 'vit-' + id, name, category, locationText, sourceUrl,
    openHours: options?.openHours ?? hoursUnpublished,
    isAvailable: options?.isAvailable ?? null,
    mapLabel: (options?.mapLabel ?? name) + ', VIT Vellore',
    aliases: options?.aliases ?? [],
    building: null,
  };
}

const directory = [
  location('library', 'Periyar EVR Central Library', 'LIBRARY', 'Central Library', libraryPolicy, {
    openHours: 'Mon–Fri 7:30 AM–12:30 AM · Weekends 9 AM–8 PM · Exam weekends until 12:30 AM · Holidays 9 AM–6 PM',
    aliases: ['library', 'central library'],
  }),
  location('health', 'VIT Health Centre', 'MEDICAL', 'Dr. A. L. Mudaliar Block', health, {
    openHours: '24 hours daily for primary care', isAvailable: true, aliases: ['clinic', 'hospital', 'Narayani'],
  }),
  location('sjt', 'Silver Jubilee Tower', 'ACADEMIC', 'SJT', infrastructure, { aliases: ['SJT'] }),
  location('tt', 'Technology Tower', 'ACADEMIC', 'TT', infrastructure, { aliases: ['TT'] }),
  location('prp', 'Pearl Research Park', 'ACADEMIC', 'PRP Block', campusGuide, { aliases: ['PRP'] }),
  location('anna-audi', 'Anna Auditorium', 'AUDITORIUM', 'Beside the basketball and volleyball courts', infrastructure, { aliases: ['Anna Audi'] }),
  location('main-building', 'Dr. M. G. R. Block', 'ACADEMIC', 'Main Building', infrastructure, { aliases: ['MB', 'Main Building', 'MGR'] }),
  location('smv', 'Sir M. Visvesvaraya Building', 'ACADEMIC', 'SMV', infrastructure, { aliases: ['SMV', 'Sri M Vishweshwaraiah'] }),
  location('gdn', 'G. D. Naidu Block', 'ACADEMIC', 'GDN', infrastructure, { aliases: ['GDN', 'GD Naidu'] }),
  location('gandhi', 'Gandhi Block', 'ACADEMIC', 'Gandhi Block', infrastructure, { aliases: ['Gandhi'] }),
  location('hexagon', 'Hexagon Building', 'ACADEMIC', 'Research area', campusGuide),
  location('cbmr', 'Centre for Bio-Medical Research', 'ACADEMIC', 'CBMR Block', infrastructure, { aliases: ['CBMR'] }),
  location('cdmm', 'Centre for Disaster Mitigation and Management', 'ACADEMIC', 'CDMM Building', infrastructure, { aliases: ['CDMM'] }),
  location('cts', 'Centre for Technical Support', 'ACADEMIC', 'CTS', infrastructure, { aliases: ['CTS'] }),
  location('mudaliar', 'Dr. A. L. Mudaliar Block', 'ACADEMIC', 'Health Centre building', infrastructure, { aliases: ['AL Mudaliar'] }),
  location('structural-lab', 'Structural Engineering Laboratory', 'ACADEMIC', 'Academic campus', infrastructure),
  location('reddy-audi', 'Dr. M. Channa Reddy Auditorium', 'AUDITORIUM', 'Main Building', infrastructure, { aliases: ['Chenna Reddy', 'MCR'] }),
  location('rajaji', 'Rajaji Hall', 'AUDITORIUM', 'Main Building', 'https://vit.ac.in/about/infrastructure/Main-building', { mapLabel: 'Dr. M. G. R. Block' }),
  location('kamaraj', 'Kamaraj Auditorium', 'AUDITORIUM', 'Conference facilities', infrastructure),
  location('pharmacy', 'VIT Health Centre Pharmacy', 'MEDICAL', 'Health Centre ground floor', campusGuide, {
    mapLabel: 'VIT Health Centre', openHours: '24 hours daily', isAvailable: true,
  }),
  location('food-court', 'Campus Food Court', 'CAFE', 'Hostel area', hostels),
  location('gdn-canteen', 'G. D. Naidu Block Canteen', 'CAFE', 'G. D. Naidu Block', infrastructure, { mapLabel: 'G. D. Naidu Block' }),
  location('sjt-canteen', 'Silver Jubilee Tower Canteen', 'CAFE', 'Silver Jubilee Tower', infrastructure, { mapLabel: 'Silver Jubilee Tower' }),
  location('tt-canteen', 'Technology Tower Canteen', 'CAFE', 'Near Technology Tower', infrastructure),
  location('night-canteens', 'Hostel Night Canteens', 'CAFE', 'Hostel dining', hostels, {
    openHours: 'Night service 10:30 PM–12:30 AM', mapLabel: 'VIT Campus Food Court',
  }),
  location('shopping', 'VIT Shopping Complex', 'STUDENT_SERVICES', 'Campus shopping complex', sports),
  location('post', 'VIT Campus Post Office', 'STUDENT_SERVICES', 'Campus services', amenities),
  location('bank-atm', 'Campus Bank and ATM', 'ATM', 'Campus services', amenities),
  location('student-welfare', 'Office of Students’ Welfare', 'STUDENT_SERVICES', 'Student support', campusGuide, { aliases: ['OSW', 'student welfare'] }),
  location('wellbeing', 'Centre for VIT Happiness and Well Being', 'STUDENT_SERVICES', 'Student support', campusGuide, { aliases: ['counselling'] }),
  location('men-hostel', 'Men’s Hostel', 'HOSTEL', 'Men’s hostel zone', hostels, { aliases: ['mens hostel'] }),
  location('women-hostel', 'Women’s Hostel', 'HOSTEL', 'Women’s hostel zone', hostels, { aliases: ['ladies hostel', 'womens hostel'] }),
  location('gym', 'Sports Department Gymnasium', 'GYM', 'VIT Shopping Complex', sports, { mapLabel: 'VIT Shopping Complex', aliases: ['FITTY', 'gym'] }),
  location('snooker', 'Snooker Hall', 'SPORTS_COURT', 'VIT Shopping Complex', sports, { mapLabel: 'VIT Shopping Complex' }),
  location('men-pool', 'Men’s Swimming Pool', 'SPORTS_COURT', 'Men’s sports facilities', swimming, {
    openHours: 'Daily 6:30 AM–7:30 PM', aliases: ['aquatics', 'pool'],
  }),
  location('women-pool', 'Women’s Swimming Pool', 'SPORTS_COURT', 'Women’s Hostel premises', swimming, {
    openHours: 'Daily 6:30 AM–7:30 PM', aliases: ['aquatics', 'pool'],
  }),
  location('track', 'Athletics Track and Field', 'SPORTS_COURT', '400 m athletics track', sports, { aliases: ['stadium', 'running track'] }),
  location('soccer', 'Soccer Fields', 'SPORTS_COURT', 'Outdoor sports grounds', sports, { aliases: ['football'] }),
  location('cricket', 'Cricket Grounds', 'SPORTS_COURT', 'Outdoor sports grounds', sports),
  location('basketball', 'Basketball Courts', 'SPORTS_COURT', 'Outdoor courts', sports),
  location('tennis', 'Tennis Courts', 'SPORTS_COURT', 'Outdoor courts', sports),
  location('volleyball', 'Volleyball Courts', 'SPORTS_COURT', 'Outdoor courts', sports),
  location('badminton', 'Badminton Courts', 'SPORTS_COURT', 'Indoor and outdoor sports courts', sports),
  location('hockey', 'Hockey Fields', 'SPORTS_COURT', 'Outdoor sports grounds', sports),
  location('handball', 'Handball Courts', 'SPORTS_COURT', 'Outdoor courts', sports),
  location('throwball', 'Throwball Courts', 'SPORTS_COURT', 'Outdoor courts', sports),
  location('table-tennis', 'Table Tennis', 'SPORTS_COURT', 'Indoor sports facilities', sports),
];

const buildingIds: Record<string, string> = {
  'Dr.M.G.R Block': 'vit-main-building', 'Silver Jubilee Tower': 'vit-sjt', 'Technology Tower': 'vit-tt',
  'Sri.M.Vishweshwaraiah Building': 'vit-smv', CBMR: 'vit-cbmr', 'G.D. Naidu Block': 'vit-gdn',
  'CDMM Building': 'vit-cdmm', 'Centre for Technical Support': 'vit-cts', 'A.L. Mudaliar Block': 'vit-mudaliar',
  'Structural Engineering Laboratory': 'vit-structural-lab', 'Gandhi Block': 'vit-gandhi', 'PRP Block': 'vit-prp',
};
async function fetchVitText(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(4500) });
  if (!response.ok) throw new Error('VIT page unavailable');
  return cheerio.load(await response.text());
}

async function refreshDirectory() {
  const [blocks, pool] = await Promise.allSettled([fetchVitText(infrastructure), fetchVitText(swimming)]);
  const buildingLinks = new Map<string, string>();
  if (blocks.status === 'fulfilled') {
    const $ = blocks.value;
    $('a[href]').each((_, anchor) => {
      const id = buildingIds[$(anchor).text().replace(/\s+/g, ' ').trim()];
      if (!id) return;
      const url = new URL($(anchor).attr('href') ?? '', infrastructure);
      if (url.origin === 'https://vit.ac.in' && url.pathname.startsWith('/about/infrastructure/')) {
        buildingLinks.set(id, url.href);
      }
    });
  }
  const poolHours = pool.status === 'fulfilled'
    ? pool.value('p').text().match(/open from\s+(\d{1,2})[.:](\d{2})\s*([AP]M)\s+to\s+(\d{1,2})[.:](\d{2})\s*([AP]M)\s+every day/i)
    : null;
  return directory.map((place) => ({
    ...place,
    sourceUrl: buildingLinks.get(place.id) ?? place.sourceUrl,
    openHours: poolHours && place.sourceUrl === swimming
      ? `Daily ${poolHours[1]}:${poolHours[2]} ${poolHours[3]}–${poolHours[4]}:${poolHours[5]} ${poolHours[6]}`
      : place.openHours,
  }));
}

let cached: { expiresAt: number; places: ReturnType<typeof location>[] } | undefined;
let inFlight: Promise<ReturnType<typeof location>[]> | undefined;

export async function listVitDirectory() {
  if (cached && cached.expiresAt > Date.now()) return cached.places;
  inFlight ??= refreshDirectory().catch(() => directory).then((places) => {
    cached = { places, expiresAt: Date.now() + 12 * 60 * 60 * 1000 };
    return places;
  }).finally(() => { inFlight = undefined; });
  return await inFlight;
}
