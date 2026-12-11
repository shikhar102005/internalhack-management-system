import maplibregl, { type CustomLayerInterface, type Map as MapLibreMap } from "maplibre-gl";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  DAY_TREE_CROWNS,
  METRES_PER_DEG_LAT,
  NIGHT_TREE_CROWNS,
  metresPerDegLon,
  openRing,
  solidFeature,
  type CampusModelBundle,
} from "./geometry";
import type { BasemapMode } from "./types";

const REAL_LAYER_ID = "campus-real";
const RISE_SPEED = 1100;
const RISE_DUR = 0.75;
const RISE_DIST = 2400;

const RISE_COMMON_GLSL = `
uniform float uRise;
uniform vec2 uFrom;
#ifndef USE_INSTANCING
attribute vec2 aCentre;
#endif
float riseK(vec2 c) {
  float t = clamp((uRise - distance(c, uFrom) / ${RISE_SPEED.toFixed(1)}) / ${RISE_DUR.toFixed(2)}, 0.0, 1.0);
  float s = 1.4;
  float u = t - 1.0;
  return 1.0 + (s + 1.0) * u * u * u + s * u * u;
}
`;

const RISE_PROJECT_GLSL = `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
  vec2 riseCentre = instanceMatrix[3].xy;
#else
  vec2 riseCentre = aCentre;
#endif
mvPosition.z *= riseK(riseCentre);
#ifdef USE_BATCHING
  mvPosition = batchingMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
gl_Position = projectionMatrix * mvPosition;
`;

function patchRiseShader(
  mat: THREE.Material,
  uniforms: { uRise: { value: number }; uFrom: { value: THREE.Vector2 }; uDim?: { value: number } },
): void {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${RISE_COMMON_GLSL}`)
      .replace("#include <project_vertex>", RISE_PROJECT_GLSL);
    if (uniforms.uDim) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uDim;")
        .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.rgb *= uDim;");
    }
  };
  const type = mat.type;
  mat.customProgramCacheKey = () => `campus-rise-${type}-${uniforms.uDim ? "dim" : "depth"}`;
}

function createRiseController(
  origin: [number, number],
  animate: boolean,
  dimUniform: { value: number },
) {
  const totalS = RISE_DIST / RISE_SPEED + RISE_DUR;
  const uniforms = {
    uRise: { value: animate ? 0 : totalS },
    uFrom: { value: new THREE.Vector2(origin[0], origin[1]) },
    uDim: dimUniform,
  };
  const depthUniforms = {
    uRise: uniforms.uRise,
    uFrom: uniforms.uFrom,
  };
  return {
    uniforms,
    totalS,
    patch(mesh: THREE.Mesh | THREE.InstancedMesh) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => patchRiseShader(m, uniforms));
      const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      patchRiseShader(depthMat, depthUniforms);
      mesh.customDepthMaterial = depthMat;
    },
  };
}

interface RealTheme {
  sky: string;
  ground: string;
  hemi: number;
  key: string;
  keyK: number;
  azimuthDeg: number;
  elevationDeg: number;
  shadow: string;
  shadowOpacity: number;
  crowns: string[];
}

const REAL_THEMES: Record<BasemapMode, RealTheme> = {
  model: {
    sky: "#8bb8ff",
    ground: "#0c1830",
    hemi: 1.55,
    key: "#e8f1ff",
    keyK: 2.15,
    azimuthDeg: 292,
    elevationDeg: 44,
    shadow: "#02050c",
    shadowOpacity: 0.45,
    crowns: DAY_TREE_CROWNS,
  },
  satellite: {
    sky: "#cfe2fa",
    ground: "#182844",
    hemi: 1.5,
    key: "#fff4e2",
    keyK: 2.6,
    azimuthDeg: 125,
    elevationDeg: 50,
    shadow: "#02050c",
    shadowOpacity: 0.48,
    crowns: DAY_TREE_CROWNS,
  },
  map: {
    sky: "#73a2ed",
    ground: "#091326",
    hemi: 1.5,
    key: "#dbeafe",
    keyK: 1.65,
    azimuthDeg: 300,
    elevationDeg: 50,
    shadow: "#02050c",
    shadowOpacity: 0.42,
    crowns: NIGHT_TREE_CROWNS,
  },
};

type LocalProjector = (lon: number, lat: number) => [number, number];

function makeLocalProjector(origin: [number, number]): LocalProjector {
  const kx = metresPerDegLon(origin[1]);
  return (lon, lat) => [(lon - origin[0]) * kx, (lat - origin[1]) * METRES_PER_DEG_LAT];
}

function traceShapePath<T extends THREE.Path>(path: T, ring: number[][], toLocal: LocalProjector): T {
  openRing(ring).forEach(([lon, lat], i) => {
    const [x, y] = toLocal(lon, lat);
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  return path;
}

function paintGeometryVertexColors(
  geom: THREE.BufferGeometry,
  color: THREE.Color,
  centre: [number, number],
): THREE.BufferGeometry {
  const count = geom.getAttribute("position").count;
  const colors = new Float32Array(count * 3);
  const centres = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    colors.set([color.r, color.g, color.b], i * 3);
    centres.set(centre, i * 2);
  }
  geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geom.setAttribute("aCentre", new THREE.BufferAttribute(centres, 2));
  return geom;
}

function ringLocalCenter(ring: number[][], toLocal: LocalProjector): [number, number] {
  const pts = openRing(ring).map(([lon, lat]) => toLocal(lon, lat));
  const sum = pts.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
  return [sum[0] / pts.length, sum[1] / pts.length];
}

function buildSolidsMesh(
  collections: Array<{ features: GeoJSON.Feature[] }>,
  toLocal: LocalProjector,
): THREE.Mesh | null {
  const parts: THREE.BufferGeometry[] = [];
  const palette = new Map<string, THREE.Color>();

  for (const fc of collections) {
    for (const f of fc.features) {
      const props = f.properties ?? {};
      const part = props.part;
      const id = String(props.id ?? "");
      const colorHex = String(props.color ?? "#cccccc");
      const base = Number(props.base ?? 0);
      const top = Number(props.top ?? 0);
      if (part !== "solid" || id.startsWith("tree-") || !(top > base)) continue;
      if (!f.geometry || f.geometry.type !== "Polygon") continue;

      const [outer, ...holes] = f.geometry.coordinates;
      if (!outer || outer.length < 4) continue;
      const shape = traceShapePath(new THREE.Shape(), outer, toLocal);
      shape.holes = holes
        .filter((h) => h.length >= 4)
        .map((h) => traceShapePath(new THREE.Path(), h, toLocal));

      const geom = new THREE.ExtrudeGeometry(shape, {
        depth: top - base,
        bevelEnabled: false,
        steps: 1,
      });
      geom.deleteAttribute("uv");
      geom.translate(0, 0, base);
      if (!palette.has(colorHex)) palette.set(colorHex, new THREE.Color(colorHex));
      parts.push(paintGeometryVertexColors(geom, palette.get(colorHex)!, ringLocalCenter(outer, toLocal)));
    }
  }

  if (!parts.length) return null;
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  if (!merged) return null;

  const mesh = new THREE.Mesh(merged, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const TRUNK_MAT_COLOR = new THREE.Color("#1c2d4a");

function buildTreeInstancedMeshes(
  trees: CampusModelBundle["trees"],
  toLocal: LocalProjector,
  crownsHex: string[],
): THREE.InstancedMesh[] {
  if (!trees.length) return [];
  const crownColors = crownsHex.map((c) => new THREE.Color(c));
  const extraCrowns = trees.filter((t) => t.j > 0.55).length;

  const crownMesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshLambertMaterial({ flatShading: true }),
    trees.length + extraCrowns,
  );
  const trunkGeom = new THREE.CylinderGeometry(0.16, 0.26, 1, 6)
    .rotateX(Math.PI / 2)
    .translate(0, 0, 0.5);
  const trunkMesh = new THREE.InstancedMesh(
    trunkGeom,
    new THREE.MeshLambertMaterial({ color: TRUNK_MAT_COLOR }),
    trees.length,
  );

  const dummy = new THREE.Object3D();
  const setXform = (
    inst: THREE.InstancedMesh,
    idx: number,
    x: number,
    y: number,
    z: number,
    sx: number,
    sz: number,
    rotZ: number,
  ) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, rotZ);
    dummy.scale.set(sx, sx, sz);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);
  };

  const c = new THREE.Color();
  let crownIdx = 0;
  trees.forEach((t, idx) => {
    const [x, y] = toLocal(t.p[0], t.p[1]);
    const r = t.crown * 1.2;
    const h = (t.top * 0.68) / 2;
    setXform(trunkMesh, idx, x, y, 0, 1 + t.j * 0.6, t.top * 0.5, 0);
    c.copy(crownColors[Math.floor(t.j * crownColors.length)]).multiplyScalar(
      0.9 + ((t.j * 7.3) % 1) * 0.2,
    );
    setXform(crownMesh, crownIdx, x, y, t.top - h, r, h, t.j * 6);
    crownMesh.setColorAt(crownIdx++, c);
    if (t.j > 0.55) {
      const ang = t.j * 40;
      setXform(
        crownMesh,
        crownIdx,
        x + Math.cos(ang) * r * 0.85,
        y + Math.sin(ang) * r * 0.85,
        t.top * 0.55,
        r * 0.72,
        h * 0.75,
        t.j * 3,
      );
      crownMesh.setColorAt(crownIdx++, c.multiplyScalar(0.92));
    }
  });

  for (const inst of [crownMesh, trunkMesh]) {
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
  }
  if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
  return [crownMesh, trunkMesh];
}

const meshCache = new WeakMap<
  CampusModelBundle,
  Map<string, { local: LocalProjector; meshes: Array<THREE.Mesh | THREE.InstancedMesh> }>
>();

function getOrBuildMeshes(bundle: CampusModelBundle, origin: [number, number], crowns: string[]) {
  let byCrowns = meshCache.get(bundle);
  if (!byCrowns) {
    byCrowns = new Map();
    meshCache.set(bundle, byCrowns);
  }
  const key = crowns.join(",");
  const existing = byCrowns.get(key);
  if (existing) return existing;

  const local = makeLocalProjector(origin);
  const solids = buildSolidsMesh([bundle.campus, bundle.prp], local);
  const entry = {
    local,
    meshes: [...(solids ? [solids] : []), ...buildTreeInstancedMeshes(bundle.trees, local, crowns)],
  };
  byCrowns.set(key, entry);
  return entry;
}

let activeDimUniform: { value: number } | null = null;
let activeShadowMat: THREE.ShadowMaterial | null = null;
let activeShadowOpacity = 0.42;
let campusDimmed = false;

export function setRealisticCampusDimmed(map: MapLibreMap, dimmed: boolean): void {
  campusDimmed = dimmed;
  if (activeDimUniform) activeDimUniform.value = dimmed ? 0.08 : 1.0;
  if (activeShadowMat) activeShadowMat.opacity = dimmed ? 0.04 : activeShadowOpacity;
  map.triggerRepaint();
}

function createRealisticLayer(
  bundle: CampusModelBundle,
  origin: [number, number],
  mode: BasemapMode = "model",
  animate = true,
): CustomLayerInterface {
  const theme = REAL_THEMES[mode];
  const az = (theme.azimuthDeg * Math.PI) / 180;
  const el = (theme.elevationDeg * Math.PI) / 180;
  const sunDir = new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.cos(az) * Math.cos(el),
    Math.sin(el),
  );

  let mapRef: MapLibreMap;
  let renderer: THREE.WebGLRenderer | null = null;
  let sunLight: THREE.DirectionalLight;
  let localProj: LocalProjector;
  let rise: ReturnType<typeof createRiseController> | null = null;
  let t0 = 0;
  const dimUniform = { value: campusDimmed ? 0.08 : 1.0 };

  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const projMat = new THREE.Matrix4();
  const modelMat = new THREE.Matrix4();

  const updateSun = () => {
    const zoom = mapRef.getZoom();
    const halfSpan = Math.min(1600, Math.max(120, 700 * 2 ** (16 - zoom)));
    const center = mapRef.getCenter();
    const [cx, cy] = localProj(center.lng, center.lat);
    const shift = halfSpan * 0.45 * (mapRef.getPitch() / 60);
    const brg = (mapRef.getBearing() * Math.PI) / 180;
    const texel = (2 * halfSpan) / sunLight.shadow.mapSize.x;
    const tx = Math.round((cx + Math.sin(brg) * shift) / texel) * texel;
    const ty = Math.round((cy + Math.cos(brg) * shift) / texel) * texel;

    sunLight.target.position.set(tx, ty, 0);
    sunLight.position.set(tx + sunDir.x * 2000, ty + sunDir.y * 2000, sunDir.z * 2000);
    sunLight.target.updateMatrixWorld();

    const cam = sunLight.shadow.camera;
    if (cam.right !== halfSpan) {
      Object.assign(cam, {
        left: -halfSpan,
        right: halfSpan,
        top: halfSpan,
        bottom: -halfSpan,
        near: 10,
        far: 4500,
      });
      cam.updateProjectionMatrix();
    }
  };

  const stepRise = () => {
    if (!rise || rise.uniforms.uRise.value >= rise.totalS) return;
    rise.uniforms.uRise.value = Math.min(rise.totalS, (performance.now() - t0) / 1000);
    mapRef.triggerRepaint();
  };

  return {
    id: REAL_LAYER_ID,
    type: "custom",
    renderingMode: "3d",
    onAdd(map, gl) {
      mapRef = map;
      const built = getOrBuildMeshes(bundle, origin, theme.crowns);
      localProj = built.local;

      const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      const isMobile = window.matchMedia("(max-width: 760px)").matches;
      const shadowSize = Math.min(maxTex, isMobile ? 2048 : 4096);

      const hemi = new THREE.HemisphereLight(theme.sky, theme.ground, theme.hemi);
      hemi.position.set(0, 0, 1);
      scene.add(hemi);

      sunLight = new THREE.DirectionalLight(theme.key, theme.keyK);
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(shadowSize, shadowSize);
      sunLight.shadow.bias = -0.0004;
      sunLight.shadow.normalBias = 0.35;
      sunLight.shadow.radius = 2;
      scene.add(sunLight, sunLight.target);

      const mapCenter = map.getCenter();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      rise = createRiseController(localProj(mapCenter.lng, mapCenter.lat), animate && !reduced, dimUniform);
      activeDimUniform = dimUniform;
      t0 = performance.now();
      for (const mesh of built.meshes) rise.patch(mesh);
      scene.add(...built.meshes);

      const shadowMat = new THREE.ShadowMaterial({
        color: theme.shadow,
        opacity: campusDimmed ? 0.04 : theme.shadowOpacity,
        depthWrite: false,
      });
      activeShadowMat = shadowMat;
      activeShadowOpacity = theme.shadowOpacity;
      const shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(6000, 6000),
        shadowMat,
      );
      shadowPlane.position.z = 0.05;
      shadowPlane.receiveShadow = true;
      scene.add(shadowPlane);

      const merc = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
      const unit = merc.meterInMercatorCoordinateUnits();
      modelMat.makeTranslation(merc.x, merc.y, merc.z).scale(new THREE.Vector3(unit, -unit, unit));

      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    },
    onRemove() {
      if (activeDimUniform === dimUniform) activeDimUniform = null;
      activeShadowMat = null;
      scene.clear();
      renderer?.dispose();
      renderer = null;
    },
    render(_gl, matrix) {
      if (!renderer) return;
      camera.projectionMatrix.copy(projMat.fromArray(matrix).multiply(modelMat));
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      updateSun();
      stepRise();
      renderer.resetState();
      renderer.setViewport(0, 0, mapRef.getCanvas().width, mapRef.getCanvas().height);
      renderer.render(scene, camera);
    },
  };
}

let activeRealMode: BasemapMode | null = null;
let isSoftwareGl: boolean | null = null;

function isSoftwareRenderer(map: MapLibreMap): boolean {
  if (isSoftwareGl !== null) return isSoftwareGl;
  try {
    const gl =
      (map.getCanvas().getContext("webgl2") as WebGL2RenderingContext | null) ??
      (map.getCanvas().getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) return (isSoftwareGl = true);
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
    isSoftwareGl = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(renderer);
  } catch {
    isSoftwareGl = false;
  }
  return isSoftwareGl;
}

function setExtrusionFallbackVisibility(map: MapLibreMap, showCampus: boolean, show3d: boolean): void {
  for (const id of ["campus3d", "building-shadow"]) {
    if (map.getLayer(id)) {
      map.setLayoutProperty(id, "visibility", showCampus && show3d ? "visible" : "none");
    }
  }
  if (map.getLayer("prp3d")) {
    map.setPaintProperty("prp3d", "fill-extrusion-opacity", showCampus ? (campusDimmed ? 0.1 : 1) : 0);
  }
}

export function syncRealistic3dLayer(
  map: MapLibreMap,
  is3d: boolean,
  mode: BasemapMode,
  getBundle: () => CampusModelBundle,
  origin: [number, number],
): void {
  let hasLayer = !!map.getLayer(REAL_LAYER_ID);
  if (hasLayer && activeRealMode !== mode) {
    map.removeLayer(REAL_LAYER_ID);
    hasLayer = false;
  }
  if (!is3d || isSoftwareRenderer(map)) {
    if (hasLayer) map.removeLayer(REAL_LAYER_ID);
    setExtrusionFallbackVisibility(map, true, is3d);
    return;
  }
  if (hasLayer) {
    setExtrusionFallbackVisibility(map, false, is3d);
    return;
  }
  if (!map.getLayer("campus3d")) return;
  try {
    map.addLayer(createRealisticLayer(getBundle(), origin, mode), "campus3d");
    activeRealMode = mode;
    setExtrusionFallbackVisibility(map, false, is3d);
  } catch (err) {
    console.warn("Realistic 3D unavailable, using plain extrusions:", err);
    setExtrusionFallbackVisibility(map, true, is3d);
  }
}

// Animated train along rail
interface RailTrack {
  pts: Array<[number, number]>;
  cum: number[];
  length: number;
}

function buildRailTrack(coords: number[][]): RailTrack {
  const pts = coords.map(([lon, lat]): [number, number] => [lon, lat]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const kx = metresPerDegLon((y0 + y1) / 2);
    cum.push(cum[i - 1] + Math.hypot((x1 - x0) * kx, (y1 - y0) * METRES_PER_DEG_LAT));
  }
  return { pts, cum, length: cum[cum.length - 1] };
}

function sampleTrack(track: RailTrack, s: number) {
  let i = 1;
  while (i < track.cum.length - 1 && track.cum[i] < s) i++;
  const a = track.pts[i - 1];
  const b = track.pts[i];
  const span = track.cum[i] - track.cum[i - 1] || 1;
  const t = Math.min(1, Math.max(0, (s - track.cum[i - 1]) / span));
  const kx = metresPerDegLon(a[1]);
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * METRES_PER_DEG_LAT;
  const len = Math.hypot(dx, dy) || 1;
  return {
    p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as [number, number],
    ux: dx / len,
    uy: dy / len,
  };
}

function carRect(track: RailTrack, s: number, lenM: number, widthM: number): number[][] {
  const { p, ux, uy } = sampleTrack(track, s);
  const kx = metresPerDegLon(p[1]);
  const hx = (ux * lenM) / 2;
  const hy = (uy * lenM) / 2;
  const wx = (-uy * widthM) / 2;
  const wy = (ux * widthM) / 2;
  const pt = (dx: number, dy: number) => [p[0] + dx / kx, p[1] + dy / METRES_PER_DEG_LAT];
  return [pt(hx + wx, hy + wy), pt(hx - wx, hy - wy), pt(-hx - wx, -hy - wy), pt(-hx + wx, -hy + wy)];
}

function buildTrainFeatures(track: RailTrack, headDist: number): GeoJSON.Feature[] {
  const carLen = 21;
  const gap = 1.2;
  const carWidth = 3.6;
  const coaches = 18;
  const feats: GeoJSON.Feature[] = [];
  for (let i = 0; i <= coaches; i++) {
    const s = headDist - carLen / 2 - i * (carLen + gap);
    if (s < carLen / 2 || s > track.length - carLen / 2) continue;
    const style =
      i === 0 ? { body: "#e0452f", roof: "#fff4e0" } : { body: "#3f86e8", roof: "#eef3fa" };
    feats.push(
      solidFeature(`train-${i}`, carRect(track, s, carLen, carWidth), style.body, 0.9, 4.6),
      solidFeature(
        `train-${i}`,
        carRect(track, s, carLen - 0.6, carWidth - 0.3),
        style.roof,
        4.6,
        5.1,
      ),
    );
  }
  return feats;
}

const EMPTY_GEO: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export function startTrainAnimation(
  map: MapLibreMap,
  rail?: { features: GeoJSON.Feature[] },
): () => void {
  const tracks = (rail?.features ?? [])
    .filter((f) => f.geometry?.type === "LineString" && f.properties?.kind === "rail")
    .map((f) => buildRailTrack((f.geometry as GeoJSON.LineString).coordinates))
    .filter((t) => t.length > 200);

  if (!tracks.length || navigator.webdriver) return () => {};

  const trainLen = 19 * (21 + 1.2);
  let trackIdx = 0;
  let dist = 0;
  let waitUntil = performance.now() + 1000;
  let lastT = performance.now();
  let lastDraw = 0;
  let active = false;
  let rafId = 0;

  const src = () => map.getSource("train") as maplibregl.GeoJSONSource | undefined;
  const clear = () => {
    if (active) {
      src()?.setData(EMPTY_GEO);
      active = false;
    }
  };

  const frame = (now: number) => {
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.25, (now - lastT) / 1000);
    lastT = now;
    if (now < waitUntil) {
      clear();
      return;
    }
    const track = tracks[trackIdx];
    dist += 28 * dt;
    if (dist > track.length + trainLen) {
      trackIdx = (trackIdx + 1) % tracks.length;
      dist = 0;
      waitUntil = now + (2 + Math.random()) * 1000;
      clear();
      return;
    }
    if (now - lastDraw >= 33) {
      lastDraw = now;
      src()?.setData({ type: "FeatureCollection", features: buildTrainFeatures(track, dist) });
      active = true;
    }
  };

  const onVis = () => {
    if (document.hidden) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!rafId) {
      lastT = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  };

  document.addEventListener("visibilitychange", onVis);
  rafId = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(rafId);
    document.removeEventListener("visibilitychange", onVis);
    clear();
  };
}
