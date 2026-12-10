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

type WeeklyMenu = Record<number, Record<MealType, string[]>>;

const FIXED_NON_VEG_MENU: WeeklyMenu = {
  0: {
    BREAKFAST: ['Mix Veg Paratha', 'Curd', 'Pickle', 'Kichidi', 'Sambar', 'Chutney', 'Non Veg: Egg Bhurji', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal', 'White Rice', 'Rasam', 'Appalam', 'Onion Raitha', 'Oil Brinjal', 'Chicken Biriyani', 'Ice Cream'],
    SNACKS: ['Veg Puff', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Chapathi', 'Dhal Punjabi', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Peas Pulao', 'Mixed Veg Gravy', 'Papaya', 'Milk', 'Coffee'],
  },
  1: {
    BREAKFAST: ['Poori', 'Potato Masala', 'Semiya Kichidi', 'Chutney', 'French Toast', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Toor Dhal', 'Butter Milk', 'White Rice', 'Sambar', 'Rasam', 'Wheel Chips', 'Poriyal', 'Dragon Chicken', 'Veg Fry Rice', 'Laddu'],
    SNACKS: ['Onion Pakoda', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Roti', 'Dhal', 'Masala Uthappam', 'Tomato Chutney', 'Curd', 'White Rice', 'Sambar', 'Rasam', 'Banana', 'Milk', 'Coffee'],
  },
  2: {
    BREAKFAST: ['Kichidi', 'Sambar', 'Chutney', 'Podi Idly', 'Masala Omelette', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Palak Green Gram Dal', 'Bisibela Bath', 'White Rice', 'Rasam', 'Veg Kolhapuri', 'Curd', 'Potato Chips', 'Appalam'],
    SNACKS: ['Onion Samosa', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Chapathi', 'Dhal', 'Veg Fried Rice With Fried Egg', 'Gobi Manchurian', 'White Rice', 'Sambar', 'Rasam', 'Butter Milk', 'Water Melon', 'Poriyal', 'Milk', 'Coffee'],
  },
  3: {
    BREAKFAST: ['Pav Bhaji', 'Pongal', 'Sambar', 'Chutney', 'Vada', 'Boiled Egg', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal', 'Chicken Chettinadu', 'White Rice', 'Radish Sambar', 'Rasam', 'Curd', 'Papad', 'Milk Peda'],
    SNACKS: ['Raw Banana Bajji', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Phulka', 'Dhal', 'Aloo Capsicum Masala', 'White Rice', 'Sambar', 'Rasam', 'Veg Pulav', 'Poriyal', 'Loose Curd', 'Banana', 'Milk', 'Coffee'],
  },
  4: {
    BREAKFAST: ['Poha Namkeen', 'Onion Uthappam', 'Sambar', 'Peanut Chutney', 'Scrambled Egg', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Rajma Dal', 'Aloo Capsicum Masala', 'White Rice', 'Sambar', 'Rasam', 'Curd', 'Carrot Poriyal'],
    SNACKS: ['Paani Poori (5 Nos)', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Poori', 'Chenna Masala', 'White Rice', 'Sambar', 'Rasam', 'Chow Chow Kootu', 'Curd', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
  5: {
    BREAKFAST: ['Gobi Paratha', 'Curd', 'Pickle', 'Kitchadi', 'Coconut Chutney', 'Boiled Egg Masala', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal', 'Gobi Masala', 'Chicken 65', 'White Rice', 'Sambar', 'Rasam', 'Curd', 'Appalam', 'Jamoon'],
    SNACKS: ['Masala Vada', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Chapathi', 'Yellow Dhal', 'Sambar', 'Idly', 'White Rice', 'Peanut Chutney', 'Rasam', 'Loose Curd', 'Beet Root Poriyal', 'Banana', 'Milk', 'Coffee'],
  },
  6: {
    BREAKFAST: ['Masala Dosai', 'Sambar', 'Chutney', 'Boiled Egg', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Chapathi', 'Green Gram Dhal', 'Kadi Pakora', 'White Rice', 'Sambar', 'Rasam', 'Curd', 'Poriyal', 'Fryums'],
    SNACKS: ['Aloo Samosa', 'Rose Milk', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Phulka', 'Dhal', 'Green Veg Sabzi', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Mix Veg Poriyal', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
};

const FIXED_VEG_MENU: WeeklyMenu = {
  0: {
    BREAKFAST: ['Mix Veg Paratha', 'Curd', 'Pickle', 'Kichidi', 'Sambar', 'Chutney', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal', 'White Rice', 'Rasam', 'Appalam', 'Soya Biriyani', 'Paneer 65', 'Oil Brinjal', 'Onion Raitha', 'Ice Cream'],
    SNACKS: ['Veg Puff', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Chapathi', 'Dhal Punjabi', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Peas Pulao', 'Mixed Veg Gravy', 'Papaya', 'Milk', 'Coffee'],
  },
  1: {
    BREAKFAST: ['Aloo Paratha', 'Curd', 'Vermicelli Upma', 'Coconut Chutney', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Urad Dhal', 'White Rice', 'Sambar', 'Rasam', 'Cabbage Poriyal', 'Curd', 'Fryums', 'Paneer Butter Masala'],
    SNACKS: ['White Channa Chat', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Phulka', 'Dhal Rajma', 'Podi Dosa', 'Curd', 'Coriander Chutney', 'White Rice', 'Sambar', 'Rasam', 'Poriyal', 'Water Melon', 'Milk', 'Coffee'],
  },
  2: {
    BREAKFAST: ['Poha Namkeen', 'Idly', 'Sambar', 'Chutney', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal Tadka', 'Bisibela Bath', 'Veg Jalfrezi', 'White Rice', 'Rasam', 'Curd', 'Green Gram Sprouts', 'Butter Milk', 'Cube Potato Fry', 'Kheer'],
    SNACKS: ['Veg. Cutlet (2 Nos)', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Mix Dhal', 'Methi Chapathi', 'Veg Fried Rice', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Gobi Manchurian', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
  3: {
    BREAKFAST: ['Idly', 'Sambar', 'Chutney', 'Pav Bhaji', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal Makhani', 'Rasam', 'Curd', 'White Rice', 'Moore Kulambu', 'Paneer Butter Masala', 'Raw Banana Fry', 'Rice Papad'],
    SNACKS: ['Cream Bun', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Phulka', 'Mix Dhal', 'Veg Shahi Kurma', 'Tomato Rice', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Papaya', 'Milk', 'Coffee'],
  },
  4: {
    BREAKFAST: ['Poha Namkeen', 'Onion Uthappam', 'Sambar', 'Peanut Chutney', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Rajma Dal', 'Aloo Capsicum Masala', 'White Rice', 'Sambar', 'Rasam', 'Curd', 'Carrot Poriyal'],
    SNACKS: ['Paani Poori (5 Nos)', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Poori', 'Chenna Masala', 'White Rice', 'Sambar', 'Rasam', 'Chow Chow Kootu', 'Curd', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
  5: {
    BREAKFAST: ['Gobi Paratha', 'Curd', 'Pickle', 'Kitchadi', 'Coconut Chutney', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal', 'Paneer Butter Masala', 'White Rice', 'Sambar', 'Rasam', 'Curd', 'Appalam', 'Jamoon'],
    SNACKS: ['Masala Vada', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Chapathi', 'Yellow Dhal', 'Sambar', 'Idly', 'Peanut Chutney', 'White Rice', 'Rasam', 'Loose Curd', 'Beet Root Poriyal', 'Banana', 'Milk', 'Coffee'],
  },
  6: {
    BREAKFAST: ['Masala Dosai', 'Sambar', 'Chutney', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Chapathi', 'Green Gram Dhal', 'Kadi Pakora', 'White Rice', 'Sambar', 'Rasam', 'Curd', 'Poriyal', 'Fryums'],
    SNACKS: ['Aloo Samosa', 'Rose Milk', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Phulka', 'Dhal', 'Green Veg Sabzi', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Mix Veg Poriyal', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
};

const FIXED_SPECIAL_MENU: WeeklyMenu = {
  0: FIXED_NON_VEG_MENU[0]!,
  1: {
    BREAKFAST: ['Poori', 'Potato Masala', 'Semiya Kichidi', 'Chutney', 'Sundal', 'Corn Flakes', 'French Toast', 'Pineapple Juice', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Toor Dhal', 'Butter Chicken Masala', 'Poriyal', 'Paneer Butter Masala', 'Butter Milk', 'White Rice', 'Sambar', 'Rasam', 'Wheel Chips', 'Mothichoor Laddu'],
    SNACKS: ['Masala Vadai', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Roti', 'Dhal', 'Poriyal', 'Onion Uthappam', 'White Rice', 'Sambar', 'Rasam', 'Tomato Chutney', 'Jeera Rice', 'Veg Noodle Soup', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
  2: {
    BREAKFAST: ['Kichidi', 'Podi Idly', 'Sambar', 'Chutney', 'Masala Omelette', 'Dates Milkshake', 'Sauthe Black Chenna Sundal', 'Chocos', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Palak Green Gram Dal', 'Bisibela Bath', 'Curd', 'Potato Chips', 'White Rice', 'Rasam', 'Veg Kolhapuri', 'Appalam', 'Poriyal', 'Chandrakala'],
    SNACKS: ['Onion Samosa', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Chapathi', 'Dhal', 'Veg Fried Rice With Fried Egg', 'White Rice', 'Sambar', 'Rasam', 'Butter Milk', 'Baby Corn Manchurian', 'Poriyal', 'Hot and Sour Soup', 'Water Melon', 'Milk', 'Coffee'],
  },
  3: {
    BREAKFAST: ['Pav Bhaji', 'Pongal', 'Sambar', 'Chutney', 'Vada', 'Veg Salad', 'Corn Flakes', 'Boiled Egg', 'Grape Juice', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Chicken Chetinadu', 'Palak Paneer', 'Dhal', 'White Rice', 'Radish Sambar', 'Rasam', 'Curd', 'Poriyal', 'Rice Papad', 'Milk Peda'],
    SNACKS: ['Spring Roll with Sauce', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Phulka', 'Dhal', 'Aloo Capsicum Masala', 'Veg Pulav', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Knol Khol Poriyal', 'Mix Veg Soup', 'Banana', 'Milk', 'Coffee'],
  },
  4: {
    BREAKFAST: ['Poha Namkeen', 'Set Dosa', 'Vadacurry', 'Sambar', 'Peanut Chutney', 'Chocos', 'Fresh Juice', 'Scrambled Egg', 'Vegetable Salad', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Chapathi', 'Fish Curry', 'Rajma Dhal Fry', 'White Rice', 'Paneer Capsicum Masala', 'Rasam', 'Butter Milk', 'Carrot Poriyal', 'Rasagulla'],
    SNACKS: ['Veg Hot Dog', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Poori', 'Chenna Masala', 'White Rice', 'Sambar', 'Rasam', 'Chow Chow Kootu', 'Ghee Rice', 'Curd', 'Lemon Coriander Soup', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
  5: {
    BREAKFAST: ['Gobi Paratha', 'Curd', 'Pickle', 'Kichidi', 'Sambar', 'Chutney', 'Vegetable Salad', 'Boiled Egg Masala', 'Grape Juice', 'Corn Flakes', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Phulka', 'Dhal', 'Thanduri Chicken', 'Paneer Finger', 'White Rice', 'Rasam', 'Green Veg Subzi', 'Poriyal', 'Sambar', 'Curd', 'Appalam', 'Dry Jamoon'],
    SNACKS: ['Brownie Cake', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Chapathi', 'Yellow Dhal', 'Sambar', 'Idly', 'Peanut Chutney', 'White Rice', 'Rasam', 'Beet Root Poriyal', 'Loose Curd', 'Tomato Soup', 'Banana', 'Milk', 'Coffee'],
  },
  6: {
    BREAKFAST: ['Masala Dosai', 'Sambar', 'Chutney', 'Cowpea Sundal', 'Boiled Egg', 'Papaya Juice', 'Chocos', 'Bread', 'Butter', 'Jam', 'Tea', 'Coffee', 'Milk'],
    LUNCH: ['Chapathi', 'Green Gram Dhal', 'Kadi Pakora', 'White Rice', 'Sambar', 'Rasam', 'Curd', 'Poriyal', 'Fryums', 'Jalebi'],
    SNACKS: ['French Fries', 'Tea', 'Coffee', 'Milk'],
    DINNER: ['Phulka', 'Green Veg Sabzi', 'Dhal', 'White Rice', 'Sambar', 'Rasam', 'Loose Curd', 'Mix Veg Poriyal', 'Meal Maker Pulav', 'Mushroom Soup', 'Veg Fried Rice With Fried Egg', 'Seasonal Fruit', 'Milk', 'Coffee'],
  },
};

export type FixedMessCategory = 'SPECIAL' | 'VEG' | 'NON_VEG';

export function getFixedMenuByCategory(
  category: FixedMessCategory,
  dayOfWeek?: number
): FallbackMenuEntry[] {
  const days = dayOfWeek !== undefined ? [dayOfWeek] : [0, 1, 2, 3, 4, 5, 6];
  const meals: MealType[] = ['BREAKFAST', 'LUNCH', 'SNACKS', 'DINNER'];
  const weekly =
    category === 'SPECIAL'
      ? FIXED_SPECIAL_MENU
      : category === 'NON_VEG'
        ? FIXED_NON_VEG_MENU
        : FIXED_VEG_MENU;

  return days.flatMap((day) =>
    meals.map((meal) => ({
      id: `fixed-${category.toLowerCase()}-${day}-${meal}`,
      messId: `fixed-${category.toLowerCase()}`,
      dayOfWeek: day,
      mealType: meal,
      items: weekly[day]?.[meal] ?? ['Roti / Phulka', 'Steamed Rice', 'Dal Tadka', 'Seasonal Curry', 'Curd'],
    }))
  );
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

  const fixedMenu =
    mess.type === 'SPECIAL'
      ? FIXED_SPECIAL_MENU
      : mess.type === 'NON_VEG'
        ? FIXED_NON_VEG_MENU
        : FIXED_VEG_MENU;

  return days.flatMap((day) =>
    meals.map((meal) => ({
      id: `${mess.id}-${day}-${meal}`,
      messId: mess.id,
      dayOfWeek: day,
      mealType: meal,
      items: fixedMenu[day]?.[meal] ?? ['Roti / Phulka', 'Steamed Rice', 'Dal Tadka', 'Seasonal Curry', 'Curd'],
    }))
  );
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
