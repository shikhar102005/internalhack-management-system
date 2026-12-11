import { evaluateHours, todayIstDate } from "./hours";
import type { CampusData, SearchDoc, SearchHit } from "./types";

const lower = (s: string) => s.toLowerCase();
const tokenize = (s: string) => lower(s).split(/[^a-z0-9]+/).filter(Boolean);

function fuzzyMatch(query: string, target: string): { score: number; at: number[] } | null {
  if (!query) return { score: 0, at: [] };
  if (query.length > target.length) return null;

  const at: number[] = [];
  let score = 0;
  let pos = 0;
  let run = 0;

  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    let found = -1;
    while (pos < target.length) {
      if (target[pos] === ch) {
        found = pos;
        break;
      }
      pos++;
    }
    if (found === -1) return null;

    let pts = 1;
    const prev = found > 0 ? target[found - 1] : " ";
    if (found === 0) pts += 8;
    else if (prev === " " || prev === "-" || prev === "/") pts += 6;
    else if (prev >= "0" && prev <= "9" && !(ch >= "0" && ch <= "9")) pts += 2;

    run = at.length && at[at.length - 1] === found - 1 ? run + 1 : 0;
    pts += Math.min(run * 3, 12);
    score += pts;
    at.push(found);
    pos = found + 1;
  }

  score -= Math.min(at[0] * 0.4, 12);
  score -= Math.min(target.length * 0.02, 6);
  return { score, at };
}

function scoreDoc(doc: SearchDoc, q: string, tokens: string[]): SearchHit | null {
  let best = -1;
  let marks: number[] = [];

  for (const k of doc.keys) {
    if (k === q) {
      best = Math.max(best, 1000);
      break;
    }
    if (k.startsWith(q)) best = Math.max(best, 700 - (k.length - q.length));
  }

  for (const k of doc.catKeys ?? []) {
    if (k === q) best = Math.max(best, 650);
    else if (k.startsWith(q)) best = Math.max(best, 550 - (k.length - q.length));
  }

  const fuzzy = fuzzyMatch(q, lower(doc.title));
  if (fuzzy) {
    const s = 300 + fuzzy.score;
    if (s > best) {
      best = s;
      marks = fuzzy.at;
    }
  }

  if (best < 0 && tokens.length > 1) {
    let allHit = true;
    let sum = 0;
    for (const tok of tokens) {
      const idx = doc.hay.indexOf(tok);
      if (idx === -1) {
        allHit = false;
        break;
      }
      sum += 40 - Math.min(idx * 0.05, 20);
    }
    if (allHit) best = sum;
  }

  if (best < 0) {
    const idx = doc.hay.indexOf(q);
    if (idx === -1) return null;
    best = 30 - Math.min(idx * 0.05, 20);
  }

  return { ...doc, score: best + doc.boost, marks };
}

const MEAL_ALIASES: Record<string, string> = {
  breakfast: "Breakfast",
  bfast: "Breakfast",
  morning: "Breakfast",
  lunch: "Lunch",
  afternoon: "Lunch",
  snacks: "Snacks",
  snack: "Snacks",
  tea: "Snacks",
  dinner: "Dinner",
  supper: "Dinner",
  night: "Dinner",
  evening: "Dinner",
};

const INDOOR_ROOM_RE = /^(tt|sjt|prp)?[\s-]*(?:room\s*)?([a-z]?\d{1,3}[a-z]?)$/;

export const CAT_WORDS: Record<string, string[]> = {
  lecture: ["lecture", "class", "hall", "room", "tut", "tutorial", "induction"],
  academic: ["dept", "department", "lab", "building", "office", "academic"],
  hostel: ["hostel", "hall", "room", "wing", "block", "mh", "lh", "mens", "ladies"],
  mess: ["mess", "food", "khana", "meal", "breakfast", "lunch", "dinner", "snacks"],
  canteen: ["canteen", "cafe", "coffee", "food", "eat", "restaurant", "snack", "chai", "tea", "juice", "foodcourt"],
  shop: ["shop", "store", "buy", "grocery", "market", "stationery"],
  print: ["print", "printer", "printout", "xerox", "photocopy", "copy", "scan", "binding"],
  water: ["water", "cooler", "drinking", "ro", "bottle", "thanda", "pani", "lake"],
  atm: ["atm", "cash", "money", "bank", "withdraw"],
  cycle: ["cycle", "cycles", "bike", "bicycle", "parking", "stand", "two wheeler"],
  parking: ["parking", "car", "four wheeler", "vehicle"],
  laundry: ["laundry", "wash", "washing", "dhobi", "clothes", "iron", "dryclean"],
  health: ["health", "doctor", "hospital", "clinic", "medical", "pharmacy", "medicine", "emergency"],
  sports: ["sports", "gym", "ground", "court", "field", "pool", "swim", "run", "track", "play", "stadium", "basketball", "tennis"],
  toilet: ["toilet", "washroom", "restroom", "bathroom", "loo"],
  vending: ["vending", "machine", "snack", "chips"],
  worship: ["temple", "mosque", "church", "prayer", "worship"],
  transport: ["bus", "shuttle", "auto", "taxi", "stop"],
  subway: ["subway", "underpass", "tunnel", "railway", "crossing", "cross"],
  gate: ["gate", "gates", "main gate", "entrance", "exit"],
  prp: ["prp", "perl", "classroom", "classrooms", "block", "maze", "lecture"],
  admin: ["office", "admin", "security", "police", "library", "post", "help", "sw", "welfare"],
  green: ["park", "garden", "green", "lawn", "fields", "lake"],
  light: ["light", "lights", "lamp", "lamps", "street light", "streetlight", "lit", "dark", "night"],
};

function roomInRanges(rangeText: string, query: string): boolean {
  const isGround = /^g/i.test(query);
  const num = +query.replace(/^[gG]/, "");
  if (!num) return false;
  const nums = rangeText.match(/\d+/g);
  if (!nums) return false;
  const rangeIsGround = /^g/i.test(rangeText.trim());
  if (isGround && !rangeIsGround) return false;
  return nums.length === 1 ? +nums[0] === num : num >= +nums[0] && num <= +nums[1];
}

const COMMAND_ACTIONS = [
  { id: "prp", title: "PRP maze", sub: "Classroom map of Perl Research Park", words: "prp maze classroom indoor blocks" },
  { id: "satellite", title: "Toggle satellite", sub: "Aerial photo of campus", words: "satellite aerial photo imagery google" },
  { id: "locate", title: "Find my location", sub: "Follow you live on the map", words: "gps where am i me here live follow" },
  { id: "layers-all", title: "Show every layer", sub: "Turn all categories on", words: "all layers everything show" },
  { id: "layers-none", title: "Hide every layer", sub: "Clear the map", words: "none clear hide reset layers" },
  { id: "clear-route", title: "Clear route", sub: "Remove the drawn path", words: "route clear cancel remove path" },
  { id: "about", title: "About & data sources", sub: "Where every number comes from", words: "about data source credit osm attribution help" },
  { id: "report", title: "Report a missing place", sub: "Drop a pin and open an issue", words: "missing add report wrong hall lecture hostel contribute fix pin" },
];

export interface IndoorRoomEntry {
  building: string;
  short: string;
  name: string;
  id: string;
  floor: string;
  type?: string;
  block?: string;
}

export class SearchIndex {
  docs: SearchDoc[] = [];
  campus: CampusData;
  private indoorRooms: IndoorRoomEntry[] = [];
  private openIndoor?: (building: string, room: string) => void;

  constructor(
    campus: CampusData,
    handlers: { onLayer: (cat: string) => void; onAction: (id: string) => void },
  ) {
    this.campus = campus;

    for (const poi of campus.pois) {
      if (poi.cat === "light") continue;
      const catWords = CAT_WORDS[poi.cat] ?? [];
      const keys = [
        lower(poi.name),
        ...tokenize(poi.name),
        ...(poi.aliases ?? []).flatMap((a) => [lower(a), ...tokenize(a)]),
      ];

      const lhMatch = /^Lecture Hall (\d+)$/.exec(poi.name);
      if (lhMatch) keys.push(`l${lhMatch[1]}`, `lh${lhMatch[1]}`, lhMatch[1]);

      const hostelMatch = /^(MH|LH)\s+([A-Z])(?:\s+(Annexe))?$/i.exec(poi.name);
      if (hostelMatch) {
        const prefix = hostelMatch[1].toLowerCase();
        const block = hostelMatch[2].toLowerCase();
        const joined = `${prefix}${block}`;
        keys.push(joined, `${prefix} ${block}`, `${prefix}-${block}`);
        if (hostelMatch[3]) keys.push(`${joined}annexe`, `${prefix} ${block} annexe`);
      }

      const gateMatch = /^Gate\s*(.+)$/i.exec(poi.name);
      if (gateMatch) {
        const g = gateMatch[1].replace(/\s+/g, "").toLowerCase();
        keys.push(`gate${g}`, `g${g}`);
      }

      const stopMatch = /^S(\d+)$/i.exec(poi.name);
      if (stopMatch) keys.push(`s${stopMatch[1]}`, `stop ${stopMatch[1]}`, `shuttle ${stopMatch[1]}`);

      if (poi.cat === "prp") {
        keys.push("prp", "perl", "classroom", "classrooms", "maze");
        for (const fl of poi.floors ?? []) {
          if (fl.rooms) keys.push(lower(fl.rooms).replace(/[–—]/g, "-"));
        }
      }

      this.docs.push({
        kind: "place",
        id: poi.id,
        title: poi.name,
        sub: [
          campus.categories[poi.cat]?.label,
          poi.near ? `near ${poi.near}` : "",
          poi.operator ?? "",
        ]
          .filter(Boolean)
          .join(" · "),
        hay: lower(
          [
            poi.name,
            poi.alt,
            ...(poi.aliases ?? []),
            poi.cat,
            campus.categories[poi.cat]?.label,
            poi.kind,
            poi.operator,
            poi.cuisine,
            poi.desc,
            poi.near,
            ...(poi.floors ?? []).map((f) => `${f.label} ${f.rooms ?? ""}`),
            ...catWords,
          ]
            .filter(Boolean)
            .join(" "),
        ),
        keys,
        catKeys: catWords,
        cat: poi.cat,
        lat: poi.lat,
        lon: poi.lon,
        poi,
        hours: poi.hours,
        boost: (poi.unnamed ? -30 : 0) + (campus.categories[poi.cat]?.pin ? 12 : 0),
      });
    }

    for (const p of campus.faculty?.items ?? []) {
      const last = p.name.split(/\s+/).pop() ?? p.name;
      this.docs.push({
        kind: "person",
        id: `fac:${p.url}`,
        title: p.name,
        sub: p.title || p.dept,
        hay: lower(
          [
            p.name,
            p.title,
            ...(p.depts ?? [p.dept]),
            p.research,
            p.office,
            p.cabin,
            p.email,
            "professor prof faculty",
          ]
            .filter(Boolean)
            .join(" "),
        ),
        keys: [...tokenize(p.name), lower(last), ...(p.depts ?? [p.dept]).flatMap(tokenize)],
        person: p,
        hours: p.hours,
        boost: 4,
      });
    }

    const byHall = new Map<string, NonNullable<CampusData["mess"]>["items"]>();
    for (const item of campus.mess?.items ?? []) {
      const list = byHall.get(item.hall);
      if (list) list.push(item);
      else byHall.set(item.hall, [item]);
    }

    for (const [hall, items] of byHall) {
      const meta = campus.mess?.halls.find((h) => h.name === hall);
      const poi = meta?.at ? campus.pois.find((x) => x.name === meta.at) : undefined;
      this.docs.push({
        kind: "mess",
        id: `mess:${hall}`,
        title: /mess$/i.test(hall) ? hall : `${hall} Mess`,
        sub: [`${items.length} menus`, meta?.type, ...(meta?.tags ?? [])].filter(Boolean).join(" · "),
        hay: lower(
          [
            hall,
            "mess food menu meal breakfast lunch dinner snacks khana",
            meta?.type,
            ...(meta?.tags ?? []),
            ...items.map((m) => `${m.day ?? ""} ${m.date ?? ""} ${m.meal} ${m.menu} ${m.extras ?? ""}`),
          ].join(" "),
        ),
        keys: [...tokenize(hall), `${tokenize(hall).join("")}mess`, "mess"],
        menus: items,
        lat: poi?.lat,
        lon: poi?.lon,
        cat: "mess",
        boost: 10,
      });
    }

    for (const [cat, meta] of Object.entries(campus.categories)) {
      const count = campus.meta.counts[cat] ?? 0;
      if (!count) continue;
      this.docs.push({
        kind: "layer",
        id: `layer:${cat}`,
        title: meta.label,
        sub: `Show all ${count} on the map`,
        hay: lower([cat, meta.label, ...(CAT_WORDS[cat] ?? [])].join(" ")),
        keys: [cat, ...tokenize(meta.label), ...(CAT_WORDS[cat] ?? [])],
        cat,
        boost: 8,
        run: () => handlers.onLayer(cat),
      });
    }

    for (const act of COMMAND_ACTIONS) {
      this.docs.push({
        kind: "action",
        id: `do:${act.id}`,
        title: act.title,
        sub: act.sub,
        hay: lower([act.title, act.sub, act.words].join(" ")),
        keys: tokenize(`${act.title} ${act.words}`),
        boost: 2,
        run: () => handlers.onAction(act.id),
      });
    }
  }

  setIndoorRooms(rooms: IndoorRoomEntry[], opener: (building: string, room: string) => void): void {
    this.indoorRooms = rooms;
    this.openIndoor = opener;
  }

  private indoorHits(q: string): SearchHit[] {
    const m = INDOOR_ROOM_RE.exec(q);
    if (!m || !this.indoorRooms.length || !this.openIndoor) return [];
    const [, bldg, room] = m;
    if (!bldg && room.replace(/\D/g, "").length < 3) return [];
    const exact = this.indoorRooms.filter((r) => r.id.toLowerCase() === room);
    const inBldg = bldg ? exact.filter((r) => r.short.toLowerCase() === bldg) : exact;
    const list = inBldg.length ? inBldg : exact;
    const opener = this.openIndoor;
    return list.map((r) => ({
      kind: "place",
      id: `indoor:${r.building}:${r.id}`,
      title: `${r.short} ${r.id}`,
      sub: `${bldg && !inBldg.length ? `Not in ${bldg.toUpperCase()} · ` : ""}${[r.type, r.block].filter(Boolean).join(" · ") || "Room"} · Floor ${r.floor} · route there, then inside`,
      hay: "",
      keys: [],
      boost: 0,
      score: 930,
      marks: [],
      run: () => opener(r.building, r.id),
    }));
  }

  private intent(tokens: string[]): SearchHit[] | null {
    const roomTok = tokens.find((t) => /^g?\d{2,3}$/i.test(t));
    if (roomTok && (tokens.includes("prp") || tokens.length === 1)) {
      const hits: SearchHit[] = [];
      for (const d of this.docs) {
        if (d.kind !== "place" || d.cat !== "prp" || !d.poi?.floors) continue;
        const fl = d.poi.floors.find((f) => f.rooms && roomInRanges(f.rooms, roomTok));
        if (fl) {
          hits.push({
            ...d,
            title: `${d.title} · ${fl.label}`,
            sub: fl.rooms ?? "",
            floor: fl.level,
            room: roomTok.toUpperCase(),
            score: 920,
            marks: [],
          });
        }
      }
      if (hits.length) return hits.sort((a, b) => a.title.localeCompare(b.title));
    }

    const meal = tokens.map((t) => MEAL_ALIASES[t]).find(Boolean);
    if (meal && (tokens.includes("mess") || tokens.some((t) => MEAL_ALIASES[t]))) {
      const today = todayIstDate();
      const extraTokens = tokens.filter((t) => !MEAL_ALIASES[t] && t !== "mess" && t !== "today");
      const hits: SearchHit[] = [];
      for (const d of this.docs) {
        if (d.kind !== "mess" || !d.menus) continue;
        if (extraTokens.length && !extraTokens.every((t) => d.hay.includes(t))) continue;
        const item = d.menus.find((m) => m.meal === meal && m.date === today);
        if (item) {
          hits.push({
            ...d,
            title: `${d.title} — ${meal.toLowerCase()}`,
            sub: item.menu,
            score: 900,
            marks: [],
          });
        }
      }
      if (hits.length) return hits.sort((a, b) => a.title.localeCompare(b.title));
    }
    return null;
  }

  search(raw: string, limit = 40): SearchHit[] {
    const q = lower(raw.trim());
    if (!q) return [];
    const tokens = tokenize(q);
    const inHits = this.indoorHits(q);
    const intentHits = this.intent(tokens);
    if (inHits.length || intentHits) return [...inHits, ...(intentHits ?? [])].slice(0, limit);

    const hits: SearchHit[] = [];
    for (const d of this.docs) {
      const h = scoreDoc(d, q, tokens);
      if (h) hits.push(h);
    }
    hits.sort((a, b) => b.score - a.score || a.title.length - b.title.length);
    const top = hits.slice(0, limit);
    for (const h of top) {
      if (evaluateHours(h.hours)?.open) h.score += 3;
    }
    return top.sort((a, b) => b.score - a.score);
  }

  examples(): string[] {
    const ex = ["prp", "gate 11", "sjt", "mh k", "mess dinner", "327"];
    if (this.campus.faculty?.items.length) ex.push("scope professor");
    return ex;
  }
}

const RECENT_KEY = "campusmap.recent";
const STARRED_KEY = "campusmap.starred";
const MAX_RECENT = 6;

function readIdList(key: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeIdList(key: string, list: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Search still works when history cannot be persisted.
  }
}

export const getRecentIds = () => readIdList(RECENT_KEY);

export function recordRecentId(id: string): void {
  writeIdList(RECENT_KEY, [id, ...readIdList(RECENT_KEY).filter((x) => x !== id)].slice(0, MAX_RECENT));
}

export const getStarredIds = () => readIdList(STARRED_KEY);

export const isStarredId = (id: string) => getStarredIds().includes(id);

export function toggleStarredId(id: string): boolean {
  const list = readIdList(STARRED_KEY);
  const nextStar = !list.includes(id);
  writeIdList(STARRED_KEY, nextStar ? [id, ...list] : list.filter((x) => x !== id));
  return nextStar;
}

// Browser history overlay stack
const LAYER_KEY = "vitLayer";
const layerStack: Array<{ key: string; url: string; close: () => void }> = [];
const hasHistoryLayer = () => !!history.state?.[LAYER_KEY];
const currentUrl = () => location.pathname + location.hash;

function syncHistoryState(): void {
  const top = layerStack.at(-1);
  if (!top) return;
  if (hasHistoryLayer()) history.replaceState({ [LAYER_KEY]: true }, "", top.url);
  else history.pushState({ [LAYER_KEY]: true }, "", top.url);
}

export function pushHistoryLayer(key: string, close: () => void, url = currentUrl()): void {
  const idx = layerStack.findIndex((l) => l.key === key);
  if (idx > -1) layerStack.splice(idx, 1);
  layerStack.push({ key, url, close });
  syncHistoryState();
}

export function popHistoryLayer(key: string): void {
  const idx = layerStack.findIndex((l) => l.key === key);
  if (idx === -1) return;
  layerStack.splice(idx, 1);
  if (layerStack.length) {
    syncHistoryState();
    return;
  }
  setTimeout(() => {
    if (!layerStack.length && hasHistoryLayer()) history.back();
  }, 0);
}

window.addEventListener("popstate", () => {
  const top = layerStack.pop();
  if (top) {
    top.close();
    if (layerStack.length) syncHistoryState();
  }
});
