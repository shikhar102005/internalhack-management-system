import { evaluateHours } from "./hours";
import { getRecentIds, getStarredIds, popHistoryLayer, pushHistoryLayer, SearchIndex } from "./search";
import type { CampusData, SearchHit } from "./types";

const paletteEl = () => document.getElementById("palette") as HTMLDivElement;
const inputEl = () => document.getElementById("palette-input") as HTMLInputElement;
const resultsEl = () => document.getElementById("palette-results") as HTMLDivElement;
const timingEl = () => document.getElementById("palette-timing") as HTMLSpanElement;
const countEl = () => document.getElementById("palette-count") as HTMLSpanElement;

const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

const KIND_LABELS: Record<string, string> = {
  mess: "Mess",
  place: "Places",
  person: "Faculty",
  layer: "Layers",
  action: "Commands",
};

const KIND_ORDER = ["mess", "place", "person", "layer", "action"];

export interface PaletteController {
  index: SearchIndex;
  campus: CampusData;
  open: (hit: SearchHit) => void;
  routeTo: (hit: SearchHit) => void;
}

let ctrl: PaletteController;
let hits: SearchHit[] = [];
let cursor = 0;

export function initCommandPalette(controller: PaletteController): void {
  ctrl = controller;
  const pal = paletteEl();
  const inp = inputEl();
  const res = resultsEl();

  const vv = window.visualViewport;
  if (vv) {
    const syncVv = () => pal.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    vv.addEventListener("resize", syncVv);
    syncVv();
  }

  inp.addEventListener("input", () => renderQuery(inp.value));
  inp.addEventListener("keydown", onInputKey);
  pal.addEventListener("mousedown", (e) => {
    const t = e.target as HTMLElement;
    if (t === pal) {
      closePalette();
      return;
    }
    if (t !== inp && !t.closest("button, a, input")) e.preventDefault();
  });

  document.getElementById("palette-close")?.addEventListener("click", closePalette);
  res.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".row");
    if (row) {
      cursor = Number(row.dataset.i);
      activateSelected(false);
      return;
    }
    const chip = (e.target as HTMLElement).closest<HTMLElement>("[data-try]");
    if (chip?.dataset.try) {
      inp.value = chip.dataset.try;
      inp.focus();
      renderQuery(inp.value);
    }
  });
  res.addEventListener("mousemove", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".row");
    if (!row || Number(row.dataset.i) === cursor) return;
    cursor = Number(row.dataset.i);
    syncSelection();
  });

  document.addEventListener("keydown", (e) => {
    const inInput = /^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName ?? "");
    if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !inInput)) {
      e.preventDefault();
      openPalette();
    }
  });

  document.getElementById("open-search")?.addEventListener("click", () => openPalette());
}

export function openPalette(prefill = ""): void {
  const pal = paletteEl();
  const inp = inputEl();
  pal.hidden = false;
  pushHistoryLayer("palette", closePalette, location.pathname + location.search + location.hash);
  if (prefill) inp.value = prefill;
  inp.focus();
  inp.select();
  renderQuery(inp.value);
}

export function closePalette(): void {
  paletteEl().hidden = true;
  inputEl().blur();
  popHistoryLayer("palette");
}

function onInputKey(e: KeyboardEvent): void {
  switch (e.key) {
    case "Escape":
      e.preventDefault();
      closePalette();
      break;
    case "ArrowDown":
      e.preventDefault();
      moveCursor(1);
      break;
    case "ArrowUp":
      e.preventDefault();
      moveCursor(-1);
      break;
    case "Home":
      if (hits.length) {
        e.preventDefault();
        cursor = 0;
        syncSelection();
      }
      break;
    case "End":
      if (hits.length) {
        e.preventDefault();
        cursor = hits.length - 1;
        syncSelection();
      }
      break;
    case "Enter":
      e.preventDefault();
      activateSelected(false);
      break;
    case "Tab":
      e.preventDefault();
      activateSelected(true);
      break;
    case "n":
      if (e.ctrlKey) {
        e.preventDefault();
        moveCursor(1);
      }
      break;
    case "p":
      if (e.ctrlKey) {
        e.preventDefault();
        moveCursor(-1);
      }
      break;
  }
}

function moveCursor(delta: number): void {
  if (!hits.length) return;
  cursor = (cursor + delta + hits.length) % hits.length;
  syncSelection();
}

function activateSelected(routeMode: boolean): void {
  const hit = hits[cursor];
  if (!hit) return;
  if (routeMode && hit.lat != null) {
    ctrl.routeTo(hit);
    closePalette();
    return;
  }
  ctrl.open(hit);
  if (hit.kind !== "layer") closePalette();
}

function renderQuery(raw: string): void {
  const t0 = performance.now();
  const q = raw.trim();
  hits = q ? ctrl.index.search(q) : [];
  const elapsed = performance.now() - t0;

  cursor = 0;
  timingEl().textContent = q ? `${elapsed < 1 ? elapsed.toFixed(2) : elapsed.toFixed(1)}ms` : "";
  countEl().textContent = q ? `${hits.length}` : `${ctrl.index.docs.length} indexed`;

  if (!q) {
    renderInitial();
    return;
  }
  if (!hits.length) {
    resultsEl().innerHTML = renderEmptyDiagnostic(q);
    return;
  }

  const maxByKind = new Map<string, number>();
  for (const h of hits) {
    const prev = maxByKind.get(h.kind) ?? -Infinity;
    if (h.score > prev) maxByKind.set(h.kind, h.score);
  }

  const sorted = [...hits].sort((a, b) => {
    if (a.kind !== b.kind) {
      const diff = (maxByKind.get(b.kind) ?? 0) - (maxByKind.get(a.kind) ?? 0);
      return diff || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
    }
    return b.score - a.score;
  });

  hits = sorted;
  const seenKinds = new Set<string>();
  const html: string[] = [];
  sorted.forEach((h, idx) => {
    if (!seenKinds.has(h.kind)) {
      seenKinds.add(h.kind);
      html.push(`<div class="grp">${KIND_LABELS[h.kind] ?? ""}</div>`);
    }
    html.push(renderRow(h, idx));
  });
  resultsEl().innerHTML = html.join("");
  syncSelection();
}

function renderRow(hit: SearchHit, idx: number): string {
  const color = hit.cat
    ? (ctrl.campus.categories[hit.cat]?.color ?? "#6b7482")
    : hit.kind === "person"
      ? "#8ab4f8"
      : "#6b7482";
  let meta = "";
  const status = evaluateHours(hit.hours);
  if (status?.open) {
    meta = `<span class="open">open${status.until ? ` · ${status.until}` : ""}</span>`;
  } else if (status && !status.open) {
    meta = '<span class="shut">closed</span>';
  } else if (hit.kind === "action") {
    meta = "↵";
  } else if (hit.kind === "layer") {
    meta = "layer";
  }

  return `<div class="row" role="option" data-i="${idx}" aria-selected="false">
    <span class="row-dot" style="background:${color}"></span>
    <span class="row-main">
      <span class="row-title">${highlightMarks(hit.title, hit.marks)}</span>
      ${hit.sub ? `<span class="row-sub">${esc(hit.sub)}</span>` : ""}
    </span>
    ${meta ? `<span class="row-meta">${meta}</span>` : ""}
  </div>`;
}

function highlightMarks(title: string, marks: number[]): string {
  if (!marks.length) return esc(title);
  const set = new Set(marks);
  let out = "";
  let inMark = false;
  for (let i = 0; i < title.length; i++) {
    const marked = set.has(i);
    if (marked && !inMark) {
      out += "<mark>";
      inMark = true;
    } else if (!marked && inMark) {
      out += "</mark>";
      inMark = false;
    }
    out += esc(title[i]);
  }
  return out + (inMark ? "</mark>" : "");
}

function syncSelection(): void {
  const rows = resultsEl().querySelectorAll<HTMLElement>(".row");
  rows.forEach((r) => r.setAttribute("aria-selected", String(Number(r.dataset.i) === cursor)));
  rows[cursor]?.scrollIntoView({ block: "nearest" });
}

function renderInitial(): void {
  const lookup = (id: string): SearchHit | undefined => {
    const doc = ctrl.index.docs.find((d) => d.kind === "place" && d.id === id);
    return doc ? { ...doc, score: 0, marks: [] } : undefined;
  };
  const starredIds = getStarredIds();
  const starred = starredIds.map(lookup).filter((x): x is SearchHit => !!x);
  const recent = getRecentIds()
    .filter((id) => !starredIds.includes(id))
    .map(lookup)
    .filter((x): x is SearchHit => !!x);

  hits = [...starred, ...recent];
  const group = (label: string, offset: number, list: SearchHit[]) =>
    list.length ? `<div class="grp">${label}</div>${list.map((h, i) => renderRow(h, offset + i)).join("")}` : "";

  resultsEl().innerHTML =
    group("Starred", 0, starred) + group("Recent", starred.length, recent) + renderExamples();
  if (hits.length) syncSelection();
}

function renderExamples(): string {
  return `<div class="empty">
    <b>Places, profs and mess menus</b>
    ${ctrl.index
      .examples()
      .map((ex) => `<code data-try="${esc(ex)}">${esc(ex)}</code>`)
      .join("")}
  </div>`;
}

function renderEmptyDiagnostic(q: string): string {
  const reason = /^[a-z]{2,4}\d{3,4}$/i.test(q)
    ? "Course data is not loaded — VTOP is login-walled and has no public API. See TODO.md."
    : /\bclub\b|\bsociety\b/i.test(q)
      ? "Club data is not loaded — no public roster found. See TODO.md."
      : /\blh\s*[abc]\b/i.test(q)
        ? "Ladies hostel letter-names (LH A/B/C) are not in OpenStreetMap yet. OSM has personal names instead. See TODO.md."
        : /^s\d+$/i.test(q)
          ? "Numbered shuttle stops are not in OpenStreetMap yet. See TODO.md."
          : /\bbus\b|shuttle time|airport|station|train/i.test(q)
            ? "Shuttle timings are not loaded — no machine-readable source found. See TODO.md."
            : /\blost\b|\bfound\b/i.test(q)
              ? "Lost & found needs a live board, not a static file. See TODO.md."
              : /notice|deadline|exam/i.test(q)
                ? "Notices are not loaded — no public feed found. See TODO.md."
                : null;

  return `<div class="empty">
    <b>No match for “${esc(q)}”</b>
    ${reason ? `<div style="color:#9aa4b2;font-size:12px;line-height:1.55;max-width:38ch;margin:0 auto 12px">${esc(reason)}</div>` : ""}
    ${ctrl.index
      .examples()
      .map((ex) => `<code data-try="${esc(ex)}">${esc(ex)}</code>`)
      .join("")}
  </div>`;
}
