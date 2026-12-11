import maplibregl, { type Map as MapLibreMap } from "maplibre-gl";
import { evaluateHours, formatDisplayDate, todayIstDate } from "./hours";
import { formatDistance, formatEta, haversineMetres } from "./routing";
import { isStarredId, popHistoryLayer, pushHistoryLayer, toggleStarredId } from "./search";
import { attachSheetDrag, haptic } from "./sheet";
import type { CampusData, FacultyPerson, IndoorTarget, MessItem, Poi, SearchHit } from "./types";

const NEARBY_CATS = new Set(["cycle", "atm", "print", "laundry", "health", "canteen", "shop", "water", "toilet"]);

function findNearbyPois(campus: CampusData, origin: Poi, limit = 4, maxDistM = 600) {
  const best = new Map<string, { poi: Poi; metres: number }>();
  for (const p of campus.pois) {
    if (p.id === origin.id || !NEARBY_CATS.has(p.cat)) continue;
    const d = haversineMetres(origin.lat, origin.lon, p.lat, p.lon);
    if (d > maxDistM) continue;
    const cur = best.get(p.cat);
    if (!cur || d < cur.metres) best.set(p.cat, { poi: p, metres: d });
  }
  return [...best.values()].sort((a, b) => a.metres - b.metres).slice(0, limit);
}

const panelEl = () => document.getElementById("panel") as HTMLElement;

const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

const MEALS_ORDER = ["Breakfast", "Lunch", "Snacks", "Dinner"];
const DAY_SHORT: Record<string, string> = {
  Mo: "Mon",
  Tu: "Tue",
  We: "Wed",
  Th: "Thu",
  Fr: "Fri",
  Sa: "Sat",
  Su: "Sun",
};

export interface PanelCallbacks {
  campus: CampusData;
  routeTo: (lat: number, lon: number, label: string) => void;
  routeState: () => { active: boolean; eta?: number; metres?: number; locating: boolean };
  close: () => void;
  openHall: (name: string) => void;
  openPoi: (id: string) => void;
  indoorFor: (poiId: string) => { id: string; short: string; floors: number } | undefined;
  openIndoor: (id: string, room?: string) => void;
  routeToRoom: () => void;
}

let cb: PanelCallbacks;

export function initPanel(callbacks: PanelCallbacks): void {
  cb = callbacks;
  const el = panelEl();
  el.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest(".p-close")) {
      closePanel();
      cb.close();
      return;
    }
    const star = t.closest<HTMLElement>("[data-star]");
    if (star?.dataset.star) {
      updateStarButton(star, toggleStarredId(star.dataset.star));
      return;
    }
    const share = t.closest<HTMLElement>("[data-share]");
    if (share) {
      sharePoi(share);
      return;
    }
    const near = t.closest<HTMLElement>("[data-poi]");
    if (near?.dataset.poi) {
      cb.openPoi(near.dataset.poi);
      return;
    }
    const hall = t.closest<HTMLElement>("[data-hall]");
    if (hall?.dataset.hall) {
      cb.openHall(hall.dataset.hall);
      return;
    }
    const indoor = t.closest<HTMLElement>("[data-indoor]");
    if (indoor?.dataset.indoor) {
      cb.openIndoor(indoor.dataset.indoor, indoor.dataset.room || undefined);
      return;
    }
    const route = t.closest<HTMLElement>("[data-route]");
    if (route?.dataset.roomRoute) {
      cb.routeToRoom();
      return;
    }
    if (route) {
      cb.routeTo(Number(route.dataset.lat), Number(route.dataset.lon), route.dataset.label ?? "");
    }
  });

  attachSheetDrag(el, {
    handle: ".p-grip, .p-head",
    expandable: true,
    dismiss: () => {
      closePanel();
      cb.close();
    },
  });
}

export function closePanel(): void {
  const el = panelEl();
  el.hidden = true;
  el.classList.remove("expanded");
  popHistoryLayer("panel");
}

const shareUrlFor = (id: string) => `${location.pathname}?id=${encodeURIComponent(id)}${location.hash}`;

async function sharePoi(btn: HTMLElement): Promise<void> {
  const url = new URL(shareUrlFor(btn.dataset.share!), location.origin).href;
  const title = btn.dataset.title ?? "VIT Vellore";
  haptic();
  if (navigator.share) {
    try {
      await navigator.share({ title, text: `${title} · VIT Vellore map`, url });
    } catch {
      // Closing the native share sheet needs no fallback.
    }
    return;
  }
  const span = btn.querySelector("span");
  if (!span) return;
  try {
    await navigator.clipboard.writeText(url);
    span.textContent = "Link copied";
  } catch {
    span.textContent = "Copy failed";
  }
  setTimeout(() => {
    span.textContent = "Share";
  }, 1800);
}

function updateStarButton(btn: HTMLElement, starred: boolean): void {
  btn.setAttribute("aria-pressed", String(starred));
  btn.setAttribute("aria-label", starred ? "Remove from starred" : "Star this place");
  btn.title = starred ? "Starred — shows first in search" : "Star this place";
}

const STAR_SVG = `<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true">
  <path d="M10 2.4l2.3 4.9 5.3.6-3.9 3.7 1 5.3L10 14.3l-4.7 2.6 1-5.3-3.9-3.7 5.3-.6z"
    stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

const SHARE_SVG = `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none"
  stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M10 12.5V3M6.5 6.2 10 2.8l3.5 3.4M5 9.5H4v7.7h12V9.5h-1"/></svg>`;

const PIN_SVG = `<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none"
  stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
  <path d="M10 17.5s5.5-5 5.5-9.2a5.5 5.5 0 0 0-11 0c0 4.2 5.5 9.2 5.5 9.2z"/><circle cx="10" cy="8.3" r="2"/></svg>`;

function renderPanel(title: string, kind: string, bodyHtml: string, starId?: string, photoUrl?: string): void {
  const el = panelEl();
  el.hidden = false;
  el.innerHTML = `
    <div class="p-grip" aria-hidden="true"></div>
    <header class="p-head">
      ${photoUrl ? `<img class="p-photo" src="${esc(photoUrl)}" alt="" width="56" height="56" decoding="async" onerror="this.remove()">` : ""}
      <div class="p-head-copy">
        <div class="p-kind">${esc(kind)}</div>
        <h2>${esc(title)}</h2>
      </div>
      ${starId ? `<button class="p-star" type="button" data-star="${esc(starId)}">${STAR_SVG}</button>` : ""}
      <button class="p-close" type="button" aria-label="Close">&times;</button>
    </header>
    <div class="p-body">${bodyHtml}</div>`;
  const body = el.querySelector<HTMLElement>(".p-body");
  if (body) body.scrollTop = 0;
  pushHistoryLayer(
    "panel",
    () => {
      closePanel();
      cb.close();
    },
    starId ? shareUrlFor(starId) : undefined,
  );
  const starBtn = el.querySelector<HTMLElement>("[data-star]");
  if (starBtn && starId) updateStarButton(starBtn, isStarredId(starId));
}

function renderNearby(poi: Poi): string {
  const list = findNearbyPois(cb.campus, poi);
  if (!list.length) return "";
  return `<div class="p-sec">Nearby</div><div class="near-list">${list
    .map(({ poi: p, metres }) => {
      const cat = cb.campus.categories[p.cat];
      return `<button type="button" class="near" data-poi="${esc(p.id)}">
      <span class="near-dot" style="background:${esc(cat?.color ?? "#64748b")}"></span>
      <span class="near-main"><b>${esc(p.name)}</b><span>${esc(cat?.label ?? p.cat)}</span></span>
      <span class="near-m">${esc(formatDistance(metres))}</span>
    </button>`;
    })
    .join("")}</div>`;
}

function renderKv(rows: Array<[string, string | undefined]>): string {
  const valid = rows.filter(([, v]) => v);
  if (!valid.length) return "";
  return `<dl class="kv">${valid.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

function renderHoursInline(hours?: string): string | undefined {
  if (!hours) return undefined;
  const st = evaluateHours(hours);
  const badge =
    st === null
      ? ""
      : st.open
        ? ` <span style="color:#15803d">· open${st.until ? ` till ${st.until}` : ""}</span>`
        : ` <span style="color:#dc2626">· closed${st.next ? ` · opens ${st.next}` : ""}</span>`;
  return `${esc(hours)}${badge}`;
}

function renderPrpFloors(floors: NonNullable<Poi["floors"]>, focus?: { floor: string; room: string }): string {
  const match = focus && floors.find((f) => f.level === focus.floor);
  const rows = floors
    .map((f) => {
      const here = f === match;
      return `<div class="floor${here ? " here" : ""}"${here ? ' aria-current="true"' : ""}><b>${esc(f.label)}</b><span>${f.rooms ? esc(f.rooms) : "—"}</span></div>`;
    })
    .join("");
  return `${match ? `<p class="room-callout">Room <b>${esc(focus.room)}</b> is on the <b>${esc(match.label.toLowerCase())}</b></p>` : ""}
    <div class="p-sec">Classrooms by floor</div>
    ${rows}
    <p class="p-note" style="margin-top:10px">Room ranges are from the public PRP annotated map — not indoor GPS.</p>`;
}

function renderRouteCta(lat: number, lon: number, label: string, roomTarget?: IndoorTarget): string {
  const rs = cb.routeState();
  const txt = rs.locating
    ? "Finding your location…"
    : rs.active && rs.eta != null
      ? `${formatEta(rs.eta)} · ${formatDistance(rs.metres ?? 0)}`
      : roomTarget
        ? `Route to ${esc(roomTarget.short)} ${esc(roomTarget.room)}`
        : "Route from my location";

  const indoorBtn = roomTarget
    ? `<button type="button" class="p-cta indoor" data-indoor="${esc(roomTarget.building)}" data-room="${esc(roomTarget.room)}">Start the indoor map to ${esc(roomTarget.room)}</button>`
    : "";

  return `<div class="p-actions">
    <button type="button" data-route data-lat="${lat}" data-lon="${lon}" data-label="${esc(label)}"${roomTarget ? ' data-room-route="1"' : ""}
      class="p-cta${rs.active ? " on" : ""}${rs.locating ? " locating" : ""}">${txt}</button>
  </div>${indoorBtn ? `<div class="p-actions">${indoorBtn}</div>` : ""}`;
}

function renderShareRow(poi: Poi): string {
  const gm = `https://www.google.com/maps/dir/?api=1&destination=${poi.lat.toFixed(6)},${poi.lon.toFixed(6)}&travelmode=walking`;
  return `<div class="p-actions p-more">
    <button type="button" class="p-ghost" data-share="${esc(poi.id)}" data-title="${esc(poi.name)}">${SHARE_SVG}<span>Share</span></button>
    <a class="p-ghost" href="${esc(gm)}" target="_blank" rel="noopener">${PIN_SVG}<span>Google Maps</span></a>
  </div>`;
}

function renderIndoorCta(poi: Poi, focus?: { floor: string; room: string }): string {
  const info = cb.indoorFor(poi.id);
  if (!info) return "";
  const label = focus ? `Walk to ${focus.room} inside` : `Indoor map · ${info.floors} floors`;
  return `<div class="p-actions"><button type="button" class="p-cta indoor" data-indoor="${esc(info.id)}"
    data-room="${esc(focus?.room ?? "")}">${esc(label)}</button></div>`;
}

function renderMessMenus(items: MessItem[]): string {
  const today = todayIstDate();
  const hr = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()),
  );
  const currentMeal = hr < 10 ? "Breakfast" : hr < 15 ? "Lunch" : hr < 17 ? "Snacks" : hr < 22 ? "Dinner" : null;

  const card = (m: MessItem, isToday: boolean) => `
    <div class="meal${isToday && m.meal === currentMeal ? " now" : ""}">
      <b>${esc(m.meal)}</b>
      <span>${esc(m.menu)}</span>
      ${m.extras ? `<em>extras: ${esc(m.extras)}</em>` : ""}
    </div>`;

  const dates = [...new Set(items.map((m) => m.date).filter((d): d is string => !!d))].sort();
  const pickDate = dates.includes(today) ? today : (dates.filter((d) => d <= today).pop() ?? dates[0] ?? "");
  const mealsFor = (date: string) =>
    MEALS_ORDER.map((meal) => items.find((m) => m.date === date && m.meal === meal)).filter(
      (m): m is MessItem => !!m,
    );

  const primary = pickDate ? mealsFor(pickDate) : [];
  const others = dates
    .filter((d) => d !== pickDate)
    .map((d) => ({ date: d, meals: mealsFor(d) }))
    .filter((g) => g.meals.length);
  const heading = pickDate === today ? `Today · ${formatDisplayDate(pickDate)}` : `Latest menu · ${pickDate ? formatDisplayDate(pickDate) : ""}`;

  return [
    primary.length
      ? `<div class="p-sec">${esc(heading)}</div>${primary.map((m) => card(m, pickDate === today)).join("")}`
      : `<p class="p-note">No menu listed for today (${esc(today)}). MessIT may not have published this date yet.</p>`,
    others.length
      ? `<details class="week"><summary>Other dates in this snapshot</summary>${others
          .map((g) => `<div class="p-sec" style="margin:12px 0 2px">${esc(formatDisplayDate(g.date))}</div>${g.meals.map((m) => card(m, false)).join("")}`)
          .join("")}</details>`
      : "",
    '<p class="src">Menus from <a href="https://messit.vinnovateit.com" target="_blank" rel="noopener">MessIT</a> (VinnovateIT) · dated, not weekday-repeating</p>',
  ].join("");
}

export function showPoiPanel(
  poi: Poi,
  messItems?: MessItem[],
  focus?: { floor: string; room: string },
  roomTarget?: IndoorTarget,
): void {
  const cat = cb.campus.categories[poi.cat];
  const access =
    poi.wheelchair === "yes"
      ? "step-free"
      : poi.wheelchair === "limited"
        ? "limited"
        : poi.wheelchair === "no"
          ? "not step-free"
          : undefined;

  const body = [
    renderRouteCta(poi.lat, poi.lon, poi.name, roomTarget),
    roomTarget ? "" : renderIndoorCta(poi, focus),
    renderShareRow(poi),
    renderKv([
      ["Hours", renderHoursInline(poi.hours)],
      ["Access", access ? esc(access) : undefined],
      ["Type", poi.kind && poi.kind !== "prp-block" ? esc(poi.kind.replace(/_/g, " ")) : undefined],
      ["Floor", poi.level ? esc(poi.level) : undefined],
      ["Cuisine", poi.cuisine ? esc(poi.cuisine.replace(/;/g, ", ")) : undefined],
      ["Capacity", poi.capacity ? esc(poi.capacity) : undefined],
      ["Covered", poi.covered ? esc(poi.covered) : undefined],
      ["Operator", poi.operator ? esc(poi.operator) : undefined],
      ["Price", poi.price ? esc(poi.price) : undefined],
      ["Potable", poi.potable === "no" ? "no — not drinking water" : undefined],
      ["Lamp", poi.lampType ? esc(poi.lampType.toUpperCase()) : undefined],
      ["Mounted", poi.support ? esc(poi.support) : undefined],
      ["Phone", poi.phone ? `<a href="tel:${esc(poi.phone)}">${esc(poi.phone)}</a>` : undefined],
      [
        "Website",
        poi.url ? `<a href="${esc(poi.url)}" target="_blank" rel="noopener">${esc(poi.url.replace(/^https?:\/\//, "").slice(0, 34))}</a>` : undefined,
      ],
      ["Near", poi.near ? esc(poi.near) : undefined],
    ]),
    poi.floors?.length ? renderPrpFloors(poi.floors, focus) : "",
    poi.desc && !poi.floors?.length ? `<p class="p-note">${esc(poi.desc)}</p>` : "",
    messItems?.length ? renderMessMenus(messItems) : "",
    renderNearby(poi),
    `<p class="src">${
      poi.cat === "prp"
        ? 'Classroom ranges from the <a href="https://www.google.com/maps/d/viewer?mid=1MqfJ8nGclE3KUacxTGu7yDAiTsGWP98" target="_blank" rel="noopener">PRP annotated map</a>'
        : poi.src === "osm"
          ? `OpenStreetMap · <a href="https://www.openstreetmap.org/${esc(poi.osm)}" target="_blank" rel="noopener">${esc(poi.osm)}</a>`
          : poi.osm
            ? `OSM ${esc(poi.osm)} · named from the VIT OSW campus map`
            : "Hand-surveyed — verify before relying on it"
    }</p>`,
  ].join("");

  renderPanel(poi.name, cat?.label ?? poi.cat, body, poi.id);
  panelEl().querySelector(".floor.here")?.scrollIntoView({ block: "center" });
}

const toMins = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

function renderGoVerdict(person: FacultyPerson): string {
  if (!person.vtop) return "";
  const st = evaluateHours(person.hours);
  if (!st) {
    return '<div class="verdict maybe"><b>No open hours on VTOP</b><span>Email or call before you walk over.</span></div>';
  }
  if (st.open) {
    const now = new Date();
    const left = st.until ? toMins(st.until) - (now.getHours() * 60 + now.getMinutes()) : Infinity;
    return left <= 20
      ? `<div class="verdict maybe"><b>Go now, quickly</b><span>Open hours end at ${esc(st.until)}, ${left} min left.</span></div>`
      : `<div class="verdict go"><b>Go now</b><span>In open hours until ${esc(st.until)}.</span></div>`;
  }
  const nextParts = st.next?.split(" ") ?? [];
  const nextFmt = nextParts[1] ? `${DAY_SHORT[nextParts[0]] ?? nextParts[0]} ${nextParts[1]}` : st.next ? `today at ${st.next}` : null;
  return `<div class="verdict no"><b>Don't go now</b><span>${nextFmt ? `Next open hours: ${esc(nextFmt)}.` : "No open hours this week."}</span></div>`;
}

function renderHoursTable(hours?: string): string {
  if (!hours) return "";
  const todayKey = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][new Date().getDay()];
  return `<div class="p-sec">Open hours</div><dl class="kv hours">${hours
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((seg) => {
      const [day = "", times = ""] = seg.split(/\s+(.+)/);
      return `<dt${day === todayKey ? ' class="today"' : ""}>${esc(DAY_SHORT[day] ?? day)}</dt><dd>${esc(times.replace(/,/g, ", ").replace(/-/g, "–"))}</dd>`;
    })
    .join("")}</dl>`;
}

export function showPersonPanel(person: FacultyPerson, poi?: Poi, roomTarget?: IndoorTarget): void {
  const profileLink = /^https?:/.test(person.url)
    ? `<a href="${esc(person.url)}" target="_blank" rel="noopener">Profile on vit.ac.in →</a>`
    : "";
  const body = [
    renderGoVerdict(person),
    poi ? renderRouteCta(poi.lat, poi.lon, poi.name, roomTarget) : "",
    renderKv([
      ["Dept", esc(person.dept)],
      ["Cabin", person.cabin ? esc(person.cabin) : undefined],
      [
        "Where",
        roomTarget
          ? `${esc(roomTarget.short)} ${esc(roomTarget.room)}${roomTarget.block ? ` · ${esc(roomTarget.block.label)}` : ""} · ${roomTarget.floor === "G" ? "ground floor" : `floor ${esc(roomTarget.floor)}`}`
          : undefined,
      ],
      ["Office", person.office && !person.cabin ? esc(person.office) : undefined],
      ["Intercom", person.intercom ? esc(person.intercom) : undefined],
      [
        "On map",
        poi
          ? `${esc(poi.name)}${person.atVia === "dept" ? ' <span style="color:#475569">(department building)</span>' : ""}`
          : undefined,
      ],
      ["Email", person.email ? `<a href="mailto:${esc(person.email)}">${esc(person.email)}</a>` : undefined],
      ["Phone", person.phone ? `<a href="tel:${esc(person.phone)}">${esc(person.phone)}</a>` : undefined],
      [
        "Web",
        person.web ? `<a href="${esc(person.web)}" target="_blank" rel="noopener">${esc(person.web.replace(/^https?:\/\//, "").slice(0, 32))}</a>` : undefined,
      ],
      ["Degree", person.qualification ? esc(person.qualification) : undefined],
    ]),
    renderHoursTable(person.hours),
    person.research ? `<div class="p-sec">Research</div><p class="p-note">${esc(person.research)}</p>` : "",
    `<p class="src">${[profileLink, person.vtop ? "Hours &amp; cabin from VTOP" : ""].filter(Boolean).join(" · ")}</p>`,
  ].join("");

  renderPanel(person.name, person.title || "Faculty", body, undefined, person.photo);
}

export function showMessPanel(hit: SearchHit): void {
  const hasCoords = hit.lat != null && hit.lon != null;
  renderPanel(
    hit.title,
    "Mess menu",
    [hasCoords ? renderRouteCta(hit.lat!, hit.lon!, hit.title) : "", renderMessMenus(hit.menus ?? [])].join(""),
  );
}

export function showAllMessesPanel(campus: CampusData): void {
  const today = todayIstDate();
  const hr = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", hour12: false }).format(new Date()),
  );
  const meal = hr < 10 ? "Breakfast" : hr < 15 ? "Lunch" : hr < 17 ? "Snacks" : "Dinner";
  const halls = campus.mess?.halls ?? [];
  const items = campus.mess?.items ?? [];

  const cards = halls
    .map((h) => {
      const poi = campus.pois.find((p) => p.name === h.at || p.name === h.name);
      const item =
        items.find((m) => m.hall === h.name && m.date === today && m.meal === meal) ??
        items.find((m) => m.hall === h.name && m.date === today);
      const tags = [...(h.tags ?? []), h.type].filter(Boolean).join(" · ");
      const preview = item ? `${item.meal} · ${item.menu}` : "Menu not listed for today";
      return `<button type="button" class="mess-card" data-hall="${esc(h.name)}">
      <b>${esc(h.name)}</b>
      <span class="mess-tags">${esc(tags)}${poi ? "" : " · not on map"}</span>
      <span class="mess-now">${esc(preview)}</span>
    </button>`;
    })
    .join("");

  renderPanel(
    "Campus messes",
    "MH & LH · Special · Veg · Non-veg",
    [
      `<p class="p-note">Men's and ladies' hostels each have three messes. Today's ${esc(meal.toLowerCase())} is previewed below — tap a hall for the full menu and a GPS route.</p>`,
      `<div class="mess-grid">${cards || '<p class="p-note">No MessIT halls in this snapshot.</p>'}</div>`,
      `<p class="src">Menus from <a href="https://messit.vinnovateit.com" target="_blank" rel="noopener">MessIT</a> (VinnovateIT) · ${esc(formatDisplayDate(today))}</p>`,
    ].join(""),
  );
}

export function showAboutPanel(campus: CampusData): void {
  const fac = campus.faculty;
  const mess = campus.mess;
  const totalPlaces = Object.values(campus.meta.counts).reduce((s, n) => s + n, 0);

  const html = `
    <p class="p-note">Everything here comes from a public source. Nothing on this
    map is invented — where there is no source, the feature is simply absent.</p>

    <div class="p-sec">Map & 3D</div>
    <p class="p-note"><b>${totalPlaces}</b> places, <b>${campus.meta.counts.academic ?? 0}</b> academic/admin blocks.
    Geometry, opening hours and wheelchair tags from
    <a href="https://www.openstreetmap.org/relation/15931944" target="_blank" rel="noopener">OpenStreetMap</a>,
    ODbL. Walking and cycling times are computed over the OSM path network. Buildings are raised from
    their OSM floor counts where mapped, and estimated elsewhere — tag <code>building:levels</code> to fix one.</p>

    ${
      fac
        ? `<div class="p-sec">Faculty</div>
    <p class="p-note"><b>${fac.items.length}</b> people from
    <a href="${esc(fac._source)}" target="_blank" rel="noopener">vit.ac.in/faculty</a>,
    fetched ${esc(fac._fetched.slice(0, 10))}.${fac._located ? ` ${fac._located} are placed on the map from their listed office.` : ""}
    ${
      fac._incomplete_departments?.length
        ? `<br><br><b>${fac._incomplete_departments.length} departments came back short</b> on the
         last fetch: ${fac._incomplete_departments.map((d) => `${esc(d.dept)} ${d.got}/${d.expected}`).join(", ")}.`
        : ""
    }</p>`
        : ""
    }

    <div class="p-sec">PRP maze</div>
    <p class="p-note">Block outlines and classroom ranges from the public
    <a href="https://www.google.com/maps/d/viewer?mid=1MqfJ8nGclE3KUacxTGu7yDAiTsGWP98" target="_blank" rel="noopener">PRP annotated map</a>.
    Search a room number (<code>327</code>, <code>g29</code>) or tap a block. The 3D model follows the site sign on Jimmy Carter Road.</p>

    ${
      mess
        ? `<div class="p-sec">Mess menus</div>
    <p class="p-note"><b>${mess.items.length}</b> menus across <b>${mess.halls.length}</b> mess types from
    <a href="https://messit.vinnovateit.com" target="_blank" rel="noopener">MessIT</a>
    (VinnovateIT), fetched ${esc(mess._fetched.slice(0, 10))}. Community-maintained, so treat it as a strong hint.</p>`
        : ""
    }

    <div class="p-sec">Not here yet</div>
    <p class="p-note">Shuttle stops that OSM does not carry yet, course timetables (VTOP is login-walled), club rosters, notices, and shuttle timings.
    Each one is waiting on a real source — see TODO.md in the repo.</p>

    <div class="p-sec">Contribute</div>
    <p class="p-note">Something wrong or missing? Most of it — hostel names, gates, ATMs,
    opening hours — belongs in
    <a href="https://www.openstreetmap.org/relation/15931944" target="_blank" rel="noopener">OpenStreetMap</a>;
    map it once there and this picks it up on the next build. Architecture modeled on
    <a href="https://github.com/ni5arga/iitk" target="_blank" rel="noopener">iitk.nis.pet</a>.</p>

    <p class="src">Built ${esc(campus.meta.built)} · ${esc(campus.meta.attribution)}</p>`;

  renderPanel("VIT Vellore map", "About & sources", html);
}

let activePing: maplibregl.Marker | null = null;

export function showPingMarker(map: MapLibreMap, lat: number, lon: number, color = "#4ca1fe"): void {
  clearPingMarker();
  const el = document.createElement("div");
  el.className = "ping-marker";
  el.style.setProperty("--ping", color);
  el.setAttribute("aria-hidden", "true");
  el.innerHTML =
    '<span class="ping-ring"></span><span class="ping-ring"></span><span class="ping-ring"></span><span class="ping-dot"></span>';
  activePing = new maplibregl.Marker({ element: el, anchor: "center", pitchAlignment: "map" })
    .setLngLat([lon, lat])
    .addTo(map);
}

export function clearPingMarker(): void {
  activePing?.remove();
  activePing = null;
}

export interface GpsFix {
  lat: number;
  lon: number;
  accuracy: number;
  heading: number | null;
  ts: number;
}

export function youGeoJson(fix: { lat: number; lon: number; accuracy: number; heading: number | null } | null): GeoJSON.FeatureCollection {
  if (!fix) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { accuracy: fix.accuracy, heading: fix.heading ?? -1 },
        geometry: { type: "Point", coordinates: [fix.lon, fix.lat] },
      },
    ],
  };
}

export function inCampusBounds(lat: number, lon: number, bounds: [[number, number], [number, number]]): boolean {
  const [[minLon, minLat], [maxLon, maxLat]] = bounds;
  return lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
}

export function padBounds(bounds: [[number, number], [number, number]], padDeg: number): [[number, number], [number, number]] {
  const [[minLon, minLat], [maxLon, maxLat]] = bounds;
  return [
    [minLon - padDeg, minLat - padDeg],
    [maxLon + padDeg, maxLat + padDeg],
  ];
}

export function accuracyRadiusPx(metres: number, lat: number, zoom: number): number {
  const mPerPx = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  return !Number.isFinite(mPerPx) || mPerPx <= 0 ? 16 : Math.max(12, Math.min(140, metres / mPerPx));
}

export function shouldFollowMove(following: boolean, prev: GpsFix | null, next: GpsFix, minMetres = 4): boolean {
  if (!following) return false;
  if (!prev) return true;
  return haversineMetres(prev.lat, prev.lon, next.lat, next.lon) >= minMetres;
}

export function watchGps(
  geo: Geolocation,
  handlers: { onFix: (fix: GpsFix) => void; onError: (err: { code: number; message: string }) => void },
) {
  const watchId = geo.watchPosition(
    (pos) => {
      const h = pos.coords.heading;
      handlers.onFix({
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 0,
        heading: h == null || Number.isNaN(h) ? null : h,
        ts: pos.timestamp,
      });
    },
    (err) => handlers.onError({ code: err.code, message: err.message }),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 12000 },
  );
  let stopped = false;
  return {
    stop() {
      if (!stopped) {
        stopped = true;
        geo.clearWatch(watchId);
      }
    },
  };
}
