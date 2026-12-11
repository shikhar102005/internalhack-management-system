import type { IndoorBlock, IndoorBuilding, IndoorFloor } from "./types";

const DEFAULT_LIFT_FROM = 2;
const ALWAYS_STAIRS = Number.POSITIVE_INFINITY;
const METRES_PER_DEG = 111320;
const BEAR_DEG = 28;
const TURN_DEG = 62;
const AROUND_DEG = 150;
const SIMPLIFY_M = 1.6;

const CONNECTOR_RE = /^(lift|stair)_(\d+)$/i;
const ENTRY_RE = /^entry_(.+)$/i;

export interface ConnectorInfo {
  id: string;
  kind: "lift" | "stairs";
  label: string;
}

export function parseConnector(id: string): ConnectorInfo | null {
  const m = CONNECTOR_RE.exec(id);
  if (!m) return null;
  const kind = m[1].toLowerCase() === "lift" ? "lift" : "stairs";
  return { id, kind, label: `${kind === "lift" ? "Lift" : "Stairs"} ${m[2]}` };
}

export const floorHeading = (label: string) => `Floor ${label}`;

export function formatBlockLabel(block: IndoorBlock, short: string): string {
  const name = block.name.startsWith(`${short} `) ? block.name.slice(short.length + 1) : block.name;
  return /^block /i.test(name) ? name : `${name} block`;
}

const distDegM = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) * METRES_PER_DEG;
const ptKey = (p: [number, number]) => `${p[0].toFixed(8)},${p[1].toFixed(8)}`;

function pointToSegDist(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

class DistHeap {
  private a: Array<[number, number]> = [];
  get size(): number {
    return this.a.length;
  }
  push(item: [number, number]): void {
    this.a.push(item);
    let i = this.a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.a[p][0] <= this.a[i][0]) break;
      [this.a[p], this.a[i]] = [this.a[i], this.a[p]];
      i = p;
    }
  }
  pop(): [number, number] | undefined {
    const top = this.a[0];
    const last = this.a.pop();
    if (this.a.length && last) {
      this.a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let s = i;
        if (l < this.a.length && this.a[l][0] < this.a[s][0]) s = l;
        if (r < this.a.length && this.a[r][0] < this.a[s][0]) s = r;
        if (s === i) break;
        [this.a[s], this.a[i]] = [this.a[i], this.a[s]];
        i = s;
      }
    }
    return top;
  }
}

export class FloorGraph {
  floor: IndoorFloor;
  pts: Array<[number, number]> = [];
  adj: Array<Array<{ to: number; w: number }>> = [];
  byKey = new Map<string, number>();
  doorsOf = new Map<string, number[]>();

  constructor(floor: IndoorFloor) {
    this.floor = floor;
    const segments: Array<[number, number]> = [];
    for (const path of floor.paths) {
      for (let i = 1; i < path.length; i++) {
        const u = this.node(path[i - 1]);
        const v = this.node(path[i]);
        if (u !== v) {
          this.link(u, v);
          segments.push([u, v]);
        }
      }
    }
    for (const door of floor.doors) {
      const idx = this.attach(door.at, segments);
      if (idx < 0) continue;
      const list = this.doorsOf.get(door.to);
      if (list) list.push(idx);
      else this.doorsOf.set(door.to, [idx]);
    }
  }

  private node(p: [number, number]): number {
    const k = ptKey(p);
    let idx = this.byKey.get(k);
    if (idx === undefined) {
      idx = this.pts.length;
      this.pts.push(p);
      this.adj.push([]);
      this.byKey.set(k, idx);
    }
    return idx;
  }

  private link(u: number, v: number): void {
    const w = distDegM(this.pts[u], this.pts[v]);
    this.adj[u].push({ to: v, w });
    this.adj[v].push({ to: u, w });
  }

  private attach(p: [number, number], segs: Array<[number, number]>): number {
    const existing = this.byKey.get(ptKey(p));
    if (existing !== undefined) return existing;
    let bestIdx = -1;
    let bestD = Infinity;
    for (let i = 0; i < segs.length; i++) {
      const [u, v] = segs[i];
      const d = pointToSegDist(p, this.pts[u], this.pts[v]);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) return -1;
    const nodeIdx = this.node(p);
    const [u, v] = segs[bestIdx];
    this.link(nodeIdx, u);
    this.link(nodeIdx, v);
    return nodeIdx;
  }

  search(starts: number[]) {
    const n = this.pts.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const pq = new DistHeap();
    for (const s of starts) {
      dist[s] = 0;
      pq.push([0, s]);
    }
    while (pq.size) {
      const [d, u] = pq.pop()!;
      if (d > dist[u]) continue;
      for (const edge of this.adj[u]) {
        const nd = d + edge.w;
        if (nd < dist[edge.to]) {
          dist[edge.to] = nd;
          prev[edge.to] = u;
          pq.push([nd, edge.to]);
        }
      }
    }
    return { dist, prev };
  }

  static nearest(res: { dist: Float64Array }, targets: number[]): number {
    let best = -1;
    for (const t of targets) {
      if (res.dist[t] < (best < 0 ? Infinity : res.dist[best])) best = t;
    }
    return best;
  }

  trace(res: { prev: Int32Array }, target: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (let u = target; u >= 0; u = res.prev[u]) out.push(this.pts[u]);
    return out.reverse();
  }
}

export interface IndoorPlace {
  id: string;
  level: number;
  label: string;
  sub: string;
  kind: "room" | "entry" | "connector";
  block?: IndoorBlock;
}

export interface IndoorLeg {
  level: number;
  coords: Array<[number, number]>;
}

export interface IndoorRoute {
  from: IndoorPlace;
  to: IndoorPlace;
  legs: IndoorLeg[];
  connector?: ConnectorInfo;
  options: Array<ConnectorInfo & { cost: number }>;
  cost: number;
}

export interface IndoorStep {
  kind: "walk" | "turn" | "transit" | "arrive";
  level: number;
  text: string;
  sub: string;
  focus: Array<[number, number]>;
  toLevel?: number;
}

export function pointInMultiPoly(pt: [number, number], polys: number[][][][]): boolean {
  let inside = false;
  for (const rings of polys) {
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
    }
  }
  return inside;
}

function simplifyPath(coords: Array<[number, number]>, tol: number): Array<[number, number]> {
  const dedup = coords.filter((p, i) => i === 0 || p[0] !== coords[i - 1][0] || p[1] !== coords[i - 1][1]);
  if (dedup.length < 3) return dedup;
  const keep = new Uint8Array(dedup.length);
  keep[0] = keep[dedup.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, dedup.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let idx = -1;
    let maxD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = pointToSegDist(dedup[i], dedup[a], dedup[b]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return dedup.filter((_, i) => keep[i]);
}

function turnAngleDeg(a: [number, number], b: [number, number], c: [number, number]): number {
  const a1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
  let deg = ((Math.atan2(c[1] - b[1], c[0] - b[0]) - a1) * 180) / Math.PI;
  while (deg > 180) deg -= 360;
  while (deg < -180) deg += 360;
  return deg;
}

export function bearingDeg(a: [number, number], b: [number, number]): number {
  return ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;
}

function buildWalkSteps(leg: IndoorLeg, sub: string): IndoorStep[] {
  const pts = simplifyPath(leg.coords, SIMPLIFY_M / METRES_PER_DEG);
  if (pts.length < 2) return [];
  const out: IndoorStep[] = [
    { kind: "walk", level: leg.level, text: "Walk straight.", sub, focus: pts.slice(0, 2) },
  ];
  for (let i = 1; i < pts.length - 1; i++) {
    const ang = turnAngleDeg(pts[i - 1], pts[i], pts[i + 1]);
    const abs = Math.abs(ang);
    if (abs < BEAR_DEG) continue;
    const dir = ang > 0 ? "left" : "right";
    const text = abs >= AROUND_DEG ? "Turn around." : abs >= TURN_DEG ? `Turn ${dir}.` : `Bear ${dir}.`;
    out.push({ kind: "turn", level: leg.level, text, sub, focus: [pts[i], pts[i + 1]] });
  }
  return out;
}

export class IndoorNav {
  building: IndoorBuilding;
  graphs = new Map<number, FloorGraph>();
  places: IndoorPlace[] = [];

  constructor(building: IndoorBuilding) {
    this.building = building;
    for (const f of building.floors) this.graphs.set(f.level, new FloorGraph(f));
    const hasMain = [...this.graphs.values()].some((g) => g.doorsOf.has("entry_main"));
    const mainId = hasMain ? "entry_main" : "entry_1";
    const blockMap = new Map((building.blocks ?? []).map((b) => [b.id, b]));

    for (const f of building.floors) {
      const g = this.graphs.get(f.level)!;
      for (const r of f.rooms) {
        if (!g.doorsOf.has(r.id)) continue;
        const blk = r.block ? blockMap.get(r.block) : undefined;
        const desc = [r.name, blk && formatBlockLabel(blk, building.short)].filter(Boolean).join(" · ") || "Room";
        this.places.push({
          id: r.id,
          level: f.level,
          label: r.id,
          sub: `${desc} · ${floorHeading(f.label)}`,
          kind: "room",
          block: blk,
        });
      }
      for (const id of g.doorsOf.keys()) {
        const em = ENTRY_RE.exec(id);
        if (em) {
          const label = id === mainId ? "Main Entrance" : em[1] === "side" ? "Side Entrance" : `Entrance ${em[1]}`;
          this.places.push({ id, level: f.level, label, sub: floorHeading(f.label), kind: "entry" });
          continue;
        }
        const cm = parseConnector(id);
        if (cm) {
          this.places.push({ id, level: f.level, label: cm.label, sub: floorHeading(f.label), kind: "connector" });
        }
      }
    }
  }

  labelOf(level: number): string {
    return this.building.floors.find((f) => f.level === level)?.label ?? String(level);
  }

  defaultStart(): IndoorPlace | undefined {
    const entries = this.places.filter((p) => p.kind === "entry").sort((a, b) => a.level - b.level);
    return entries.find((p) => p.label === "Main Entrance") ?? entries[0];
  }

  find(id: string, level?: number): IndoorPlace | undefined {
    const norm = id.trim().toLowerCase();
    return this.places.find((p) => p.id.toLowerCase() === norm && (level === undefined || p.level === level));
  }

  search(raw: string, limit = 12): IndoorPlace[] {
    const short = this.building.short.toLowerCase();
    const q = raw
      .trim()
      .toLowerCase()
      .replace(new RegExp(`^${short}[\\s-]*`), "")
      .replace(/^(room|rm)\s*/, "")
      .trim();
    if (!q) return [];
    const hits: Array<[number, IndoorPlace]> = [];
    for (const p of this.places) {
      const id = p.id.toLowerCase();
      const hay = `${p.label} ${p.sub}`.toLowerCase();
      const rank = id === q ? 0 : id.startsWith(q) ? 1 : hay.includes(q) ? 2 : -1;
      if (rank >= 0) hits.push([rank, p]);
    }
    return hits
      .sort((a, b) => a[0] - b[0] || a[1].level - b[1].level || a[1].label.localeCompare(b[1].label, "en", { numeric: true }))
      .slice(0, limit)
      .map(([, p]) => p);
  }

  roomAt(level: number, pt: [number, number]): IndoorPlace | undefined {
    const room = this.building.floors
      .find((f) => f.level === level)
      ?.rooms.find((r) => pointInMultiPoly(pt, r.poly));
    return room ? this.find(room.id, level) : undefined;
  }

  route(
    from: IndoorPlace,
    to: IndoorPlace,
    prefs: { liftFromFloors: number },
    kindOverride?: "lift" | "stairs",
    viaId?: string,
  ): IndoorRoute | null {
    const gFrom = this.graphs.get(from.level);
    const gTo = this.graphs.get(to.level);
    const startDoors = gFrom?.doorsOf.get(from.id);
    const goalDoors = gTo?.doorsOf.get(to.id);
    if (!gFrom || !gTo || !startDoors?.length || !goalDoors?.length) return null;

    if (from.level === to.level) {
      const res = gFrom.search(startDoors);
      const hit = FloorGraph.nearest(res, goalDoors);
      return hit < 0
        ? null
        : { from, to, legs: [{ level: from.level, coords: gFrom.trace(res, hit) }], options: [], cost: res.dist[hit] };
    }

    const diff = Math.abs(to.level - from.level);
    const prefKind = kindOverride ?? (diff >= prefs.liftFromFloors ? "lift" : "stairs");
    const rFrom = gFrom.search(startDoors);
    const rTo = gTo.search(goalDoors);
    const getOpts = (k: "lift" | "stairs") => this.connectorOptions(gFrom, gTo, rFrom, rTo, k);
    let opts = getOpts(prefKind);
    if (!opts.length) opts = getOpts(prefKind === "lift" ? "stairs" : "lift");
    if (!opts.length) return null;

    const chosen = opts.find((o) => o.id === viaId) ?? opts[0];
    const d1 = FloorGraph.nearest(rFrom, gFrom.doorsOf.get(chosen.id)!);
    const d2 = FloorGraph.nearest(rTo, gTo.doorsOf.get(chosen.id)!);
    return {
      from,
      to,
      legs: [
        { level: from.level, coords: gFrom.trace(rFrom, d1) },
        { level: to.level, coords: gTo.trace(rTo, d2).reverse() },
      ],
      connector: { id: chosen.id, kind: chosen.kind, label: chosen.label },
      options: opts,
      cost: chosen.cost,
    };
  }

  private connectorOptions(
    gFrom: FloorGraph,
    gTo: FloorGraph,
    rFrom: { dist: Float64Array },
    rTo: { dist: Float64Array },
    kind: "lift" | "stairs",
  ) {
    const out: Array<ConnectorInfo & { cost: number }> = [];
    for (const [id, fromDoors] of gFrom.doorsOf) {
      const info = parseConnector(id);
      const toDoors = gTo.doorsOf.get(id);
      if (!info || info.kind !== kind || !toDoors) continue;
      const a = FloorGraph.nearest(rFrom, fromDoors);
      const b = FloorGraph.nearest(rTo, toDoors);
      if (a >= 0 && b >= 0) out.push({ ...info, cost: rFrom.dist[a] + rTo.dist[b] });
    }
    return out.sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id, "en", { numeric: true }));
  }

  steps(route: IndoorRoute): IndoorStep[] {
    const out: IndoorStep[] = [];
    const [leg1, leg2] = route.legs;
    const targetLabel = route.connector?.label ?? route.to.label;
    out.push(...buildWalkSteps(leg1, `Walk to ${targetLabel}`));
    if (route.connector && leg2) {
      const goingUp = leg2.level > leg1.level;
      const fl = floorHeading(this.labelOf(leg2.level));
      out.push({
        kind: "transit",
        level: leg1.level,
        text: `Take ${route.connector.label} ${goingUp ? "up" : "down"} to ${fl}.`,
        sub: `Get off at ${fl}`,
        focus: [leg1.coords[leg1.coords.length - 1]],
        toLevel: leg2.level,
      });
      const second = buildWalkSteps(leg2, `Walk to ${route.to.label}`);
      if (second[0]) {
        second[0] = {
          ...second[0],
          text: `Leave ${route.connector.kind === "lift" ? "the lift" : "the stairs"}.`,
        };
      }
      out.push(...second);
    }
    const lastLeg = route.legs[route.legs.length - 1];
    out.push({
      kind: "arrive",
      level: lastLeg.level,
      text: `Arrive at ${route.to.label}.`,
      sub: route.to.sub,
      focus: [lastLeg.coords[lastLeg.coords.length - 1]],
    });
    return out;
  }
}

const segDist = (a: [number, number], b: [number, number]) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function pathLen(coords: Array<[number, number]>): number {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) sum += segDist(coords[i - 1], coords[i]);
  return sum;
}

export function pointAlong(coords: Array<[number, number]>, s: number): [number, number] {
  if (coords.length < 2 || s <= 0) return coords[0];
  let rem = s;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const len = segDist(a, b);
    if (rem <= len && len > 0) {
      const t = rem / len;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    rem -= len;
  }
  return coords[coords.length - 1];
}

export function splitAlong(
  coords: Array<[number, number]>,
  s: number,
): [Array<[number, number]>, Array<[number, number]>] {
  if (coords.length < 2) return [coords.slice(), coords.slice()];
  const done: Array<[number, number]> = [coords[0]];
  let rem = Math.max(0, s);
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const len = segDist(a, b);
    if (rem < len) {
      const t = len > 0 ? rem / len : 0;
      const mid: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      return [[...done, mid], [mid, ...coords.slice(i)]];
    }
    rem -= len;
    done.push(b);
  }
  return [done, [coords[coords.length - 1]]];
}

function projectAlong(coords: Array<[number, number]>, p: [number, number]): number {
  let bestS = 0;
  let bestD = Infinity;
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const len = segDist(a, b);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = len > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len))) : 0;
    const d = Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t));
    if (d < bestD) {
      bestD = d;
      bestS = acc + len * t;
    }
    acc += len;
  }
  return bestS;
}

export function mapStepsToPositions(route: IndoorRoute, steps: IndoorStep[]) {
  return steps.map((st) => {
    const leg = Math.max(0, route.legs.findIndex((l) => l.level === st.level));
    const pt = st.focus[0];
    return { leg, s: pt ? projectAlong(route.legs[leg].coords, pt) : 0 };
  });
}

export function poseAt(route: IndoorRoute, pos: { leg: number; s: number }) {
  const coords = route.legs[pos.leg].coords;
  const total = pathLen(coords);
  const at = pointAlong(coords, pos.s);
  const eps = Math.max(total * 0.02, 1e-6);
  const heading =
    pos.s < total - 1e-9
      ? bearingDeg(at, pointAlong(coords, pos.s + eps))
      : bearingDeg(pointAlong(coords, pos.s - eps), at);
  return { at, heading };
}

const LIFT_PREF_KEY = "campusmap.indoor.liftFrom";
const VIEW_PREF_KEY = "campusmap.indoor.view";

export const LIFT_OPTIONS = [
  { value: 1, label: "Lift even for 1 floor" },
  { value: DEFAULT_LIFT_FROM, label: "Stairs for 1 floor, lift beyond" },
  { value: 3, label: "Lift for 3 floors or more" },
  { value: ALWAYS_STAIRS, label: "Always the stairs" },
];

export function getLiftFromPref(): number {
  try {
    const v = localStorage.getItem(LIFT_PREF_KEY);
    if (v === "stairs") return ALWAYS_STAIRS;
    const n = Number(v);
    return v && Number.isFinite(n) && n >= 1 ? n : DEFAULT_LIFT_FROM;
  } catch {
    return DEFAULT_LIFT_FROM;
  }
}

export function setLiftFromPref(val: number): void {
  try {
    localStorage.setItem(LIFT_PREF_KEY, Number.isFinite(val) ? String(val) : "stairs");
  } catch {
    // The lift preference still applies for the current session.
  }
}

export function getIndoor3dPref(): boolean {
  try {
    return localStorage.getItem(VIEW_PREF_KEY) !== "2d";
  } catch {
    return true;
  }
}

export function setIndoor3dPref(val: boolean): void {
  try {
    localStorage.setItem(VIEW_PREF_KEY, val ? "3d" : "2d");
  } catch {
    // The view preference still applies for the current session.
  }
}
