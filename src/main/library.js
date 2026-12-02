// Reads and writes a Churchfront Screens library folder:
//   <root>/show.json                 themes, playlists (services), screens, looks, stage layouts, ...
//   <root>/Presentations/<name>.json one file per presentation
//   <root>/Media/                    media copied into the library
//
// The files are kept as the plain objects they were read as, and only the
// fields this app edits are changed, so everything the Mac app stores that this
// app does not understand yet is written back untouched. A library can move
// between a Mac running Churchfront Screens and a PC running this app.
//
// Swift's JSON for the Mac app has a few shapes to match exactly:
//   - enums with values:     {"presentation": {"_0": "<uuid>"}}, {"none": {}}
//   - dictionaries keyed by UUID: a flat array [key, value, key, value, ...]
//   - dates: ISO 8601 with no fractional seconds ("2026-12-02T02:24:00Z")

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const uuid = () => crypto.randomUUID().toUpperCase();
const isoDate = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

// ---- Swift enum helpers ----------------------------------------------------

/** The case name and first value of a Swift enum as encoded: {"case": {"_0": v}} or a bare string. */
function enumCase(v) {
  if (v == null) return { name: null, value: undefined };
  if (typeof v === 'string') return { name: v, value: undefined };
  const name = Object.keys(v)[0];
  const body = v[name];
  return { name, value: body && typeof body === 'object' && '_0' in body ? body._0 : body };
}
function makeCase(name, value) {
  return value === undefined ? { [name]: {} } : { [name]: { _0: value } };
}

/** A Swift [UUID: T] dictionary (flat array) as a Map, and back. */
function pairsToMap(arr) {
  const m = new Map();
  if (Array.isArray(arr)) for (let i = 0; i + 1 < arr.length; i += 2) m.set(arr[i], arr[i + 1]);
  else if (arr && typeof arr === 'object') for (const k of Object.keys(arr)) m.set(k, arr[k]);
  return m;
}
function mapToPairs(m) {
  const out = [];
  for (const [k, v] of m) out.push(k, v);
  return out;
}

// ---- Colors and defaults ----------------------------------------------------

const rgba = (hex, a = 1) => {
  const v = parseInt(hex.replace('#', ''), 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255, a };
};

/** Group colors by the start of the name, the same muted table the Mac app uses. */
function groupColor(name) {
  const n = (name || '').toLowerCase();
  const table = [
    ['verse', '#7D93AB'], ['chorus', '#B68E8C'], ['pre', '#BBA67F'], ['bridge', '#9D90B3'],
    ['tag', '#88A59B'], ['intro', '#7E868F'], ['outro', '#7E868F'], ['ending', '#7E868F'],
    ['interlude', '#8CA7B5'], ['instrumental', '#8CA7B5'], ['vamp', '#AA8FA2'], ['title', '#A9C6D8'],
    ['scripture', '#91A98C'], ['point', '#B7AA84'],
  ];
  for (const [k, hex] of table) if (n.startsWith(k)) return rgba(hex);
  return rgba('#8B939C');
}

const SAFE_BOX = { x: 120, y: 90, w: 1680, h: 900 };

function newTextElement(text, box = SAFE_BOX) {
  return {
    id: uuid(), kind: 'text', text, box: { ...box },
    cornerRadius: 0, feather: 0, flipX: false, flipY: false, keepsShape: false, locked: false,
    name: '', opacity: 1, rotation: 0, shape: 'rectangle', sourceFillsText: false, strokeWidth: 0,
  };
}
function newSlide(text, label = '') {
  return { id: uuid(), label, notes: '', actions: [], enabled: true, elements: text ? [newTextElement(text)] : [] };
}
function newGroup(name, slides = []) {
  return { id: uuid(), name, color: groupColor(name), slides };
}
function newPresentation(name, kind = 'song') {
  return {
    id: uuid(), name, kind, groups: [], arrangements: [],
    ccli: { author: '', copyrightYear: '', publisher: '', songNumber: '' },
    loops: false, modified: isoDate(), otherTimings: {}, timeline: [], timelineFromMap: false,
  };
}

/** A starter show for an empty library: themes, a service, three screens and a stage layout. */
function defaultShow() {
  const lyrics = uuid(), lower = uuid(), sermon = uuid();
  const text = {
    capitalization: 'asTyped', color: rgba('#FFFFFF'), font: 'Figtree', hAlign: 'center', italic: false,
    lineSpacing: 8, list: 'none', outline: 0, outlineColor: rgba('#000000'), shadow: true, shrinkToFit: true,
    size: 88, tracking: 0, uppercase: false, vAlign: 'middle', weight: 700,
  };
  const front = uuid(), stage = uuid(), layout = uuid();
  const item = (kind, box, size, color = '#FFFFFF') => ({ id: uuid(), kind, box, size, color: rgba(color), numbers: false, showChords: true });
  return {
    themes: [
      { id: lyrics, name: 'Worship Lyrics', background: rgba('#000000', 0), text, textBox: { ...SAFE_BOX } },
      { id: lower, name: 'Lower Third', background: rgba('#000000', 0), text: { ...text, size: 64, vAlign: 'bottom' }, textBox: { x: 160, y: 760, w: 1600, h: 250 } },
      { id: sermon, name: 'Sermon', background: rgba('#090E14'), text: { ...text, size: 80 }, textBox: { ...SAFE_BOX } },
    ],
    typeThemes: { song: lyrics, other: lyrics, message: sermon, scripture: sermon, announcement: sermon },
    playlists: [{ id: uuid(), name: 'Sunday', date: isoDate(), items: [] }],
    screens: [
      { id: front, name: 'Front Screens', role: 'audience', output: { none: {} }, width: 1920, height: 1080, enabled: true },
      { id: stage, name: 'Stage', role: 'stage', output: { none: {} }, width: 1920, height: 1080, enabled: true, stageLayoutID: layout },
    ],
    looks: [],
    stageLayouts: [{
      id: layout, name: 'Band', background: rgba('#000000'),
      items: [
        item('currentText', { x: 40, y: 40, w: 1180, h: 640 }, 72),
        item('nextText', { x: 40, y: 700, w: 1180, h: 340 }, 48, '#CAE7F9'),
        item('groupName', { x: 1260, y: 40, w: 620, h: 100 }, 54, '#CAE7F9'),
        item('nextGroup', { x: 1260, y: 150, w: 620, h: 80 }, 38, '#E6E7E8'),
        item('clock', { x: 1260, y: 260, w: 620, h: 140 }, 96),
        item('stageMessage', { x: 1260, y: 420, w: 620, h: 600 }, 54, '#CAE7F9'),
      ],
    }],
    slideTransition: { kind: 'dissolve', duration: 0.4, direction: 'left' },
    mediaTransition: { kind: 'dissolve', duration: 0.6, direction: 'left' },
    transition: 0.4,
  };
}

// ---- Lyrics text <-> groups ---------------------------------------------------

/**
 * Pasted lyrics to groups. "[Verse 1]" (or "Verse 1:" alone on a line) starts a group;
 * a blank line starts a new slide. Words before any header go in a group named after the item's kind.
 */
function parseLyrics(text, fallbackGroup = 'Verse 1') {
  const groups = [];
  let cur = null, lines = [];
  const flush = () => {
    if (!lines.length) return;
    if (!cur) { cur = { name: fallbackGroup, slides: [] }; groups.push(cur); }
    cur.slides.push(lines.join('\n'));
    lines = [];
  };
  const header = /^\s*(?:\[(.+?)\]|((?:verse|chorus|pre-?chorus|bridge|tag|intro|outro|ending|interlude|instrumental|vamp|title|scripture|point)[^:]{0,20}):)\s*$/i;
  for (const raw of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    const m = raw.match(header);
    if (m) { flush(); cur = { name: (m[1] || m[2]).trim(), slides: [] }; groups.push(cur); continue; }
    if (!raw.trim()) { flush(); continue; }
    lines.push(raw.trimEnd());
  }
  flush();
  return groups.filter((g) => g.slides.length || groups.length === 1);
}

/** The words of a slide: its text elements joined. */
const slideText = (s) => (s.elements || []).filter((e) => e.kind === 'text').map((e) => e.text || '').join('\n');

/** A presentation's groups as editable text, the reverse of parseLyrics. */
function lyricsText(pres) {
  return (pres.groups || []).map((g) => `[${g.name}]\n` + (g.slides || []).map(slideText).join('\n\n')).join('\n\n');
}

/**
 * Replaces a presentation's words from edited text. Groups keep their id and color when the
 * name matches, and slides keep their id, notes, media and layout by position, so editing
 * the words of a song made on the Mac only changes the words.
 */
function applyLyrics(pres, text) {
  const parsed = parseLyrics(text, pres.kind === 'song' ? 'Verse 1' : 'Slides');
  const oldGroups = [...(pres.groups || [])];
  const used = new Set();
  pres.groups = parsed.map((pg) => {
    const old = oldGroups.find((g) => !used.has(g.id) && g.name === pg.name);
    const g = old ? { ...old } : newGroup(pg.name);
    if (old) used.add(old.id);
    const oldSlides = old ? old.slides || [] : [];
    g.slides = pg.slides.map((words, i) => {
      const os = oldSlides[i];
      if (!os) return newSlide(words);
      const s = JSON.parse(JSON.stringify(os));
      const t = (s.elements || []).filter((e) => e.kind === 'text');
      if (!t.length) s.elements = [...(s.elements || []), newTextElement(words)];
      else { t[0].text = words; for (const e of t.slice(1)) s.elements.splice(s.elements.indexOf(e), 1); }
      return s;
    });
    return g;
  });
  // Arrangements may name groups that are gone; drop those ids.
  const ids = new Set(pres.groups.map((g) => g.id));
  for (const a of pres.arrangements || []) a.groupIDs = (a.groupIDs || []).filter((id) => ids.has(id));
  pres.modified = isoDate();
  return pres;
}

/** Slides in play order: the chosen arrangement, or the groups as written. */
function ordered(pres) {
  if (!pres) return [];
  let groups = pres.groups || [];
  const arr = pres.arrangementID && (pres.arrangements || []).find((a) => a.id === pres.arrangementID);
  if (arr) groups = arr.groupIDs.map((id) => groups.find((g) => g.id === id)).filter(Boolean);
  const out = [];
  groups.forEach((g) => (g.slides || []).forEach((s) => out.push({ index: out.length, group: g, slide: s })));
  return out;
}

// ---- The library on disk --------------------------------------------------------

const fileSafe = (name) => (name || 'Untitled').replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/[. ]+$/, '').slice(0, 120) || 'Untitled';

class Library {
  constructor(root) {
    this.root = root;
    this.show = null;
    this.presentations = new Map();   // id -> object
    this.fileNames = new Map();       // id -> file name it was read from
    this.problems = [];
  }
  get presDir() { return path.join(this.root, 'Presentations'); }
  get showFile() { return path.join(this.root, 'show.json'); }
  get mediaDir() { return path.join(this.root, 'Media'); }

  load() {
    fs.mkdirSync(this.presDir, { recursive: true });
    fs.mkdirSync(this.mediaDir, { recursive: true });
    this.problems = [];
    this.showUnreadable = false;
    if (fs.existsSync(this.showFile)) {
      try { this.show = JSON.parse(fs.readFileSync(this.showFile, 'utf8')); }
      catch (e) {
        // Never save over a show.json that could not be read.
        this.problems.push(`show.json could not be read (${e.message}). Running on defaults; it will not be saved over.`);
        this.showUnreadable = true;
        this.show = defaultShow();
      }
    } else {
      this.show = defaultShow();
      this.saveShow();
    }
    for (const k of ['themes', 'playlists', 'screens', 'looks', 'stageLayouts']) if (!Array.isArray(this.show[k])) this.show[k] = [];
    this.presentations.clear();
    this.fileNames.clear();
    for (const f of fs.readdirSync(this.presDir)) {
      if (!f.toLowerCase().endsWith('.json')) continue;
      try {
        const p = JSON.parse(fs.readFileSync(path.join(this.presDir, f), 'utf8'));
        if (!p.id) p.id = uuid();
        if (!Array.isArray(p.groups)) p.groups = [];
        if (!p.name) p.name = f.replace(/\.json$/i, '');
        this.presentations.set(p.id, p);
        this.fileNames.set(p.id, f);
      } catch (e) {
        this.problems.push(`${f} could not be read: ${e.message}`);
      }
    }
    return this;
  }

  writeAtomic(file, obj) {
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, file);
  }

  saveShow() {
    if (this.showUnreadable) return false;
    this.writeAtomic(this.showFile, this.show);
    return true;
  }

  /** A file name for a presentation, named as it is, with a number when another one has it. */
  fileNameFor(p) {
    const base = fileSafe(p.name);
    const taken = new Set([...this.fileNames].filter(([id]) => id !== p.id).map(([, f]) => f.toLowerCase()));
    for (let n = 1; ; n++) {
      const name = n === 1 ? `${base}.json` : `${base} ${n}.json`;
      if (!taken.has(name.toLowerCase())) return name;
    }
  }

  savePresentation(p) {
    p.modified = isoDate();
    this.presentations.set(p.id, p);
    const old = this.fileNames.get(p.id);
    const name = this.fileNameFor(p);
    this.writeAtomic(path.join(this.presDir, name), p);
    if (old && old !== name) { try { fs.unlinkSync(path.join(this.presDir, old)); } catch {} }
    this.fileNames.set(p.id, name);
    return p;
  }

  /** Removes a presentation and its uses in services. `trash` moves the file instead of deleting it. */
  async deletePresentation(id, trash) {
    const f = this.fileNames.get(id);
    if (f) {
      const full = path.join(this.presDir, f);
      if (trash) await trash(full); else fs.unlinkSync(full);
    }
    this.presentations.delete(id);
    this.fileNames.delete(id);
    for (const pl of this.show.playlists) {
      pl.items = (pl.items || []).filter((it) => enumCase(it.kind).value !== id || enumCase(it.kind).name !== 'presentation');
    }
    this.saveShow();
  }

  // ---- Lookups used across the app

  theme(id) { return this.show.themes.find((t) => t.id === id); }

  /** The theme a presentation shows in: its own, its kind's, or the first. */
  themeFor(p) {
    return (p && p.themeID && this.theme(p.themeID))
      || (p && this.show.typeThemes && this.theme(this.show.typeThemes[p.kind]))
      || this.show.themes[0] || defaultShow().themes[0];
  }

  /** Each screen's look in the current Look: which layers it shows and any theme it sets. */
  screenLook(screenID) {
    const look = this.show.looks.find((l) => l.id === this.show.lookID);
    const m = pairsToMap(look && look.screens);
    const sl = m.get(screenID) || {};
    return {
      layers: new Set(sl.layers || ['media', 'slide', 'announcements', 'props', 'messages']),
      themeID: sl.themeID || null,
      stageLayoutID: sl.stageLayoutID || null,
      songsWordsOnly: !!sl.songsWordsOnly,
    };
  }

  /**
   * A media path that works on this computer. Paths saved on a Mac (/Users/...) are looked for
   * by file name in this library's Media folder, the way a moved library finds its files.
   */
  resolveMedia(p) {
    if (!p || p.startsWith('#')) return p;
    if (fs.existsSync(p)) return p;
    const name = p.split(/[\\/]/).pop();
    const local = path.join(this.mediaDir, name);
    if (fs.existsSync(local)) return local;
    const idx = p.replace(/\\/g, '/').indexOf('/Media/');
    if (idx >= 0) {
      const rest = path.join(this.mediaDir, ...p.replace(/\\/g, '/').slice(idx + 7).split('/'));
      if (fs.existsSync(rest)) return rest;
    }
    return null;
  }

  /** Every media file the library refers to, resolved, so only these are served to screens. */
  allowedMedia() {
    const out = new Set();
    const add = (m) => { if (m && m.path) { const r = this.resolveMedia(m.path); if (r && !r.startsWith('#')) out.add(path.resolve(r)); } };
    for (const t of this.show.themes) add(t.media);
    for (const p of this.presentations.values()) for (const g of p.groups || []) for (const s of g.slides || []) {
      add(s.media);
      for (const e of s.elements || []) { add(e.media); if (e.imagePath) add({ path: e.imagePath }); }
    }
    for (const pl of this.show.playlists) for (const it of pl.items || []) { const c = enumCase(it.kind); if (c.name === 'media') add(c.value); }
    for (const m of this.show.media || []) add(m);
    if (this.show.logo) add(this.show.logo);
    return out;
  }
}

module.exports = {
  Library, uuid, isoDate, enumCase, makeCase, pairsToMap, mapToPairs, rgba, groupColor,
  newSlide, newGroup, newTextElement, newPresentation, defaultShow,
  parseLyrics, lyricsText, applyLyrics, slideText, ordered, fileSafe,
};
