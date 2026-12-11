import "maplibre-gl/dist/maplibre-gl.css";
import "./styles/main.css";

import maplibregl, { type GeoJSONSource } from "maplibre-gl";
import { getCampusModels } from "./geometry";
import {
  IndoorViewer,
  initIndoorPicker,
  lookupIndoorRoom,
  parseCabinIndoorTarget,
  showRoomChoiceDialog,
} from "./indoorViewer";
import { initCommandPalette, openPalette } from "./palette";
import {
  accuracyRadiusPx,
  clearPingMarker,
  inCampusBounds,
  initPanel,
  padBounds,
  shouldFollowMove,
  showAboutPanel,
  showAllMessesPanel,
  showMessPanel,
  showPersonPanel,
  showPingMarker,
  showPoiPanel,
  watchGps,
  youGeoJson,
  type GpsFix,
} from "./panel";
import { closePanel } from "./panel";
import { startTrainAnimation, syncRealistic3dLayer } from "./realisticLayer";
import { applyRouteHighlight, clearRouteHighlight } from "./routeHighlights";
import { formatDistance, formatEta, GraphRouter, haversineMetres } from "./routing";
import { recordRecentId, SearchIndex } from "./search";
import { attachSheetDrag, haptic } from "./sheet";
import { buildMapStyle, outsideMaskOpacity } from "./style";
import type {
  BasemapMode,
  CampusData,
  GeoData,
  GraphData,
  IndoorIndexEntry,
  IndoorTarget,
  MessItem,
  Poi,
  SearchHit,
} from "./types";

const BASE_URL = import.meta.env.BASE_URL;
const DEFAULT_3D_BEARING = -22;
const ARRIVE_RADIUS_M = 35;
const INSIDE_RADIUS_M = 60;

const bootEl = document.getElementById("boot") as HTMLDivElement;

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE_URL}data/${path}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function fetchIndoorIndex(): Promise<IndoorIndexEntry[]> {
  try {
    const res = await fetch(`${BASE_URL}data/indoor/index.json`);
    if (!res.ok || !res.headers.get("content-type")?.includes("json")) return [];
    const data = await res.json();
    return Array.isArray(data.buildings) ? data.buildings : [];
  } catch {
    return [];
  }
}

function boundsOfCoords(coords: Array<[number, number]>): [[number, number], [number, number]] {
  let minLon = 180;
  let minLat = 90;
  let maxLon = -180;
  let maxLat = -90;
  for (const [lon, lat] of coords) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

function read3dPref(): boolean {
  try {
    return localStorage.getItem("campusmap.3d") !== "0";
  } catch {
    return true;
  }
}

function readBasemapPref(): BasemapMode {
  try {
    const v = localStorage.getItem("campusmap.basemap");
    if (v === "map" || v === "model" || v === "satellite") return v;
    const legacySat = localStorage.getItem("campusmap.satellite");
    if (legacySat === "0") return "map";
    if (legacySat === "1") return "satellite";
  } catch {
    // Use the default basemap if storage is unavailable.
  }
  return "model";
}

async function main(): Promise<void> {
  const [campus, geo, graphData, indoorIndex] = await Promise.all([
    fetchJson<CampusData>("campus.json"),
    fetchJson<GeoData>("geo.json"),
    fetchJson<GraphData>("graph.json"),
    fetchIndoorIndex(),
  ]);

  const router = new GraphRouter(graphData);
  const poisById = new Map(campus.pois.map((p) => [p.id, p]));
  const poisByName = new Map(campus.pois.map((p) => [p.name, p]));
  const indoorByPoiId = new Map<string, IndoorIndexEntry>();
  for (const b of indoorIndex) {
    for (const pid of b.pois) indoorByPoiId.set(pid, b);
  }

  const messByHall = new Map<string, MessItem[]>();
  for (const h of campus.mess?.halls ?? []) {
    const items = (campus.mess?.items ?? []).filter((m) => m.hall === h.name);
    if (items.length) {
      messByHall.set(h.name, items);
      if (h.at) messByHall.set(h.at, items);
    }
  }

  const catColor = (cat: string) => campus.categories[cat]?.color ?? "#8b949e";
  const campusBounds = campus.meta.bounds ?? [
    [79.148, 12.963],
    [79.172, 12.98],
  ];
  const paddedBounds = padBounds(campusBounds, 0.01);

  const map = new maplibregl.Map({
    container: "map",
    style: buildMapStyle(geo, campus, BASE_URL, readBasemapPref(), read3dPref()),
    center: campus.meta.center,
    zoom: window.matchMedia("(max-width: 760px)").matches ? 14.9 : 15.7,
    minZoom: 13,
    maxZoom: 20,
    maxBounds: read3dPref() ? undefined : paddedBounds,
    renderWorldCopies: false,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: true,
    maxPitch: 65,
    antialias: true,
  });

  map.touchZoomRotate.disableRotation();
  map.once("load", () => startTrainAnimation(map, geo.rail));
  (window as unknown as { __map: maplibregl.Map }).__map = map;
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

  let basemap: BasemapMode = readBasemapPref();
  const basemapBtns: Record<BasemapMode, HTMLElement> = {
    map: document.getElementById("map-btn")!,
    model: document.getElementById("model-btn")!,
    satellite: document.getElementById("sat-btn")!,
  };

  function paintBasemapBtns(): void {
    for (const [k, btn] of Object.entries(basemapBtns)) {
      btn.setAttribute("aria-pressed", String(k === basemap));
    }
  }
  paintBasemapBtns();

  let styleSeq = 0;
  function reloadStyle(): void {
    const seq = ++styleSeq;
    map.setStyle(buildMapStyle(geo, campus, BASE_URL, basemap, is3d), { diff: false });
    map.once("style.load", () => {
      if (seq !== styleSeq) return;
      syncPois();
      syncYou();
      sync3dLayer();
      if (routeDest) updateRoute(false);
      if (pulsingCat && !pulseRaf) pulseRaf = requestAnimationFrame(pulseFrame);
    });
  }

  function sync3dLayer(): void {
    const lighting = basemap === "map" ? "night" : "day";
    syncRealistic3dLayer(map, is3d, basemap, () => getCampusModels(geo, campus.pois, lighting), campus.meta.center);
  }

  function setBasemap(next: BasemapMode): void {
    if (basemap === next) return;
    basemap = next;
    try {
      localStorage.setItem("campusmap.basemap", next);
    } catch {
      // The basemap can still be changed for the current session.
    }
    paintBasemapBtns();
    reloadStyle();
  }

  for (const [k, btn] of Object.entries(basemapBtns)) {
    btn.addEventListener("click", () => setBasemap(k as BasemapMode));
  }

  const targetPitch = () => (window.matchMedia("(max-width: 760px)").matches ? 40 : 55);
  let is3d = read3dPref();
  const view3dBtn = document.getElementById("view3d-btn")!;

  function apply3d(animate: boolean): void {
    view3dBtn.setAttribute("aria-pressed", String(is3d));
    for (const id of ["campus3d", "building-shadow"]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", is3d ? "visible" : "none");
    }
    if (map.getLayer("outside")) {
      map.setPaintProperty("outside", "fill-opacity", outsideMaskOpacity(is3d, basemap));
    }
    map.setMaxBounds(is3d ? null : paddedBounds);
    if (is3d) {
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
    } else {
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
    }
    if (map.getLayer("campus3d")) sync3dLayer();
    if (animate) {
      const bearing = is3d && Math.abs(map.getBearing()) < 1 ? DEFAULT_3D_BEARING : map.getBearing();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      map.easeTo({
        pitch: is3d ? targetPitch() : 0,
        bearing: is3d ? bearing : 0,
        duration: reduced ? 0 : 900,
      });
    }
  }

  function set3d(next: boolean, animate = true): void {
    if (is3d === next) return;
    is3d = next;
    try {
      localStorage.setItem("campusmap.3d", next ? "1" : "0");
    } catch {
      // The 3D setting can still be changed for the current session.
    }
    apply3d(animate);
    if (routeDest) updateRoute(false);
  }

  apply3d(false);
  map.once("load", () => {
    if (is3d) map.easeTo({ pitch: targetPitch(), duration: 0 });
    sync3dLayer();
  });
  view3dBtn.addEventListener("click", () => set3d(!is3d));

  // Layers & POI visibility
  const hiddenDefault = new Set(["light"]);
  const visibleCats = new Set(
    Object.keys(campus.categories).filter((c) => campus.meta.counts[c] && !hiddenDefault.has(c)),
  );
  let focusedPoiId: string | null = null;
  let pulsingCat: string | null = null;
  let pulseRaf = 0;

  function buildPoisGeoJson(): GeoJSON.FeatureCollection {
    return {
      type: "FeatureCollection",
      features: campus.pois
        .filter((p) => visibleCats.has(p.cat) || p.id === focusedPoiId)
        .map((p) => ({
          type: "Feature" as const,
          id: p.id,
          properties: {
            id: p.id,
            name: p.name,
            cat: p.cat,
            color: catColor(p.cat),
            pin: !!campus.categories[p.cat]?.pin && !p.unnamed,
            named: !p.unnamed,
            focus: p.id === focusedPoiId,
            pulse: p.cat === pulsingCat,
          },
          geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
        })),
    };
  }

  function pulseFrame(t: number): void {
    if (!pulsingCat) {
      pulseRaf = 0;
      return;
    }
    if (map.getLayer("poi-pulse")) {
      const s = 0.5 + 0.5 * Math.sin(t / 260);
      map.setPaintProperty("poi-pulse", "circle-opacity", 0.16 + 0.5 * s);
      map.setPaintProperty("poi-pulse", "circle-radius", [
        "interpolate",
        ["linear"],
        ["zoom"],
        13,
        7 + 8 * s,
        19,
        16 + 14 * s,
      ]);
    }
    pulseRaf = requestAnimationFrame(pulseFrame);
  }

  function setPulsingCat(cat: string | null): void {
    pulsingCat = cat;
    if (cat && !pulseRaf) pulseRaf = requestAnimationFrame(pulseFrame);
    if (!cat && map.getLayer("poi-pulse")) map.setPaintProperty("poi-pulse", "circle-opacity", 0);
  }

  function syncPois(): void {
    (map.getSource("pois") as GeoJSONSource | undefined)?.setData(buildPoisGeoJson());
    if (map.getLayer("building-cat")) {
      map.setFilter("building-cat", ["all", ["!=", ["get", "cat"], ""], ["in", ["get", "cat"], ["literal", [...visibleCats]]]]);
    }
    paintLayerChips();
  }

  const layersSheet = document.getElementById("layers")!;
  const layerCategories = Object.entries(campus.categories)
    .filter(([k]) => campus.meta.counts[k])
    .sort((a, b) => (campus.meta.counts[b[0]] ?? 0) - (campus.meta.counts[a[0]] ?? 0));
  const chipsContainer = document.getElementById("layer-chips")!;
  const layersBtn = document.getElementById("layers-btn")!;

  chipsContainer.innerHTML = layerCategories
    .map(
      ([k, meta]) =>
        `<button class="chip" data-cat="${k}" aria-pressed="false" style="--c:${catColor(k)}" title="${meta.label} · ${campus.meta.counts[k]}"><span class="dot"></span>${meta.label}<span class="n">${campus.meta.counts[k]}</span></button>`,
    )
    .join("");

  function paintLayerChips(): void {
    chipsContainer.querySelectorAll<HTMLElement>(".chip").forEach((chip) => {
      const cat = chip.dataset.cat!;
      chip.setAttribute("aria-pressed", String(visibleCats.has(cat)));
      chip.classList.toggle("pulsing", pulsingCat === cat);
    });
    const countSpan = layersBtn.querySelector(".n");
    if (countSpan) countSpan.textContent = `${visibleCats.size}`;
    layersBtn.setAttribute("aria-label", `Layers — ${visibleCats.size} of ${layerCategories.length} shown`);
  }
  paintLayerChips();

  layersSheet.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest(".layers-close")) {
      closeLayers();
      return;
    }
    if (t.closest("[data-all]")) {
      layerCategories.forEach(([k]) => visibleCats.add(k));
      setPulsingCat(null);
      syncPois();
      return;
    }
    if (t.closest("[data-none]")) {
      visibleCats.clear();
      setPulsingCat(null);
      syncPois();
      return;
    }
    const chip = t.closest<HTMLElement>(".chip");
    if (!chip?.dataset.cat) return;
    const cat = chip.dataset.cat;
    haptic();
    if (pulsingCat === cat && visibleCats.has(cat)) {
      visibleCats.delete(cat);
      setPulsingCat(null);
    } else {
      visibleCats.add(cat);
      setPulsingCat(cat);
    }
    syncPois();
  });

  const layersScrim = document.createElement("div");
  layersScrim.id = "layers-scrim";
  layersScrim.hidden = true;
  document.body.append(layersScrim);

  function openLayers(): void {
    layersSheet.classList.add("open");
    layersScrim.hidden = false;
    layersBtn.setAttribute("aria-expanded", "true");
  }
  function closeLayers(): void {
    layersSheet.classList.remove("open");
    layersScrim.hidden = true;
    layersBtn.setAttribute("aria-expanded", "false");
  }
  layersBtn.addEventListener("click", () => (layersSheet.classList.contains("open") ? closeLayers() : openLayers()));
  layersScrim.addEventListener("click", closeLayers);
  attachSheetDrag(layersSheet, { handle: ".sheet-grip, .layers-head", dismiss: closeLayers });

  // Outdoor routing + GPS
  let travelMode: "foot" | "bike" = "foot";
  let userLocation: { lat: number; lon: number; label: string } | null = null;
  let routeDest: { lat: number; lon: number; label: string } | null = null;
  let routeMeta: { seconds: number; metres: number } | null = null;
  let locating = false;
  let following = false;
  let lastFix: GpsFix | null = null;
  let gpsWatch: { stop: () => void } | null = null;
  let roomDestTarget: IndoorTarget | null = null;
  let arrivedAtBuilding = false;

  const routeBadge = document.createElement("div");
  routeBadge.id = "route-badge";
  routeBadge.hidden = true;
  document.body.append(routeBadge);

  const gpsNote = document.createElement("div");
  gpsNote.id = "gps-note";
  gpsNote.hidden = true;
  document.body.append(gpsNote);

  function clearRoute(): void {
    routeDest = null;
    roomDestTarget = null;
    arrivedAtBuilding = false;
    routeMeta = null;
    routeBadge.hidden = true;
    (map.getSource("route") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
    clearRouteHighlight(map);
  }

  function syncYou(): void {
    const src = map.getSource("you") as GeoJSONSource | undefined;
    const fix = lastFix ?? (userLocation ? { lat: userLocation.lat, lon: userLocation.lon, accuracy: 0, heading: null } : null);
    src?.setData(youGeoJson(fix));
    if (fix && map.getLayer("you-acc")) {
      map.setPaintProperty("you-acc", "circle-radius", accuracyRadiusPx(fix.accuracy || 16, fix.lat, map.getZoom()));
    }
  }

  function fitPadding() {
    const panelHidden = document.getElementById("panel")?.hidden ?? true;
    return window.matchMedia("(max-width: 760px)").matches
      ? { top: 88, bottom: 176, left: 42, right: 42 }
      : { top: 100, bottom: 132, left: 112, right: panelHidden ? 112 : 396 };
  }

  function cameraOffset(): [number, number] {
    if (window.matchMedia("(max-height: 500px) and (orientation: landscape) and (pointer: coarse)").matches) {
      return [-Math.round(Math.min(380, window.innerWidth * 0.48) / 2), 0];
    }
    if (window.matchMedia("(max-width: 760px)").matches) {
      return [0, -Math.round(window.innerHeight * 0.28) + 46];
    }
    return [-140, 0];
  }

  function updateRoute(fitView = true): void {
    if (!routeDest) return;
    syncYou();
    const origin = userLocation ?? { lat: campus.meta.center[1], lon: campus.meta.center[0], label: "campus centre" };
    const res = router.route(origin, routeDest, travelMode);
    const src = map.getSource("route") as GeoJSONSource | undefined;
    if (!res) {
      routeMeta = null;
      clearRouteHighlight(map);
      routeBadge.hidden = false;
      routeBadge.innerHTML = `<span>No path found on the mapped network</span>
        <button class="x" data-clear aria-label="Clear route">&times;</button>`;
      src?.setData({ type: "FeatureCollection", features: [] });
      return;
    }

    routeMeta = { seconds: res.seconds, metres: res.metres };
    let coords = res.coords;
    if (userLocation && coords[0] && haversineMetres(userLocation.lat, userLocation.lon, coords[0][1], coords[0][0]) > 40) {
      coords = [[userLocation.lon, userLocation.lat], ...coords];
    }
    src?.setData({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }],
    });
    const highlightPts = applyRouteHighlight(map, geo, campus, origin, routeDest, is3d);

    const notes = [res.steps ? "steps" : "", res.unpaved ? "unpaved shortcut" : "", res.indoor ? "indoor corridor" : ""]
      .filter(Boolean)
      .join(" · ");
    const viaOrigin = userLocation ? "from your location · " : locating ? "finding GPS · " : "from campus centre · ";

    routeBadge.hidden = false;
    if (roomDestTarget && arrivedAtBuilding) {
      routeBadge.innerHTML = `
        <span class="eta">You're at ${esc(roomDestTarget.short)}</span>
        <button class="indoor-go primary" data-indoor-go>Start indoor navigation to ${esc(roomDestTarget.room)}</button>
        <button class="x" data-clear aria-label="Clear route">&times;</button>`;
      return;
    }

    routeBadge.innerHTML = `
      <span class="eta">${formatEta(res.seconds)}</span>
      <span>${formatDistance(res.metres)}</span>
      <span class="mode">
        <button data-mode="foot" class="${travelMode === "foot" ? "on" : ""}">walk</button>
        <button data-mode="bike" class="${travelMode === "bike" ? "on" : ""}">cycle</button>
      </span>
      <span class="via">${viaOrigin}to ${esc(routeDest.label)}${notes ? ` · ${notes}` : ""}</span>
      ${roomDestTarget ? '<button class="indoor-go" data-indoor-go title="Skip ahead to the indoor directions">Indoor →</button>' : ""}
      <button class="x" data-clear aria-label="Clear route">&times;</button>`;

    if (fitView) {
      const frameCoords: Array<[number, number]> = [...coords, ...highlightPts];
      map.fitBounds(boundsOfCoords(frameCoords), { padding: fitPadding(), maxZoom: 17.5 });
    }
  }

  routeBadge.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.dataset.clear !== undefined) {
      clearRoute();
      return;
    }
    if (t.closest("[data-indoor-go]")) {
      handoffToIndoor();
      return;
    }
    if (t.dataset.mode === "foot" || t.dataset.mode === "bike") {
      travelMode = t.dataset.mode;
      updateRoute(false);
    }
  });

  function showGpsNote(msg: string | null): void {
    if (!msg) {
      gpsNote.hidden = true;
      gpsNote.textContent = "";
      return;
    }
    gpsNote.hidden = false;
    gpsNote.textContent = msg;
  }

  function paintLocateBtn(): void {
    const btn = document.getElementById("locate-btn")!;
    btn.setAttribute("aria-pressed", String(following));
    btn.classList.toggle("following", following);
    btn.classList.toggle("locating", locating && !lastFix);
    btn.title = following ? "Stop following" : lastFix ? "Follow my location" : "Show my location";
    btn.setAttribute("aria-label", btn.title);
    if (lastFix?.heading != null) btn.style.setProperty("--hdg", `${lastFix.heading}deg`);
  }

  function onGpsFix(fix: GpsFix, followCheck = false): void {
    const prev = lastFix;
    lastFix = fix;
    userLocation = { lat: fix.lat, lon: fix.lon, label: "you" };
    locating = false;

    if (
      roomDestTarget &&
      routeDest &&
      !arrivedAtBuilding &&
      haversineMetres(fix.lat, fix.lon, routeDest.lat, routeDest.lon) <= ARRIVE_RADIUS_M + Math.min(fix.accuracy || 0, ARRIVE_RADIUS_M)
    ) {
      arrivedAtBuilding = true;
      navigator.vibrate?.(80);
    }

    syncYou();
    if (routeDest) updateRoute(!routeMeta);
    showGpsNote(
      inCampusBounds(fix.lat, fix.lon, campusBounds)
        ? null
        : "You are outside the mapped campus — the blue dot is still live.",
    );

    if (shouldFollowMove(following, followCheck ? prev : null, fix)) {
      map.easeTo({
        center: [fix.lon, fix.lat],
        duration: prev ? 420 : 700,
        offset: cameraOffset(),
        zoom: Math.max(map.getZoom(), 16.6),
      });
    }
    paintLocateBtn();
  }

  function startGps(follow: boolean): void {
    if (!navigator.geolocation) {
      locating = false;
      showGpsNote("This browser cannot share a location.");
      if (routeDest) updateRoute(!routeMeta);
      paintLocateBtn();
      return;
    }
    if (follow) following = true;
    if (gpsWatch) {
      if (lastFix && follow) {
        map.easeTo({
          center: [lastFix.lon, lastFix.lat],
          duration: 520,
          offset: cameraOffset(),
          zoom: Math.max(map.getZoom(), 16.6),
        });
      }
      paintLocateBtn();
      return;
    }
    locating = !lastFix;
    paintLocateBtn();
    gpsWatch = watchGps(navigator.geolocation, {
      onFix: (fix) => onGpsFix(fix, true),
      onError: (err) => {
        locating = false;
        following = false;
        paintLocateBtn();
        showGpsNote(
          err.code === 1
            ? "Location is blocked for this site. Allow it in the browser, then tap the crosshair."
            : err.code === 2
              ? "No GPS fix yet — try near a window, then tap the crosshair again."
              : "Could not get a GPS fix. Tap the crosshair to try again.",
        );
        if (routeDest) updateRoute(!routeMeta);
      },
    });
  }

  function routeTo(lat: number, lon: number, label: string, roomTarget: IndoorTarget | null = null): void {
    routeDest = { lat, lon, label };
    roomDestTarget = roomTarget;
    arrivedAtBuilding = false;
    closePanel();
    focusedPoiId = null;
    clearPingMarker();
    syncPois();
    if (userLocation) {
      updateRoute(true);
    } else {
      locating = true;
      routeBadge.hidden = false;
      routeBadge.innerHTML = `<span>Getting your location…</span>
        <button class="x" data-clear aria-label="Clear route">&times;</button>`;
    }
    startGps(false);
  }

  function poiForIndoor(buildingId: string): Poi | undefined {
    const entry = indoorIndex.find((b) => b.id === buildingId);
    const list = (entry?.pois ?? []).map((id) => poisById.get(id)).filter((p): p is Poi => !!p);
    return list.find((p) => p.name === entry?.short) ?? list[0];
  }

  function openIndoorRoom(buildingId: string, room: string): void {
    const target = lookupIndoorRoom(indoorIndex, buildingId, room);
    const poi = (target?.block && poisById.get(target.block.id)) || poiForIndoor(buildingId);
    if (!target || !poi) {
      indoorViewer.open(buildingId, { room });
      return;
    }
    selectPoi(poi, 18, { floor: target.floor, room: target.room });
    promptRoomDirections();
  }

  function handoffToIndoor(): void {
    const target = roomDestTarget;
    if (!target) return;
    clearRoute();
    closePanel();
    indoorViewer.open(target.building, { room: target.room, start: true });
  }

  let activeRoomContext: { target: IndoorTarget; lat: number; lon: number } | null = null;
  function promptRoomDirections(): void {
    const ctx = activeRoomContext;
    if (!ctx) return;
    const dist = lastFix ? haversineMetres(lastFix.lat, lastFix.lon, ctx.lat, ctx.lon) : null;
    const suggestion = dist == null ? null : dist <= INSIDE_RADIUS_M ? "inside" : "outside";
    showRoomChoiceDialog(ctx.target, suggestion, dist, (choice) => {
      if (choice === "inside") {
        closePanel();
        indoorViewer.open(ctx.target.building, { room: ctx.target.room });
        return;
      }
      routeTo(ctx.lat, ctx.lon, `${ctx.target.short} ${ctx.target.room}`, ctx.target);
    });
    if (!lastFix) startGps(false);
  }

  document.getElementById("locate-btn")!.addEventListener("click", () => {
    if (following) {
      following = false;
      paintLocateBtn();
      return;
    }
    startGps(true);
  });
  paintLocateBtn();
  map.on("dragstart", () => {
    if (following) {
      following = false;
      paintLocateBtn();
    }
  });
  map.on("zoom", () => {
    if (lastFix) syncYou();
  });
  map.on("load", () => {
    try {
      navigator.permissions?.query({ name: "geolocation" }).then((status) => {
        if (status.state === "granted") startGps(false);
      });
    } catch {
      // Users can start GPS manually when permission status is unavailable.
    }
    if (pulsingCat && !pulseRaf) pulseRaf = requestAnimationFrame(pulseFrame);
  });

  // Report missing place picker
  let pickingOsm = false;
  const pickBar = document.createElement("div");
  pickBar.id = "pick-bar";
  pickBar.hidden = true;
  document.body.append(pickBar);

  function startPickOsm(): void {
    pickingOsm = true;
    map.getCanvas().style.cursor = "crosshair";
    pickBar.hidden = false;
    pickBar.innerHTML = `<span>Tap the map where the place is</span>
      <button class="x" data-cancel>cancel</button>`;
  }
  function stopPickOsm(): void {
    pickingOsm = false;
    map.getCanvas().style.cursor = "";
    pickBar.hidden = true;
  }
  pickBar.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).dataset.cancel !== undefined) stopPickOsm();
  });

  function openOsmEdit(lat: number, lon: number): void {
    stopPickOsm();
    window.open(`https://www.openstreetmap.org/edit#map=19/${lat.toFixed(5)}/${lon.toFixed(5)}`, "_blank", "noopener");
  }

  map.on("contextmenu", (e) => openOsmEdit(e.lngLat.lat, e.lngLat.lng));

  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let holdPt: { x: number; y: number } | null = null;
  const cancelHold = () => {
    clearTimeout(holdTimer);
    holdPt = null;
  };
  map.on("touchstart", (e) => {
    if (e.points.length !== 1) {
      cancelHold();
      return;
    }
    holdPt = { x: e.point.x, y: e.point.y };
    const { lat, lng } = e.lngLat;
    holdTimer = setTimeout(() => {
      if (holdPt) {
        cancelHold();
        navigator.vibrate?.(12);
        openOsmEdit(lat, lng);
      }
    }, 550);
  });
  map.on("touchmove", (e) => {
    if (holdPt && Math.hypot(e.point.x - holdPt.x, e.point.y - holdPt.y) > 10) cancelHold();
  });
  map.on("touchend", cancelHold);
  map.on("touchcancel", cancelHold);
  map.on("movestart", cancelHold);

  function selectPoi(poi: Poi, minZoom = 17.4, focus?: { floor: string; room: string }): void {
    focusedPoiId = poi.id;
    syncPois();
    if (poi.cat === "prp") minZoom = 18;
    map.easeTo({
      center: [poi.lon, poi.lat],
      zoom: Math.max(map.getZoom(), minZoom),
      duration: 520,
      offset: cameraOffset(),
    });
    const roomTarget = focus ? lookupIndoorRoom(indoorIndex, indoorByPoiId.get(poi.id)?.id, focus.room) : null;
    activeRoomContext = roomTarget ? { target: roomTarget, lat: poi.lat, lon: poi.lon } : null;
    showPoiPanel(poi, messByHall.get(poi.name), focus, roomTarget ?? undefined);
    showPingMarker(map, poi.lat, poi.lon, campus.categories[poi.cat]?.color);
    recordRecentId(poi.id);
  }

  map.on("click", (e) => {
    if (pickingOsm) {
      e.preventDefault();
      openOsmEdit(e.lngLat.lat, e.lngLat.lng);
    }
  });

  const interactiveLayers = [
    "poi-dot",
    "lamp-hit",
    "poi-label",
    "poi-label-minor",
    "poi-label-generic",
    "prp-fill",
    "prp-line",
    "prp-label",
    "prp3d",
  ];
  for (const layerId of interactiveLayers) {
    map.on("click", layerId, (e) => {
      if (pickingOsm) return;
      const id = e.features?.[0]?.properties?.id;
      const poi = id ? poisById.get(String(id)) : undefined;
      if (poi) selectPoi(poi);
    });
    map.on("mouseenter", layerId, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
    });
  }

  const index = new SearchIndex(campus, {
    onLayer: (cat) => {
      if (pulsingCat === cat && visibleCats.has(cat) && visibleCats.size === 1) {
        visibleCats.clear();
        setPulsingCat(null);
      } else {
        visibleCats.add(cat);
        setPulsingCat(cat);
      }
      syncPois();
    },
    onAction: (act) => {
      if (act === "layers-all") {
        layerCategories.forEach(([k]) => visibleCats.add(k));
        setPulsingCat(null);
        syncPois();
      } else if (act === "layers-none") {
        visibleCats.clear();
        setPulsingCat(null);
        syncPois();
      } else if (act === "clear-route") clearRoute();
      else if (act === "about") showAboutPanel(campus);
      else if (act === "report") startPickOsm();
      else if (act === "satellite") setBasemap(basemap === "satellite" ? "model" : "satellite");
      else if (act === "prp") jumpToPrp();
      else if (act === "locate") startGps(true);
    },
  });

  function openSearchHit(hit: SearchHit): void {
    if (hit.run) {
      hit.run();
      return;
    }
    if (hit.kind === "place" && hit.poi) {
      selectPoi(hit.poi, undefined, hit.floor && hit.room ? { floor: hit.floor, room: hit.room } : undefined);
      return;
    }
    if (hit.kind === "person" && hit.person) {
      const target = parseCabinIndoorTarget(hit.person.cabin, indoorIndex);
      const poi = (target?.block && poisById.get(target.block.id)) || (hit.person.at ? poisByName.get(hit.person.at) : undefined);
      if (poi) {
        focusedPoiId = poi.id;
        syncPois();
        map.easeTo({ center: [poi.lon, poi.lat], zoom: 17, duration: 520, offset: cameraOffset() });
        showPingMarker(map, poi.lat, poi.lon);
      } else {
        clearPingMarker();
      }
      activeRoomContext = target && poi ? { target, lat: poi.lat, lon: poi.lon } : null;
      showPersonPanel(hit.person, poi, activeRoomContext?.target);
      return;
    }
    if (hit.kind === "mess") {
      if (hit.lat != null && hit.lon != null) {
        map.easeTo({ center: [hit.lon, hit.lat], zoom: 17, duration: 520, offset: cameraOffset() });
        showPingMarker(map, hit.lat, hit.lon, campus.categories.mess?.color);
      } else {
        clearPingMarker();
      }
      showMessPanel(hit);
    }
  }

  function jumpToPrp(): void {
    visibleCats.add("prp");
    setPulsingCat("prp");
    syncPois();
    set3d(true, false);
    map.easeTo({
      center: [79.16632, 12.97168],
      zoom: 17.75,
      bearing: 164,
      pitch: 58,
      duration: 1100,
      offset: cameraOffset(),
    });
  }

  function jumpToMess(): void {
    visibleCats.add("mess");
    setPulsingCat("mess");
    syncPois();
    const messes = campus.pois.filter((p) => p.cat === "mess");
    if (messes.length) {
      map.fitBounds(boundsOfCoords(messes.map((m) => [m.lon, m.lat])), {
        padding: fitPadding(),
        maxZoom: 17,
        duration: 700,
      });
    }
    showAllMessesPanel(campus);
  }

  function openMessHallByName(name: string): void {
    const poi =
      campus.pois.find((p) => p.name === name) ??
      campus.pois.find((p) => p.name === campus.mess?.halls.find((h) => h.name === name)?.at);
    if (poi) {
      selectPoi(poi);
      return;
    }
    const hit = index.search(name)[0];
    if (hit?.kind === "mess") openSearchHit(hit);
  }

  const indoorViewer = new IndoorViewer(BASE_URL, () => map.resize());

  index.setIndoorRooms(
    indoorIndex.flatMap((b) =>
      (b.places ?? []).map(([id, floor, type, blkId]) => {
        const blk = blkId ? b.blocks?.find((x) => x.id === blkId) : undefined;
        return {
          building: b.id,
          short: b.short,
          name: b.name,
          id,
          floor,
          type: type ?? undefined,
          block: blk ? (blk.name.startsWith(`${b.short} `) ? blk.name.slice(b.short.length + 1) : blk.name) : undefined,
        };
      }),
    ),
    openIndoorRoom,
  );

  initPanel({
    campus,
    routeTo: (lat, lon, label) => routeTo(lat, lon, label),
    routeState: () => ({ active: !!routeDest, eta: routeMeta?.seconds, metres: routeMeta?.metres, locating }),
    close: () => {
      focusedPoiId = null;
      clearPingMarker();
      syncPois();
    },
    openHall: openMessHallByName,
    openPoi: (id) => {
      const p = poisById.get(id);
      if (p) selectPoi(p);
    },
    indoorFor: (poiId) => {
      const b = indoorByPoiId.get(poiId);
      return b && { id: b.id, short: b.short, floors: b.floors.length };
    },
    openIndoor: (id, room) => indoorViewer.open(id, { room }),
    routeToRoom: promptRoomDirections,
  });

  initCommandPalette({
    index,
    campus,
    open: openSearchHit,
    routeTo: (hit) => {
      if (hit.lat != null && hit.lon != null) routeTo(hit.lat, hit.lon, hit.title);
    },
  });

  const brandBtn = document.getElementById("brand-btn")!;
  brandBtn.addEventListener("click", () => showAboutPanel(campus));
  document.getElementById("go-mess")!.addEventListener("click", jumpToMess);
  document.getElementById("go-prp")!.addEventListener("click", jumpToPrp);
  initIndoorPicker(indoorIndex, (id) => {
    closePanel();
    indoorViewer.open(id);
  });
  brandBtn.title = `${campus.pois.length} places · ${campus.faculty?.items.length ?? 0} faculty · ${campus.mess?.items.length ?? 0} menus — click for sources`;

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !document.getElementById("palette")!.hidden) return;
    if (indoorViewer.isOpen) {
      indoorViewer.close();
      return;
    }
    if (layersSheet.classList.contains("open")) {
      closeLayers();
      return;
    }
    closePanel();
    focusedPoiId = null;
    syncPois();
  });

  const loadTimeout = setTimeout(() => {
    if (!bootEl.classList.contains("gone")) {
      bootEl.className = "err";
      bootEl.textContent = "The map did not finish loading. Check the browser console.";
    }
  }, 12000);

  map.on("error", (e) => {
    console.error("[map]", e.error?.message ?? e);
  });

  map.on("load", () => {
    clearTimeout(loadTimeout);
    syncPois();
    bootEl.classList.add("gone");
    const params = new URLSearchParams(location.search);
    const idParam = params.get("id");
    const qParam = params.get("q");
    const routeParam = params.get("route");
    const autoRoute = routeParam === "1" || routeParam === "true";
    if (idParam || qParam || routeParam) {
      history.replaceState(null, "", location.pathname + location.hash);
    }
    if (idParam && poisById.has(idParam)) {
      const targetPoi = poisById.get(idParam)!;
      selectPoi(targetPoi);
      if (autoRoute) routeTo(targetPoi.lat, targetPoi.lon, targetPoi.name);
    } else if (qParam) {
      const needle = qParam.trim().toLowerCase();
      const matched = campus.pois.find((p) => p.name.toLowerCase().includes(needle));
      if (matched && autoRoute) {
        selectPoi(matched);
        routeTo(matched.lat, matched.lon, matched.name);
      } else {
        openPalette(qParam);
      }
    }
  });
}

main().catch((err) => {
  console.error(err);
  bootEl.className = "err";
  bootEl.textContent = `Could not load campus data — ${err.message}.`;
});
