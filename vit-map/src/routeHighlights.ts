import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import {
  closeRing,
  extractPolys,
  inferFloors,
  METRES_PER_DEG_LAT,
  metresPerDegLon,
  pointInRing,
  ringArea,
  ringCenter,
} from "./geometry";
import { setRealisticCampusDimmed } from "./realisticLayer";
import type { CampusData, GeoData } from "./types";

const HIGHLIGHT_BLDG_SOURCE = "route-highlight-buildings";
const HIGHLIGHT_PT_SOURCE = "route-highlight-points";
const HIGHLIGHT_FILL_LAYER = "route-highlight-fill";
const HIGHLIGHT_3D_LAYER = "route-highlight-3d";
const ENDPOINT_GLOW_LAYER = "route-endpoint-glow";
const ENDPOINT_DOT_LAYER = "route-endpoint-dot";
const ENDPOINT_LABEL_LAYER = "route-endpoint-label";

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const DIMMED_PAINT_RULES: Array<{ layer: string; prop: string; dimmed: unknown }> = [
  { layer: "satellite", prop: "raster-opacity", dimmed: 0.25 },
  { layer: "campus", prop: "fill-opacity", dimmed: 0.35 },
  { layer: "green", prop: "fill-opacity", dimmed: 0.14 },
  { layer: "water", prop: "fill-opacity", dimmed: 0.22 },
  { layer: "waterway", prop: "line-opacity", dimmed: 0.22 },
  { layer: "campus-edge", prop: "line-opacity", dimmed: 0.15 },
  { layer: "campus-rim", prop: "line-opacity", dimmed: 0.22 },
  { layer: "wall", prop: "line-opacity", dimmed: 0.12 },
  { layer: "road-case", prop: "line-opacity", dimmed: 0.14 },
  { layer: "road", prop: "line-opacity", dimmed: 0.16 },
  { layer: "path", prop: "line-opacity", dimmed: 0.12 },
  { layer: "path-steps", prop: "line-opacity", dimmed: 0.12 },
  { layer: "building", prop: "fill-opacity", dimmed: 0.12 },
  { layer: "building-top", prop: "line-opacity", dimmed: 0.12 },
  { layer: "building-cat", prop: "fill-opacity", dimmed: 0 },
  { layer: "building-shadow", prop: "fill-opacity", dimmed: 0.05 },
  { layer: "campus3d", prop: "fill-extrusion-opacity", dimmed: 0.1 },
  { layer: "prp3d", prop: "fill-extrusion-opacity", dimmed: 0.1 },
  { layer: "prp-fill", prop: "fill-opacity", dimmed: 0.08 },
  { layer: "prp-line", prop: "line-opacity", dimmed: 0.12 },
  { layer: "prp3d-ground", prop: "fill-opacity", dimmed: 0.1 },
  { layer: "prp-label", prop: "text-opacity", dimmed: 0 },
  { layer: "train", prop: "fill-extrusion-opacity", dimmed: 0.15 },
  { layer: "rail-bed", prop: "line-opacity", dimmed: 0.15 },
  { layer: "rail-ties", prop: "line-opacity", dimmed: 0.12 },
  { layer: "rail-line", prop: "line-opacity", dimmed: 0.12 },
  { layer: "rail-steel-l", prop: "line-opacity", dimmed: 0.12 },
  { layer: "rail-steel-r", prop: "line-opacity", dimmed: 0.12 },
  { layer: "overlay-lh", prop: "line-opacity", dimmed: 0.1 },
  { layer: "overlay-mh", prop: "line-opacity", dimmed: 0.1 },
  { layer: "lamp-glow-far", prop: "circle-opacity", dimmed: 0 },
  { layer: "lamp-glow-near", prop: "circle-opacity", dimmed: 0 },
  { layer: "lamp-core", prop: "circle-opacity", dimmed: 0 },
  { layer: "poi-pulse", prop: "circle-opacity", dimmed: 0 },
  { layer: "poi-dot", prop: "circle-opacity", dimmed: 0 },
  { layer: "poi-dot", prop: "circle-stroke-opacity", dimmed: 0 },
  { layer: "poi-label", prop: "text-opacity", dimmed: 0 },
  { layer: "poi-label-minor", prop: "text-opacity", dimmed: 0 },
  { layer: "poi-label-generic", prop: "text-opacity", dimmed: 0 },
  { layer: "poi-focus", prop: "circle-stroke-opacity", dimmed: 0 },
];

type SavedPaints = Map<string, Map<string, unknown>>;
const savedPaintsByMap = new WeakMap<MapLibreMap, SavedPaints>();
const dimmedMaps = new WeakSet<MapLibreMap>();

function ensureHighlightLayers(map: MapLibreMap, is3d: boolean): void {
  if (!map.getSource(HIGHLIGHT_BLDG_SOURCE)) {
    map.addSource(HIGHLIGHT_BLDG_SOURCE, { type: "geojson", data: EMPTY_FC });
  }
  if (!map.getSource(HIGHLIGHT_PT_SOURCE)) {
    map.addSource(HIGHLIGHT_PT_SOURCE, { type: "geojson", data: EMPTY_FC });
  }

  const beforeRoute = map.getLayer("route-halo") ? "route-halo" : undefined;
  const beforeYou = map.getLayer("you-acc") ? "you-acc" : undefined;

  if (!map.getLayer(HIGHLIGHT_FILL_LAYER)) {
    map.addLayer(
      {
        id: HIGHLIGHT_FILL_LAYER,
        type: "fill",
        source: HIGHLIGHT_BLDG_SOURCE,
        filter: ["!=", ["get", "part"], "roof"],
        layout: { visibility: is3d ? "none" : "visible" },
        paint: {
          "fill-color": ["match", ["get", "role"], "dest", "#0ea5e9", "#3b82f6"],
          "fill-outline-color": ["match", ["get", "role"], "dest", "#a5f3fc", "#bfdbfe"],
          "fill-opacity": 0.94,
        },
      },
      beforeRoute,
    );
  } else {
    map.setLayoutProperty(HIGHLIGHT_FILL_LAYER, "visibility", is3d ? "none" : "visible");
  }

  if (!map.getLayer(HIGHLIGHT_3D_LAYER)) {
    map.addLayer(
      {
        id: HIGHLIGHT_3D_LAYER,
        type: "fill-extrusion",
        source: HIGHLIGHT_BLDG_SOURCE,
        layout: { visibility: is3d ? "visible" : "none" },
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-base": ["get", "base"],
          "fill-extrusion-height": ["get", "top"],
          "fill-extrusion-opacity": 0.98,
          "fill-extrusion-vertical-gradient": true,
        },
      },
      beforeRoute,
    );
  } else {
    map.setLayoutProperty(HIGHLIGHT_3D_LAYER, "visibility", is3d ? "visible" : "none");
  }

  if (!map.getLayer(ENDPOINT_GLOW_LAYER)) {
    map.addLayer(
      {
        id: ENDPOINT_GLOW_LAYER,
        type: "circle",
        source: HIGHLIGHT_PT_SOURCE,
        filter: ["!=", ["get", "isYou"], true],
        paint: {
          "circle-radius": ["match", ["get", "role"], "dest", 18, 14],
          "circle-color": ["match", ["get", "role"], "dest", "#22d3ee", "#60a5fa"],
          "circle-opacity": 0.34,
          "circle-pitch-alignment": "map",
        },
      },
      beforeYou,
    );
  }

  if (!map.getLayer(ENDPOINT_DOT_LAYER)) {
    map.addLayer(
      {
        id: ENDPOINT_DOT_LAYER,
        type: "circle",
        source: HIGHLIGHT_PT_SOURCE,
        filter: ["!=", ["get", "isYou"], true],
        paint: {
          "circle-radius": ["match", ["get", "role"], "dest", 7.5, 6],
          "circle-color": ["match", ["get", "role"], "dest", "#22d3ee", "#60a5fa"],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2.4,
        },
      },
      beforeYou,
    );
  }

  if (!map.getLayer(ENDPOINT_LABEL_LAYER)) {
    map.addLayer({
      id: ENDPOINT_LABEL_LAYER,
      type: "symbol",
      source: HIGHLIGHT_PT_SOURCE,
      layout: {
        "text-field": ["get", "label"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 12.5,
        "text-offset": [0, 1.35],
        "text-anchor": "top",
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        "text-color": ["match", ["get", "role"], "dest", "#a5f3fc", "#f8fbff"],
        "text-halo-color": "#050914",
        "text-halo-width": 2,
      },
    });
  }
}

function pointDistanceM(a: [number, number], b: [number, number]): number {
  const kx = metresPerDegLon((a[1] + b[1]) / 2);
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * METRES_PER_DEG_LAT);
}

function distanceToRingM(pt: [number, number], ring: number[][]): number {
  if (ring.length >= 4 && pointInRing(pt, ring)) return 0;
  let minD = Infinity;
  for (const v of ring) {
    const d = pointDistanceM(pt, [v[0], v[1]]);
    if (d < minD) minD = d;
  }
  const c = ringCenter(ring);
  return Math.min(minD, pointDistanceM(pt, c));
}

function matchBuildingFeatures(
  geo: GeoData,
  pt: [number, number],
  label?: string,
  maxDistM = 60,
): { features: GeoJSON.Feature[]; name: string } | null {
  const norm = label?.trim().toLowerCase() ?? "";
  const genericOrigin = !norm || norm === "you" || norm === "campus centre";
  const prpFeatures = geo.prp?.features ?? [];

  if (
    prpFeatures.length &&
    (norm === "prp" || norm === "pearl research park" || norm === "perl research park")
  ) {
    return { features: prpFeatures, name: "PRP" };
  }

  let bestPrp: { feature: GeoJSON.Feature; name: string; dist: number } | null = null;
  for (const feat of prpFeatures) {
    if (!feat.geometry) continue;
    const fName = String(feat.properties?.name ?? "");
    const polys = extractPolys(feat.geometry);
    if (!polys.length) continue;
    let minDist = Infinity;
    for (const p of polys) {
      if (p.ring.length < 4) continue;
      const d = distanceToRingM(pt, p.ring);
      if (d < minDist) minDist = d;
    }
    if (!genericOrigin && fName && fName.toLowerCase() === norm && minDist < 180) {
      return { features: [feat], name: fName };
    }
    if (minDist <= 40 && (!bestPrp || minDist < bestPrp.dist)) {
      bestPrp = { feature: feat, name: fName, dist: minDist };
    }
  }
  if (bestPrp) {
    return { features: [bestPrp.feature], name: bestPrp.name };
  }

  let best: { feature: GeoJSON.Feature; name: string; dist: number } | null = null;
  for (const feat of geo.buildings?.features ?? []) {
    if (!feat.geometry) continue;
    const fName = String(feat.properties?.name ?? "");
    if (prpFeatures.length && fName === "Perl Research Park") continue;
    const polys = extractPolys(feat.geometry);
    if (!polys.length) continue;

    let minDist = Infinity;
    for (const p of polys) {
      if (p.ring.length < 4) continue;
      const d = distanceToRingM(pt, p.ring);
      if (d < minDist) minDist = d;
    }

    if (!genericOrigin && fName && fName.toLowerCase() === norm && minDist < 180) {
      return { features: [feat], name: fName };
    }
    if (minDist <= maxDistM && (!best || minDist < best.dist)) {
      best = { feature: feat, name: fName, dist: minDist };
    }
  }
  return best ? { features: [best.feature], name: best.name } : null;
}

function extrudeHighlightFeature(
  feat: GeoJSON.Feature,
  role: "origin" | "dest",
  campus: CampusData,
): GeoJSON.Feature[] {
  if (!feat.geometry) return [];
  const name = String(feat.properties?.name ?? "");
  const levels = Number(feat.properties?.levels) || Number(feat.properties?.floors) || 0;
  const isPrp = String(feat.properties?.id ?? "").startsWith("prp-");
  const out: GeoJSON.Feature[] = [];
  // Origin uses vibrant royal blue; destination uses luminous cyan/aqua so both pop and stay clearly distinct.
  const wallColor = role === "dest" ? "#0284c7" : "#2563eb";
  const roofColor = role === "dest" ? "#67e8f9" : "#93c5fd";

  for (const { ring, holes } of extractPolys(feat.geometry)) {
    if (ring.length < 4) continue;
    const area = ringArea(ring);
    const insidePois = isPrp ? [] : campus.pois.filter((p) => pointInRing([p.lon, p.lat], ring));
    const floors = isPrp
      ? levels || 8
      : inferFloors(name, levels, insidePois, area);
    const floorH = isPrp ? 3.6 : 3.4;
    const h = Math.max(8, floors * floorH + 0.9);
    const coords = [closeRing(ring), ...holes.map(closeRing)];
    out.push(
      {
        type: "Feature",
        properties: { role, part: "wall", color: wallColor, base: 0, top: h },
        geometry: { type: "Polygon", coordinates: coords },
      },
      {
        type: "Feature",
        properties: { role, part: "roof", color: roofColor, base: h, top: h + 1.2 },
        geometry: { type: "Polygon", coordinates: coords },
      },
    );
  }
  return out;
}

function dimBackgroundLayers(map: MapLibreMap): void {
  let saved = savedPaintsByMap.get(map);
  if (!saved) {
    saved = new Map();
    savedPaintsByMap.set(map, saved);
  }
  if (!dimmedMaps.has(map)) {
    for (const { layer, prop } of DIMMED_PAINT_RULES) {
      if (!map.getLayer(layer)) continue;
      let props = saved.get(layer);
      if (!props) {
        props = new Map();
        saved.set(layer, props);
      }
      if (!props.has(prop)) {
        props.set(prop, map.getPaintProperty(layer, prop as never));
      }
    }
    dimmedMaps.add(map);
  }

  for (const { layer, prop, dimmed } of DIMMED_PAINT_RULES) {
    if (!map.getLayer(layer)) continue;
    const prev = saved.get(layer)?.get(prop);
    const val = typeof prev === "number" && typeof dimmed === "number" ? Math.min(prev, dimmed) : dimmed;
    map.setPaintProperty(layer, prop as never, val as never);
  }
  setRealisticCampusDimmed(map, true);
}

export function applyRouteHighlight(
  map: MapLibreMap,
  geo: GeoData,
  campus: CampusData,
  origin: { lat: number; lon: number; label: string },
  dest: { lat: number; lon: number; label: string },
  is3d: boolean,
): Array<[number, number]> {
  if (!map.getStyle() || !map.getLayer("route-halo")) return [];
  if (!map.getLayer(HIGHLIGHT_FILL_LAYER)) {
    savedPaintsByMap.delete(map);
    dimmedMaps.delete(map);
  }
  ensureHighlightLayers(map, is3d);
  dimBackgroundLayers(map);

  const originPt: [number, number] = [origin.lon, origin.lat];
  const destPt: [number, number] = [dest.lon, dest.lat];
  const originMatch = matchBuildingFeatures(geo, originPt, origin.label, 55);
  const destMatch = matchBuildingFeatures(geo, destPt, dest.label, 65);
  const originFeatSet = new Set(originMatch?.features ?? []);

  const bldgFeats: GeoJSON.Feature[] = [];
  const boundsPts: Array<[number, number]> = [originPt, destPt];

  for (const feat of originMatch?.features ?? []) {
    bldgFeats.push(...extrudeHighlightFeature(feat, "origin", campus));
    if (feat.geometry) {
      for (const { ring } of extractPolys(feat.geometry)) {
        for (const [lon, lat] of ring) boundsPts.push([lon, lat]);
      }
    }
  }
  for (const feat of destMatch?.features ?? []) {
    if (originFeatSet.has(feat)) continue;
    bldgFeats.push(...extrudeHighlightFeature(feat, "dest", campus));
    if (feat.geometry) {
      for (const { ring } of extractPolys(feat.geometry)) {
        for (const [lon, lat] of ring) boundsPts.push([lon, lat]);
      }
    }
  }

  (map.getSource(HIGHLIGHT_BLDG_SOURCE) as GeoJSONSource | undefined)?.setData({
    type: "FeatureCollection",
    features: bldgFeats,
  });

  const isYouOrigin = origin.label === "you";
  const originLabel = isYouOrigin
    ? originMatch?.name || "Your location"
    : origin.label === "campus centre"
      ? originMatch?.name || "Campus centre"
      : origin.label;

  (map.getSource(HIGHLIGHT_PT_SOURCE) as GeoJSONSource | undefined)?.setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { role: "origin", label: originLabel, isYou: isYouOrigin },
        geometry: { type: "Point", coordinates: originPt },
      },
      {
        type: "Feature",
        properties: { role: "dest", label: dest.label, isYou: false },
        geometry: { type: "Point", coordinates: destPt },
      },
    ],
  });

  return boundsPts;
}

export function clearRouteHighlight(map: MapLibreMap): void {
  setRealisticCampusDimmed(map, false);
  (map.getSource(HIGHLIGHT_BLDG_SOURCE) as GeoJSONSource | undefined)?.setData(EMPTY_FC);
  (map.getSource(HIGHLIGHT_PT_SOURCE) as GeoJSONSource | undefined)?.setData(EMPTY_FC);

  if (!dimmedMaps.has(map)) return;
  const saved = savedPaintsByMap.get(map);
  if (saved) {
    for (const [layer, props] of saved) {
      if (!map.getLayer(layer)) continue;
      for (const [prop, val] of props) {
        map.setPaintProperty(layer, prop as never, val as never);
      }
    }
    saved.clear();
  }
  dimmedMaps.delete(map);
}
