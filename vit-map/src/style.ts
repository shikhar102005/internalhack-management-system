import type { StyleSpecification, LayerSpecification, LightSpecification, SkySpecification } from "maplibre-gl";
import { getCampusModels } from "./geometry";
import type { BasemapMode, CampusData, GeoData } from "./types";

export const FONT_STACK = "Noto Sans Regular";

interface ThemePalette {
  bg: string;
  campus: string;
  green: string;
  wood: string;
  scrub: string;
  water: string;
  building: string;
  buildingEdge: string;
  named: string;
  road: string;
  roadCase: string;
  path: string;
  steps: string;
  wall: string;
  boundary: string;
  rim: string;
  label: string;
  labelHalo: string;
  dotStroke: string;
  routeHalo: string;
  route: string;
  focus: string;
  glow: string;
  glowCore: string;
  glowK: number;
  mask: string;
  shadow: string;
  shadowOpacity: number;
  railBed: string;
  railTie: string;
  railSteel: string;
  trueWidth: boolean;
}

const NIGHT_THEME: ThemePalette = {
  bg: "#14110e",
  campus: "#1c1914",
  green: "#1a2620",
  wood: "#1a2620",
  scrub: "#1a2620",
  water: "#1a3a4a",
  building: "#2a241e",
  buildingEdge: "#3d342b",
  named: "#322b24",
  road: "#5a4d40",
  roadCase: "#14110e",
  path: "#4a4036",
  steps: "#6a5a48",
  wall: "#3a322a",
  boundary: "#5a4d40",
  rim: "#3d7aed",
  label: "#f3ece3",
  labelHalo: "#14110e",
  dotStroke: "#14110e",
  routeHalo: "#14110e",
  route: "#e25d33",
  focus: "#3d7aed",
  glow: "#e8b86d",
  glowCore: "#fff1d0",
  glowK: 1,
  mask: "#000000",
  shadow: "#000000",
  shadowOpacity: 0.32,
  railBed: "#3a332c",
  railTie: "#6e5c49",
  railSteel: "#b4bbc4",
  trueWidth: false,
};

const MODEL_THEME: ThemePalette = {
  bg: "#d9dad5",
  campus: "#d2d6cb",
  green: "#b2c49a",
  wood: "#a3b98a",
  scrub: "#bcc8a2",
  water: "#6f9ba4",
  building: "#e8e5de",
  buildingEdge: "#c9c4ba",
  named: "#e8e5de",
  road: "#8f9396",
  roadCase: "#e2e0da",
  path: "#c98d7c",
  steps: "#b57a69",
  wall: "#bdb7ac",
  boundary: "#a9a59c",
  rim: "#ffffff",
  label: "#2b2924",
  labelHalo: "#f7f6f1",
  dotStroke: "#ffffff",
  routeHalo: "#ffffff",
  route: "#e25d33",
  focus: "#3d7aed",
  glow: "#e8b86d",
  glowCore: "#fff1d0",
  glowK: 0.25,
  mask: "#eceae4",
  shadow: "#3b4134",
  shadowOpacity: 0.2,
  railBed: "#a49d92",
  railTie: "#7d6b58",
  railSteel: "#6c7178",
  trueWidth: true,
};

function getTheme(mode: BasemapMode): ThemePalette {
  if (mode === "model") return MODEL_THEME;
  if (mode === "satellite") return { ...NIGHT_THEME, label: "#ffffff", labelHalo: "#000000" };
  return NIGHT_THEME;
}

function getLight(mode: BasemapMode): LightSpecification {
  if (mode === "model") {
    return { anchor: "map", position: [1.5, 215, 38], color: "#ffffff", intensity: 0.38 };
  }
  return { anchor: "map", position: [1.4, 300, 50], color: "#ffffff", intensity: 0.32 };
}

const MODEL_SKY: SkySpecification = {
  "sky-color": "#b9cde0",
  "sky-horizon-blend": 0.6,
  "horizon-color": "#e9edee",
  "horizon-fog-blend": 0.7,
  "fog-color": "#e4e6e3",
  "fog-ground-blend": 0.55,
  "atmosphere-blend": 0,
};

function trueWidthExpr(metres: number, minPx = 0.6): unknown {
  const pxAt = (z: number) => +Math.max(minPx, (metres * 2 ** z) / 152530).toFixed(2);
  return ["interpolate", ["exponential", 2], ["zoom"], 13, pxAt(13), 16, pxAt(16), 20, pxAt(20)];
}

function categoryMatchColor(campus: CampusData): unknown {
  const pairs: unknown[] = [];
  for (const [key, val] of Object.entries(campus.categories)) {
    pairs.push(key, val.color);
  }
  return ["match", ["get", "cat"], ...pairs, "#8b949e"];
}

export function outsideMaskOpacity(is3d: boolean, mode: BasemapMode = "map"): number {
  return mode === "model" ? (is3d ? 0.55 : 0.75) : is3d ? 0.5 : 1;
}

function extrusionLayers(
  id: string,
  source: string,
  minzoom: number,
  visible: boolean,
  opacity: number,
): LayerSpecification[] {
  const heightInterp = (prop: string) => [
    "interpolate",
    ["linear"],
    ["zoom"],
    minzoom,
    0,
    minzoom + 0.7,
    ["get", prop],
  ];
  return [
    {
      id,
      type: "fill-extrusion",
      source,
      minzoom,
      filter: ["==", ["get", "part"], "solid"],
      layout: { visibility: visible ? "visible" : "none" },
      paint: {
        "fill-extrusion-color": ["get", "color"],
        "fill-extrusion-base": heightInterp("base") as never,
        "fill-extrusion-height": heightInterp("top") as never,
        "fill-extrusion-opacity": opacity,
        "fill-extrusion-vertical-gradient": true,
      },
    },
  ];
}

export function buildMapStyle(
  geo: GeoData,
  campus: CampusData,
  base = "./",
  mode: BasemapMode = "map",
  is3d = false,
): StyleSpecification {
  const isSat = mode === "satellite";
  const isModel = mode === "model";
  const l = getTheme(mode);
  const w = (fallback: unknown, metres: number, minPx = 1) =>
    l.trueWidth ? trueWidthExpr(metres, minPx) : fallback;
  const geojson = (data: unknown) => ({ type: "geojson" as const, data });
  const empty = { type: "FeatureCollection" as const, features: [] };
  const prp = geo.prp ?? empty;
  const models = getCampusModels(geo, campus.pois, isModel ? "day" : "night");

  return {
    version: 8,
    light: getLight(mode),
    ...(isModel ? { sky: MODEL_SKY } : {}),
    glyphs: `${base}font/{fontstack}/{range}.pbf`,
    sources: {
      ...(isSat
        ? {
            satellite: {
              type: "raster" as const,
              tiles: [
                "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
              ],
              tileSize: 256,
              attribution: "Tiles © Esri",
              maxzoom: 19,
            },
          }
        : {}),
      boundary: geojson(geo.boundary) as never,
      mask: geojson(geo.mask ?? empty) as never,
      green: geojson(geo.green) as never,
      water: geojson(geo.water) as never,
      waterway: geojson(geo.waterway) as never,
      wall: geojson(geo.wall) as never,
      rail: geojson(geo.rail ?? empty) as never,
      roads: geojson(geo.roads) as never,
      paths: geojson(geo.paths) as never,
      buildings: geojson(geo.buildings) as never,
      overlays: geojson(geo.overlays ?? empty) as never,
      prp: geojson(prp) as never,
      prp3d: geojson(models.prp) as never,
      campus3d: geojson(models.campus) as never,
      train: geojson(empty) as never,
      pois: geojson(empty) as never,
      route: geojson(empty) as never,
      you: geojson(empty) as never,
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": l.bg } },
      ...(isSat
        ? [
            {
              id: "satellite",
              type: "raster" as const,
              source: "satellite",
              paint: { "raster-opacity": 1 },
            },
          ]
        : []),
      {
        id: "campus",
        type: "fill",
        source: "boundary",
        paint: { "fill-color": l.campus, "fill-opacity": isSat ? 0 : 1 },
      },
      {
        id: "green",
        type: "fill",
        source: "green",
        paint: {
          "fill-color": [
            "match",
            ["get", "kind"],
            "wood",
            l.wood,
            "scrub",
            l.scrub,
            l.green,
          ],
          "fill-opacity": isSat ? 0 : 1,
        },
      },
      {
        id: "water",
        type: "fill",
        source: "water",
        paint: { "fill-color": l.water, "fill-opacity": isSat ? 0.2 : 1 },
      },
      {
        id: "waterway",
        type: "line",
        source: "waterway",
        paint: {
          "line-color": l.water,
          "line-width": ["interpolate", ["linear"], ["zoom"], 14, 1, 18, 5],
        },
      },
      {
        id: "campus-edge",
        type: "line",
        source: "boundary",
        paint: {
          "line-color": l.boundary,
          "line-width": 1.2,
          "line-dasharray": [3, 2],
          "line-opacity": isModel ? 0.6 : 1,
        },
      },
      {
        id: "wall",
        type: "line",
        source: "wall",
        minzoom: 15,
        paint: { "line-color": l.wall, "line-width": 1 },
      },
      {
        id: "road-case",
        type: "line",
        source: "roads",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": l.roadCase,
          "line-opacity": isSat ? 0.25 : 1,
          "line-width": w(
            ["interpolate", ["exponential", 1.6], ["zoom"], 13, 2, 16, 7, 19, 22],
            11,
            2,
          ) as never,
        },
      },
      {
        id: "road",
        type: "line",
        source: "roads",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": l.road,
          "line-opacity": isSat ? 0.35 : 1,
          "line-width": w(
            ["interpolate", ["exponential", 1.6], ["zoom"], 13, 1, 16, 4.5, 19, 16],
            7,
          ) as never,
        },
      },
      {
        id: "path",
        type: "line",
        source: "paths",
        minzoom: 14,
        filter: ["!=", ["get", "hw"], "steps"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": l.path,
          "line-opacity": isSat ? 0.3 : 1,
          "line-width": w(
            ["interpolate", ["exponential", 1.5], ["zoom"], 14, 0.6, 17, 2, 19, 5],
            4,
            0.6,
          ) as never,
        },
      },
      {
        id: "path-steps",
        type: "line",
        source: "paths",
        minzoom: 15,
        filter: ["==", ["get", "hw"], "steps"],
        layout: { "line-cap": "butt", "line-join": "round" },
        paint: {
          "line-color": l.steps,
          "line-width": w(
            ["interpolate", ["exponential", 1.5], ["zoom"], 15, 1.5, 19, 6],
            3,
            1.5,
          ) as never,
          "line-dasharray": [1, 1],
        },
      },
      {
        id: "building",
        type: "fill",
        source: "buildings",
        paint: {
          "fill-color": ["case", ["!=", ["get", "name"], ""], l.named, l.building],
          "fill-outline-color": l.buildingEdge,
          "fill-opacity": isSat ? 0.08 : 1,
        },
      },
      {
        id: "building-top",
        type: "line",
        source: "buildings",
        minzoom: 16,
        paint: { "line-color": l.buildingEdge, "line-width": 0.7 },
      },
      {
        id: "building-cat",
        type: "fill",
        source: "buildings",
        filter: ["all", ["!=", ["get", "cat"], ""], ["in", ["get", "cat"], ["literal", []]]],
        paint: {
          "fill-color": categoryMatchColor(campus) as never,
          "fill-opacity": isSat || isModel ? 0 : 0.16,
        },
      },
      {
        id: "prp-fill",
        type: "fill",
        source: "prp",
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": ["interpolate", ["linear"], ["zoom"], 15.2, isSat ? 0.55 : 0.38, 15.8, 0],
        },
      },
      {
        id: "prp-line",
        type: "line",
        source: "prp",
        paint: {
          "line-color": ["get", "color"],
          "line-width": 2,
          "line-opacity": ["interpolate", ["linear"], ["zoom"], 15.2, 0.95, 15.8, 0],
        },
      },
      {
        id: "prp3d-ground",
        type: "fill",
        source: "prp3d",
        minzoom: 15.5,
        filter: ["==", ["get", "part"], "ground"],
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": ["interpolate", ["linear"], ["zoom"], 15.5, 0, 16.2, isSat ? 0.75 : 0.9],
        },
      },
      {
        id: "prp-label",
        type: "symbol",
        source: "prp",
        minzoom: 16.8,
        layout: {
          "text-field": ["match", ["get", "letter"], "X", "In", "N", "Ax", ["get", "letter"]],
          "text-font": [FONT_STACK],
          "text-size": ["interpolate", ["linear"], ["zoom"], 16.8, 12, 19, 18],
          "text-anchor": "center",
          "text-optional": true,
          "text-padding": 2,
        },
        paint: {
          "text-color": l.label,
          "text-halo-color": l.labelHalo,
          "text-halo-width": 1.6,
        },
      },
      {
        id: "outside",
        type: "fill",
        source: "mask",
        paint: {
          "fill-color": l.mask,
          "fill-opacity": outsideMaskOpacity(is3d, mode),
          "fill-antialias": true,
        },
      },
      {
        id: "campus-rim",
        type: "line",
        source: "boundary",
        paint: {
          "line-color": l.rim,
          "line-width": 1.8,
          "line-opacity": isModel ? 0.7 : 0.85,
        },
      },
      {
        id: "rail-bed",
        type: "line",
        source: "rail",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": l.railBed,
          "line-width": ["interpolate", ["exponential", 2], ["zoom"], 13, 2, 16, 9, 19, 44],
        },
      },
      {
        id: "rail-ties",
        type: "line",
        source: "rail",
        minzoom: 15,
        paint: {
          "line-color": l.railTie,
          "line-width": ["interpolate", ["exponential", 2], ["zoom"], 15, 4, 16, 7, 19, 30],
          "line-dasharray": [0.16, 0.5],
        },
      },
      {
        id: "rail-line",
        type: "line",
        source: "rail",
        maxzoom: 15,
        paint: {
          "line-color": "#9aa1aa",
          "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.6, 15, 1.2],
        },
      },
      ...[1, -1].map(
        (side): LayerSpecification => ({
          id: `rail-steel-${side > 0 ? "l" : "r"}`,
          type: "line",
          source: "rail",
          minzoom: 15,
          layout: { "line-join": "round" },
          paint: {
            "line-color": l.railSteel,
            "line-width": ["interpolate", ["linear"], ["zoom"], 15, 0.6, 19, 2],
            "line-offset": [
              "interpolate",
              ["exponential", 2],
              ["zoom"],
              15,
              side * 1,
              19,
              side * 9,
            ],
          },
        }),
      ),
      {
        id: "building-shadow",
        type: "fill",
        source: "buildings",
        minzoom: 15,
        layout: { visibility: is3d ? "visible" : "none" },
        paint: {
          "fill-color": l.shadow,
          "fill-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 16, isSat ? 0.4 : l.shadowOpacity],
          "fill-translate": [
            "interpolate",
            ["exponential", 2],
            ["zoom"],
            15,
            ["literal", [1, 1.5]],
            19,
            ["literal", [14, 20]],
          ],
          "fill-translate-anchor": "map",
        },
      },
      ...extrusionLayers("campus3d", "campus3d", 15, is3d, 1),
      ...extrusionLayers("prp3d", "prp3d", 15.3, true, 1),
      {
        id: "train",
        type: "fill-extrusion",
        source: "train",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-base": ["get", "base"],
          "fill-extrusion-height": ["get", "top"],
          "fill-extrusion-vertical-gradient": true,
        },
      },
      {
        id: "overlay-lh",
        type: "line",
        source: "overlays",
        filter: ["==", ["get", "kind"], "lh"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#c084fc", "line-width": 3.5, "line-opacity": 0.85 },
      },
      {
        id: "overlay-mh",
        type: "line",
        source: "overlays",
        filter: ["==", ["get", "kind"], "mh"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#5b8def", "line-width": 3.5, "line-opacity": 0.85 },
      },
      {
        id: "route-halo",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": l.routeHalo, "line-width": 9, "line-opacity": 0.9 },
      },
      {
        id: "route-line",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": l.route, "line-width": 4 },
      },
      {
        id: "lamp-glow-far",
        type: "circle",
        source: "pois",
        filter: ["==", ["get", "cat"], "light"],
        paint: {
          "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 14, 8, 17, 34, 19.5, 90],
          "circle-color": l.glow,
          "circle-blur": 1,
          "circle-opacity": 0.2 * l.glowK,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "lamp-glow-near",
        type: "circle",
        source: "pois",
        filter: ["==", ["get", "cat"], "light"],
        paint: {
          "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 14, 3, 17, 14, 19.5, 38],
          "circle-color": l.glow,
          "circle-blur": 0.9,
          "circle-opacity": 0.32 * l.glowK,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "lamp-hit",
        type: "circle",
        source: "pois",
        filter: ["==", ["get", "cat"], "light"],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 14, 8, 17, 13, 19.5, 18],
          "circle-color": l.glow,
          "circle-opacity": 0.01,
        },
      },
      {
        id: "lamp-core",
        type: "circle",
        source: "pois",
        filter: ["==", ["get", "cat"], "light"],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 14, 1.2, 17, 2.4, 19.5, 4],
          "circle-color": l.glowCore,
          "circle-blur": 0.3,
          "circle-opacity": isModel ? 0.6 : 0.95,
        },
      },
      {
        id: "poi-pulse",
        type: "circle",
        source: "pois",
        filter: ["==", ["get", "pulse"], true],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 10, 19, 22],
          "circle-color": ["get", "color"],
          "circle-opacity": 0.4,
          "circle-blur": 0.15,
        },
      },
      {
        id: "poi-dot",
        type: "circle",
        source: "pois",
        filter: ["!=", ["get", "cat"], "light"],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 2.5, 16, 4.5, 19, 7],
          "circle-color": ["get", "color"],
          "circle-stroke-color": l.dotStroke,
          "circle-stroke-width": 1.4,
          "circle-opacity": ["case", ["boolean", ["feature-state", "dim"], false], 0.25, 1],
        },
      },
      {
        id: "you-acc",
        type: "circle",
        source: "you",
        paint: {
          "circle-radius": 18,
          "circle-color": l.focus,
          "circle-opacity": 0.16,
          "circle-pitch-alignment": "map",
        },
      },
      {
        id: "you-halo",
        type: "circle",
        source: "you",
        paint: {
          "circle-radius": 11,
          "circle-color": l.focus,
          "circle-opacity": 0.35,
        },
      },
      {
        id: "you-dot",
        type: "circle",
        source: "you",
        paint: {
          "circle-radius": 6,
          "circle-color": l.focus,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2,
        },
      },
      {
        id: "poi-label",
        type: "symbol",
        source: "pois",
        minzoom: 14.5,
        filter: ["==", ["get", "pin"], true],
        layout: {
          "text-field": ["get", "name"],
          "text-font": [FONT_STACK],
          "text-size": ["interpolate", ["linear"], ["zoom"], 14.5, 10, 19, 13.5],
          "text-offset": [0, 1.05],
          "text-anchor": "top",
          "text-max-width": 8,
          "text-optional": true,
          "text-padding": 4,
          "symbol-sort-key": [
            "case",
            ["==", ["get", "cat"], "lecture"],
            0,
            ["==", ["get", "cat"], "mess"],
            1,
            2,
          ],
        },
        paint: {
          "text-color": l.label,
          "text-halo-color": l.labelHalo,
          "text-halo-width": 1.4,
        },
      },
      {
        id: "poi-label-minor",
        type: "symbol",
        source: "pois",
        minzoom: 16.5,
        filter: ["all", ["!=", ["get", "pin"], true], ["==", ["get", "named"], true]],
        layout: {
          "text-field": ["get", "name"],
          "text-font": [FONT_STACK],
          "text-size": ["interpolate", ["linear"], ["zoom"], 16.5, 9.5, 19.5, 12],
          "text-offset": [0, 1],
          "text-anchor": "top",
          "text-max-width": 8,
          "text-optional": true,
          "text-padding": 3,
          "symbol-sort-key": 3,
        },
        paint: {
          "text-color": l.label,
          "text-halo-color": l.labelHalo,
          "text-halo-width": 1.3,
        },
      },
      {
        id: "poi-label-generic",
        type: "symbol",
        source: "pois",
        minzoom: 18,
        filter: ["all", ["!=", ["get", "named"], true], ["!=", ["get", "cat"], "light"]],
        layout: {
          "text-field": ["get", "name"],
          "text-font": [FONT_STACK],
          "text-size": 10,
          "text-offset": [0, 1],
          "text-anchor": "top",
          "text-max-width": 8,
          "text-optional": true,
          "text-padding": 3,
          "symbol-sort-key": 4,
        },
        paint: {
          "text-color": l.label,
          "text-halo-color": l.labelHalo,
          "text-halo-width": 1.3,
          "text-opacity": 0.75,
        },
      },
      {
        id: "poi-focus",
        type: "circle",
        source: "pois",
        filter: ["==", ["get", "focus"], true],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 9, 19, 18],
          "circle-color": "transparent",
          "circle-stroke-color": l.focus,
          "circle-stroke-width": 1.6,
        },
      },
    ],
  };
}
