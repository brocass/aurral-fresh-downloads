import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const DAY = 86400000;
const STATE_FILE = "state.json";

const asInt = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
};

const dayStart = (ms) => {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

const optionalDays = (value) => {
  const text = String(value == null ? "" : value).trim();
  if (!text || Number(text) === 0) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) {
    throw new Error("Added in the last (days) must be a number, or blank for any time.");
  }
  return Math.min(36500, Math.max(1, Math.round(n)));
};

const optionalYear = (value, label) => {
  const text = String(value == null ? "" : value).trim();
  if (!text) return null;
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1000 || n > 2999) {
    throw new Error(`${label} must be a four-digit year, like 2025.`);
  }
  return n;
};

const releaseYear = (album) => {
  const match = /^(\d{4})/.exec(String(album.releaseDate || "").trim());
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1000 && year <= 2999 ? year : null;
};

const parseGenreList = (value) =>
  String(value == null ? "" : value)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

const configFrom = (settings) => {
  const now = Date.now();
  const playlistName =
    String(settings.playlistName || "Fresh Downloads").trim() || "Fresh Downloads";
  const lookbackDays = optionalDays(settings.lookbackDays);
  const yearFrom = optionalYear(settings.yearFrom, "Release year from");
  const yearTo = optionalYear(settings.yearTo, "Release year to");
  if (yearFrom != null && yearTo != null && yearFrom > yearTo) {
    throw new Error("Release year from is after Release year to.");
  }
  // Flow files are never used, so a flow that was cleaned up cannot leave
  // missing tracks in the playlist. At least one source must be selected.
  const includeAurral = settings.includeAurral === true;
  const includeReadOnly = settings.includeReadOnly === true;
  if (!includeAurral && !includeReadOnly) {
    throw new Error(
      "Turn on Aurral Library and/or Read-only folders. Both are off, so there is nothing to pick from.",
    );
  }
  const sources = [];
  if (includeAurral) sources.push("aurral");
  if (includeReadOnly) sources.push("readonly");
  return {
    playlistName,
    maxReleases: asInt(settings.maxReleases, 0, 0, 10000),
    maxTracks: asInt(settings.maxTracks, 0, 0, 5000),
    minTracks: asInt(settings.minTracks, 2, 1, 50),
    tracksPerRelease: asInt(settings.tracksPerRelease, 0, 0, 100),
    sources,
    allowedSources: new Set(sources),
    sourceLabel: sources
      .map((source) => (source === "readonly" ? "read-only folders" : "Aurral Library"))
      .join(" + "),
    lookbackDays,
    addedFromMs:
      lookbackDays == null ? null : dayStart(now) - (lookbackDays - 1) * DAY,
    yearFrom,
    yearTo,
    excludeGenres: parseGenreList(settings.excludeGenres),
    includeGenres: parseGenreList(settings.includeGenres),
    shuffle: settings.shuffle === true,
    fridaysOnly: settings.fridaysOnly === true,
  };
};

const weekdayName = (date) =>
  ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][date.getDay()];

const apiGet = async (api, route) => {
  const response = await fetch(api.url + route, { headers: { "X-Api-Key": api.key } });
  if (!response.ok) {
    let detail = "";
    try {
      const body = await response.json();
      detail = body.error || body.message || "";
    } catch (error) {
      detail = "";
    }
    throw new Error(
      `Aurral answered ${response.status} on ${route}${detail ? `: ${detail}` : ""}`,
    );
  }
  return response.json();
};

const apiSend = async (api, method, route, body) => {
  const response = await fetch(api.url + route, {
    method,
    headers: { "Content-Type": "application/json", "X-Api-Key": api.key },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = "";
    try {
      const parsed = await response.json();
      detail = parsed.error || parsed.message || "";
    } catch (error) {
      detail = "";
    }
    throw new Error(
      `Aurral answered ${response.status} on ${method} ${route}${detail ? `: ${detail}` : ""}`,
    );
  }
  return response.json();
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const findPlaylist = async (api, id) => {
  const status = await apiGet(api, "/playlists/status");
  const list = Array.isArray(status.staticPlaylists) ? status.staticPlaylists : [];
  return list.find((playlist) => playlist.id === id) || null;
};

// Creation runs through Aurral's operation queue, so a playlist can take a
// moment to appear in the status list.
const waitForPlaylist = async (api, id) => {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const found = await findPlaylist(api, id);
    if (found) return found;
    await sleep(500);
  }
  return null;
};

const readState = async (dataFolder) => {
  try {
    const raw = await readFile(path.join(dataFolder, STATE_FILE), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    return {};
  }
};

const writeState = async (dataFolder, state) => {
  await mkdir(dataFolder, { recursive: true });
  await writeFile(path.join(dataFolder, STATE_FILE), JSON.stringify(state, null, 2));
};

// Mirrors the places Aurral itself reads genres from when it indexes a release.
const GENRE_PATHS = [
  ["genres"],
  ["genre"],
  ["common", "genres"],
  ["common", "genre"],
  ["tags", "genres"],
  ["tags", "genre"],
];

const albumGenres = (album) => {
  const metadata = album && album.metadata;
  if (!metadata || typeof metadata !== "object") return [];
  const found = new Set();
  for (const parts of GENRE_PATHS) {
    let value = metadata;
    for (const part of parts) {
      value = value && typeof value === "object" ? value[part] : undefined;
    }
    if (value == null) continue;
    for (const entry of Array.isArray(value) ? value : String(value).split(";")) {
      const text = String(entry == null ? "" : entry).trim();
      if (text) found.add(text);
    }
  }
  return [...found];
};

const normaliseGenre = (value) =>
  String(value == null ? "" : value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A whole-word match, so "House" skips House and Deep House but not Warehouse,
// and "Drum & Bass" matches however that genre happens to be punctuated.
const genreMatches = (genre, terms) => {
  const name = normaliseGenre(genre);
  if (!name) return false;
  return terms.some((term) => {
    const wanted = normaliseGenre(term);
    if (!wanted) return false;
    return new RegExp(`(^| )${escapeRegExp(wanted)}( |$)`).test(name);
  });
};

const excludedByGenre = (album, cfg) => {
  if (!cfg.excludeGenres.length) return false;
  return albumGenres(album).some((genre) => genreMatches(genre, cfg.excludeGenres));
};

// "Only these genres" needs a match. A release with no genre can't be confirmed,
// so it is skipped while this list has something in it.
const includedByGenre = (album, cfg) => {
  if (!cfg.includeGenres.length) return true;
  return albumGenres(album).some((genre) => genreMatches(genre, cfg.includeGenres));
};

const albumAllowed = (album, cfg) => {
  const created = Number(album.createdAt || 0);
  if (!created) return false;
  if (!includedByGenre(album, cfg)) return false;
  if (excludedByGenre(album, cfg)) return false;
  if (cfg.addedFromMs != null && created < cfg.addedFromMs) return false;
  if (cfg.yearFrom != null || cfg.yearTo != null) {
    const year = releaseYear(album);
    if (year == null) return false;
    if (cfg.yearFrom != null && year < cfg.yearFrom) return false;
    if (cfg.yearTo != null && year > cfg.yearTo) return false;
  }
  if (Number(album.availableTrackCount || 0) < 1) return false;
  if (Number(album.trackCount || 0) < cfg.minTracks) return false;
  const albumSources = Array.isArray(album.sources) ? album.sources : [];
  return albumSources.some((source) => cfg.allowedSources.has(source));
};

const pickFromSource = async (api, cfg, source) => {
  const picked = [];
  let page = 1;
  let done = false;
  const limit = cfg.maxReleases > 0 ? cfg.maxReleases : Number.POSITIVE_INFINITY;
  while (!done && picked.length < limit && page <= 100) {
    const data = await apiGet(
      api,
      `/library?kind=albums&sort=newest&availableOnly=true` +
        `&source=${encodeURIComponent(source)}&pageSize=100&page=${page}`,
    );
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) break;
    let matched = 0;
    for (const album of items) {
      if (picked.length >= limit) break;
      if (!albumAllowed(album, cfg)) continue;
      picked.push(album);
      matched += 1;
    }
    const oldest = items.reduce((min, album) => {
      const created = Number(album.createdAt || 0);
      return created > 0 && created < min ? created : min;
    }, Number.POSITIVE_INFINITY);
    if (cfg.addedFromMs != null && matched === 0 && oldest < cfg.addedFromMs) done = true;
    if (items.length < 100) done = true;
    page += 1;
  }
  return picked;
};

const pickAlbums = async (api, cfg) => {
  const seen = new Set();
  const all = [];
  for (const source of cfg.sources) {
    for (const album of await pickFromSource(api, cfg, source)) {
      const id = String(album.id);
      if (seen.has(id)) continue;
      seen.add(id);
      all.push(album);
    }
  }
  all.sort((a, b) => {
    const byDate = Number(b.createdAt || 0) - Number(a.createdAt || 0);
    return byDate || Number(b.id || 0) - Number(a.id || 0);
  });
  return cfg.maxReleases > 0 ? all.slice(0, cfg.maxReleases) : all;
};

const tracksForAlbum = async (api, album, cfg) => {
  let list = [];
  try {
    list = await apiGet(api, `/library/tracks?albumId=${encodeURIComponent(String(album.id))}`);
  } catch (error) {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const usable = list.filter((track) => {
    if (!track || !track.available || !(track.title || track.trackName)) return false;
    const sources = Array.isArray(track.sources) ? track.sources : [];
    return sources.some((source) => cfg.allowedSources.has(source));
  });
  usable.sort((a, b) => {
    const disc = Number(a.discNumber || 1) - Number(b.discNumber || 1);
    if (disc) return disc;
    return Number(a.trackNumber || 0) - Number(b.trackNumber || 0);
  });
  const limited = cfg.tracksPerRelease > 0 ? usable.slice(0, cfg.tracksPerRelease) : usable;
  const artistName = String(album.albumArtist || album.artistName || "Unknown Artist").trim();
  const albumName = String(album.title || "").trim();
  const year = album.releaseDate ? String(album.releaseDate).slice(0, 4) : null;
  return limited.map((track) => {
    const result = {
      artistName,
      trackName: String(track.title || track.trackName).trim(),
      albumName,
      libraryTrackId: String(track.id),
      libraryAlbumId: String(album.id),
    };
    const duration = Number(track.length);
    if (Number.isFinite(duration) && duration > 0) result.durationMs = duration;
    const trackNumber = Number(track.trackNumber);
    if (Number.isFinite(trackNumber) && trackNumber > 0) result.trackNumber = trackNumber;
    const discNumber = Number(track.discNumber);
    if (Number.isFinite(discNumber) && discNumber > 0) result.discNumber = discNumber;
    if (track.mbid) result.mbid = track.mbid;
    if (year && /^\d{4}$/.test(year)) result.releaseYear = year;
    return result;
  });
};

const shuffle = (items) => {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
};

const buildSelection = async (api, cfg) => {
  const albums = await pickAlbums(api, cfg);
  const chosen = [];
  const tracks = [];
  const seen = new Set();
  for (const album of albums) {
    const list = await tracksForAlbum(api, album, cfg);
    const fresh = list.filter((track) => !seen.has(track.libraryTrackId));
    if (!fresh.length) continue;
    for (const track of fresh) seen.add(track.libraryTrackId);
    chosen.push(album);
    tracks.push(...fresh);
  }
  // Pick the cap deterministically (newest releases first) so a run with no new
  // music produces the same track set. Shuffling only changes the play order.
  if (cfg.maxTracks > 0 && tracks.length > cfg.maxTracks) tracks.length = cfg.maxTracks;
  const usedAlbumIds = new Set(tracks.map((track) => track.libraryAlbumId));
  const albumsUsed = chosen.filter((album) => usedAlbumIds.has(String(album.id)));
  const signature = JSON.stringify({
    name: cfg.playlistName,
    ids: tracks.map((track) => track.libraryTrackId).sort(),
  });
  if (cfg.shuffle) shuffle(tracks);
  return { albums: albumsUsed, tracks, signature };
};

const scopeText = (cfg) => {
  const parts = [cfg.sourceLabel];
  parts.push(
    cfg.lookbackDays == null
      ? "most recently added"
      : `added in the last ${cfg.lookbackDays} ${cfg.lookbackDays === 1 ? "day" : "days"}`,
  );
  if (cfg.yearFrom != null && cfg.yearTo != null) {
    parts.push(`released ${cfg.yearFrom}-${cfg.yearTo}`);
  } else if (cfg.yearFrom != null) {
    parts.push(`released ${cfg.yearFrom} or later`);
  } else if (cfg.yearTo != null) {
    parts.push(`released ${cfg.yearTo} or earlier`);
  }
  if (cfg.maxTracks > 0) parts.push(`up to ${cfg.maxTracks} tracks`);
  if (cfg.includeGenres.length) parts.push(`only ${cfg.includeGenres.join(", ")}`);
  if (cfg.excludeGenres.length) parts.push(`skipping ${cfg.excludeGenres.join(", ")}`);
  return parts.join(", ");
};

const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

const run = async ({ api, settings, dataFolder }) => {
  if (!api) throw new Error("Turn on Admin access for this plugin in Settings > Plugins.");
  const cfg = configFrom(settings || {});
  const selection = await buildSelection(api, cfg);
  if (!selection.tracks.length) {
    return {
      message:
        `No releases with at least ${cfg.minTracks} available ${cfg.minTracks === 1 ? "track" : "tracks"} matched ` +
        `(${scopeText(cfg)}). Left the playlist unchanged.`,
      changed: false,
    };
  }
  const state = await readState(dataFolder);
  let existing = null;
  if (state.playlistId) {
    existing = await waitForPlaylist(api, state.playlistId);
    if (!existing) state.playlistId = null;
  }
  if (
    existing &&
    existing.name === cfg.playlistName &&
    state.signature === selection.signature
  ) {
    return {
      message:
        `"${cfg.playlistName}" is already up to date: ${selection.tracks.length} tracks ` +
        `from ${selection.albums.length} releases.`,
      changed: false,
    };
  }
  if (existing) {
    await apiSend(api, "PUT", `/playlists/static-playlists/${encodeURIComponent(state.playlistId)}`, {
      name: cfg.playlistName,
      tracks: selection.tracks,
    });
    state.signature = selection.signature;
    await writeState(dataFolder, state);
    return {
      message:
        `Updated "${cfg.playlistName}": ${selection.tracks.length} tracks from ` +
        `${selection.albums.length} releases (${scopeText(cfg)}).`,
      changed: true,
    };
  }
  const created = await apiSend(api, "POST", "/playlists/static-playlists", {
    name: cfg.playlistName,
    downloadMissing: false,
    tracks: selection.tracks,
  });
  state.playlistId = created.playlistId || null;
  state.signature = state.playlistId ? selection.signature : null;
  await writeState(dataFolder, state);
  return {
    message:
      `Created "${cfg.playlistName}": ${selection.tracks.length} tracks from ` +
      `${selection.albums.length} releases (${scopeText(cfg)}).`,
    changed: true,
  };
};

export default {
  async scheduled(input) {
    const settings = input.settings || {};
    // Aurral only offers 15m/1h/6h/24h schedules, so the plugin wakes daily
    // and skips the other days when the weekly option is on.
    if (settings.fridaysOnly === true && new Date().getDay() !== 5) {
      console.log(
        `fresh-downloads: Fridays only, skipping the ${weekdayName(new Date())} run.`,
      );
      return;
    }
    const result = await run(input);
    console.log(`fresh-downloads: ${result.message}`);
  },
  actions: {
    async refresh(input) {
      if (!input.api) throw new Error("Turn on Admin access for this plugin in Settings > Plugins.");
      const result = await run(input);
      return { message: result.message };
    },
  },
  async test(input) {
    if (!input.api) throw new Error("Turn on Admin access for this plugin in Settings > Plugins.");
    const cfg = configFrom(input.settings || {});
    // Aurral has no hook for "the plugin was just turned on", so the first
    // scheduled run can be up to 15 minutes away. Create the playlist on the
    // first Test instead, then keep Test as a side-effect-free preview.
    const state = await readState(input.dataFolder);
    const existing = state.playlistId ? await waitForPlaylist(input.api, state.playlistId) : null;
    if (!existing) {
      const result = await run(input);
      return { message: clip(`${result.message} Find it under Playlists.`, 480) };
    }
    const selection = await buildSelection(input.api, cfg);
    if (!selection.tracks.length) {
      return {
        message: clip(
          `Connected. No releases with at least ${cfg.minTracks} available ${cfg.minTracks === 1 ? "track" : "tracks"} matched ` +
            `(${scopeText(cfg)}).`,
          480,
        ),
      };
    }
    const names = selection.albums
      .slice(0, 4)
      .map((album) => `${album.albumArtist || album.artistName || "?"} - ${album.title}`);
    const extra =
      selection.albums.length > 4 ? `; +${selection.albums.length - 4} more` : "";
    const mode = cfg.fridaysOnly ? "Fridays only" : "Every day";
    return {
      message: clip(
        `${mode}. "${cfg.playlistName}" would get ${selection.tracks.length} tracks from ` +
          `${selection.albums.length} releases (${scopeText(cfg)}): ${names.join("; ")}${extra}.`,
        480,
      ),
    };
  },
};
