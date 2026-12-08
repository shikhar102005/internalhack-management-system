const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

interface HoursRule {
  days: Set<number>;
  from: number;
  to: number;
}

const hoursCache = new Map<string, HoursRule[] | null>();

function parseHm(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = +m[1];
  const min = +m[2];
  return h > 24 || min > 59 ? null : h * 60 + min;
}

function parseDays(s: string): Set<number> | null {
  const out = new Set<number>();
  for (const part of s.split(",")) {
    const range = /^([A-Za-z]{2})\s*-\s*([A-Za-z]{2})$/.exec(part.trim());
    if (range) {
      const d1 = DAYS.findIndex((d) => d.toLowerCase() === range[1].toLowerCase());
      const d2 = DAYS.findIndex((d) => d.toLowerCase() === range[2].toLowerCase());
      if (d1 < 0 || d2 < 0) return null;
      for (let d = d1; out.add(d), d !== d2; d = (d + 1) % 7);
      continue;
    }
    const single = DAYS.findIndex((d) => d.toLowerCase() === part.trim().toLowerCase());
    if (single < 0) return null;
    out.add(single);
  }
  return out.size ? out : null;
}

export function parseOpeningHours(raw: string): HoursRule[] | null {
  const cached = hoursCache.get(raw);
  if (cached !== undefined) return cached;

  let rules: HoursRule[] | null = [];
  const text = raw.trim();
  if (/^24\s*\/\s*7$/.test(text)) {
    rules = [{ days: new Set([0, 1, 2, 3, 4, 5, 6]), from: 0, to: 1440 }];
  } else {
    for (const seg of text.split(";")) {
      const part = seg.trim();
      if (!part || /\b(off|closed)\b/i.test(part)) continue;
      const m =
        /^(?:([A-Za-z]{2}(?:\s*[-,]\s*[A-Za-z]{2})*)\s+)?((?:\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})(?:\s*,\s*\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})*)$/.exec(
          part,
        );
      if (!m) {
        rules = null;
        break;
      }
      const days = m[1] ? parseDays(m[1]) : new Set([0, 1, 2, 3, 4, 5, 6]);
      if (!days) {
        rules = null;
        break;
      }
      for (const span of m[2].split(",")) {
        const [a, b] = span.split("-");
        const from = parseHm(a ?? "");
        const to = parseHm(b ?? "");
        if (from === null || to === null) {
          rules = null;
          break;
        }
        rules.push({ days, from, to });
      }
      if (rules === null) break;
    }
    if (rules && !rules.length) rules = null;
  }

  hoursCache.set(raw, rules);
  return rules;
}

const formatMins = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export interface OpenStatus {
  open: boolean;
  until?: string;
  next?: string;
}

export function evaluateHours(raw?: string, now = new Date()): OpenStatus | null {
  if (!raw) return null;
  const rules = parseOpeningHours(raw);
  if (!rules) return null;

  const dow = now.getDay();
  const min = now.getHours() * 60 + now.getMinutes();

  for (const r of rules) {
    const overnight = r.to <= r.from;
    if (r.days.has(dow) && (overnight ? min >= r.from : min >= r.from && min < r.to)) {
      return { open: true, until: formatMins(r.to) };
    }
    if (overnight && r.days.has((dow + 6) % 7) && min < r.to) {
      return { open: true, until: formatMins(r.to) };
    }
  }

  for (let offset = 0; offset < 8; offset++) {
    const d = (dow + offset) % 7;
    let earliest = Infinity;
    for (const r of rules) {
      if (r.days.has(d) && !(offset === 0 && r.from <= min)) {
        earliest = Math.min(earliest, r.from);
      }
    }
    if (earliest < Infinity) {
      return {
        open: false,
        next: offset === 0 ? formatMins(earliest) : `${DAYS[d]} ${formatMins(earliest)}`,
      };
    }
  }

  return { open: false };
}

export function todayIstDate(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function formatDisplayDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const wd = WEEKDAY_NAMES[d.getDay()] ?? "";
  const mo = d.toLocaleString("en-IN", { month: "short", timeZone: "Asia/Kolkata" });
  return `${wd} ${d.getDate()} ${mo}`;
}
