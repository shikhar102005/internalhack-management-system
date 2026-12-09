import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';

export type MealType = 'BREAKFAST' | 'LUNCH' | 'SNACKS' | 'DINNER';

export interface FallbackMess {
  id: string;
  code: string;
  name: string;
  block: string;
  type: 'VEG' | 'NON_VEG' | 'SPECIAL' | 'PAID' | 'FOOD_PARK' | 'RESTAURANT';
  timings: Record<string, string>;
  mapPoiId: string | undefined;
  createdAt: Date;
  queue: {
    messId: string;
    estimatedWaitMinutes: number;
    crowdLevel: 'LOW' | 'MEDIUM' | 'HIGH';
    sampleCount: number;
    lastUpdatedAt: Date | null;
  };
  ratingSummary: {
    average: number | null;
    reviewCount: number;
  };
}

export interface FallbackMenuEntry {
  id: string;
  messId: string;
  dayOfWeek: number;
  mealType: MealType;
  items: string[];
}

export const MESS_MAP_POI_BY_CODE: Record<string, string> = {
  'L-PAID': 'r21136436',
  'K-PAID': 'r21136438',
  'F-PAID': 'w556539007',
  'T-PAID': 'w1432256651',
  'DARLING-SPEC': 'n14023423026',
  'ZENITH-NV': 'mh-nonveg-mess',
  'DARLING-FC': 'w556538991',
  'FOOD-PARK': 'n1619805362',
  'GDN-CANTEEN': 'n1079605259',
  'DOMINOS-SJT': 'dominos-sjt',
  'DC-BAKERY': 'w556538990',
  'MADRAS-COFFEE': 'madras-cafe',
  'GOOD-VIBES': 'w556539007',
  'NESCAFE-SJT': 'n2538159921',
  'SRRC-DINING': 'n14023423026',
};

const PAID_TIMINGS = {
  breakfast: '07:00 - 09:30',
  lunch: '12:00 - 14:30',
  snacks: '16:30 - 18:00',
  dinner: '19:30 - 21:45',
};

const REGULAR_TIMINGS = {
  breakfast: '07:00 - 09:00',
  lunch: '12:00 - 14:15',
  snacks: '16:30 - 17:45',
  dinner: '19:30 - 21:30',
};

const NOW = new Date();

export const FALLBACK_MESSES: FallbackMess[] = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    code: 'L-PAID',
    name: 'L-Block Paid Mess',
    block: 'MH-L Block',
    type: 'PAID',
    timings: PAID_TIMINGS,
    mapPoiId: MESS_MAP_POI_BY_CODE['L-PAID'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000001',
      estimatedWaitMinutes: 6,
      crowdLevel: 'LOW',
      sampleCount: 4,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.3, reviewCount: 18 },
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    code: 'K-PAID',
    name: 'K-Block Paid Mess',
    block: 'MH-K Block',
    type: 'PAID',
    timings: PAID_TIMINGS,
    mapPoiId: MESS_MAP_POI_BY_CODE['K-PAID'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000002',
      estimatedWaitMinutes: 10,
      crowdLevel: 'MEDIUM',
      sampleCount: 6,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.2, reviewCount: 14 },
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    code: 'F-PAID',
    name: 'F-Block Paid Mess',
    block: 'LH-F Block',
    type: 'PAID',
    timings: PAID_TIMINGS,
    mapPoiId: MESS_MAP_POI_BY_CODE['F-PAID'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000003',
      estimatedWaitMinutes: 5,
      crowdLevel: 'LOW',
      sampleCount: 3,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.4, reviewCount: 12 },
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    code: 'T-PAID',
    name: 'T-Block Paid Mess',
    block: 'MH-T Block',
    type: 'PAID',
    timings: PAID_TIMINGS,
    mapPoiId: MESS_MAP_POI_BY_CODE['T-PAID'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000004',
      estimatedWaitMinutes: 8,
      crowdLevel: 'MEDIUM',
      sampleCount: 5,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.1, reviewCount: 9 },
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    code: 'DARLING-SPEC',
    name: 'Darling Special Mess',
    block: 'MH-L Block',
    type: 'SPECIAL',
    timings: REGULAR_TIMINGS,
    mapPoiId: MESS_MAP_POI_BY_CODE['DARLING-SPEC'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000005',
      estimatedWaitMinutes: 7,
      crowdLevel: 'LOW',
      sampleCount: 7,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.0, reviewCount: 22 },
  },
  {
    id: '10000000-0000-4000-8000-000000000006',
    code: 'ZENITH-NV',
    name: 'Zenith Non-Veg Mess',
    block: 'MH-Q Block',
    type: 'NON_VEG',
    timings: REGULAR_TIMINGS,
    mapPoiId: MESS_MAP_POI_BY_CODE['ZENITH-NV'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000006',
      estimatedWaitMinutes: 12,
      crowdLevel: 'MEDIUM',
      sampleCount: 5,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 3.9, reviewCount: 16 },
  },
  {
    id: '10000000-0000-4000-8000-000000000007',
    code: 'DARLING-FC',
    name: 'Darling Food Court (FC)',
    block: 'Near TT / SJT',
    type: 'FOOD_PARK',
    timings: { morning: '08:00 - 11:30', lunch: '11:30 - 16:00', evening: '16:00 - 21:30' },
    mapPoiId: MESS_MAP_POI_BY_CODE['DARLING-FC'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000007',
      estimatedWaitMinutes: 15,
      crowdLevel: 'HIGH',
      sampleCount: 9,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.2, reviewCount: 31 },
  },
  {
    id: '10000000-0000-4000-8000-000000000008',
    code: 'FOOD-PARK',
    name: 'Food Park (Foodcy)',
    block: 'MH-L / K Block Area',
    type: 'FOOD_PARK',
    timings: { morning: '08:00 - 12:00', lunch: '12:00 - 16:00', dinner: '16:00 - 22:30' },
    mapPoiId: MESS_MAP_POI_BY_CODE['FOOD-PARK'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000008',
      estimatedWaitMinutes: 9,
      crowdLevel: 'MEDIUM',
      sampleCount: 6,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.1, reviewCount: 24 },
  },
  {
    id: '10000000-0000-4000-8000-000000000009',
    code: 'GDN-CANTEEN',
    name: 'GDN Canteen',
    block: 'GDN Block',
    type: 'RESTAURANT',
    timings: { allDay: '07:30 - 19:30' },
    mapPoiId: MESS_MAP_POI_BY_CODE['GDN-CANTEEN'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000009',
      estimatedWaitMinutes: 5,
      crowdLevel: 'LOW',
      sampleCount: 4,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.3, reviewCount: 19 },
  },
  {
    id: '10000000-0000-4000-8000-000000000010',
    code: 'DOMINOS-SJT',
    name: "Domino's Pizza",
    block: 'Near SJT',
    type: 'RESTAURANT',
    timings: { allDay: '11:00 - 22:30' },
    mapPoiId: MESS_MAP_POI_BY_CODE['DOMINOS-SJT'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000010',
      estimatedWaitMinutes: 11,
      crowdLevel: 'MEDIUM',
      sampleCount: 7,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.4, reviewCount: 28 },
  },
  {
    id: '10000000-0000-4000-8000-000000000011',
    code: 'DC-BAKERY',
    name: 'DC Bakery & Cafe',
    block: 'Near TT',
    type: 'RESTAURANT',
    timings: { allDay: '08:00 - 21:00' },
    mapPoiId: MESS_MAP_POI_BY_CODE['DC-BAKERY'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000011',
      estimatedWaitMinutes: 4,
      crowdLevel: 'LOW',
      sampleCount: 3,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.5, reviewCount: 15 },
  },
  {
    id: '10000000-0000-4000-8000-000000000012',
    code: 'GOOD-VIBES',
    name: 'Good Vibes Cafe',
    block: 'Near LH-F Block',
    type: 'RESTAURANT',
    timings: { allDay: '09:00 - 21:30' },
    mapPoiId: MESS_MAP_POI_BY_CODE['GOOD-VIBES'],
    createdAt: NOW,
    queue: {
      messId: '10000000-0000-4000-8000-000000000012',
      estimatedWaitMinutes: 5,
      crowdLevel: 'LOW',
      sampleCount: 4,
      lastUpdatedAt: NOW,
    },
    ratingSummary: { average: 4.4, reviewCount: 11 },
  },
];

const CAFE_MENUS: Record<string, Record<MealType, string[]>> = {
  'DC-BAKERY': {
    BREAKFAST: [
      'Veg Puff (₹25)',
      'Chicken Puff (₹35)',
      'Butter Croissant (₹45)',
      'Cold Coffee (₹55)',
      'Filter Coffee / Tea (₹20)',
    ],
    LUNCH: [
      'Veg Grill Sandwich (₹60)',
      'Chicken Tikka Roll (₹80)',
      'Paneer Kathi Roll (₹75)',
      'Veg Cheese Burger (₹70)',
      'Fresh Lime Soda (₹30)',
    ],
    SNACKS: [
      'Chocolate Truffle Pastry (₹65)',
      'Fudge Brownie (₹60)',
      'Glazed Doughnut (₹45)',
      'Punjabi Samosa (₹20)',
      'Oreo Milkshake (₹75)',
    ],
    DINNER: [
      'Chicken Club Sandwich (₹85)',
      'Paneer Puff (₹30)',
      'Cheese Garlic Bread (₹55)',
      'Hot Chocolate (₹50)',
      'Chocolate Cake Slice (₹70)',
    ],
  },
  'DARLING-FC': {
    BREAKFAST: [
      'Masala Dosa (₹55)',
      'Idli Vada Combo (₹45)',
      'Aloo Paratha & Curd (₹60)',
      'Bread Omelette (₹45)',
      'Filter Coffee (₹20)',
    ],
    LUNCH: [
      'Veg Fried Rice & Manchurian (₹110)',
      'Chicken Biryani (₹140)',
      'Paneer Butter Masala & Naan (₹130)',
      'South Indian Mini Meals (₹95)',
      'Curd Rice (₹55)',
    ],
    SNACKS: [
      'Pani Puri / Chaat (₹45)',
      'Chicken Shawarma Roll (₹90)',
      'French Fries (₹60)',
      'Fresh Watermelon Juice (₹40)',
      'Masala Chai (₹20)',
    ],
    DINNER: [
      'Chicken Fried Rice (₹130)',
      'Butter Chicken & 2 Rotis (₹145)',
      'Veg Noodles (₹100)',
      'Egg Kothu Parotta (₹110)',
      'Rose Milk (₹40)',
    ],
  },
  'FOOD-PARK': {
    BREAKFAST: [
      'Poha & Sev (₹40)',
      'Paneer Paratha (₹65)',
      'Cheese Maggi (₹50)',
      'Egg Bhurji & Pav (₹55)',
      'Cold Coffee (₹55)',
    ],
    LUNCH: [
      'Chole Bhature (₹85)',
      'Chicken Schezwan Noodles (₹125)',
      'Rajma Chawal Bowl (₹85)',
      'Tandoori Chicken Roll (₹95)',
      'Mango Shake (₹60)',
    ],
    SNACKS: [
      'Peri-Peri Fries (₹70)',
      'Crispy Chicken Strips (₹110)',
      'Veg Momos (₹60)',
      'Cheese Corn Nuggets (₹75)',
      'Mint Mojito (₹50)',
    ],
    DINNER: [
      'Chicken Tikka Masala & Naan (₹150)',
      'Paneer Tikka Wrap (₹90)',
      'Veg Hakka Noodles (₹95)',
      'Egg Fried Rice (₹105)',
      'Chocolate Brownie Shake (₹80)',
    ],
  },
  'GDN-CANTEEN': {
    BREAKFAST: [
      'Idli (2 pcs) & Sambar (₹30)',
      'Medu Vada (₹25)',
      'Ven Pongal (₹40)',
      'Plain / Ghee Roast Dosa (₹50)',
      'Poori Bhaji (₹45)',
    ],
    LUNCH: [
      'South Indian Full Meals (₹75)',
      'Lemon Rice & Papad (₹45)',
      'Curd Rice (₹45)',
      'Veg Fried Rice (₹75)',
      'Parotta & Kurma (₹55)',
    ],
    SNACKS: [
      'Onion Samosa (₹15)',
      'Veg Puff (₹20)',
      'Banana Bajji (₹20)',
      'Ginger Tea (₹15)',
      'Lemon Tea (₹15)',
    ],
    DINNER: [
      'Masala Dosa (₹50)',
      'Onion Uttapam (₹55)',
      'Chapati & Veg Curry (₹55)',
      'Egg Parotta (₹75)',
      'Hot Milk / Coffee (₹20)',
    ],
  },
  'DOMINOS-SJT': {
    BREAKFAST: [
      'Garlic Breadsticks (₹109)',
      'Stuffed Garlic Bread (₹169)',
      'Choco Lava Cake (₹109)',
    ],
    LUNCH: [
      'Margherita Pizza (₹109)',
      'Farmhouse Pizza (₹259)',
      'Peppy Paneer Pizza (₹259)',
      'Chicken Dominator Pizza (₹319)',
      'Pepsi 500ml (₹60)',
    ],
    SNACKS: [
      'Pizza Mania Veg Loaded (₹149)',
      'Taco Mexicana Veg (₹139)',
      'Chicken Parcels (₹59)',
      'Cheesy Dip (₹29)',
    ],
    DINNER: [
      'Indi Tandoori Paneer Pizza (₹299)',
      'Non-Veg Supreme Pizza (₹339)',
      'Pasta Italiano Veg (₹169)',
      'Choco Lava Cake (₹109)',
    ],
  },
  'GOOD-VIBES': {
    BREAKFAST: [
      'Avocado Toast / Egg Toast (₹75)',
      'Banana Smoothie Bowl (₹95)',
      'Masala Maggi (₹45)',
      'Iced Latte (₹70)',
    ],
    LUNCH: [
      'Pesto Pasta (₹120)',
      'Grilled Paneer Panini (₹95)',
      'Peri-Peri Chicken Sandwich (₹110)',
      'Fresh Strawberry Shake (₹75)',
    ],
    SNACKS: [
      'Loaded Nachos (₹90)',
      'Waffles with Nutella (₹110)',
      'Cheesy Fries (₹80)',
      'Peach Iced Tea (₹55)',
    ],
    DINNER: [
      'Arrabiata Penne Pasta (₹115)',
      'BBQ Chicken Wrap (₹105)',
      'Garlic Cheese Toast (₹70)',
      'Belgian Dark Hot Chocolate (₹80)',
    ],
  },
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

let cachedCampusMenus: Map<string, Map<string, string[]>> | null = null;

function loadCampusMessMenus(): Map<string, Map<string, string[]>> {
  if (cachedCampusMenus) return cachedCampusMenus;
  cachedCampusMenus = new Map();
  try {
    const raw = readFileSync(resolve(process.cwd(), 'web/public/campus-map/data/campus.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      mess?: { items?: Array<{ hall: string; day: string; meal: string; menu: string }> };
    };
    for (const item of parsed.mess?.items ?? []) {
      let hallMap = cachedCampusMenus.get(item.hall);
      if (!hallMap) {
        hallMap = new Map();
        cachedCampusMenus.set(item.hall, hallMap);
      }
      const key = `${item.day.toUpperCase()}:${item.meal.toUpperCase()}`;
      if (!hallMap.has(key)) {
        hallMap.set(
          key,
          item.menu
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        );
      }
    }
  } catch {
    // Ignore if campus.json is unavailable in a given environment
  }
  return cachedCampusMenus;
}

export function getFallbackMenusForMess(messId: string, dayOfWeek?: number): FallbackMenuEntry[] {
  const mess = FALLBACK_MESSES.find((m) => m.id === messId);
  if (!mess) return [];

  const days = dayOfWeek !== undefined ? [dayOfWeek] : [0, 1, 2, 3, 4, 5, 6];
  const meals: MealType[] = ['BREAKFAST', 'LUNCH', 'SNACKS', 'DINNER'];

  const cafeMenu = CAFE_MENUS[mess.code];
  if (cafeMenu) {
    return days.flatMap((day) =>
      meals.map((meal) => ({
        id: `${mess.id}-${day}-${meal}`,
        messId: mess.id,
        dayOfWeek: day,
        mealType: meal,
        items: cafeMenu[meal],
      }))
    );
  }

  const campusMenus = loadCampusMessMenus();
  const hallName =
    mess.type === 'NON_VEG'
      ? 'MH Non-Veg Mess'
      : mess.code === 'F-PAID'
        ? 'LH Special Mess'
        : 'MH Special Mess';
  const hallMap = campusMenus.get(hallName);

  return days.flatMap((day) => {
    const dayName = DAY_NAMES[day]!.toUpperCase();
    return meals.map((meal) => {
      const fromCampus = hallMap?.get(`${dayName}:${meal}`);
      return {
        id: `${mess.id}-${day}-${meal}`,
        messId: mess.id,
        dayOfWeek: day,
        mealType: meal,
        items:
          fromCampus && fromCampus.length > 0
            ? fromCampus
            : ['Roti / Phulka', 'Steamed Rice', 'Dal Tadka', 'Seasonal Curry', 'Curd'],
      };
    });
  });
}

export const FALLBACK_LISTINGS = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    sellerId: '00000000-0000-4000-8000-000000000102',
    messId: '10000000-0000-4000-8000-000000000001',
    mealType: 'DINNER' as const,
    validDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
    creditsCount: 2,
    askingPriceInr: 75,
    notes: 'L-paid credits available — ping in inquiry chat before 7:15 PM.',
    contactHint: 'MH-L Gate meetup',
    status: 'OPEN' as const,
    createdAt: NOW,
    updatedAt: NOW,
    mess: {
      id: '10000000-0000-4000-8000-000000000001',
      name: 'L-Block Paid Mess',
      block: 'MH-L Block',
      type: 'PAID' as const,
    },
    seller: {
      id: '00000000-0000-4000-8000-000000000102',
      fullName: 'Diya Menon',
      regNo: '23BCE1189' as string | null,
    },
    _count: { inquiries: 1 },
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    sellerId: '00000000-0000-4000-8000-000000000101',
    messId: '10000000-0000-4000-8000-000000000002',
    mealType: 'LUNCH' as const,
    validDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
    creditsCount: 1,
    askingPriceInr: 80,
    notes: 'K-paid lunch credit spare for tomorrow.',
    contactHint: 'MH-K Gate',
    status: 'OPEN' as const,
    createdAt: NOW,
    updatedAt: NOW,
    mess: {
      id: '10000000-0000-4000-8000-000000000002',
      name: 'K-Block Paid Mess',
      block: 'MH-K Block',
      type: 'PAID' as const,
    },
    seller: {
      id: '00000000-0000-4000-8000-000000000101',
      fullName: 'Aarav Sharma',
      regNo: '23BCE1042' as string | null,
    },
    _count: { inquiries: 0 },
  },
];

/**
 * In development only, falls back to local demo data when PostgreSQL is not reachable.
 */
export async function withDevDbFallback<T>(
  operation: () => Promise<T>,
  fallback: () => T
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (env.NODE_ENV === 'development' && !(error instanceof AppError)) {
      return fallback();
    }
    throw error;
  }
}
