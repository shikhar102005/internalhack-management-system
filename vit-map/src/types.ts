export type BasemapMode = "map" | "model" | "satellite";

export interface CategoryMeta {
  label: string;
  color: string;
  pin?: boolean;
}

export interface PrpFloorInfo {
  level: string;
  label: string;
  rooms?: string;
}

export interface Poi {
  id: string;
  name: string;
  alt?: string;
  aliases?: string[];
  cat: string;
  lat: number;
  lon: number;
  unnamed?: boolean;
  near?: string;
  operator?: string;
  kind?: string;
  cuisine?: string;
  desc?: string;
  hours?: string;
  wheelchair?: "yes" | "limited" | "no" | string;
  level?: string;
  capacity?: string;
  covered?: string;
  price?: string;
  potable?: string;
  lampType?: string;
  support?: string;
  phone?: string;
  url?: string;
  src?: string;
  osm?: string;
  floors?: PrpFloorInfo[];
}

export interface FacultyPerson {
  name: string;
  url: string;
  title?: string;
  dept: string;
  depts?: string[];
  research?: string;
  office?: string;
  cabin?: string;
  intercom?: string;
  email?: string;
  phone?: string;
  web?: string;
  qualification?: string;
  hours?: string;
  vtop?: boolean;
  at?: string;
  atVia?: string;
  photo?: string;
}

export interface MessHall {
  name: string;
  type?: string;
  tags?: string[];
  at?: string;
}

export interface MessItem {
  hall: string;
  day?: string;
  date?: string;
  meal: string;
  menu: string;
  extras?: string;
}

export interface CampusData {
  meta: {
    center: [number, number];
    bounds?: [[number, number], [number, number]];
    counts: Record<string, number>;
    built: string;
    attribution: string;
  };
  categories: Record<string, CategoryMeta>;
  pois: Poi[];
  faculty?: {
    _source: string;
    _fetched: string;
    _located?: number;
    _incomplete_departments?: Array<{ dept: string; got: number; expected: number }>;
    items: FacultyPerson[];
  };
  mess?: {
    _fetched: string;
    halls: MessHall[];
    items: MessItem[];
  };
}

export interface GeoFeatureCollection {
  type: "FeatureCollection";
  features: GeoJSON.Feature[];
}

export interface GeoData {
  boundary: GeoFeatureCollection;
  mask?: GeoFeatureCollection;
  green: GeoFeatureCollection;
  water: GeoFeatureCollection;
  waterway: GeoFeatureCollection;
  wall: GeoFeatureCollection;
  rail?: GeoFeatureCollection;
  roads: GeoFeatureCollection;
  paths: GeoFeatureCollection;
  buildings: GeoFeatureCollection;
  overlays?: GeoFeatureCollection;
  prp?: GeoFeatureCollection;
}

export interface GraphData {
  lat: number[];
  lon: number[];
  edges: Array<[number, number, number, number, number, number]>;
}

export interface IndoorBlock {
  id: string;
  name: string;
  letter: string;
  color: string;
}

export interface IndoorIndexEntry {
  id: string;
  short: string;
  name: string;
  floors: Array<{ level: number; label: string }>;
  rooms: number;
  pois: string[];
  blocks?: IndoorBlock[];
  places?: Array<[string, string, string | null, string | null]>;
}

export interface IndoorRoom {
  id: string;
  name?: string;
  block?: string;
  poly: number[][][][];
}

export interface IndoorWall {
  h: number;
  poly: number[][][][];
}

export interface IndoorDoor {
  to: string;
  at: [number, number];
}

export interface IndoorFloor {
  level: number;
  label: string;
  rooms: IndoorRoom[];
  walls: IndoorWall[];
  paths: Array<Array<[number, number]>>;
  doors: IndoorDoor[];
}

export interface IndoorBuilding {
  id: string;
  short: string;
  name: string;
  floors: IndoorFloor[];
  blocks?: IndoorBlock[];
}

export interface IndoorTarget {
  building: string;
  short: string;
  name: string;
  room: string;
  floor: string;
  block?: { id: string; label: string; color: string };
}

export type SearchDocKind = "place" | "person" | "mess" | "layer" | "action";

export interface SearchDoc {
  kind: SearchDocKind;
  id: string;
  title: string;
  sub: string;
  hay: string;
  keys: string[];
  catKeys?: string[];
  cat?: string;
  lat?: number;
  lon?: number;
  poi?: Poi;
  person?: FacultyPerson;
  menus?: MessItem[];
  hours?: string;
  boost: number;
  floor?: string;
  room?: string;
  run?: () => void;
}

export interface SearchHit extends SearchDoc {
  score: number;
  marks: number[];
}

export interface TreeSpec {
  p: [number, number];
  j: number;
  kind: string;
  crown: number;
  top: number;
}
