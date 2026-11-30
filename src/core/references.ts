/**
 * The bibliography of a Quarto document: its BibTeX entries, and the reference list that Quarto
 * generates from them, in Pandoc's default style (Chicago author-date). Nothing here runs Quarto
 * or a CSL processor: the list imitates the default style closely enough for a review. A
 * document's own `csl:` style is not read.
 */

/** A name of an author or an editor. A corporate name, written in braces, is `literal`. */
export interface BibName {
  family: string;
  given: string;
  /** "von", "van der", "de". */
  particle?: string;
  /** "Jr." */
  suffix?: string;
  literal?: boolean;
}

/** One entry of a BibTeX file, with its text converted from LaTeX. */
export interface BibEntry {
  /** The entry type, lower case: `article`, `book`, `inproceedings`… */
  type: string;
  /** The family names that a citation shows, with their particle: `von Neumann`. */
  authors: string[];
  /** The year, or `n.d.`. */
  year: string;
  /** The authors, or the editors when there is no author (`editorsOnly`). */
  names: BibName[];
  editorsOnly?: boolean;
  /** The editors of the book that holds a chapter. */
  editors: BibName[];
  title?: string;
  /** The journal or the book that holds the entry. */
  container?: string;
  publisher?: string;
  address?: string;
  volume?: string;
  number?: string;
  pages?: string;
  edition?: string;
  school?: string;
  institution?: string;
  /** The `type` field: "Technical report", "Working paper". */
  genre?: string;
  howpublished?: string;
  doi?: string;
  url?: string;
}

/** The entries of a bibliography, by key. */
export type Bibliography = Map<string, BibEntry>;

/** A piece of the text of a reference: plain, italic, or a link. */
export interface RefPiece {
  text: string;
  em?: boolean;
  href?: string;
}

// LaTeX ------------------------------------------------------------------------------------------

/** Accents and the combining marks they become. */
const ACCENTS: Record<string, string> = {
  '"': '̈',
  "'": '́',
  '`': '̀',
  '^': '̂',
  '~': '̃',
  '=': '̄',
  '.': '̇',
  u: '̆',
  v: '̌',
  H: '̋',
  c: '̧',
  k: '̨',
  r: '̊',
  d: '̣',
  b: '̱',
};

/** Commands that stand for a character or a word. */
const SYMBOLS: Record<string, string> = {
  ss: 'ß',
  o: 'ø',
  O: 'Ø',
  aa: 'å',
  AA: 'Å',
  ae: 'æ',
  AE: 'Æ',
  oe: 'œ',
  OE: 'Œ',
  l: 'ł',
  L: 'Ł',
  i: 'i',
  j: 'j',
  ldots: '…',
  dots: '…',
  textendash: '–',
  textemdash: '—',
  textquoteright: '’',
  textquoteleft: '‘',
  S: '§',
  copyright: '©',
  pounds: '£',
  LaTeX: 'LaTeX',
  TeX: 'TeX',
};

/** Characters a backslash protects, kept apart while the rest is converted. */
const ESCAPED: Record<string, string> = { '{': '\uE001', '}': '\uE002', $: '\uE003', '&': '&', '%': '%', '#': '#', _: '_' };

/**
 * Converts the LaTeX of a BibTeX value to plain Unicode text: accents (`\"u` → ü, `\c{c}` → ç),
 * letters (`\ss`, `\o`, `\aa`), escaped characters (`\&`), dashes (`--` → –), `~` (a space), and
 * formatting commands, whose argument is kept. Protective braces and math dollars are removed.
 */
export function latexToUnicode(value: string): string {
  let s = value.replace(/\\([{}$&%#_])/g, (_m, c: string) => ESCAPED[c]);
  s = s.replace(/\\\\/g, ' ');
  // Dotless i and j first, so that an accent on them makes í, not ı́.
  s = s.replace(/\\([ij])(?![A-Za-z])\s*/g, '$1');
  s = s.replace(/\\(["'`^~=.])\s*(?:\{\s*([A-Za-z])\s*\}|([A-Za-z]))/g, (_m, a: string, x?: string, y?: string) => (x ?? y)! + ACCENTS[a]);
  s = s.replace(/\\([uvHckrdb])(?:\s*\{\s*([A-Za-z])\s*\}|\s+([A-Za-z]))/g, (_m, a: string, x?: string, y?: string) => (x ?? y)! + ACCENTS[a]);
  s = s.replace(/\\([A-Za-z]+)(?![A-Za-z])\s*(\{\})?/g, (m, name: string) => {
    if (name in SYMBOLS) return SYMBOLS[name];
    // A command with an argument keeps the argument, `\emph{x}` → x; one of `\href{url}{text}` keeps the text.
    return name === 'href' ? '\uE004' : '';
  });
  s = s.replace(/\uE004\s*(?:\{[^{}]*\})?/g, '');
  s = s.replace(/\\./g, '');
  s = s.replace(/---/g, '—').replace(/--/g, '–').replace(/~/g, ' ');
  s = s.replace(/[{}$]/g, '');
  s = s.replace(/\uE001/g, '{').replace(/\uE002/g, '}').replace(/\uE003/g, '$');
  return s.replace(/\s+/g, ' ').trim().normalize('NFC');
}

// BibTeX -----------------------------------------------------------------------------------------

/** Splits a value at a separator that is outside braces. */
function splitTop(value: string, sep: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (depth === 0) {
      sep.lastIndex = i;
      const m = sep.exec(value);
      if (m && m.index === i) {
        out.push(value.slice(start, i));
        i += m[0].length - 1;
        start = i + 1;
      }
    }
  }
  out.push(value.slice(start));
  return out.map((x) => x.trim()).filter(Boolean);
}

/** True when the whole value is one group in braces, `{Real Analytics Team}`. */
function wholeGroup(value: string): boolean {
  if (!value.startsWith('{') || !value.endsWith('}')) return false;
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '{') depth++;
    else if (value[i] === '}' && --depth === 0) return i === value.length - 1;
  }
  return false;
}

/** A word of a name that starts in lower case, such as a "von" particle. A braced word is not one. */
function lowerWord(word: string): boolean {
  if (word.startsWith('{') && !word.startsWith('{\\')) return false;
  return /^\p{Ll}/u.test(latexToUnicode(word));
}

/** Splits one BibTeX name into its parts, in the forms `First von Last`, `von Last, First` and `von Last, Jr, First`. */
export function parseName(raw: string): BibName {
  const name = raw.trim();
  if (wholeGroup(name)) return { family: latexToUnicode(name), given: '', literal: true };
  const parts = splitTop(name, /,/y);
  const words = (s: string) => splitTop(s, /\s+/y);
  const join = (ws: string[]) => latexToUnicode(ws.join(' '));
  let first: string[];
  let von: string[] = [];
  let last: string[];
  let suffix = '';
  if (parts.length <= 1) {
    const ws = words(parts[0] ?? '');
    const lower = ws.map((w, i) => i < ws.length - 1 && lowerWord(w));
    const a = lower.indexOf(true);
    if (a < 0) {
      first = ws.slice(0, -1);
      last = ws.slice(-1);
    } else {
      const b = lower.lastIndexOf(true);
      first = ws.slice(0, a);
      von = ws.slice(a, b + 1);
      last = ws.slice(b + 1);
    }
  } else {
    const ws = words(parts[0]);
    let a = 0;
    while (a < ws.length - 1 && lowerWord(ws[a])) a++;
    von = ws.slice(0, a);
    last = ws.slice(a);
    first = words(parts[parts.length === 2 ? 1 : 2]);
    if (parts.length > 2) suffix = latexToUnicode(parts[1]);
  }
  return {
    family: join(last),
    given: join(first),
    ...(von.length ? { particle: join(von) } : {}),
    ...(suffix ? { suffix } : {}),
  };
}

/** The names of an `author` or `editor` field. */
export function parseNames(value: string | undefined): BibName[] {
  if (!value) return [];
  return splitTop(value, /\s+and\s+/iy)
    .filter((n) => n.toLowerCase() !== 'others')
    .map(parseName)
    .filter((n) => n.family || n.given);
}

/** The name that a citation shows: the family name with its particle. */
function citedName(n: BibName): string {
  return [n.particle, n.family].filter(Boolean).join(' ') || n.given;
}

/** The fields of the entries of a BibTeX file, as written, by key, in the order of the file. */
export function bibtexFields(text: string): Map<string, { type: string; fields: Map<string, string> }> {
  const out = new Map<string, { type: string; fields: Map<string, string> }>();
  const entry = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g;
  for (let m = entry.exec(text); m; m = entry.exec(text)) {
    if (/^(comment|string|preamble)$/i.test(m[1])) continue;
    const fields = new Map<string, string>();
    let i = entry.lastIndex;
    // Fields: name = {value} | "value" | bare, up to the closing brace of the entry.
    const field = /\s*([\w-]+)\s*=\s*/y;
    for (;;) {
      field.lastIndex = i;
      const f = field.exec(text);
      if (!f) break;
      i = field.lastIndex;
      let value = '';
      if (text[i] === '{') {
        let depth = 0;
        const start = i;
        for (; i < text.length; i++) {
          if (text[i] === '{') depth++;
          else if (text[i] === '}' && --depth === 0) break;
        }
        value = text.slice(start + 1, i);
        i++;
      } else if (text[i] === '"') {
        // A quote inside braces does not end the value.
        let depth = 0;
        let end = i + 1;
        for (; end < text.length; end++) {
          if (text[end] === '{') depth++;
          else if (text[end] === '}') depth--;
          else if (text[end] === '"' && depth <= 0) break;
        }
        value = text.slice(i + 1, end);
        i = end + 1;
      } else {
        const bare = /[^,}\s]*/y;
        bare.lastIndex = i;
        value = bare.exec(text)![0];
        i = bare.lastIndex;
      }
      fields.set(f[1].toLowerCase(), value.replace(/\s+/g, ' ').trim());
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text[i] === ',') i++;
      else break;
    }
    entry.lastIndex = i;
    out.set(m[2], { type: m[1].toLowerCase(), fields });
  }
  return out;
}

/** Reads the entries of a BibTeX file. Fields that the reference list does not show are ignored. */
export function parseBibtex(text: string): Bibliography {
  const bib: Bibliography = new Map();
  for (const [key, { type, fields }] of bibtexFields(text)) {
    const get = (...names: string[]) => {
      for (const n of names) {
        const v = fields.get(n);
        if (v) return latexToUnicode(v) || undefined;
      }
      return undefined;
    };
    // A DOI or a URL is kept as written, without its braces.
    const raw = (n: string) => fields.get(n)?.replace(/[{}]/g, '').replace(/\\([_%&#])/g, '$1').trim() || undefined;
    const authors = parseNames(fields.get('author'));
    const editors = parseNames(fields.get('editor'));
    const names = authors.length ? authors : editors;
    const year = (fields.get('year') ?? fields.get('date') ?? '').match(/\d{4}/)?.[0] ?? 'n.d.';
    const doi = raw('doi')?.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
    bib.set(key, {
      type,
      authors: names.map(citedName),
      year,
      names,
      ...(!authors.length && editors.length ? { editorsOnly: true } : {}),
      editors: authors.length ? editors : [],
      title: get('title'),
      container: get('journal', 'journaltitle', 'booktitle'),
      publisher: get('publisher', 'organization'),
      address: get('address', 'location'),
      volume: get('volume'),
      number: get('number', 'issue'),
      pages: get('pages')?.replace(/\s*[-–]+\s*/g, '–'),
      edition: get('edition'),
      school: get('school'),
      institution: get('institution'),
      genre: get('type'),
      howpublished: get('howpublished'),
      doi,
      url: raw('url'),
    });
  }
  return bib;
}

// The reference list -----------------------------------------------------------------------------

/** The name list of a reference: "Family, Given" first, then "Given Family", joined with ", and". */
export function nameList(names: BibName[], invertFirst = true): string {
  const inverted = (n: BibName) => {
    if (n.literal || !n.given) return citedName(n);
    return `${n.family}, ${n.given}${n.particle ? ` ${n.particle}` : ''}${n.suffix ? `, ${n.suffix}` : ''}`;
  };
  const plain = (n: BibName) => (n.literal ? n.family : [n.given, n.particle, n.family].filter(Boolean).join(' ') + (n.suffix ? `, ${n.suffix}` : ''));
  const etAl = names.length > 10;
  const shown = (etAl ? names.slice(0, 7) : names).map((n, i) => (i === 0 && invertFirst ? inverted(n) : plain(n)));
  if (etAl) return `${shown.join(', ')}, et al.`;
  if (shown.length <= 1) return shown[0] ?? '';
  if (shown.length === 2 && !invertFirst) return `${shown[0]} and ${shown[1]}`;
  return `${shown.slice(0, -1).join(', ')}, and ${shown[shown.length - 1]}`;
}

function ordinal(n: string): string {
  if (!/^\d+$/.test(n)) return /\bed\.?$/i.test(n) ? n : `${n} ed.`;
  const k = Number(n);
  const suffix = k % 100 >= 11 && k % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][k % 10] ?? 'th');
  return `${k}${suffix} ed.`;
}

const QUOTED = new Set(['article', 'inproceedings', 'conference', 'incollection', 'inbook', 'online', 'webpage', 'electronic', 'www']);
const CHAPTERS = new Set(['inproceedings', 'conference', 'incollection', 'inbook']);
const WEB = new Set(['online', 'webpage', 'electronic', 'www']);

/** The text of one reference in the Chicago author-date style, with `year` as the year (`2020a`). */
export function formatReference(e: BibEntry, year: string = e.year): RefPiece[] {
  const sentences: RefPiece[][] = [];
  const sentence = (...pieces: (RefPiece | string | undefined | false)[]) => {
    const s = pieces.filter((p): p is RefPiece | string => !!p).map((p) => (typeof p === 'string' ? { text: p } : p)).filter((p) => p.text);
    if (s.length) sentences.push(s);
  };
  const title = e.title;
  const chapter = CHAPTERS.has(e.type) && !!e.container && !(e.type === 'inbook' && !e.container);
  const quoted = QUOTED.has(e.type) && (e.type !== 'inbook' || chapter);
  const titleSentence = () => {
    if (!title) return;
    if (quoted) sentence(`“${title}${/[.?!]$/.test(title) ? '' : '.'}”`);
    else sentence({ text: title, em: true });
  };

  if (e.names.length) {
    const list = nameList(e.names);
    sentence(e.editorsOnly ? `${list}, ${e.names.length > 1 ? 'eds' : 'ed'}` : list);
    sentence(year);
    titleSentence();
  } else {
    titleSentence();
    sentence(year);
  }

  const publisher = (who = e.publisher) => sentence(e.address && who ? `${e.address}: ${who}` : (who ?? e.address));
  if (e.type === 'article') {
    const vol = e.volume
      ? ` ${e.volume}${e.number ? ` (${e.number})` : ''}${e.pages ? `: ${e.pages}` : ''}`
      : `${e.number ? `, no. ${e.number}` : ''}${e.pages ? `, ${e.pages}` : ''}`;
    if (e.container) sentence({ text: e.container, em: true }, vol);
    else sentence(vol.replace(/^[,:]?\s*/, ''));
  } else if (chapter) {
    const editors = e.editors.length ? `, edited by ${nameList(e.editors, false)}` : '';
    sentence('In ', { text: e.container!, em: true }, editors, e.pages ? `, ${e.pages}` : '');
    if (e.edition) sentence(ordinal(e.edition));
    publisher();
  } else if (e.type === 'phdthesis' || e.type === 'mastersthesis' || e.type === 'thesis') {
    const kind = e.genre ?? (e.type === 'phdthesis' ? 'PhD diss.' : e.type === 'mastersthesis' ? 'Master’s thesis' : 'Thesis');
    sentence([kind, e.school ?? e.institution].filter(Boolean).join(', '));
  } else if (e.type === 'techreport' || e.type === 'report') {
    const genre = e.genre ?? (e.number ? 'Technical report' : '');
    sentence([genre, e.number].filter(Boolean).join(' '));
    publisher(e.institution ?? e.publisher);
  } else if (WEB.has(e.type)) {
    sentence(e.container ?? e.publisher);
  } else {
    if (e.edition) sentence(ordinal(e.edition));
    if (e.howpublished && !/^(?:\\url|https?:)/i.test(e.howpublished)) sentence(e.howpublished);
    publisher(e.publisher ?? e.institution);
  }

  const link = e.doi ? `https://doi.org/${e.doi}` : e.url;
  if (link) sentence(/^https?:\/\//i.test(link) ? { text: link, href: link } : link);

  const out: RefPiece[] = [];
  sentences.forEach((s, i) => {
    if (i) out.push({ text: ' ' });
    out.push(...s);
    if (!/[.?!][”"]?$/.test(s[s.length - 1].text)) out.push({ text: '.' });
  });
  // Neighbouring plain pieces as one.
  const merged: RefPiece[] = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (last && !last.em && !last.href && !p.em && !p.href) last.text += p.text;
    else merged.push({ ...p });
  }
  return merged;
}

/** The key by which references sort: the names, then the year, then the title. */
function sortKey(e: BibEntry): [string, string, string] {
  const names = e.names.map((n) => (n.literal ? n.family : `${n.family} ${n.given}`)).join('  ');
  return [names || e.title || '', e.year === 'n.d.' ? '9999' : e.year, e.title ?? ''];
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/** The text of a citation's names: "Smith", "Smith and Doe", "Smith et al.". */
export function authorText(authors: string[]): string {
  if (authors.length === 0) return '';
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return `${authors[0]} and ${authors[1]}`;
  return `${authors[0]} et al.`;
}

/**
 * The reference list of the cited keys: the keys in the bibliography, sorted by names, year and
 * title, and the year of each, with a letter where the same names and year would cite two
 * entries alike (2020a, 2020b).
 */
export function referenceList(bib: Bibliography, cited: Iterable<string>): { keys: string[]; years: Map<string, string> } {
  const keys = [...new Set(cited)].filter((k) => bib.has(k));
  const sorted = keys
    .map((k) => ({ k, s: sortKey(bib.get(k)!) }))
    .sort((a, b) => collator.compare(a.s[0], b.s[0]) || collator.compare(a.s[1], b.s[1]) || collator.compare(a.s[2], b.s[2]) || collator.compare(a.k, b.k))
    .map((x) => x.k);
  const years = new Map<string, string>();
  const groups = new Map<string, string[]>();
  for (const k of sorted) {
    const e = bib.get(k)!;
    const g = `${authorText(e.authors) || e.title || k}\u0000${e.year}`;
    groups.set(g, [...(groups.get(g) ?? []), k]);
  }
  for (const group of groups.values()) {
    group.forEach((k, i) => {
      const y = bib.get(k)!.year;
      const letter = group.length > 1 ? String.fromCharCode(97 + (i % 26)) : '';
      years.set(k, letter ? (y === 'n.d.' ? `n.d.-${letter}` : `${y}${letter}`) : y);
    });
  }
  return { keys: sorted, years };
}
