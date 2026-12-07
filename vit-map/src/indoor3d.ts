import maplibregl, { type CustomLayerInterface, type Map as MapLibreMap } from "maplibre-gl";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { METRES_PER_DEG_LAT, metresPerDegLon } from "./geometry";
import { splitAlong, type IndoorRoute } from "./indoorRouter";
import type { IndoorBuilding } from "./types";

export const INDOOR_3D_LAYER_ID = "indoor-3d";
const FLOOR_SPACING = 17;
const WALL_HEIGHT = 10;
const GHOST_SCALE = 0.22;
const ROUTE_Z = 1.6;
const TUBE_RAD = 1.5;
const SLIDE_MS = 520;
const TARGET_H = 2.4;
const BEAM_RAD = 1.6;
const RUNNER_PERIOD_S = 5;
const DONE_OPACITY = 0.3;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function toShape(poly: number[][][], toLocal: (lon: number, lat: number) => [number, number]): THREE.Shape | null {
  const [outer, ...holes] = poly;
  if (!outer || outer.length < 4) return null;
  const trace = <T extends THREE.Path>(path: T, ring: number[][]): T => {
    ring.slice(0, -1).forEach(([lon, lat], i) => {
      const [x, y] = toLocal(lon, lat);
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    });
    return path;
  };
  const shape = trace(new THREE.Shape(), outer);
  shape.holes = holes.filter((h) => h.length >= 4).map((h) => trace(new THREE.Path(), h));
  return shape;
}

function mergeDispose(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (!list.length) return null;
  const merged = mergeGeometries(list, false);
  list.forEach((g) => g.dispose());
  return merged;
}

function colorWalls(geom: THREE.BufferGeometry, topHex: string, sideHex: string): THREE.BufferGeometry {
  const normal = geom.getAttribute("normal");
  const top = new THREE.Color(topHex);
  const side = new THREE.Color(sideHex);
  const buf = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) {
    const c = Math.abs(normal.getZ(i)) > 0.5 ? top : side;
    buf.set([c.r, c.g, c.b], i * 3);
  }
  geom.setAttribute("color", new THREE.BufferAttribute(buf, 3));
  return geom;
}

function makeCurvePath(pts: THREE.Vector3[]): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].distanceTo(pts[i - 1]) > 0.01) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
  }
  return path;
}

function makeTube(pts: THREE.Vector3[], rad: number): THREE.TubeGeometry | null {
  const path = makeCurvePath(pts);
  return path.curves.length ? new THREE.TubeGeometry(path, Math.max(8, path.curves.length * 6), rad, 10, false) : null;
}

function disposeObject(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    const m = child as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}

export interface Indoor3dPalette {
  wallSide: string;
  wallTop: string;
  ghost: string;
  route: string;
  start: string;
  end: string;
  target: string;
}

export class Indoor3dScene {
  layer: CustomLayerInterface;
  private building: IndoorBuilding;
  private origin: [number, number];
  private pal: Indoor3dPalette;
  private local: (lon: number, lat: number) => [number, number];

  private map: MapLibreMap | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private stack = new THREE.Group();
  private routeGroup = new THREE.Group();
  private targetGroup = new THREE.Group();
  private beam: THREE.Mesh | null = null;
  private targetLevel: number | null = null;
  private floors = new Map<number, { solid: THREE.Mesh; ghost: THREE.Mesh; plate: THREE.Mesh }>();
  private toMercator = new THREE.Matrix4();
  private project = new THREE.Matrix4();
  private active = 0;
  private routeLevels = new Set<number>();
  private slide: { from: number; to: number; t0: number } | null = null;
  private runner: THREE.Mesh | null = null;
  private runPath: THREE.CurvePath<THREE.Vector3> | null = null;
  private runT0 = 0;
  private owned: Array<{ dispose: () => void }> = [];

  constructor(building: IndoorBuilding, origin: [number, number], pal: Indoor3dPalette) {
    this.building = building;
    this.origin = origin;
    this.pal = pal;
    const kx = metresPerDegLon(origin[1]);
    this.local = (lon, lat) => [(lon - origin[0]) * kx, (lat - origin[1]) * METRES_PER_DEG_LAT];

    this.buildFloors();
    this.stack.add(this.routeGroup, this.targetGroup);
    this.scene.add(this.stack);
    this.addLights();

    this.layer = {
      id: INDOOR_3D_LAYER_ID,
      type: "custom",
      renderingMode: "3d",
      onAdd: (m, gl) => this.onAdd(m, gl),
      onRemove: () => this.dispose(),
      render: (gl, matrix) => this.render(gl, Array.from(matrix)),
    };
  }

  private own<T extends { dispose: () => void }>(res: T): T {
    this.owned.push(res);
    return res;
  }

  private buildFloors(): void {
    const solidMat = this.own(new THREE.MeshLambertMaterial({ vertexColors: true }));
    const ghostMat = this.own(
      new THREE.MeshBasicMaterial({ color: this.pal.ghost, transparent: true, opacity: 0.16, depthWrite: false }),
    );
    const plateMat = this.own(
      new THREE.MeshBasicMaterial({
        color: this.pal.ghost,
        transparent: true,
        opacity: 0.07,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );

    for (const fl of this.building.floors) {
      const wallGeoms: THREE.BufferGeometry[] = [];
      for (const w of fl.walls) {
        for (const p of w.poly) {
          const shape = toShape(p, this.local);
          if (!shape) continue;
          const g = new THREE.ExtrudeGeometry(shape, { depth: WALL_HEIGHT, bevelEnabled: false, steps: 1 });
          g.deleteAttribute("uv");
          wallGeoms.push(g);
        }
      }
      const roomGeoms: THREE.BufferGeometry[] = [];
      for (const r of fl.rooms) {
        for (const p of r.poly) {
          const shape = toShape(p, this.local);
          if (!shape) continue;
          const g = new THREE.ShapeGeometry(shape);
          g.deleteAttribute("uv");
          roomGeoms.push(g);
        }
      }

      const walls = mergeDispose(wallGeoms);
      const plateGeom = mergeDispose(roomGeoms);
      if (!walls || !plateGeom) continue;

      this.own(colorWalls(walls, this.pal.wallTop, this.pal.wallSide));
      this.own(plateGeom);

      const z = fl.level * FLOOR_SPACING;
      const solid = new THREE.Mesh(walls, solidMat);
      solid.position.z = z;
      solid.castShadow = true;

      const ghost = new THREE.Mesh(walls, ghostMat);
      ghost.position.z = z;
      ghost.scale.z = GHOST_SCALE;

      const plate = new THREE.Mesh(plateGeom, plateMat);
      plate.position.z = z + 0.05;

      this.stack.add(solid, ghost, plate);
      this.floors.set(fl.level, { solid, ghost, plate });
    }
  }

  private addLights(): void {
    const hemi = new THREE.HemisphereLight("#f4ecff", "#3a3026", 1.7);
    hemi.position.set(0, 0, 1);
    const sun = new THREE.DirectionalLight("#fff3e0", 1.6);
    sun.position.set(-260, 420, 620);
    sun.target.position.set(0, 0, 0);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -520, right: 520, top: 520, bottom: -520, near: 10, far: 2200 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.4;

    const shadowPlane = new THREE.Mesh(
      this.own(new THREE.PlaneGeometry(4000, 4000)),
      this.own(new THREE.ShadowMaterial({ color: "#000000", opacity: 0.32, depthWrite: false })),
    );
    shadowPlane.position.z = 0.02;
    shadowPlane.receiveShadow = true;
    this.scene.add(hemi, sun, sun.target, shadowPlane);
  }

  setActive(level: number, animate = true): void {
    if (level !== this.active || this.slide) {
      const fromZ = this.stack.position.z;
      this.active = level;
      if (animate && !prefersReducedMotion()) {
        this.slide = { from: fromZ, to: -level * FLOOR_SPACING, t0: performance.now() };
      } else {
        this.slide = null;
        this.stack.position.z = -level * FLOOR_SPACING;
      }
    }
    this.paintVisibility();
    this.map?.triggerRepaint();
  }

  private paintVisibility(): void {
    for (const [lvl, obj] of this.floors) {
      const isCur = lvl === this.active;
      const isGhost = lvl < this.active && this.routeLevels.has(lvl);
      obj.solid.visible = isCur;
      obj.ghost.visible = isGhost;
      obj.plate.visible = isGhost;
    }
    this.paintBeam();
  }

  private paintBeam(): void {
    const beam = this.beam;
    if (!beam) return;
    const tLvl = this.targetLevel;
    beam.visible = tLvl !== null && tLvl !== this.active;
    if (!beam.visible || tLvl === null) return;
    const z0 = this.active * FLOOR_SPACING;
    const z1 = tLvl * FLOOR_SPACING;
    beam.scale.set(1, 1, Math.abs(z1 - z0));
    beam.position.z = (z0 + z1) / 2;
  }

  setTarget(target: { poly: number[][][][]; level: number } | null): void {
    for (const child of [...this.targetGroup.children]) {
      this.targetGroup.remove(child);
      disposeObject(child);
    }
    this.beam = null;
    this.targetLevel = target?.level ?? null;
    if (target) this.buildTarget(target.poly, target.level);
    this.paintVisibility();
    this.map?.triggerRepaint();
  }

  private buildTarget(polys: number[][][][], level: number): void {
    const geoms: THREE.BufferGeometry[] = [];
    let sx = 0;
    let sy = 0;
    let cnt = 0;
    for (const p of polys) {
      const shape = toShape(p, this.local);
      if (!shape) continue;
      geoms.push(new THREE.ExtrudeGeometry(shape, { depth: TARGET_H, bevelEnabled: false, steps: 1 }));
      for (const pt of shape.getPoints()) {
        sx += pt.x;
        sy += pt.y;
        cnt++;
      }
    }
    const merged = mergeDispose(geoms);
    if (!merged || !cnt) return;

    const z = level * FLOOR_SPACING;
    const blockMesh = new THREE.Mesh(
      merged,
      new THREE.MeshLambertMaterial({
        color: this.pal.target,
        emissive: new THREE.Color(this.pal.target).multiplyScalar(0.55),
        transparent: true,
        opacity: 0.78,
      }),
    );
    blockMesh.position.z = z + 0.1;

    const beamMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(BEAM_RAD, BEAM_RAD, 1, 20, 1, true).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({
        color: this.pal.target,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    beamMesh.position.set(sx / cnt, sy / cnt, z);
    this.beam = beamMesh;
    this.targetGroup.add(blockMesh, beamMesh);
  }

  setRoute(route: IndoorRoute | null, pos: { leg: number; s: number } | null = null): void {
    for (const child of [...this.routeGroup.children]) {
      this.routeGroup.remove(child);
      disposeObject(child);
    }
    this.routeLevels = new Set(route?.legs.map((l) => l.level) ?? []);
    this.runner = null;
    this.runPath = null;
    if (route) this.buildRoute(route, pos);
    this.paintVisibility();
    this.map?.triggerRepaint();
  }

  private buildRoute(route: IndoorRoute, pos: { leg: number; s: number } | null): void {
    const vec = (pt: [number, number], level: number, dz = ROUTE_Z) => {
      const [x, y] = this.local(pt[0], pt[1]);
      return new THREE.Vector3(x, y, level * FLOOR_SPACING + dz);
    };
    const routeColor = this.pal.route;
    const allPts: THREE.Vector3[] = [];
    const doneMat = () =>
      new THREE.MeshBasicMaterial({ color: routeColor, transparent: true, opacity: DONE_OPACITY, depthWrite: false });

    route.legs.forEach((leg, i) => {
      const pts = leg.coords.map((p) => vec(p, leg.level));
      allPts.push(...pts);

      if (!pos || i > pos.leg) {
        const t = makeTube(pts, TUBE_RAD);
        if (t) this.routeGroup.add(new THREE.Mesh(t, new THREE.MeshBasicMaterial({ color: routeColor })));
      } else if (i < pos.leg) {
        const t = makeTube(pts, TUBE_RAD * 0.8);
        if (t) this.routeGroup.add(new THREE.Mesh(t, doneMat()));
      } else {
        const [pDone, pRest] = splitAlong(leg.coords, pos.s);
        const tDone = makeTube(
          pDone.map((p) => vec(p, leg.level)),
          TUBE_RAD * 0.8,
        );
        const tRest = makeTube(
          pRest.map((p) => vec(p, leg.level)),
          TUBE_RAD,
        );
        if (tDone) this.routeGroup.add(new THREE.Mesh(tDone, doneMat()));
        if (tRest) this.routeGroup.add(new THREE.Mesh(tRest, new THREE.MeshBasicMaterial({ color: routeColor })));
      }

      const nextLeg = route.legs[i + 1];
      if (!nextLeg || !route.connector) return;
      const a = pts[pts.length - 1];
      const b = vec(nextLeg.coords[0], nextLeg.level);
      const zMin = Math.min(a.z, b.z);
      const zMax = Math.max(a.z, b.z);
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 4.2, zMax - zMin + WALL_HEIGHT, 28, 1, true).rotateX(Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: routeColor,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      shaft.position.set(a.x, a.y, (zMin + zMax) / 2);
      const vertTube = makeTube([a, new THREE.Vector3(a.x, a.y, b.z)], TUBE_RAD * 0.8);
      if (vertTube) this.routeGroup.add(new THREE.Mesh(vertTube, new THREE.MeshBasicMaterial({ color: routeColor })));
      this.routeGroup.add(shaft);
      allPts.push(new THREE.Vector3(a.x, a.y, b.z));
    });

    const firstLeg = route.legs[0];
    const lastLeg = route.legs[route.legs.length - 1];
    this.routeGroup.add(this.pin(vec(firstLeg.coords[0], firstLeg.level, 0), this.pal.start));
    this.routeGroup.add(
      this.pin(vec(lastLeg.coords[lastLeg.coords.length - 1], lastLeg.level, 0), this.pal.end),
    );

    const curve = makeCurvePath(allPts);
    if (curve.curves.length && !pos && !prefersReducedMotion()) {
      this.runPath = curve;
      this.runner = new THREE.Mesh(
        new THREE.SphereGeometry(2.6, 20, 14),
        new THREE.MeshBasicMaterial({ color: "#ffffff" }),
      );
      this.routeGroup.add(this.runner);
      this.runT0 = performance.now();
    }
  }

  private pin(pos: THREE.Vector3, colorHex: string): THREE.Group {
    const grp = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({
      color: colorHex,
      emissive: new THREE.Color(colorHex).multiplyScalar(0.35),
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(3, 9, 20).rotateX(-Math.PI / 2), mat);
    cone.position.z = 4.5;
    const head = new THREE.Mesh(new THREE.SphereGeometry(4, 20, 14), mat.clone());
    head.position.z = 11;
    cone.castShadow = true;
    head.castShadow = true;
    grp.add(cone, head);
    grp.position.copy(pos);
    return grp;
  }

  private onAdd(map: MapLibreMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    const merc = maplibregl.MercatorCoordinate.fromLngLat(this.origin, 0);
    const unit = merc.meterInMercatorCoordinateUnits();
    this.toMercator.makeTranslation(merc.x, merc.y, merc.z).scale(new THREE.Vector3(unit, -unit, unit));
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.stack.position.z = -this.active * FLOOR_SPACING;
  }

  private tick(now: number): boolean {
    let repaint = false;
    if (this.slide) {
      const t = Math.min(1, (now - this.slide.t0) / SLIDE_MS);
      const ease = 1 - (1 - t) ** 3;
      this.stack.position.z = this.slide.from + (this.slide.to - this.slide.from) * ease;
      if (t >= 1) this.slide = null;
      else repaint = true;
    }
    if (this.runner && this.runPath) {
      const u = (((now - this.runT0) / 1000) % RUNNER_PERIOD_S) / RUNNER_PERIOD_S;
      this.runner.position.copy(this.runPath.getPointAt(u));
      repaint = true;
    }
    return repaint;
  }

  private render(_gl: WebGLRenderingContext | WebGL2RenderingContext, matrix: number[]): void {
    if (!this.renderer || !this.map) return;
    const animate = this.tick(performance.now());
    this.camera.projectionMatrix.copy(this.project.fromArray(matrix).multiply(this.toMercator));
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.renderer.resetState();
    this.renderer.setViewport(0, 0, this.map.getCanvas().width, this.map.getCanvas().height);
    this.renderer.render(this.scene, this.camera);
    if (animate) this.map.triggerRepaint();
  }

  dispose(): void {
    this.setRoute(null);
    this.setTarget(null);
    for (const r of this.owned) r.dispose();
    this.owned = [];
    this.scene.clear();
    this.renderer?.dispose();
    this.renderer = null;
    this.map = null;
  }
}
