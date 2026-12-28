const CALENDARS = [
  {
    id: "banda",
    label: "A Lira",
    url: "https://calendar.google.com/calendar/ical/c_e8d65f76f4d636c63004c25c7f5e1606d5b0a58b9e5290b68e7957f100c712c7%40group.calendar.google.com/public/basic.ics",
  },
  {
    id: "escola",
    label: "Escola",
    url: "https://calendar.google.com/calendar/ical/t6r9fjg0dj8bl2ltrvp37kc2is%40group.calendar.google.com/public/basic.ics",
  },
];

const TIME_ZONE = "Europe/Madrid";

function unescapeIcsText(value = "") {
  return value
    .replace(/\\n/gi, " ")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .trim();
}

function unescapeIcsDescription(value = "") {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseAttachProperty(keyPart, valPart) {
  const url = valPart.trim();
  if (!url) return null;

  const params = {};
  for (const segment of keyPart.split(";").slice(1)) {
    const eqIdx = segment.indexOf("=");
    if (eqIdx !== -1) {
      params[segment.slice(0, eqIdx).toUpperCase()] = segment.slice(eqIdx + 1).trim();
    }
  }

  const mimeType = (params.FMTTYPE || "").toLowerCase();
  const filename = unescapeIcsText(params.FILENAME || "Documento adxunto");
  const isImage = mimeType.startsWith("image/");

  let previewUrl = null;
  if (isImage) {
    const driveMatch = url.match(/(?:[?&]id=|\/file\/d\/)([a-zA-Z0-9_-]+)/);
    if (driveMatch) {
      previewUrl = `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w800`;
    } else {
      previewUrl = url;
    }
  }

  return {
    url,
    filename,
    mimeType,
    isImage,
    previewUrl,
  };
}

function getMadridTodayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function zonedWallTimeToDate(year, month, day, hour, minute, second) {
  const approxUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(approxUtc)).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour === "24" ? 0 : parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  const offsetMs = asUtc - approxUtc;
  return new Date(approxUtc - offsetMs);
}

function parseIcsDate(rawValue) {
  if (!rawValue) return null;
  const val = rawValue.trim();

  // All-day date: YYYYMMDD
  if (/^\d{8}$/.test(val)) {
    const year = val.slice(0, 4);
    const month = val.slice(4, 6);
    const day = val.slice(6, 8);
    const isoDate = `${year}-${month}-${day}`;
    const date = zonedWallTimeToDate(
      Number(year),
      Number(month),
      Number(day),
      0,
      0,
      0,
    );
    return { allDay: true, isoDate, date };
  }

  // Date-time: YYYYMMDDTHHMMSS(Z)?
  const match = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!match) return null;

  const [, y, m, d, hh, mm, ss, isUtc] = match;
  const date = isUtc
    ? new Date(Date.UTC(+y, +m - 1, +d, +hh, +mm, +ss))
    : zonedWallTimeToDate(+y, +m, +d, +hh, +mm, +ss);

  return {
    allDay: false,
    isoDate: `${y}-${m}-${d}`,
    date,
  };
}

function formatEventDisplay(parsedStart) {
  const { allDay, date } = parsedStart;

  const day = new Intl.DateTimeFormat("gl-ES", {
    timeZone: TIME_ZONE,
    day: "2-digit",
  }).format(date);

  const monthRaw = new Intl.DateTimeFormat("gl-ES", {
    timeZone: TIME_ZONE,
    month: "short",
  }).format(date);
  const monthShort = monthRaw.replace(".", "").toUpperCase();

  const weekdayRaw = new Intl.DateTimeFormat("gl-ES", {
    timeZone: TIME_ZONE,
    weekday: "long",
  }).format(date);
  const weekday = weekdayRaw.charAt(0).toUpperCase() + weekdayRaw.slice(1);

  const fullDate = new Intl.DateTimeFormat("gl-ES", {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);

  const time = allDay
    ? "Todo o día"
    : new Intl.DateTimeFormat("gl-ES", {
        timeZone: TIME_ZONE,
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);

  return {
    day,
    monthShort,
    metaLabel: allDay ? `${weekday} · ${fullDate}` : `${weekday}, ${fullDate} · ${time} h`,
  };
}

function parseIcsEvents(icsText, calendar) {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1);
  const events = [];

  for (const block of blocks) {
    const body = block.split("END:VEVENT")[0];
    const lines = body.split(/\r?\n/);
    const props = {};
    const attachments = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(":");
      if (colonIdx === -1) continue;
      const keyPart = line.slice(0, colonIdx);
      const valPart = line.slice(colonIdx + 1);
      const baseKey = keyPart.split(";")[0].toUpperCase();
      if (baseKey === "ATTACH") {
        const parsedAttach = parseAttachProperty(keyPart, valPart);
        if (parsedAttach) attachments.push(parsedAttach);
      } else if (!props[baseKey]) {
        props[baseKey] = valPart;
      }
    }

    if (props.STATUS && props.STATUS.trim().toUpperCase() === "CANCELLED") {
      continue;
    }

    const title = unescapeIcsText(props.SUMMARY || "");
    const parsedStart = parseIcsDate(props.DTSTART);
    if (!title || !parsedStart) continue;

    const parsedEnd = parseIcsDate(props.DTEND);
    const location = unescapeIcsText(props.LOCATION || "");
    const description = unescapeIcsDescription(props.DESCRIPTION || "");
    const display = formatEventDisplay(parsedStart);

    events.push({
      id: unescapeIcsText(props.UID || `${calendar.id}-${parsedStart.date.toISOString()}`),
      title,
      location,
      description,
      attachments,
      sourceId: calendar.id,
      sourceLabel: calendar.label,
      allDay: parsedStart.allDay,
      isoDate: parsedStart.isoDate,
      startMs: parsedStart.date.getTime(),
      endMs: parsedEnd ? parsedEnd.date.getTime() : parsedStart.date.getTime(),
      startIso: parsedStart.date.toISOString(),
      ...display,
    });
  }

  return events;
}

module.exports = async function () {
  const now = new Date();
  const nowMs = now.getTime();
  const todayIso = getMadridTodayIso(now);

  const results = await Promise.allSettled(
    CALENDARS.map(async (cal) => {
      const response = await fetch(cal.url, {
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} fetching ${cal.id}`);
      }
      const text = await response.text();
      return parseIcsEvents(text, cal);
    }),
  );

  const allEvents = [];
  for (const result of results) {
    if (result.status === "fulfilled") {
      allEvents.push(...result.value);
    } else {
      console.warn("[events.js] Non-fatal calendar fetch warning:", result.reason);
    }
  }

  const upcoming = allEvents
    .filter((ev) => (ev.allDay ? ev.isoDate >= todayIso : ev.endMs >= nowMs || ev.startMs >= nowMs))
    .toSorted((a, b) => a.startMs - b.startMs);

  return {
    upcoming: upcoming.slice(0, 4),
    allUpcoming: upcoming.slice(0, 12),
    updatedAt: now.toISOString(),
  };
};
