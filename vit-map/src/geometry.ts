import type { GeoData, GeoFeatureCollection, Poi, TreeSpec } from "./types";

export const METRES_PER_DEG_LAT = 110574;
export const metresPerDegLon = (lat: number): number =>
  111320 * Math.cos((lat * Math.PI) / 180);

export function closeRing(ring: number[][]): number[][] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
}

export function openRing(ring: number[][]): number[][] {
  return closeRing(ring).slice(0, -1);
}

export function ringCenter(ring: number[][]): [number, number] {
  const pts = openRing(ring);
  const n = pts.length;
  return [
    pts.reduce((s, p) => s + p[0], 0) / n,
    pts.reduce((s, p) => s + p[1], 0) / n,
  ];
}

export function scaleRing(ring: number[][], factor: number): number[][] {
  const [cx, cy] = ringCenter(ring);
  return closeRing(
    openRing(ring).map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor]),
  );
}

export function ringMeanRadius(ring: number[][]): number {
  const [cx, cy] = ringCenter(ring);
  const kx = metresPerDegLon(cy);
  const pts = openRing(ring);
  return (
    pts.reduce((s, [x, y]) => s + Math.hypot((x - cx) * kx, (y - cy) * METRES_PER_DEG_LAT), 0) /
    pts.length
  );
}

export function ringArea(ring: number[][]): number {
  const r = closeRing(ring);
  const kx = metresPerDegLon(r[0][1]);
  let area = 0;
  for (let i = 0; i < r.length - 1; i++) {
    const a = r[i];
    const b = r[i + 1];
    area += a[0] * kx * b[1] * METRES_PER_DEG_LAT - b[0] * kx * a[1] * METRES_PER_DEG_LAT;
  }
  return Math.abs(area / 2);
}

export function pointInRing([x, y]: [number, number], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function squareAt([lon, lat]: [number, number], sizeM: number): number[][] {
  const dx = sizeM / 2 / metresPerDegLon(lat);
  const dy = sizeM / 2 / METRES_PER_DEG_LAT;
  return closeRing([
    [lon - dx, lat - dy],
    [lon + dx, lat - dy],
    [lon + dx, lat + dy],
    [lon - dx, lat + dy],
  ]);
}

export function circleAt([lon, lat]: [number, number], radiusM: number, sides = 8): number[][] {
  const kx = metresPerDegLon(lat);
  const pts: number[][] = [];
  for (let i = 0; i < sides; i++) {
    const a = Math.PI / sides + (i * 2 * Math.PI) / sides;
    pts.push([lon + (radiusM * Math.cos(a)) / kx, lat + (radiusM * Math.sin(a)) / METRES_PER_DEG_LAT]);
  }
  return closeRing(pts);
}

export function segmentBox(a: number[], b: number[], widthM: number): number[][] | null {
  const kx = metresPerDegLon(a[1]);
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * METRES_PER_DEG_LAT;
  const len = Math.hypot(dx, dy);
  if (len < 0.2) return null;
  const nx = (-dy / len) * (widthM / 2);
  const ny = (dx / len) * (widthM / 2);
  const offset = (p: number[], sign: number) => [
    p[0] + (sign * nx) / kx,
    p[1] + (sign * ny) / METRES_PER_DEG_LAT,
  ];
  return closeRing([offset(a, 1), offset(b, 1), offset(b, -1), offset(a, -1)]);
}

function corners(ring: number[][]): number[][] {
  const pts = openRing(ring);
  const n = pts.length;
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i + n - 1) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const a1 = Math.atan2(curr[1] - prev[1], curr[0] - prev[0]);
    const a2 = Math.atan2(next[1] - curr[1], next[0] - curr[0]);
    let diff = Math.abs(a2 - a1);
    if (diff > Math.PI) diff = 2 * Math.PI - diff;
    if (diff > 0.6) out.push(curr);
  }
  return out;
}

export function solidFeature(
  id: string,
  ring: number[][],
  color: string,
  base: number,
  top: number,
  holes: number[][][] = [],
): GeoJSON.Feature {
  return {
    type: "Feature",
    properties: {
      id,
      part: "solid",
      color,
      base: +base.toFixed(2),
      top: +top.toFixed(2),
    },
    geometry: {
      type: "Polygon",
      coordinates: [closeRing(ring), ...holes.map(closeRing)],
    },
  };
}

function groundFeature(id: string, ring: number[][], color: string): GeoJSON.Feature {
  return {
    type: "Feature",
    properties: { id, part: "ground", color, base: 0, top: 0 },
    geometry: { type: "Polygon", coordinates: [closeRing(ring)] },
  };
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return ((h >>> 0) % 10007) / 10007;
}

const FLOOR_H = 3.4;
const SLAB_THICK = 1;
const MAX_TREES = 1800;

interface BldgMatPalette {
  wall: string;
  glass: string;
  roof: string;
}

interface BldgPaletteSet {
  academic: BldgMatPalette;
  hostel: BldgMatPalette;
  food: BldgMatPalette;
  sports: BldgMatPalette;
  plain: BldgMatPalette;
  site: BldgMatPalette;
}

const NIGHT_BLDG_PALETTE: BldgPaletteSet = {
  academic: { wall: "#3c5f9e", glass: "#243d6b", roof: "#7eb0ff" },
  hostel: { wall: "#36568f", glass: "#213863", roof: "#6fa0f0" },
  food: { wall: "#3b5d96", glass: "#253e6b", roof: "#78a9f7" },
  sports: { wall: "#35588a", glass: "#20395e", roof: "#6aa2e8" },
  plain: { wall: "#324f82", glass: "#1e3259", roof: "#638fd6" },
  site: { wall: "#25395e", glass: "#182745", roof: "#436396" },
};

const DAY_BLDG_PALETTE: BldgPaletteSet = {
  academic: { wall: "#436ab0", glass: "#264173", roof: "#8bb8ff" },
  hostel: { wall: "#3b5e9e", glass: "#223a68", roof: "#7aa8f5" },
  food: { wall: "#4065a6", glass: "#274273", roof: "#84b2fa" },
  sports: { wall: "#3a5f94", glass: "#223c63", roof: "#76abf0" },
  plain: { wall: "#385891", glass: "#203761", roof: "#6f9be3" },
  site: { wall: "#293f69", glass: "#1a2b4a", roof: "#4a6ca3" },
};

export const NIGHT_TREE_CROWNS = ["#132b45", "#173452", "#1a3c5e", "#11253b"];
export const DAY_TREE_CROWNS = ["#173352", "#1b3d61", "#142c47", "#204770"];
const TRUNK_COLOR = "#1a2842";
const WALL_COLOR = "#2b426b";

export function extractPolys(geom: GeoJSON.Geometry): Array<{ ring: number[][]; holes: number[][][] }> {
  const toEntry = (coords: number[][][]) => ({ ring: coords[0], holes: coords.slice(1) });
  if (geom.type === "Polygon") return [toEntry(geom.coordinates)];
  if (geom.type === "MultiPolygon") return geom.coordinates.map(toEntry);
  return [];
}

const outerRings = (geom: GeoJSON.Geometry) => extractPolys(geom).map((e) => e.ring);

function ringBBox(ring: number[][]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

const inBBox = ([x, y]: [number, number], b: [number, number, number, number]) =>
  x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

const MAJOR_ACADEMIC_RE =
  /\b(SJT|Silver Jubilee|Technology Tower|TT|SMV|Visvesvaraya|GDN|Naidu|MGB|Mahatma Gandhi|CDMM)\b/i;
const HOSTEL_RE = /\b[A-Z] Block\b|Hostel/i;

export function inferFloors(name: string, levels: number, insidePois: Poi[], area: number): number {
  if (levels > 0) return levels;
  const cats = new Set(insidePois.map((p) => p.cat));
  const combined = [name, ...insidePois.map((p) => p.name)].join(" ");
  if (MAJOR_ACADEMIC_RE.test(combined)) return 8;
  if (cats.has("hostel") || HOSTEL_RE.test(name)) return area > 600 ? 10 : 6;
  if (cats.has("academic") || cats.has("lecture")) return area > 1500 ? 6 : 4;
  if (cats.has("canteen") || cats.has("shop") || cats.has("atm") || cats.has("laundry")) {
    return area > 800 ? 2 : 1;
  }
  if (area > 3000) return 4;
  if (area > 1200) return 3;
  if (area > 300) return 2;
  return 1;
}

function pickPalette(name: string, insidePois: Poi[], set: BldgPaletteSet): BldgMatPalette {
  const cats = new Set(insidePois.map((p) => p.cat));
  if (MAJOR_ACADEMIC_RE.test(name)) return set.academic;
  if (cats.has("hostel") || HOSTEL_RE.test(name)) return set.hostel;
  if (cats.has("canteen") || cats.has("shop") || /Food|Bakery|Plaza|Bites/i.test(name)) {
    return set.food;
  }
  if (cats.has("sports") || /Stadium|Sports/i.test(name)) return set.sports;
  if (cats.has("academic") || cats.has("lecture")) return set.academic;
  return set.plain;
}

const expandHole = (ring: number[][], amount: number) =>
  scaleRing(ring, 1 + amount / Math.max(ringMeanRadius(ring), amount * 2));

function extrudeBuilding(
  id: string,
  ring: number[][],
  holes: number[][][],
  floors: number,
  pal: BldgMatPalette,
): GeoJSON.Feature[] {
  const h = floors * FLOOR_H;
  const r = ringMeanRadius(ring);
  if (floors <= 1 || r < 6) {
    return [
      solidFeature(id, ring, pal.wall, 0, h, holes),
      solidFeature(id, ring, pal.roof, h, h + 0.35, holes),
    ];
  }
  const slabs = Array.from({ length: floors - 1 }, (_, i) => {
    const z = (i + 1) * FLOOR_H;
    return solidFeature(id, ring, pal.wall, z - SLAB_THICK / 2, z + SLAB_THICK / 2, holes);
  });
  const pentRing = scaleRing(ring, 0.3);
  const hasPent = floors >= 5 && !holes.length;
  return [
    solidFeature(
      id,
      scaleRing(ring, Math.max(0.85, 1 - 0.8 / r)),
      pal.glass,
      0,
      h,
      holes.map((hole) => expandHole(hole, 0.8)),
    ),
    solidFeature(id, ring, pal.wall, 0, 0.8, holes),
    ...slabs,
    solidFeature(id, ring, pal.wall, h - 0.2, h + 0.6, holes),
    solidFeature(
      id,
      scaleRing(ring, Math.max(0.6, 1 - 1.2 / r)),
      pal.roof,
      h + 0.6,
      h + 0.85,
      holes.map((hole) => expandHole(hole, 1.2)),
    ),
    ...(hasPent
      ? [
          solidFeature(id, pentRing, pal.wall, h + 0.85, h + 3.6),
          solidFeature(id, pentRing, pal.roof, h + 3.6, h + 3.9),
        ]
      : []),
  ];
}

const TREE_SPACING: Record<string, number> = { wood: 9, scrub: 15, grass: 24 };

function treeDaySolids(id: string, p: [number, number], j: number, crown: number, top: number): GeoJSON.Feature[] {
  const color = DAY_TREE_CROWNS[Math.floor(j * DAY_TREE_CROWNS.length)];
  const r = crown * 1.25;
  const canopy = (c: [number, number], rad: number, z0: number, z1: number) => {
    const dz = z1 - z0;
    return [
      solidFeature(id, circleAt(c, rad * 0.62, 8), color, z0, z0 + dz * 0.22),
      solidFeature(id, circleAt(c, rad, 8), color, z0 + dz * 0.22, z0 + dz * 0.72),
      solidFeature(id, circleAt(c, rad * 0.6, 8), color, z0 + dz * 0.72, z1),
    ];
  };
  const out = [solidFeature(id, squareAt(p, 0.45), TRUNK_COLOR, 0, top * 0.4), ...canopy(p, r, top * 0.32, top)];
  if (j > 0.55) {
    const ang = j * 40;
    const off: [number, number] = [
      p[0] + (Math.cos(ang) * r * 0.8) / metresPerDegLon(p[1]),
      p[1] + (Math.sin(ang) * r * 0.8) / METRES_PER_DEG_LAT,
    ];
    out.push(...canopy(off, r * 0.7, top * 0.25, top * 0.78));
  }
  return out;
}

function treeSolids(id: string, t: TreeSpec, lighting: "day" | "night"): GeoJSON.Feature[] {
  if (lighting === "day") return treeDaySolids(id, t.p, t.j, t.crown, t.top);
  return [
    solidFeature(id, squareAt(t.p, 0.5), TRUNK_COLOR, 0, t.top * 0.35),
    solidFeature(
      id,
      circleAt(t.p, t.crown, 7),
      NIGHT_TREE_CROWNS[Math.floor(t.j * NIGHT_TREE_CROWNS.length)],
      t.top * 0.3,
      t.top,
    ),
  ];
}

function scatterTrees(
  green: GeoFeatureCollection,
  bldgBoxes: Array<{ ring: number[][]; box: [number, number, number, number] }>,
): TreeSpec[] {
  const out: TreeSpec[] = [];
  for (const f of green.features) {
    const kind = String(f.properties?.kind ?? "");
    const step = TREE_SPACING[kind];
    if (!step || !f.geometry) continue;
    for (const ring of outerRings(f.geometry)) {
      const box = ringBBox(ring);
      const dLat = step / METRES_PER_DEG_LAT;
      const dLon = step / (111320 * Math.cos((((box[1] + box[3]) / 2) * Math.PI) / 180));
      for (let lat = box[1] + dLat / 2; lat < box[3]; lat += dLat) {
        for (let lon = box[0] + dLon / 2; lon < box[2]; lon += dLon) {
          if (out.length >= MAX_TREES) return out;
          const j = hashSeed(`${lon.toFixed(6)},${lat.toFixed(6)}`);
          const p: [number, number] = [
            lon + (j - 0.5) * dLon * 0.8,
            lat + (hashSeed(`${j}`) - 0.5) * dLat * 0.8,
          ];
          if (
            pointInRing(p, ring) &&
            !bldgBoxes.some((b) => inBBox(p, b.box) && pointInRing(p, b.ring))
          ) {
            out.push({
              p,
              j,
              kind,
              crown: 1.8 + j * 1.6,
              top: (kind === "scrub" ? 3.5 : 6) + j * 4,
            });
          }
        }
      }
    }
  }
  return out;
}

function wallSolids(wall: GeoFeatureCollection): GeoJSON.Feature[] {
  return wall.features.flatMap((f) => {
    if (!f.geometry) return [];
    const lines =
      f.geometry.type === "LineString"
        ? [f.geometry.coordinates]
        : f.geometry.type === "MultiLineString"
          ? f.geometry.coordinates
          : [];
    return lines.flatMap((line) =>
      line.slice(1).flatMap((pt, idx) => {
        const box = segmentBox(line[idx], pt, 0.35);
        return box ? [solidFeature("campus-wall", box, WALL_COLOR, 0, 2.4)] : [];
      }),
    );
  });
}

const EMPTY_FC: GeoFeatureCollection = { type: "FeatureCollection", features: [] };

function buildCampusModel(
  geo: GeoData,
  pois: Poi[],
  lighting: "day" | "night" = "night",
): { model: GeoFeatureCollection; trees: TreeSpec[] } {
  const palSet = lighting === "day" ? DAY_BLDG_PALETTE : NIGHT_BLDG_PALETTE;
  const prpRings = (geo.prp?.features ?? []).flatMap((f) => (f.geometry ? outerRings(f.geometry) : []));
  const solids: GeoJSON.Feature[] = [];
  const bldgBoxes: Array<{ ring: number[][]; box: [number, number, number, number] }> = [];

  for (const [idx, feat] of (geo.buildings?.features ?? []).entries()) {
    if (!feat.geometry) continue;
    const name = String(feat.properties?.name ?? "");
    if (name === "Perl Research Park") continue;
    for (const { ring, holes } of extractPolys(feat.geometry)) {
      if (ring.length < 4 || prpRings.some((pr) => pointInRing(ringCenter(ring), pr))) continue;
      const box = ringBBox(ring);
      bldgBoxes.push({ ring, box });
      const inside = pois.filter(
        (p) => inBBox([p.lon, p.lat], box) && pointInRing([p.lon, p.lat], ring),
      );
      const isSite = feat.properties?.construction === true;
      const floors = isSite
        ? 1
        : inferFloors(name, Number(feat.properties?.levels) || 0, inside, ringArea(ring));
      solids.push(
        ...extrudeBuilding(`bldg-${idx}`, ring, holes, floors, isSite ? palSet.site : pickPalette(name, inside, palSet)),
      );
    }
  }

  const trees = scatterTrees(geo.green ?? EMPTY_FC, bldgBoxes);
  const treeFeatures = trees.flatMap((t, idx) => treeSolids(`tree-${idx}`, t, lighting));
  return {
    model: {
      type: "FeatureCollection",
      features: [...solids, ...treeFeatures, ...wallSolids(geo.wall ?? EMPTY_FC)],
    },
    trees,
  };
}

// Perl Research Park (PRP) detailed model constants & generator
const PRP_FLOOR_H = 3.6;
const PRP_SLAB_H = 1.15;
const PRP_DEFAULT_FLOORS = 8;
const PRP_SLAB_COLOR = "#4e76bd";
const PRP_GLASS_COLOR = "#203864";
const PRP_COLUMN_COLOR = "#345799";
const PRP_LAWN_COLOR = "#162d4d";
const PRP_CURB_COLOR = "#254675";
const PRP_TREE_COLOR = "#1b3a5c";
const PRP_COURTYARD_PAVING = "#0e1a33";
const PRP_SHED_ROOF = "#4c79c4";
const PRP_PILLAR_COLOR = "#5d88d4";

const PRP_COLORS: Record<string, string> = {
  A: "#72a6ff",
  B: "#6496eb",
  C: "#7ab0ff",
  F: "#7ab0ff",
  D: "#5b8ce0",
  E: "#6da0f5",
  X: "#87b7ff",
  N: "#557ec7",
};

const PRP_ORIGIN: [number, number] = [79.16632, 12.9718];
const PRP_ROT_DEG = 7;
const PRP_SHED_A: [number, number] = [79.1656, 12.972183];
const PRP_SHED_B: [number, number] = [79.166251, 12.972357];

function prpPt(x: number, y: number): [number, number] {
  const rad = (PRP_ROT_DEG * Math.PI) / 180;
  const rx = x * Math.cos(rad) - y * Math.sin(rad);
  const ry = x * Math.sin(rad) + y * Math.cos(rad);
  return [PRP_ORIGIN[0] + rx / metresPerDegLon(PRP_ORIGIN[1]), PRP_ORIGIN[1] + ry / METRES_PER_DEG_LAT];
}

function prpRect(cx: number, cy: number, w: number, h: number): number[][] {
  return closeRing([
    prpPt(cx - w / 2, cy - h / 2),
    prpPt(cx + w / 2, cy - h / 2),
    prpPt(cx + w / 2, cy + h / 2),
    prpPt(cx - w / 2, cy + h / 2),
  ]);
}

function prpCircle(cx: number, cy: number, r: number, sides: number, phase = Math.PI / sides): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < sides; i++) {
    const a = phase + (i * 2 * Math.PI) / sides;
    pts.push(prpPt(cx + r * Math.cos(a), cy + r * Math.sin(a)));
  }
  return closeRing(pts);
}

function orientedRect(
  a: [number, number],
  b: [number, number],
  u0: number,
  u1: number,
  v0: number,
  v1: number,
): number[][] {
  const kx = metresPerDegLon(a[1]);
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * METRES_PER_DEG_LAT;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const vx = uy;
  const vy = -ux;
  const toLngLat = (u: number, v: number) => [
    a[0] + (ux * u + vx * v) / kx,
    a[1] + (uy * u + vy * v) / METRES_PER_DEG_LAT,
  ];
  return closeRing([toLngLat(u0, v0), toLngLat(u1, v0), toLngLat(u1, v1), toLngLat(u0, v1)]);
}

interface PrpBlockInput {
  id: string;
  letter: string;
  floors: number;
  ring: number[][];
}

function extrudePrpBlock(b: PrpBlockInput): GeoJSON.Feature[] {
  const out: GeoJSON.Feature[] = [];
  const capColor = PRP_COLORS[b.letter] ?? "#c8c2b8";
  const isEntry = b.letter === "X";
  const isAnnex = b.letter === "N";
  const floors = isEntry ? b.floors + 1 : b.floors;
  const topZ = floors * PRP_FLOOR_H;
  const r = ringMeanRadius(b.ring);
  const glassRing = scaleRing(b.ring, Math.max(0.8, 1 - 0.9 / r));

  out.push(solidFeature(b.id, glassRing, isEntry ? "#4a6cc9" : PRP_GLASS_COLOR, 0, topZ));
  out.push(solidFeature(b.id, b.ring, isAnnex ? "#ddd9d0" : "#8ea0c8", 0, 0.9));

  for (let f = 1; f < floors; f++) {
    out.push(
      solidFeature(b.id, b.ring, PRP_SLAB_COLOR, f * PRP_FLOOR_H - PRP_SLAB_H / 2, f * PRP_FLOOR_H + PRP_SLAB_H / 2),
    );
  }
  if (!isAnnex) {
    for (const c of corners(b.ring)) {
      out.push(solidFeature(b.id, squareAt(c as [number, number], 2.2), PRP_COLUMN_COLOR, 0, topZ + 0.5));
    }
  }
  out.push(solidFeature(b.id, b.ring, PRP_SLAB_COLOR, topZ - 0.1, topZ + 0.5));
  out.push(
    solidFeature(b.id, scaleRing(b.ring, Math.max(0.6, 1 - 1.4 / r)), capColor, topZ + 0.5, topZ + 0.9),
  );
  if (!isAnnex) {
    const stairTower = scaleRing(b.ring, 0.42);
    out.push(solidFeature(b.id, stairTower, PRP_SLAB_COLOR, topZ + 0.9, topZ + 4));
    out.push(solidFeature(b.id, stairTower, capColor, topZ + 4, topZ + 4.5));
  }
  if (isEntry) {
    const spire = scaleRing(b.ring, 0.3);
    out.push(solidFeature(b.id, spire, PRP_SLAB_COLOR, topZ + 4.5, topZ + 10));
    out.push(solidFeature(b.id, spire, PRP_COLORS.X, topZ + 10, topZ + 10.8));
  }
  return out;
}

function extrudePrpPortico(id: string, ring: number[][]): GeoJSON.Feature[] {
  const [cx, cy] = ringCenter(ring);
  const kx = metresPerDegLon(cy);
  const dx = (PRP_ORIGIN[0] - cx) * kx;
  const dy = (PRP_ORIGIN[1] - cy) * METRES_PER_DEG_LAT;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const vx = -uy;
  const vy = ux;
  const pt = (u: number, v: number): [number, number] => [
    cx + (ux * u + vx * v) / kx,
    cy + (uy * u + vy * v) / METRES_PER_DEG_LAT,
  ];
  const r = ringMeanRadius(ring);
  const u0 = r * 0.6;
  const u1 = r + 9;
  const out = [
    solidFeature(id, closeRing([pt(u0, -9), pt(u1, -9), pt(u1, 9), pt(u0, 9)]), PRP_SLAB_COLOR, 5, 5.8),
  ];
  for (const v of [-8, -2.7, 2.7, 8]) {
    out.push(solidFeature(id, squareAt(pt(u1 - 0.8, v), 0.7), PRP_PILLAR_COLOR, 0, 5));
  }
  return out;
}

function prpCourtyardTree(id: string, x: number, y: number, idx: number): GeoJSON.Feature {
  return solidFeature(id, prpCircle(x, y, 1.25, 8), PRP_TREE_COLOR, 0, 6 + ((idx * 37) % 5));
}

function prpLawnPatch(id: string, ring: number[][]): GeoJSON.Feature[] {
  return [
    solidFeature(id, scaleRing(ring, 1.08), PRP_CURB_COLOR, 0, 0.8),
    solidFeature(id, ring, PRP_LAWN_COLOR, 0, 0.82),
  ];
}

function buildPrpCourtyard(): GeoJSON.Feature[] {
  const id = "prp-courtyard";
  const out: GeoJSON.Feature[] = [groundFeature(id, prpRect(0, 2, 62, 96), PRP_COURTYARD_PAVING)];
  let idx = 0;

  out.push(...prpLawnPatch(id, prpCircle(0, -27, 8.5, 8, Math.PI / 8)));
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    out.push(prpCourtyardTree(id, 11 * Math.cos(a), -27 + 11 * Math.sin(a), idx++));
  }
  for (const sign of [-1, 1]) {
    out.push(...prpLawnPatch(id, prpRect(sign * 20, -25, 9, 12)));
    out.push(prpCourtyardTree(id, sign * 20, -33, idx++));
    out.push(prpCourtyardTree(id, sign * 25.5, -25, idx++));
  }
  out.push(...prpLawnPatch(id, prpRect(0, -5, 13, 13)));
  for (const [x, y] of [
    [-8.5, -12],
    [8.5, -12],
    [-8.5, 2],
    [8.5, 2],
  ]) {
    out.push(prpCourtyardTree(id, x, y, idx++));
  }
  out.push(...prpLawnPatch(id, closeRing([prpPt(-7, 7), prpPt(7, 7), prpPt(7, 31), prpPt(0, 38), prpPt(-7, 31)])));
  for (let y = 8; y <= 34; y += 4.5) {
    out.push(prpCourtyardTree(id, -10.5, y, idx++), prpCourtyardTree(id, 10.5, y, idx++));
  }
  for (const [x, y] of [
    [-22, 12],
    [-25, 16],
    [-21, 19],
    [23, 6],
    [26, 10],
    [22, 13],
  ]) {
    out.push(prpCourtyardTree(id, x, y, idx++));
  }
  return out;
}

function buildPrpShed(): GeoJSON.Feature[] {
  const id = "prp-shed";
  const out = [solidFeature(id, orientedRect(PRP_SHED_A, PRP_SHED_B, 12, 48, 3, 9), PRP_SHED_ROOF, 3.2, 3.9)];
  for (let u = 13; u <= 47; u += 5.6) {
    for (const v of [3.3, 8.7]) {
      out.push(solidFeature(id, orientedRect(PRP_SHED_A, PRP_SHED_B, u, u + 0.35, v - 0.17, v + 0.17), PRP_PILLAR_COLOR, 0, 3.2));
    }
  }
  return out;
}

function buildPrp3d(prp: GeoFeatureCollection, floorsById = new Map<string, number>()): GeoFeatureCollection {
  const blocks: PrpBlockInput[] = [];
  for (const f of prp.features) {
    if (!f.geometry || f.geometry.type !== "Polygon") continue;
    const id = String(f.properties?.id ?? "");
    blocks.push({
      id,
      letter: String(f.properties?.letter ?? ""),
      floors: floorsById.get(id) || PRP_DEFAULT_FLOORS,
      ring: f.geometry.coordinates[0],
    });
  }
  const entry = blocks.find((b) => b.letter === "X");
  return {
    type: "FeatureCollection",
    features: [
      ...buildPrpCourtyard(),
      ...buildPrpShed(),
      ...blocks.flatMap(extrudePrpBlock),
      ...(entry ? extrudePrpPortico(entry.id, entry.ring) : []),
    ],
  };
}

export interface CampusModelBundle {
  campus: GeoFeatureCollection;
  trees: TreeSpec[];
  prp: GeoFeatureCollection;
}

const modelCache = new Map<string, CampusModelBundle>();

export function getCampusModels(geo: GeoData, pois: Poi[], lighting: "day" | "night"): CampusModelBundle {
  const cached = modelCache.get(lighting);
  if (cached) return cached;
  const prp = geo.prp ?? EMPTY_FC;
  const floorsById = new Map(
    prp.features.map((f) => [String(f.properties?.id), Number(f.properties?.floors) || 0]),
  );
  const { model, trees } = buildCampusModel(geo, pois, lighting);
  const bundle: CampusModelBundle = { campus: model, trees, prp: buildPrp3d(prp, floorsById) };
  modelCache.set(lighting, bundle);
  return bundle;
}
