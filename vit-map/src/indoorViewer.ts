import maplibregl, { type GeoJSONSource, type Map as MapLibreMap, type StyleSpecification } from "maplibre-gl";
import { INDOOR_3D_LAYER_ID, Indoor3dScene } from "./indoor3d";
import {
  bearingDeg,
  floorHeading,
  formatBlockLabel,
  getIndoor3dPref,
  getLiftFromPref,
  IndoorNav,
  LIFT_OPTIONS,
  mapStepsToPositions,
  poseAt,
  setIndoor3dPref,
  setLiftFromPref,
  splitAlong,
  type IndoorPlace,
  type IndoorRoute,
  type IndoorStep,
} from "./indoorRouter";
import { popHistoryLayer, pushHistoryLayer } from "./search";
import { FONT_STACK } from "./style";
import type { IndoorBuilding, IndoorIndexEntry, IndoorTarget } from "./types";

const INDOOR_WALL_SCALE = 3.2;
const NAV_ZOOM_OFFSET = 1.6;
const CRAMPED_MIN_H = 150;
const PAD_EXTRA = 12;
const NAV_PITCH = 50;
const OVERVIEW_PITCH = 52;
const OVERVIEW_BEARING = -18;
const FLAT_LAYERS = ["walls", "route-case", "route-done", "route-line"];
const WALK_MS_PER_M = 70;
const WALK_MIN_MS = 450;
const WALK_MAX_MS = 1600;
const ARROW_ICON = "you-arrow";
const MAX_ALT_CONNECTORS = 2;
const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({
  type: "FeatureCollection",
  features,
});
const lineFeat = (coords: Array<[number, number]>, properties: Record<string, unknown> = {}): GeoJSON.Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "LineString", coordinates: coords },
});
const ptFeat = (coords: [number, number], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "Point", coordinates: coords },
});

function createYouArrowImage(color: string): ImageData {
  const c = document.createElement("canvas");
  c.width = 72;
  c.height = 72;
  const ctx = c.getContext("2d")!;
  ctx.shadowColor = "rgba(0,0,0,.45)";
  ctx.shadowBlur = 6;
  ctx.beginPath();
  ctx.arc(36, 36, 31, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.arc(36, 36, 25, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(36, 21);
  ctx.lineTo(47, 48);
  ctx.lineTo(36, 42);
  ctx.lineTo(25, 48);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  return ctx.getImageData(0, 0, 72, 72);
}

function classifyRoomKind(name?: string): string {
  const s = (name ?? "").toLowerCase();
  if (/toilet|washroom|restroom/.test(s)) return "wc";
  if (/\blab/.test(s)) return "lab";
  if (/class/.test(s)) return "class";
  if (/utility|store|electrical/.test(s)) return "service";
  return "room";
}

const ARROW_PATHS: Record<string, string> = {
  straight: "M12 20V5M6 11l6-6 6 6",
  left: "M17 20v-7a4 4 0 0 0-4-4H6M10 5 6 9l4 4",
  right: "M7 20v-7a4 4 0 0 1 4-4h7M14 5l4 4-4 4",
  bearLeft: "M15 20v-6L8 7M8 13V7h6",
  bearRight: "M9 20v-6l7-7M16 13V7h-6",
  around: "M8 20V10a4 4 0 0 1 8 0v4M13 11l3 3 3-3",
  lift: "M6 3h12v18H6zM9.5 9 12 6.5 14.5 9M9.5 15l2.5 2.5 2.5-2.5",
  stairs: "M4 20h4v-4h4v-4h4V8h4",
  arrive: "M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
};

const iconSvg = (key: string) =>
  `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ARROW_PATHS[key] ?? ARROW_PATHS.straight}"/></svg>`;

function stepIcon(step: IndoorStep, connectorKind?: "lift" | "stairs"): string {
  if (step.kind === "arrive") return iconSvg("arrive");
  if (step.kind === "transit") return iconSvg(connectorKind === "stairs" ? "stairs" : "lift");
  if (/around/.test(step.text)) return iconSvg("around");
  const isBear = /Bear/.test(step.text);
  if (/left/.test(step.text)) return iconSvg(isBear ? "bearLeft" : "left");
  if (/right/.test(step.text)) return iconSvg(isBear ? "bearRight" : "right");
  return iconSvg("straight");
}

function buildIndoorStyle(base: string): StyleSpecification {
  const accent = "#4ca1fe";
  const yellow = "#ffdb40";
  const bg = "#050914";
  const fg = "#f1f5ff";

  return {
    version: 8,
    glyphs: `${base}font/{fontstack}/{range}.pbf`,
    light: { anchor: "viewport", color: "#dbeafe", intensity: 0.4, position: [1.15, 210, 30] },
    sources: {
      rooms: { type: "geojson", data: EMPTY_FC },
      "room-markers": { type: "geojson", data: EMPTY_FC },
      walls: { type: "geojson", data: EMPTY_FC },
      route: { type: "geojson", data: EMPTY_FC },
      alt: { type: "geojson", data: EMPTY_FC },
      marks: { type: "geojson", data: EMPTY_FC },
      fixtures: { type: "geojson", data: EMPTY_FC },
      blocks: { type: "geojson", data: EMPTY_FC },
      target: { type: "geojson", data: EMPTY_FC },
      you: { type: "geojson", data: EMPTY_FC },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": bg } },
      {
        id: "room-fill",
        type: "fill",
        source: "rooms",
        paint: {
          "fill-color": [
            "match",
            ["get", "kind"],
            "wc",
            "#0b1a30",
            "lab",
            "#09192e",
            "class",
            "#081529",
            "service",
            "#0a1526",
            "#071122",
          ],
          "fill-outline-color": "#3b82f6",
        },
      },
      {
        id: "room-outline",
        type: "line",
        source: "rooms",
        paint: {
          "line-color": "#4ca1fe",
          "line-width": 1.1,
          "line-opacity": 0.72,
        },
      },
      {
        id: "block-fill",
        type: "fill",
        source: "blocks",
        filter: ["==", ["get", "k"], "area"],
        paint: { "fill-color": ["get", "color"], "fill-opacity": 0.14 },
      },
      {
        id: "target-fill",
        type: "fill",
        source: "target",
        filter: ["==", ["get", "k"], "area"],
        paint: { "fill-color": yellow, "fill-opacity": ["case", ["get", "here"], 0.45, 0.16] },
      },
      {
        id: "target-line",
        type: "line",
        source: "target",
        filter: ["all", ["==", ["get", "k"], "area"], ["get", "here"]],
        layout: { "line-join": "round" },
        paint: { "line-color": yellow, "line-width": 2.5 },
      },
      {
        id: "target-ghost-line",
        type: "line",
        source: "target",
        filter: ["all", ["==", ["get", "k"], "area"], ["!", ["get", "here"]]],
        layout: { "line-join": "round" },
        paint: { "line-color": yellow, "line-width": 2, "line-dasharray": [2, 1.5] },
      },
      {
        id: "alt-line",
        type: "line",
        source: "alt",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#7dd3fc", "line-width": 3.5, "line-opacity": 0.45, "line-dasharray": [0.1, 2] },
      },
      {
        id: "route-case",
        type: "line",
        source: "route",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#06142e", "line-width": 10, "line-opacity": 0.88 },
      },
      {
        id: "route-done",
        type: "line",
        source: "route",
        filter: ["==", ["get", "done"], true],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#7dd3fc", "line-width": 4.5, "line-opacity": 0.32 },
      },
      {
        id: "route-line",
        type: "line",
        source: "route",
        filter: ["!=", ["get", "done"], true],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#7dd3fc", "line-width": 5.5 },
      },
      {
        id: "walls",
        type: "fill-extrusion",
        source: "walls",
        paint: {
          "fill-extrusion-color": "#3b6eb8",
          "fill-extrusion-height": ["*", INDOOR_WALL_SCALE, ["get", "h"]],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.78,
        },
      },
      {
        id: "marks",
        type: "circle",
        source: "marks",
        paint: {
          "circle-radius": ["match", ["get", "kind"], "transit", 7, 8],
          "circle-color": ["match", ["get", "kind"], "start", "#38bdf8", "end", "#fb7185", fg],
          "circle-stroke-color": ["match", ["get", "kind"], "transit", accent, bg],
          "circle-stroke-width": 3,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "room-markers",
        type: "circle",
        source: "room-markers",
        paint: {
          "circle-radius": 3.4,
          "circle-color": yellow,
          "circle-stroke-color": "#050914",
          "circle-stroke-width": 1.2,
          "circle-opacity": 0.9,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "fixture-dot",
        type: "circle",
        source: "fixtures",
        paint: {
          "circle-radius": 5,
          "circle-color": ["match", ["get", "kind"], "entry", "#38bdf8", "lift", "#60a5fa", yellow],
          "circle-stroke-color": bg,
          "circle-stroke-width": 2,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "fixture-label",
        type: "symbol",
        source: "fixtures",
        layout: {
          "text-field": ["get", "label"],
          "text-font": [FONT_STACK],
          "text-size": 10,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-optional": true,
        },
        paint: {
          "text-color": "#bfdbfe",
          "text-halo-color": bg,
          "text-halo-width": 1.4,
        },
      },
      {
        id: "room-label",
        type: "symbol",
        source: "rooms",
        layout: {
          "text-field": ["get", "id"],
          "text-font": [FONT_STACK],
          "text-size": ["interpolate", ["linear"], ["zoom"], 6, 9, 15, 10, 18, 13],
          "text-allow-overlap": false,
          "text-pitch-alignment": "viewport",
        },
        paint: { "text-color": fg, "text-halo-color": bg, "text-halo-width": 1.5 },
      },
      {
        id: "block-label",
        type: "symbol",
        source: "blocks",
        filter: ["==", ["get", "k"], "label"],
        layout: {
          "text-field": ["get", "label"],
          "text-font": [FONT_STACK],
          "text-size": ["case", ["get", "dest"], 13, 11],
          "text-letter-spacing": 0.06,
          "text-transform": "uppercase",
          "text-allow-overlap": false,
          "symbol-sort-key": ["case", ["get", "dest"], 0, 1],
          "text-pitch-alignment": "viewport",
        },
        paint: {
          "text-color": ["case", ["get", "dest"], ["get", "color"], "#93c5fd"],
          "text-halo-color": bg,
          "text-halo-width": 1.6,
        },
      },
      {
        id: "target-label",
        type: "symbol",
        source: "target",
        filter: ["==", ["get", "k"], "label"],
        layout: {
          "text-field": ["get", "label"],
          "text-font": [FONT_STACK],
          "text-size": 14,
          "text-line-height": 1.15,
          "text-allow-overlap": true,
          "text-ignore-placement": false,
          "text-pitch-alignment": "viewport",
        },
        paint: { "text-color": yellow, "text-halo-color": bg, "text-halo-width": 2 },
      },
      {
        id: "you-halo",
        type: "circle",
        source: "you",
        paint: { "circle-radius": 22, "circle-color": accent, "circle-opacity": 0.22, "circle-pitch-alignment": "map" },
      },
      {
        id: "you",
        type: "symbol",
        source: "you",
        layout: {
          "icon-image": ARROW_ICON,
          "icon-rotate": ["get", "heading"],
          "icon-rotation-alignment": "map",
          "icon-pitch-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
      },
    ],
  };
}

function polyCentroid(polys: number[][][][]): [number, number] | null {
  const ring = polys[0]?.[0] ?? [];
  if (!ring.length) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of ring) {
    sx += x;
    sy += y;
  }
  return [sx / ring.length, sy / ring.length];
}

function floorDiffText(fromLvl: number, toLvl: number): string {
  const d = Math.abs(toLvl - fromLvl);
  return `${d} floor${d === 1 ? "" : "s"} ${toLvl > fromLvl ? "up" : "down"}`;
}

const blockTag = (letter: string) => (letter === "X" ? "Entrance" : `Block ${letter}`);

function buildingBounds(b: IndoorBuilding): maplibregl.LngLatBounds {
  const bounds = new maplibregl.LngLatBounds();
  for (const f of b.floors) {
    for (const w of f.walls) {
      for (const p of w.poly) {
        for (const pt of p[0] ?? []) bounds.extend(pt as [number, number]);
      }
    }
  }
  return bounds;
}

export class IndoorViewer {
  private base: string;
  private onClose: () => void;
  private root: HTMLDivElement;
  private map: MapLibreMap | null = null;
  private styleReady = false;
  private nav: IndoorNav | null = null;
  private level: number | null = null;
  private from?: IndoorPlace;
  private to?: IndoorPlace;
  private picking: "from" | "to" = "to";
  private mode: "browse" | "preview" | "nav" = "browse";
  private liftFrom = getLiftFromPref();
  private override?: "lift" | "stairs";
  private via?: string;
  private route: IndoorRoute | null = null;
  private steps: IndoorStep[] = [];
  private stepPos: Array<{ leg: number; s: number }> = [];
  private pos: { leg: number; s: number } | null = null;
  private walkFrame = 0;
  private stepAt = 0;
  private gate = false;
  private lost = false;
  private cache = new Map<string, Promise<IndoorBuilding>>();
  private gen = 0;
  private is3d = getIndoor3dPref();
  private scene3d: Indoor3dScene | null = null;
  private sceneTargetKey = "";
  private chromeObserver: ResizeObserver | null = null;

  constructor(base: string, onClose: () => void) {
    this.base = base;
    this.onClose = onClose;
    this.root = document.getElementById("indoor") as HTMLDivElement;
    this.root.addEventListener("click", (e) => this.onClick(e));
    this.root.addEventListener("input", (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id === "in-q") this.paintResults(target.value);
    });
    this.root.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        this.close();
      } else if (e.key === "Enter" && (e.target as HTMLElement).id === "in-q") {
        this.root.querySelector<HTMLElement>("#in-results [data-place]")?.click();
      }
    });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  private load(id: string): Promise<IndoorBuilding> {
    let p = this.cache.get(id);
    if (!p) {
      p = fetch(`${this.base}data/indoor/${id}.json`).then((res) => {
        if (!res.ok) throw new Error(`indoor/${id}.json: HTTP ${res.status}`);
        return res.json();
      });
      p.catch(() => this.cache.delete(id));
      this.cache.set(id, p);
    }
    return p;
  }

  async open(id: string, opts: { room?: string; start?: boolean } = {}): Promise<void> {
    const token = ++this.gen;
    this.dropMap();
    this.root.hidden = false;
    document.body.classList.add("indoor-open");
    pushHistoryLayer("indoor", () => this.close(), location.pathname + location.search + location.hash);
    this.root.innerHTML = '<div class="in-loading">Loading floor plans…</div>';

    let building: IndoorBuilding;
    try {
      building = await this.load(id);
    } catch (err) {
      if (token !== this.gen) return;
      console.error("indoor load failed", err);
      this.root.innerHTML = `<div class="in-loading">Couldn't load the indoor map.
        <button type="button" data-act="close" class="in-btn ghost">Back to campus</button></div>`;
      return;
    }

    if (token !== this.gen) return;
    this.nav = new IndoorNav(building);
    this.from = this.nav.defaultStart();
    this.to = opts.room ? this.nav.find(opts.room) : undefined;
    this.picking = "to";
    this.override = undefined;
    this.via = undefined;
    this.route = null;
    this.mode = "browse";
    this.level = this.to ? this.to.level : this.is3d ? null : building.floors[0].level;
    this.renderShell();

    try {
      await this.mountMap(building);
    } catch (err) {
      if (token !== this.gen) return;
      console.error("indoor map failed", err);
      const p = this.root.querySelector("#in-panel");
      if (p) p.innerHTML = '<p class="in-hint">The floor plan could not be drawn on this device.</p>';
      return;
    }

    if (token !== this.gen) return;
    this.recompute();
    if (!this.route && !this.to) this.fitBuilding();
    if (opts.start && this.route) this.startNav();
  }

  private fitBuilding(animate = false): void {
    if (!this.map || !this.nav) return;
    this.map.fitBounds(buildingBounds(this.nav.building), {
      padding: this.padding(),
      pitch: this.is3d ? OVERVIEW_PITCH : 0,
      bearing: this.is3d ? OVERVIEW_BEARING : 0,
      duration: animate ? 520 : 0,
    });
  }

  private observeChrome(): void {
    this.chromeObserver?.disconnect();
    const head = this.root.querySelector<HTMLElement>("#in-head");
    const panel = this.root.querySelector<HTMLElement>("#in-panel");
    if (!head || !panel) return;
    const sync = () => {
      const top = head.hidden ? 0 : head.getBoundingClientRect().bottom;
      const bottom = panel.hidden ? 0 : window.innerHeight - panel.getBoundingClientRect().top;
      this.root.style.setProperty("--in-top", `${Math.round(top)}px`);
      this.root.style.setProperty("--in-bottom", `${Math.round(bottom)}px`);
      this.root.classList.toggle("in-cramped", window.innerHeight - top - bottom < CRAMPED_MIN_H);
    };
    this.chromeObserver = new ResizeObserver(sync);
    this.chromeObserver.observe(head);
    this.chromeObserver.observe(panel);
    this.chromeObserver.observe(this.root);
  }

  private dropMap(): void {
    this.stopWalk();
    this.chromeObserver?.disconnect();
    this.chromeObserver = null;
    this.scene3d = null;
    this.map?.remove();
    this.map = null;
    this.styleReady = false;
    delete (window as unknown as { __indoorMap?: MapLibreMap }).__indoorMap;
  }

  close(): void {
    if (this.root.hidden) return;
    this.gen++;
    this.root.hidden = true;
    document.body.classList.remove("indoor-open");
    popHistoryLayer("indoor");
    this.dropMap();
    this.root.innerHTML = "";
    this.onClose();
  }

  private mountMap(building: IndoorBuilding): Promise<void> {
    const container = this.root.querySelector<HTMLElement>("#in-map")!;
    const map = new maplibregl.Map({
      container,
      style: buildIndoorStyle(this.base),
      bounds: buildingBounds(building),
      fitBoundsOptions: { padding: this.padding() },
      pitch: this.is3d ? OVERVIEW_PITCH : 0,
      bearing: this.is3d ? OVERVIEW_BEARING : 0,
      maxPitch: 75,
      attributionControl: false,
      renderWorldCopies: false,
      antialias: true,
    });

    this.map = map;
    map.on("rotate", () => this.paintCompass());
    (window as unknown as { __indoorMap?: MapLibreMap }).__indoorMap = map;
    map.on("click", (e) => this.onMapTap([e.lngLat.lng, e.lngLat.lat]));
    map.on("mouseenter", "room-fill", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "room-fill", () => {
      map.getCanvas().style.cursor = "";
    });
    this.styleReady = false;

    return new Promise((resolve, reject) => {
      const onErr = (e: { error?: Error }) => {
        if (!this.styleReady) reject(e.error ?? new Error("indoor map error"));
      };
      map.once("error", onErr);
      map.once("load", () => {
        this.styleReady = true;
        map.off("error", onErr);
        const accent = "#4ca1fe";
        map.addImage(ARROW_ICON, createYouArrowImage(accent), { pixelRatio: 2 });
        this.apply3d();
        resolve();
      });
    });
  }

  private overviewZoom(): number {
    const map = this.map;
    if (!map || !this.nav) return 0;
    return map.cameraForBounds(buildingBounds(this.nav.building), { padding: this.padding() })?.zoom ?? map.getZoom();
  }

  private padding() {
    const base = window.matchMedia("(max-width: 760px)").matches
      ? { top: 230, bottom: 220, left: 20, right: 76 }
      : { top: 220, bottom: 170, left: 60, right: 100 };
    const head = this.root.querySelector<HTMLElement>("#in-head");
    const panel = this.root.querySelector<HTMLElement>("#in-panel");
    if (!head || !panel || head.hidden || head.offsetHeight === 0) return base;
    const h = window.innerHeight;
    const top = head.getBoundingClientRect().bottom + PAD_EXTRA;
    const bottom = panel.hidden ? 28 : h - panel.getBoundingClientRect().top + PAD_EXTRA;
    return h - top - bottom < h / 3 ? base : { ...base, top: Math.round(top), bottom: Math.round(bottom) };
  }

  private floor(lvl: number | null = this.level) {
    if (lvl === null) return undefined;
    return this.nav?.building.floors.find((f) => f.level === lvl);
  }

  private paintFloor(): void {
    const map = this.map;
    if (!map || !this.styleReady) return;
    if (this.level === null) {
      (map.getSource("rooms") as GeoJSONSource).setData(EMPTY_FC);
      (map.getSource("room-markers") as GeoJSONSource).setData(EMPTY_FC);
      (map.getSource("walls") as GeoJSONSource).setData(EMPTY_FC);
      (map.getSource("fixtures") as GeoJSONSource).setData(EMPTY_FC);
      this.paintTarget();
      this.scene3d?.setActive(null);
      this.paintRoute();
      return;
    }

    const fl = this.floor(this.level);
    if (!fl) return;

    (map.getSource("rooms") as GeoJSONSource).setData(
      fc(
        fl.rooms.map((r) => ({
          type: "Feature",
          properties: { id: r.id, kind: classifyRoomKind(r.name) },
          geometry: { type: "MultiPolygon", coordinates: r.poly },
        })),
      ),
    );
    const markerFeats: GeoJSON.Feature[] = [];
    for (const r of fl.rooms) {
      const c = polyCentroid(r.poly);
      if (c) markerFeats.push(ptFeat(c, { id: r.id }));
    }
    (map.getSource("room-markers") as GeoJSONSource).setData(fc(markerFeats));
    (map.getSource("walls") as GeoJSONSource).setData(
      fc(
        fl.walls.map((w) => ({
          type: "Feature",
          properties: { h: w.h },
          geometry: { type: "MultiPolygon", coordinates: w.poly },
        })),
      ),
    );

    const g = this.nav?.graphs.get(this.level);
    const fixFeats: GeoJSON.Feature[] = [];
    for (const p of this.nav?.places ?? []) {
      if (p.level !== this.level || p.kind === "room") continue;
      const d = g?.doorsOf.get(p.id)?.[0];
      if (!g || d === undefined) continue;
      const kind = p.kind === "entry" ? "entry" : p.id.startsWith("lift") ? "lift" : "stairs";
      fixFeats.push(ptFeat(g.pts[d], { kind, label: p.label }));
    }
    (map.getSource("fixtures") as GeoJSONSource).setData(fc(fixFeats));
    this.paintTarget();
    this.scene3d?.setActive(this.level);
    this.paintRoute();
  }

  private targetRoom() {
    const t = this.to;
    if (!t || t.kind !== "room") return;
    const r = this.floor(t.level)?.rooms.find((x) => x.id === t.id);
    return r ? { id: r.id, poly: r.poly, level: t.level } : undefined;
  }

  private paintTarget(): void {
    const map = this.map;
    const nav = this.nav;
    if (!map || !nav || !this.styleReady) return;

    const target = this.targetRoom();
    const fl = this.floor();
    if (!fl) {
      (map.getSource("target") as GeoJSONSource).setData(EMPTY_FC);
      (map.getSource("blocks") as GeoJSONSource).setData(EMPTY_FC);
      const key = target ? `${target.id}@${target.level}` : "";
      if (this.scene3d && key !== this.sceneTargetKey) {
        this.sceneTargetKey = key;
        this.scene3d.setTarget(target ? { poly: target.poly, level: target.level } : null);
      }
      return;
    }

    const feats: GeoJSON.Feature[] = [];
    if (target) {
      const here = target.level === this.level;
      feats.push({
        type: "Feature",
        properties: { k: "area", here },
        geometry: { type: "MultiPolygon", coordinates: target.poly },
      });
      const c = polyCentroid(target.poly);
      const label = here ? target.id : `${target.id}\n${floorDiffText(this.level!, target.level)}`;
      if (c) feats.push(ptFeat(c, { k: "label", label }));
    }
    (map.getSource("target") as GeoJSONSource).setData(fc(feats));
    map.setFilter("room-label", target && target.level === this.level ? ["!=", ["get", "id"], target.id] : null);

    const blkMap = new Map((nav.building.blocks ?? []).map((b) => [b.id, b]));
    const destBlock = this.to?.block?.id;
    const blkFeats: GeoJSON.Feature[] = [];
    const centers = new Map<string, { x: number; y: number; n: number }>();

    for (const r of fl.rooms) {
      const b = r.block ? blkMap.get(r.block) : undefined;
      const c = b && polyCentroid(r.poly);
      if (!b || !c) continue;
      const acc = centers.get(b.id) ?? { x: 0, y: 0, n: 0 };
      centers.set(b.id, { x: acc.x + c[0], y: acc.y + c[1], n: acc.n + 1 });
      if (b.id === destBlock) {
        blkFeats.push({
          type: "Feature",
          properties: { k: "area", color: b.color },
          geometry: { type: "MultiPolygon", coordinates: r.poly },
        });
      }
    }

    for (const [id, acc] of centers) {
      const b = blkMap.get(id)!;
      blkFeats.push(
        ptFeat([acc.x / acc.n, acc.y / acc.n], {
          k: "label",
          label: blockTag(b.letter),
          color: b.color,
          dest: id === destBlock,
        }),
      );
    }
    (map.getSource("blocks") as GeoJSONSource).setData(fc(blkFeats));

    const key = target ? `${target.id}@${target.level}` : "";
    if (this.scene3d && key !== this.sceneTargetKey) {
      this.sceneTargetKey = key;
      this.scene3d.setTarget(target ? { poly: target.poly, level: target.level } : null);
    }
  }

  private paintRoute(): void {
    const map = this.map;
    if (!map || !this.styleReady) return;
    const r = this.route;
    this.paintProgress(false);

    const marks: GeoJSON.Feature[] = [];
    if (r && !this.scene3d && this.level !== null) {
      const first = r.legs[0];
      const last = r.legs[r.legs.length - 1];
      if (first.level === this.level) marks.push(ptFeat(first.coords[0], { kind: "start" }));
      if (last.level === this.level) marks.push(ptFeat(last.coords[last.coords.length - 1], { kind: "end" }));
      if (r.connector) {
        if (first.level === this.level) marks.push(ptFeat(first.coords[first.coords.length - 1], { kind: "transit" }));
        if (last.level === this.level) marks.push(ptFeat(last.coords[0], { kind: "transit" }));
      }
    } else if (!r && this.level !== null && this.from?.level === this.level) {
      const g = this.nav?.graphs.get(this.level);
      const d = g?.doorsOf.get(this.from.id)?.[0];
      if (g && d !== undefined) marks.push(ptFeat(g.pts[d], { kind: "start" }));
    }

    (map.getSource("marks") as GeoJSONSource).setData(fc(marks));
    this.scene3d?.setRoute(r, this.mode === "nav" ? this.pos : null);

    const alt = r?.connector ? r.options.find((o) => o.id !== r.connector!.id) : undefined;
    const altLeg =
      this.mode === "preview" && r && alt && this.nav
        ? this.nav
            .route(r.from, r.to, { liftFromFloors: this.liftFrom }, r.connector!.kind, alt.id)
            ?.legs.find((l) => l.level === this.level)
        : undefined;
    (map.getSource("alt") as GeoJSONSource).setData(fc(altLeg ? [lineFeat(altLeg.coords)] : []));
  }

  private paintProgress(update3d: boolean): void {
    const map = this.map;
    const r = this.route;
    if (!map || !this.styleReady) return;

    const pos = this.mode === "nav" ? this.pos : null;
    const legIdx = r ? r.legs.findIndex((l) => l.level === this.level) : -1;
    const coords = legIdx >= 0 ? r!.legs[legIdx].coords : [];

    let lines: GeoJSON.Feature[] = [];
    if (legIdx >= 0) {
      if (!pos || legIdx > pos.leg) lines = [lineFeat(coords)];
      else if (legIdx < pos.leg) lines = [lineFeat(coords, { done: true })];
      else {
        const [done, rest] = splitAlong(coords, pos.s);
        lines = [lineFeat(done, { done: true }), lineFeat(rest)];
      }
    }
    const valid = lines.filter((f) => (f.geometry as GeoJSON.LineString).coordinates.length >= 2);
    (map.getSource("route") as GeoJSONSource).setData(fc(valid));

    const pose = r && pos && r.legs[pos.leg]?.level === this.level ? poseAt(r, pos) : null;
    (map.getSource("you") as GeoJSONSource).setData(fc(pose ? [ptFeat(pose.at, { heading: pose.heading })] : []));
    if (update3d) this.scene3d?.setRoute(r, pos);
  }

  private walkTo(target: { leg: number; s: number }, ms: number): void {
    cancelAnimationFrame(this.walkFrame);
    const start = this.pos;
    if (!start || start.leg !== target.leg || ms <= 0) {
      this.pos = target;
      this.paintProgress(true);
      return;
    }
    const t0 = performance.now();
    const tick = (now: number) => {
      if (this.mode !== "nav") return;
      const t = Math.min(1, (now - t0) / ms);
      const ease = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      this.pos = { leg: target.leg, s: start.s + (target.s - start.s) * ease };
      this.paintProgress(t >= 1);
      if (t < 1) this.walkFrame = requestAnimationFrame(tick);
    };
    this.walkFrame = requestAnimationFrame(tick);
  }

  private walkMs(target: { leg: number; s: number }): number {
    const start = this.pos;
    if (!start || start.leg !== target.leg || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return 0;
    }
    const metres = Math.abs(target.s - start.s) * (111320 / 5);
    return Math.min(WALK_MAX_MS, Math.max(WALK_MIN_MS, metres * WALK_MS_PER_M));
  }

  private stopWalk(): void {
    cancelAnimationFrame(this.walkFrame);
    this.pos = null;
  }

  private setLevel(lvl: number | null, fitAll = false): void {
    if (lvl === null) {
      if (!this.is3d) {
        this.is3d = true;
        setIndoor3dPref(true);
        this.apply3d();
      }
      this.level = null;
      this.paintFloor();
      this.paintHeader();
      this.paintRail();
      if (fitAll) this.fitBuilding(true);
      for (const btn of this.root.querySelectorAll<HTMLElement>(".in-journey [data-level]")) {
        btn.classList.remove("on");
        btn.setAttribute("aria-pressed", "false");
      }
      return;
    }
    if (!this.floor(lvl)) return;
    this.level = lvl;
    this.paintFloor();
    this.paintHeader();
    this.paintRail();
    for (const btn of this.root.querySelectorAll<HTMLElement>(".in-journey [data-level]")) {
      const on = Number(btn.dataset.level) === lvl;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  }

  private onMapTap(pt: [number, number]): void {
    if (!this.nav || this.mode === "nav" || this.level === null) return;
    const hit = this.nav.roomAt(this.level, pt);
    if (hit) this.choose(hit);
  }

  private choose(place: IndoorPlace): void {
    if (this.picking === "from") this.from = place;
    else this.to = place;
    this.picking = "to";
    this.override = undefined;
    this.via = undefined;
    const wasLost = this.lost;
    this.lost = false;
    this.recompute();
    if (wasLost && this.route) this.startNav();
  }

  private imLost(): void {
    this.stopWalk();
    this.lost = true;
    this.picking = "from";
    this.mode = this.route ? "preview" : "browse";
    this.gate = false;
    this.renderPanel();
    this.paintHeader();
    this.paintRoute();
    const inp = this.root.querySelector<HTMLInputElement>("#in-q");
    if (inp) {
      inp.placeholder = "What room number can you see?";
      inp.focus();
    }
  }

  private arrive(): void {
    this.stopWalk();
    const dest = this.route?.to;
    this.from = dest;
    this.to = undefined;
    this.route = null;
    this.override = undefined;
    this.via = undefined;
    this.gate = false;
    this.mode = "browse";
    this.scene3d?.setRoute(null);
    if (dest) this.level = dest.level;
    this.renderPanel();
    this.paintHeader();
    this.paintRail();
    this.paintFloor();
  }

  private recompute(): void {
    const nav = this.nav;
    if (!nav) return;
    const same = this.from && this.to && this.from.id === this.to.id && this.from.level === this.to.level;
    this.route =
      this.from && this.to && !same
        ? nav.route(this.from, this.to, { liftFromFloors: this.liftFrom }, this.override, this.via)
        : null;
    if (this.route) this.via = this.route.connector?.id;
    this.mode = this.route ? "preview" : "browse";
    this.renderPanel();
    this.paintHeader();
    this.paintRail();
    this.paintFloor();
    if (this.route || this.to) this.frameLeg();
  }

  private frameLeg(legIdx?: number): void {
    const map = this.map;
    const r = this.route;
    const target = this.targetRoom();
    const leg = r ? r.legs[legIdx ?? r.legs.length - 1] : undefined;
    const lvl = leg?.level ?? target?.level;
    if (!map || lvl === undefined) return;
    if (this.level !== lvl) this.setLevel(lvl);
    const bounds = new maplibregl.LngLatBounds();
    for (const pt of leg?.coords ?? []) bounds.extend(pt);
    if (target) {
      for (const pt of target.poly[0]?.[0] ?? []) bounds.extend(pt as [number, number]);
    }
    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, {
        padding: this.padding(),
        maxZoom: this.overviewZoom() + 1,
        pitch: this.is3d ? OVERVIEW_PITCH : 0,
        bearing: this.is3d ? OVERVIEW_BEARING : 0,
        duration: 600,
      });
    }
  }

  private apply3d(): void {
    const map = this.map;
    const nav = this.nav;
    if (!map || !nav || !this.styleReady) return;
    for (const id of FLAT_LAYERS) {
      map.setLayoutProperty(id, "visibility", this.is3d ? "none" : "visible");
    }
    if (this.is3d && !this.scene3d) {
      const c = buildingBounds(nav.building).getCenter();
      this.scene3d = new Indoor3dScene(nav.building, [c.lng, c.lat], {
        wallSide: "#2b56a3",
        wallTop: "#8bc0ff",
        wallEdge: "#b8dcff",
        slabSingle: "#081226",
        slabStacked: "#132952",
        roomBorder: "#4ca1fe",
        route: "#7dd3fc",
        start: "#38bdf8",
        end: "#fb7185",
        target: "#f8d04a",
      });
      this.sceneTargetKey = "";
      map.addLayer(this.scene3d.layer, "marks");
      this.scene3d.setActive(this.level, false);
      this.paintTarget();
    } else if (!this.is3d && this.scene3d) {
      map.removeLayer(INDOOR_3D_LAYER_ID);
      this.scene3d = null;
    }

    if (this.is3d) {
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.touchPitch.enable();
    } else {
      if (this.level === null) {
        this.level = this.to?.level ?? nav.building.floors[0].level;
      }
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.touchPitch.disable();
    }
    this.paintFloor();
    this.paintHeader();
    this.paintRail();
  }

  private toggle3d(): void {
    this.is3d = !this.is3d;
    setIndoor3dPref(this.is3d);
    this.apply3d();
    this.map?.easeTo({
      pitch: this.is3d ? (this.mode === "nav" ? NAV_PITCH : OVERVIEW_PITCH) : 0,
      bearing: this.is3d ? (this.mode === "nav" ? this.map.getBearing() : OVERVIEW_BEARING) : 0,
      duration: 650,
    });
  }

  private paintCompass(): void {
    const span = this.root.querySelector<HTMLElement>("#in-compass span");
    if (span && this.map) span.style.transform = `rotate(${-this.map.getBearing()}deg)`;
  }

  private startNav(): void {
    if (!this.route || !this.nav) return;
    this.steps = this.nav.steps(this.route);
    this.stepPos = mapStepsToPositions(this.route, this.steps);
    this.stopWalk();
    this.stepAt = 0;
    this.gate = false;
    this.mode = "nav";
    this.paintHeader();
    this.paintRoute();
    this.showStep();
  }

  private showStep(): void {
    const step = this.steps[this.stepAt];
    const map = this.map;
    if (!step || !map || !this.nav) return;
    const sp = this.stepPos[this.stepAt];
    if (sp && this.pos && this.pos.leg !== sp.leg) this.pos = null;
    const ms = sp ? this.walkMs(sp) : 0;
    if (this.level !== step.level) this.setLevel(step.level);
    const [a, b] = step.focus;
    map.easeTo({
      center: a,
      bearing: b && this.is3d ? bearingDeg(a, b) : this.is3d ? map.getBearing() : 0,
      pitch: this.is3d ? NAV_PITCH : 0,
      zoom: this.overviewZoom() + NAV_ZOOM_OFFSET,
      offset: [0, 60],
      duration: Math.max(700, ms),
    });
    if (sp) this.walkTo(sp, ms);
    this.paintPanelNav();
  }

  private next(): void {
    const step = this.steps[this.stepAt];
    if (!step) return;
    if (step.kind === "transit" && !this.gate) {
      this.gate = true;
      this.paintPanelNav();
      return;
    }
    if (step.kind === "arrive") {
      this.arrive();
      return;
    }
    this.gate = false;
    this.stepAt = Math.min(this.steps.length - 1, this.stepAt + 1);
    this.showStep();
  }

  private back(): void {
    this.gate = false;
    this.stepAt = Math.max(0, this.stepAt - 1);
    this.showStep();
  }

  private endNav(): void {
    this.stopWalk();
    this.mode = this.route ? "preview" : "browse";
    this.gate = false;
    this.renderPanel();
    this.paintHeader();
    this.paintRoute();
    this.frameLeg();
  }

  private renderShell(): void {
    const b = this.nav!.building;
    this.root.innerHTML = `
      <div id="in-map" aria-label="${esc(b.name)} indoor map"></div>
      <header id="in-head"></header>
      <nav id="in-rail" aria-label="Floors"></nav>
      <section id="in-panel" aria-live="polite"></section>`;
    this.observeChrome();
  }

  private paintHeader(): void {
    const head = this.root.querySelector<HTMLElement>("#in-head");
    const nav = this.nav;
    if (!head || !nav) return;
    if (this.mode === "nav") {
      head.hidden = true;
      return;
    }
    head.hidden = false;
    const b = nav.building;
    const chip = (role: "from" | "to", place?: IndoorPlace) => `
      <button type="button" class="in-chip ${role}${this.picking === role ? " picking" : ""}" data-act="pick-${role}">
        <i aria-hidden="true"></i>
        <span><b>${esc(place?.label ?? (role === "to" ? "Where to?" : "Starting point"))}</b>
        <small>${esc(place ? place.sub : role === "to" ? "Tap a room or search" : "Pick where you are")}</small></span>
      </button>`;
    const r = this.route;
    const summary = r
      ? r.connector
        ? `${floorHeading(nav.labelOf(r.from.level))} → ${floorHeading(nav.labelOf(r.to.level))} · via ${r.connector.label}`
        : `Same floor · ${floorHeading(nav.labelOf(r.from.level))}`
      : this.level === null
        ? `${b.floors.length} floors · choose a floor to explore, or search for a room`
        : `${b.floors.length} floors · tap a room or search`;

    head.innerHTML = `
      <div class="in-title">
        <button type="button" class="in-icon" data-act="close" aria-label="Back to campus map">←</button>
        <div><div class="in-kicker">${esc(b.short)} · indoor · ${this.level === null ? "All floors" : esc(floorHeading(nav.labelOf(this.level)))}</div><h2>${esc(b.name)}</h2></div>
        <button type="button" class="in-icon" data-act="prefs" aria-label="Lift preference" aria-expanded="false">⇅</button>
      </div>
      <div id="in-prefs" hidden>
        <div class="in-kicker">How many floors before you'd rather take the lift?</div>
        ${LIFT_OPTIONS.map((o) => `<button type="button" class="in-pref${o.value === this.liftFrom ? " on" : ""}" data-act="pref" data-v="${o.value}">${esc(o.label)}</button>`).join("")}
      </div>
      <div class="in-ends">
        ${chip("from", this.from)}
        <button type="button" class="in-icon swap" data-act="swap" aria-label="Swap start and destination">⇄</button>
        ${chip("to", this.to)}
      </div>
      <label class="in-search"><span class="sr">Find a room</span>
        <input id="in-q" type="search" autocomplete="off" spellcheck="false"
          placeholder="${this.picking === "from" ? "Search your starting room…" : `Search a room in ${esc(b.short)}…`}">
      </label>
      <div id="in-results" role="listbox"></div>
      <div class="in-summary">${esc(summary)}</div>`;
  }

  private paintResults(q: string): void {
    const res = this.root.querySelector<HTMLElement>("#in-results");
    if (!res || !this.nav) return;
    const list = this.nav.search(q, 8);
    res.innerHTML =
      list
        .map(
          (p) => `
      <button type="button" role="option" data-place="${esc(p.id)}" data-level="${p.level}">
        <b>${esc(p.label)}</b><small>${esc(p.sub)}</small>
      </button>`,
        )
        .join("") ||
      (q.trim() ? `<div class="in-empty">No room “${esc(q)}” in ${esc(this.nav.building.short)}</div>` : "");
  }

  private paintRail(): void {
    const rail = this.root.querySelector<HTMLElement>("#in-rail");
    const nav = this.nav;
    if (!rail || !nav) return;
    const destLvl = this.route?.to.level ?? this.to?.level;
    rail.innerHTML =
      `
      <button type="button" class="in-mode" data-act="toggle3d" aria-pressed="${this.is3d}"
        title="${this.is3d ? "Switch to flat plan" : "Switch to 3D"}">${this.is3d ? "3D" : "2D"}</button>
      ${this.is3d ? '<button type="button" id="in-compass" data-act="north" aria-label="Face north" title="Face north"><span>N</span></button>' : ""}
      <div class="in-floors">` +
      (this.is3d
        ? `<button type="button" data-act="all-floors" class="in-all${this.level === null ? " on" : ""}" aria-pressed="${this.level === null}" aria-label="All floors stacked">ALL</button>`
        : "") +
      [...nav.building.floors]
        .reverse()
        .map(
          (f) => `
      <button type="button" data-act="floor" data-level="${f.level}"
        class="${f.level === this.level ? "on" : ""}${f.level === destLvl ? " dest" : ""}"
        aria-pressed="${f.level === this.level}" aria-label="${esc(floorHeading(f.label))}${f.level === destLvl ? ", destination floor" : ""}">${esc(f.label)}</button>`,
        )
        .join("") +
      "</div>";
    this.paintCompass();
  }

  private renderPanel(): void {
    if (this.mode === "nav") {
      this.paintPanelNav();
      return;
    }
    const panel = this.root.querySelector<HTMLElement>("#in-panel");
    if (!panel) return;
    const r = this.route;
    if (!r && !this.to) {
      panel.hidden = true;
      panel.innerHTML = "";
      return;
    }
    panel.hidden = false;
    if (!r) {
      const same =
        this.to && this.from && this.to.id === this.from.id && this.to.level === this.from.level;
      const hint = this.to
        ? same
          ? `You are at ${esc(this.to.label)}.`
          : `No indoor route to ${esc(this.to.label)} from here.`
        : "Tap a room on the map, or search for one above.";
      panel.innerHTML = `${this.destCard()}<p class="in-hint">${hint}</p>`;
      return;
    }

    const altKind = r.connector ? (r.connector.kind === "lift" ? "stairs" : "lift") : undefined;
    const alts = r.options
      .slice(0, MAX_ALT_CONNECTORS)
      .map(
        (o) => `
      <button type="button" class="in-alt${o.id === r.connector?.id ? " on" : ""}" data-act="via" data-id="${esc(o.id)}"
        aria-pressed="${o.id === r.connector?.id}">
        <b>via ${esc(o.label)}</b><small>${o.id === r.connector?.id ? "Selected" : "Tap to use"}</small>
      </button>`,
      )
      .join("");

    panel.innerHTML = `
      ${this.destCard()}
      ${this.journey(r)}
      ${alts ? `<div class="in-alts">${alts}</div>` : ""}
      <div class="in-row">
        ${altKind ? `<button type="button" class="in-btn ghost" data-act="kind" data-kind="${altKind}">${altKind === "stairs" ? "Stairs this time" : "Lift this time"}</button>` : ""}
        <button type="button" class="in-btn primary" data-act="start">Start navigation</button>
      </div>`;
  }

  private destCard(): string {
    const dest = this.to;
    const nav = this.nav;
    if (!dest || !nav) return "";
    const blk = dest.block;
    const sub = [blk && formatBlockLabel(blk, nav.building.short), floorHeading(nav.labelOf(dest.level))]
      .filter(Boolean)
      .join(" · ");
    const badge = blk ? (blk.letter === "X" ? "⌂" : blk.letter) : nav.labelOf(dest.level);
    return `
      <div class="in-dest">
        <span class="in-dest-tag" style="--c:${esc(blk?.color ?? "var(--gold)")}" aria-hidden="true">${esc(badge)}</span>
        <div><b>${esc(nav.building.short)} ${esc(dest.label)}</b><small>${esc(sub)}</small></div>
        <button type="button" class="in-icon" data-act="show-dest" aria-label="Show ${esc(dest.label)} on the map" title="Show on the map">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>
        </button>
      </div>`;
  }

  private journey(r: IndoorRoute): string {
    const nav = this.nav;
    if (!nav || !r.connector || r.legs.length < 2) return "";
    const label = r.connector.label;
    const pairs = [
      [r.from.label, label],
      [label, r.to.label],
    ];
    return `<div class="in-journey" role="group" aria-label="Floors on this route">${r.legs
      .map((l, i) => {
        const on = l.level === this.level;
        return `<button type="button" data-act="leg" data-i="${i}" data-level="${l.level}" class="${on ? "on" : ""}" aria-pressed="${on}">
        <span>${esc(nav.labelOf(l.level))}</span><small>${esc(pairs[i][0])} → ${esc(pairs[i][1])}</small>
      </button>`;
      })
      .join('<i aria-hidden="true"></i>')}</div>`;
  }

  private paintPanelNav(): void {
    const panel = this.root.querySelector<HTMLElement>("#in-panel");
    const step = this.steps[this.stepAt];
    const nav = this.nav;
    if (!panel || !step || !nav || !this.route) return;
    panel.hidden = false;
    const rem = this.steps.length - 1 - this.stepAt;
    const pct = Math.round(((this.stepAt + 1) / this.steps.length) * 100);

    if (this.gate && step.toLevel !== undefined) {
      const fl = floorHeading(nav.labelOf(step.toLevel));
      panel.innerHTML = `
        <div class="in-gate" role="dialog" aria-label="Floor change">
          <div class="in-kicker">Heading to ${esc(fl)}</div>
          <p>Take ${esc(this.route.connector?.label ?? "the lift")}. Tap continue once you reach ${esc(fl)}.</p>
          <div class="in-row">
            <button type="button" class="in-btn ghost" data-act="gate-no">Not yet</button>
            <button type="button" class="in-btn primary" data-act="gate-yes">I'm on ${esc(fl)}</button>
          </div>
        </div>`;
      return;
    }

    panel.innerHTML = `
      <div class="in-progress" role="progressbar" aria-valuemin="1" aria-valuemax="${this.steps.length}" aria-valuenow="${this.stepAt + 1}"><i style="width:${pct}%"></i></div>
      <div class="in-step">
        <span class="in-arrow ${step.kind}">${stepIcon(step, this.route.connector?.kind)}</span>
        <div><b>${esc(step.text)}</b><small>${esc(step.sub)}</small></div>
        <span class="in-stepfloor"><small>Floor</small>${esc(nav.labelOf(step.level))}</span>
      </div>
      <div class="in-meta"><span>Arrival: <b>${esc(this.route.to.label)}</b></span><span>Step ${this.stepAt + 1} of ${this.steps.length}${rem ? ` · ${rem} to go` : ""}</span></div>
      <div class="in-row">
        <button type="button" class="in-btn danger" data-act="end">End</button>
        <button type="button" class="in-btn ghost" data-act="lost">I'm lost</button>
        ${this.stepAt > 0 ? '<button type="button" class="in-btn ghost" data-act="back">Back</button>' : ""}
        <button type="button" class="in-btn primary" data-act="next">${step.kind === "arrive" ? "Done" : "Next step"}</button>
      </div>`;
  }

  private onClick(e: MouseEvent): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act], [data-place]");
    if (!el) return;
    if (el.dataset.act === "close") {
      this.close();
      return;
    }
    if (!this.nav) return;
    if (el.dataset.place) {
      const hit = this.nav.find(el.dataset.place, Number(el.dataset.level));
      if (hit) {
        this.setLevel(hit.level);
        this.choose(hit);
      }
      return;
    }

    switch (el.dataset.act) {
      case "all-floors":
        this.setLevel(null, true);
        break;
      case "floor":
        this.setLevel(Number(el.dataset.level));
        break;
      case "pick-from":
      case "pick-to":
        this.picking = el.dataset.act === "pick-from" ? "from" : "to";
        this.paintHeader();
        this.root.querySelector<HTMLInputElement>("#in-q")?.focus();
        break;
      case "swap":
        if (this.from && this.to) {
          [this.from, this.to] = [this.to, this.from];
          this.via = undefined;
          this.recompute();
        }
        break;
      case "prefs": {
        const p = this.root.querySelector<HTMLElement>("#in-prefs");
        if (p) {
          p.hidden = !p.hidden;
          el.setAttribute("aria-expanded", String(!p.hidden));
        }
        break;
      }
      case "pref":
        this.liftFrom = Number(el.dataset.v);
        setLiftFromPref(this.liftFrom);
        this.override = undefined;
        this.via = undefined;
        this.recompute();
        break;
      case "kind":
        this.override = el.dataset.kind as "lift" | "stairs";
        this.via = undefined;
        this.recompute();
        break;
      case "via":
        this.via = el.dataset.id;
        this.recompute();
        break;
      case "start":
        this.startNav();
        break;
      case "leg":
        this.frameLeg(Number(el.dataset.i));
        break;
      case "show-dest":
        this.frameLeg();
        break;
      case "next":
        this.next();
        break;
      case "back":
        this.back();
        break;
      case "end":
        this.endNav();
        break;
      case "gate-no":
        this.gate = false;
        this.paintPanelNav();
        break;
      case "gate-yes":
        this.next();
        break;
      case "lost":
        this.imLost();
        break;
      case "toggle3d":
        this.toggle3d();
        break;
      case "north":
        this.map?.easeTo({ bearing: 0, duration: 500 });
        break;
    }
  }
}

export function initIndoorPicker(buildings: IndoorIndexEntry[], onSelect: (id: string) => void): void {
  const btn = document.getElementById("go-indoor");
  const menu = document.getElementById("indoor-pick");
  if (!btn || !menu) return;
  if (!buildings.length) {
    btn.hidden = true;
    return;
  }

  btn.hidden = false;
  menu.innerHTML = `
    <div class="ip-head">Indoor navigation</div>
    ${buildings
      .map(
        (b) => `
      <button type="button" role="menuitem" data-building="${esc(b.id)}">
        <span class="ip-code">${esc(b.short)}</span>
        <span class="ip-main">
          <span class="ip-name">${esc(b.name)}</span>
          <span class="ip-sub">${b.floors.length} floors · ${b.rooms} rooms</span>
        </span>
        <span class="ip-go" aria-hidden="true">›</span>
      </button>`,
      )
      .join("")}`;

  const isOpen = () => !menu.hidden;
  const open = () => {
    const rect = btn.getBoundingClientRect();
    menu.style.top = `${Math.round(rect.bottom + 6)}px`;
    const w = Math.min(300, window.innerWidth - 24);
    menu.style.width = `${w}px`;
    menu.style.left = `${Math.round(Math.max(12, Math.min(rect.left, window.innerWidth - w - 12)))}px`;
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    menu.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };
  const close = () => {
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (isOpen()) close();
    else open();
  });
  menu.addEventListener("click", (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>("[data-building]");
    if (item?.dataset.building) {
      close();
      onSelect(item.dataset.building);
    }
  });
  document.addEventListener("click", (e) => {
    if (isOpen() && !menu.contains(e.target as Node)) close();
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && isOpen()) {
        e.stopImmediatePropagation();
        close();
        btn.focus();
      }
    },
    true,
  );
  window.addEventListener("resize", () => {
    if (isOpen()) close();
  });
}

const CABIN_RE = /^(TT|SJT|PRP)\b[\s-]*(?:[A-Z]\s+)?(?:BLOCK\b)?[\s-]*(G\d{2}|\d{3})(?:\s*-?\s*([A-Z])\b)?/;
const ANNEX_RE = /\b(ANNEX|ANX|WTP)\b/;

export function lookupIndoorRoom(
  buildings: IndoorIndexEntry[],
  buildingId?: string,
  room?: string,
): IndoorTarget | null {
  if (!buildingId || !room) return null;
  const b = buildings.find((x) => x.id === buildingId);
  const norm = room.toUpperCase();
  const place = b?.places?.find(([id]) => id.toUpperCase() === norm);
  if (!b || !place) return null;
  const blk = place[3] ? b.blocks?.find((x) => x.id === place[3]) : undefined;
  return {
    building: b.id,
    short: b.short,
    name: b.name,
    room: place[0],
    floor: place[1],
    ...(blk ? { block: { id: blk.id, label: formatBlockLabel(blk, b.short), color: blk.color } } : {}),
  };
}

export function parseCabinIndoorTarget(cabin: string | undefined, buildings: IndoorIndexEntry[]): IndoorTarget | null {
  if (!cabin) return null;
  const norm = cabin.toUpperCase().trim().replace(/['"]/g, "").replace(/\bG[\s-]+(\d{2})\b/, "G$1");
  if (ANNEX_RE.test(norm)) return null;
  const m = CABIN_RE.exec(norm);
  if (!m) return null;
  const [, short, num, wing] = m;
  const b = buildings.find((x) => x.short === short);
  if (!b) return null;
  for (const cand of wing ? [num + wing, num] : [num]) {
    const hit = lookupIndoorRoom(buildings, b.id, cand);
    if (hit) return hit;
  }
  return null;
}

let roomChoiceModal: HTMLDivElement | null = null;

export function closeRoomChoice(): void {
  if (roomChoiceModal) {
    roomChoiceModal.remove();
    roomChoiceModal = null;
    popHistoryLayer("room-choice");
  }
}

export function showRoomChoiceDialog(
  target: IndoorTarget,
  suggested: "inside" | "outside" | null,
  metres: number | null,
  onPick: (choice: "inside" | "outside") => void,
): void {
  closeRoomChoice();
  const { short, room, floor, block } = target;
  const where = block ? `${short} ${block.label}` : target.name;
  const destLabel = block ? where : short;
  const floorDesc = floor === "G" ? "ground floor" : `floor ${esc(floor)}`;
  const distText =
    metres == null
      ? `Take you to ${esc(destLabel)} first, or start the indoor map?`
      : suggested === "inside"
        ? `Your location is at ${esc(short)}, so you are probably inside already.`
        : `You are about ${metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`} from ${esc(destLabel)}.`;

  const opt = (choice: "outside" | "inside", title: string, sub: string) => `
    <button type="button" class="cc-opt${suggested === choice ? " suggested" : ""}" data-choice="${choice}">
      <span class="cc-title">${title}${suggested === choice ? '<span class="cc-tag">Suggested</span>' : ""}</span>
      <span class="cc-sub">${sub}</span>
    </button>`;

  roomChoiceModal = document.createElement("div");
  roomChoiceModal.id = "room-choice";
  roomChoiceModal.setAttribute("role", "dialog");
  roomChoiceModal.setAttribute("aria-modal", "true");
  roomChoiceModal.setAttribute("aria-labelledby", "cc-h");
  roomChoiceModal.innerHTML = `
    <div class="cc-box">
      <h2 id="cc-h">Get to ${esc(short)} ${esc(room)}</h2>
      ${block ? `<p class="cc-where"><i style="background:${esc(block.color)}" aria-hidden="true"></i>${esc(block.label)} · ${floorDesc}</p>` : ""}
      <p class="cc-hint">${distText}</p>
      ${opt("outside", `Take me to ${esc(block ? block.label : short)}, then to ${esc(room)}`, `Walking route to ${esc(where)}. Indoor directions to ${esc(room)} (${floorDesc}) start when you get there.`)}
      ${opt("inside", "Start the indoor map now", `I'm already inside ${esc(short)}. Directions to ${esc(room)} from the entrance.`)}
      <button type="button" class="cc-cancel" data-choice="">Cancel</button>
    </div>`;

  document.body.append(roomChoiceModal);
  pushHistoryLayer("room-choice", closeRoomChoice, location.pathname + location.search + location.hash);

  roomChoiceModal.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t === roomChoiceModal) {
      closeRoomChoice();
      return;
    }
    const btn = t.closest<HTMLElement>("[data-choice]");
    if (!btn) return;
    const choice = btn.dataset.choice;
    closeRoomChoice();
    if (choice === "inside" || choice === "outside") onPick(choice);
  });

  roomChoiceModal.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeRoomChoice();
    }
  });

  roomChoiceModal
    .querySelector<HTMLElement>(suggested === "inside" ? '[data-choice="inside"]' : '[data-choice="outside"]')
    ?.focus();
}
