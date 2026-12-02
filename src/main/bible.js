// The built-in Bible (the public domain KJV, the same file the Mac app ships) and
// reference parsing: "John 3:16", "jn 3:16-18", "1 Cor 13", "Psalm 23:1-3,6".

const fs = require('fs');
const path = require('path');

const ABBREV = {
  gen: 'Genesis', ex: 'Exodus', exo: 'Exodus', lev: 'Leviticus', num: 'Numbers', deut: 'Deuteronomy', dt: 'Deuteronomy',
  josh: 'Joshua', judg: 'Judges', jdg: 'Judges', ps: 'Psalms', psa: 'Psalms', psalm: 'Psalms', pss: 'Psalms',
  prov: 'Proverbs', pr: 'Proverbs', eccl: 'Ecclesiastes', ecc: 'Ecclesiastes', song: 'Song of Solomon', sos: 'Song of Solomon',
  isa: 'Isaiah', jer: 'Jeremiah', lam: 'Lamentations', ezek: 'Ezekiel', dan: 'Daniel', hos: 'Hosea', obad: 'Obadiah',
  jon: 'Jonah', mic: 'Micah', nah: 'Nahum', hab: 'Habakkuk', zeph: 'Zephaniah', hag: 'Haggai', zech: 'Zechariah', mal: 'Malachi',
  mt: 'Matthew', matt: 'Matthew', mk: 'Mark', mrk: 'Mark', lk: 'Luke', jn: 'John', jhn: 'John', rom: 'Romans',
  gal: 'Galatians', eph: 'Ephesians', phil: 'Philippians', php: 'Philippians', col: 'Colossians', phlm: 'Philemon', philem: 'Philemon',
  heb: 'Hebrews', jas: 'James', rev: 'Revelation', revelations: 'Revelation',
};

class Bible {
  constructor(file) {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    this.translation = d.translation;
    this.abbreviation = d.abbreviation;
    this.books = d.books;          // [{ name, chapters: [[verse, ...], ...] }]
  }

  static load(resourcesDir) { return new Bible(path.join(resourcesDir, 'Bibles', 'KJV.json')); }

  /** The book a typed name means: exact, a known abbreviation, then the first book that starts with it. */
  findBook(typed) {
    const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const t = norm(typed).replace(/^(i{1,3})(?=[a-z])/, (m) => String(m.length));   // "ii kings" -> "2kings"
    if (!t) return null;
    const exact = this.books.find((b) => norm(b.name) === t);
    if (exact) return exact;
    const num = t.match(/^[123]/) ? t[0] : '';
    const rest = num ? t.slice(1) : t;
    const ab = ABBREV[rest];
    if (ab) {
      const b = this.books.find((x) => norm(x.name) === num + norm(ab));
      if (b) return b;
    }
    return this.books.find((b) => norm(b.name).startsWith(t)) || null;
  }

  /**
   * A reference to verses. Returns { book, chapter, verses: [{ n, text }], title } or { error }.
   * A chapter alone gives the whole chapter.
   */
  lookup(ref) {
    const m = String(ref).trim().match(/^(.+?)\s*(\d+)(?:\s*[:.]\s*([\d\s,\-–]+))?$/);
    if (!m) return { error: 'Type a reference like John 3:16 or Psalm 23.' };
    const book = this.findBook(m[1]);
    if (!book) return { error: `No book called "${m[1].trim()}".` };
    const chapter = parseInt(m[2], 10);
    const ch = book.chapters[chapter - 1];
    if (!ch) return { error: `${book.name} has ${book.chapters.length} chapters.` };
    let wanted = [];
    if (m[3]) {
      for (const part of m[3].split(',')) {
        const [a, b] = part.split(/[-–]/).map((x) => parseInt(x, 10));
        if (!a) continue;
        const end = Math.min(b || a, ch.length);
        for (let v = a; v <= end; v++) wanted.push(v);
      }
      if (!wanted.length) return { error: `${book.name} ${chapter} has ${ch.length} verses.` };
    } else {
      wanted = ch.map((_, i) => i + 1);
    }
    const verses = wanted.filter((n) => ch[n - 1]).map((n) => ({ n, text: ch[n - 1] }));
    if (!verses.length) return { error: `${book.name} ${chapter} has ${ch.length} verses.` };
    return { book: book.name, chapter, verses, title: `${book.name} ${chapter}${m[3] ? ':' + m[3].replace(/\s+/g, '') : ''}` };
  }

  bookNames() { return this.books.map((b) => b.name); }
}

module.exports = { Bible };
