import type { GraphData } from "./types";

const EARTH_R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineMetres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.sqrt(s));
}

const FLAG_STEPS = 1;
const FLAG_INDOOR = 2;
const FLAG_UNPAVED = 8;

class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, key: number): void {
    this.items.push(item);
    this.keys.push(key);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): number | undefined {
    if (!this.items.length) return undefined;
    const top = this.items[0];
    const lastItem = this.items.pop()!;
    const lastKey = this.keys.pop()!;
    if (this.items.length) {
      this.items[0] = lastItem;
      this.keys[0] = lastKey;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        if (l < this.items.length && this.keys[l] < this.keys[smallest]) smallest = l;
        if (r < this.items.length && this.keys[r] < this.keys[smallest]) smallest = r;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
  }
}

export interface RouteResult {
  coords: Array<[number, number]>;
  metres: number;
  seconds: number;
  steps: boolean;
  indoor: boolean;
  unpaved: boolean;
}

export class GraphRouter {
  private lat: Float64Array;
  private lon: Float64Array;
  private head: Int32Array;
  private to: Int32Array;
  private edgeOf: Int32Array;
  private edges: GraphData["edges"];
  private topSpeed: { foot: number; bike: number };

  constructor(data: GraphData) {
    const n = data.lat.length;
    this.lat = Float64Array.from(data.lat);
    this.lon = Float64Array.from(data.lon);
    this.edges = data.edges;

    const deg = new Int32Array(n + 1);
    for (const [u, v] of data.edges) {
      deg[u + 1]++;
      deg[v + 1]++;
    }
    for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
    this.head = deg;
    this.to = new Int32Array(data.edges.length * 2);
    this.edgeOf = new Int32Array(data.edges.length * 2);

    const cur = Int32Array.from(deg.subarray(0, n));
    data.edges.forEach(([u, v], idx) => {
      this.to[cur[u]] = v;
      this.edgeOf[cur[u]] = idx;
      cur[u]++;
      this.to[cur[v]] = u;
      this.edgeOf[cur[v]] = idx;
      cur[v]++;
    });

    let footMax = 0.1;
    let bikeMax = 0.1;
    for (const [, , len, ft, bt] of data.edges) {
      if (ft > 0) footMax = Math.max(footMax, len / ft);
      if (bt > 0) bikeMax = Math.max(bikeMax, len / bt);
    }
    this.topSpeed = { foot: footMax, bike: bikeMax };
  }

  nearest(lat: number, lon: number): number {
    let best = -1;
    let bestD = Infinity;
    const cos = Math.cos(rad(lat));
    for (let i = 0; i < this.lat.length; i++) {
      const dLat = this.lat[i] - lat;
      const dLon = (this.lon[i] - lon) * cos;
      const d = dLat * dLat + dLon * dLon;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  route(
    from: { lat: number; lon: number },
    to: { lat: number; lon: number },
    mode: "foot" | "bike",
  ): RouteResult | null {
    const start = this.nearest(from.lat, from.lon);
    const goal = this.nearest(to.lat, to.lon);
    if (start < 0 || goal < 0) return null;

    const n = this.lat.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const viaEdge = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const costIdx = mode === "foot" ? 3 : 4;
    const speed = this.topSpeed[mode];
    const h = (node: number) =>
      haversineMetres(this.lat[node], this.lon[node], this.lat[goal], this.lon[goal]) / speed;

    const pq = new MinHeap();
    dist[start] = 0;
    pq.push(start, h(start));

    while (pq.size) {
      const u = pq.pop()!;
      if (u === goal) break;
      if (closed[u]) continue;
      closed[u] = 1;
      for (let e = this.head[u]; e < this.head[u + 1]; e++) {
        const v = this.to[e];
        if (closed[v]) continue;
        const w = this.edges[this.edgeOf[e]][costIdx];
        if (w < 0) continue;
        const nd = dist[u] + w;
        if (nd < dist[v]) {
          dist[v] = nd;
          prev[v] = u;
          viaEdge[v] = this.edgeOf[e];
          pq.push(v, nd + h(v));
        }
      }
    }

    if (!Number.isFinite(dist[goal])) return null;

    const coords: Array<[number, number]> = [];
    let metres = 0;
    let steps = false;
    let indoor = false;
    let unpaved = false;

    for (let u = goal; u !== -1; u = prev[u]) {
      coords.push([this.lon[u], this.lat[u]]);
      const ei = viaEdge[u];
      if (ei >= 0) {
        const edge = this.edges[ei];
        metres += edge[2];
        if (edge[5] & FLAG_STEPS) steps = true;
        if (edge[5] & FLAG_INDOOR) indoor = true;
        if (edge[5] & FLAG_UNPAVED) unpaved = true;
      }
    }
    coords.reverse();
    const d0 = haversineMetres(from.lat, from.lon, this.lat[start], this.lon[start]);
    const d1 = haversineMetres(to.lat, to.lon, this.lat[goal], this.lon[goal]);
    coords.unshift([from.lon, from.lat]);
    coords.push([to.lon, to.lat]);

    return {
      coords,
      metres: Math.round(metres + d0 + d1),
      seconds: Math.round(dist[goal] + (d0 + d1) / 1.35),
      steps,
      indoor,
      unpaved,
    };
  }
}

export function formatEta(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min < 1) return "<1 min";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

export function formatDistance(metres: number): string {
  return metres < 950
    ? `${Math.round(metres / 10) * 10} m`
    : `${(metres / 1000).toFixed(1)} km`;
}
