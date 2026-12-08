import * as cheerio from 'cheerio';

export interface ParsedVtopEvent {
  externalEventId: string;
  externalSource: 'VTOP' | 'VIT_EVENTS';
  title: string;
  description: string;
  venue: string;
  clubName?: string;
  startsAt: Date;
  endsAt: Date;
  capacity: number;
  registeredCount: number;
  registrationUrl?: string;
  alreadyRegistered?: boolean;
  vtopActionPayload?: {
    actionUrl?: string;
    method?: 'POST' | 'GET';
    params?: Record<string, string>;
    buttonSelector?: string;
  };
}

function parseFlexibleDate(raw: string | undefined, fallbackOffsetHours = 24): Date {
  if (!raw) {
    return new Date(Date.now() + fallbackOffsetHours * 3600 * 1000);
  }
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  const direct = new Date(cleaned);
  if (!Number.isNaN(direct.getTime())) {
    return direct;
  }
  // Handle DD-MMM-YYYY or DD/MM/YYYY
  const dmy = cleaned.match(/(\d{1,2})[-/](\d{1,2}|[A-Za-z]{3})[-/](\d{2,4})/);
  if (dmy) {
    const day = dmy[1]!.padStart(2, '0');
    const monthToken = dmy[2]!;
    const year = dmy[3]!.length === 2 ? `20${dmy[3]}` : dmy[3]!;
    const parsed = new Date(`${day} ${monthToken} ${year}`);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return new Date(Date.now() + fallbackOffsetHours * 3600 * 1000);
}

function slugId(source: string, title: string, dateHint: string): string {
  const norm = `${source}:${title}:${dateHint}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  return norm || `${source.toLowerCase()}-${Date.now()}`;
}

/**
 * Parses HTML from VTOP Event Registration / Student Events or events.vit.ac.in
 * into structured event records with registration action payloads.
 */
export function parseVtopEventsHtml(
  html: string,
  source: 'VTOP' | 'VIT_EVENTS' = 'VTOP',
  baseUrl = source === 'VTOP' ? 'https://vtop.vit.ac.in' : 'https://events.vit.ac.in'
): ParsedVtopEvent[] {
  const $ = cheerio.load(html);
  const events: ParsedVtopEvent[] = [];
  const seen = new Set<string>();

  // Strategy 1: Table rows (VTOP standard event registration / workshop / fest tables)
  $('table tr').each((_, row) => {
    const cells = $(row).find('td');
    if (cells.length < 3) return;

    const texts = cells.map((__, c) => $(c).text().replace(/\s+/g, ' ').trim()).get();
    // Skip header-like or empty rows
    const title = texts.find((t) => t.length >= 4 && !/^\d+$/.test(t) && !/^(sl\.?\s*no|s\.?\s*no)$/i.test(t));
    if (!title) return;

    const form = $(row).find('form').first();
    const actionAttr =
      form.attr('action') ??
      $(row).find('a[href*="register"], button[data-action], button[onclick]').first().attr('data-action') ??
      $(row).find('a[href*="register"]').first().attr('href');

    const onclick = $(row).find('button[onclick], a[onclick]').first().attr('onclick') ?? '';
    const onclickId = onclick.match(/['"]([A-Za-z0-9_-]{3,40})['"]/)?.[1];

    const params: Record<string, string> = {};
    form.find('input[name]').each((__, inp) => {
      const name = $(inp).attr('name');
      const val = $(inp).attr('value') ?? '';
      if (name) params[name] = val;
    });
    if (onclickId && !params.eventId) {
      params.eventId = onclickId;
    }

    const rowDataId =
      $(row).attr('data-event-id') ??
      $(row).find('[data-event-id]').attr('data-event-id') ??
      params.eventId ??
      onclickId;

    const dateText = texts.find((t) => /\d{1,2}[-/ ]([A-Za-z]{3}|\d{1,2})[-/ ]\d{2,4}/.test(t)) ?? '';
    const venueText =
      texts.find((t) => /(auditorium|hall|sjt|tt|prp|anna|kamaraj|mb|smv|cdmm|online|vit)/i.test(t) && t !== title) ??
      'VIT Vellore Campus';
    const clubText = texts.find((t) => /(ieee|acm|csi|club|chapter|cell|council|team)/i.test(t) && t !== title);

    const seatsMatch = texts.join(' ').match(/(\d+)\s*\/\s*(\d+)/);
    const registeredCount = seatsMatch ? Number(seatsMatch[1]) : 0;
    const capacity = seatsMatch ? Math.max(Number(seatsMatch[2]), registeredCount, 1) : 150;

    const startsAt = parseFlexibleDate(dateText, 48);
    const endsAt = new Date(startsAt.getTime() + 3 * 3600 * 1000);
    const externalEventId = rowDataId
      ? `${source.toLowerCase()}-${rowDataId}`
      : slugId(source, title, dateText || venueText);

    if (seen.has(externalEventId)) return;
    seen.add(externalEventId);

    const rowTextLower = texts.join(' ').toLowerCase();
    const alreadyRegistered =
      rowTextLower.includes('registered') && !rowTextLower.includes('not registered');

    const resolvedUrl = actionAttr
      ? actionAttr.startsWith('http')
        ? actionAttr
        : `${baseUrl}${actionAttr.startsWith('/') ? '' : '/'}${actionAttr}`
      : undefined;

    events.push({
      externalEventId,
      externalSource: source,
      title: title.slice(0, 140),
      description: texts.filter((t) => t !== title).join(' · ').slice(0, 600) || `Live event synced from ${source}`,
      venue: venueText.slice(0, 140),
      clubName: clubText?.slice(0, 100),
      startsAt,
      endsAt,
      capacity,
      registeredCount,
      registrationUrl: resolvedUrl,
      alreadyRegistered,
      vtopActionPayload: {
        actionUrl: resolvedUrl,
        method: form.length ? 'POST' : 'GET',
        params: Object.keys(params).length ? params : undefined,
      },
    });
  });

  // Strategy 2: Bootstrap/Card event listings (used by events.vit.ac.in and modern VTOP subviews)
  $('.card, .event-card, [data-event-id]').each((_, card) => {
    const title = $(card)
      .find('h2, h3, h4, h5, .card-title, .event-title')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim();
    if (!title || title.length < 4) return;

    const desc = $(card).find('p, .card-text, .event-desc').first().text().replace(/\s+/g, ' ').trim();
    const venue =
      $(card).find('.venue, .location, [data-venue]').first().text().replace(/\s+/g, ' ').trim() ||
      'VIT Vellore Campus';
    const dateRaw = $(card).find('.date, time, [data-date]').first().text().trim();
    const eventIdAttr = $(card).attr('data-event-id') ?? $(card).find('[data-event-id]').attr('data-event-id');
    const link = $(card).find('a[href*="register"], a[href*="event"], form').first();
    const href = link.attr('href') ?? link.attr('action');
    const resolvedUrl = href
      ? href.startsWith('http')
        ? href
        : `${baseUrl}${href.startsWith('/') ? '' : '/'}${href}`
      : undefined;

    const externalEventId = eventIdAttr
      ? `${source.toLowerCase()}-${eventIdAttr}`
      : slugId(source, title, dateRaw || venue);
    if (seen.has(externalEventId)) return;
    seen.add(externalEventId);

    const startsAt = parseFlexibleDate(dateRaw, 48);
    events.push({
      externalEventId,
      externalSource: source,
      title: title.slice(0, 140),
      description: (desc || `Live event synced from ${source}`).slice(0, 600),
      venue: venue.slice(0, 140),
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3 * 3600 * 1000),
      capacity: 200,
      registeredCount: 0,
      registrationUrl: resolvedUrl,
      alreadyRegistered: $(card).text().toLowerCase().includes('registered'),
      vtopActionPayload: resolvedUrl ? { actionUrl: resolvedUrl, method: 'POST' } : undefined,
    });
  });

  return events;
}
