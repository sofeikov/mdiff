import type { MarkdownIt } from 'markdown-it';
import yaml from 'js-yaml';
import type { ParsedDoc, Token } from './markdown';
import { Attrs, blockPrefix, divKind, divNote, KEY_ENV } from './quarto';

/**
 * One block of a rendered document.
 *
 * - `leaf`: a paragraph, a heading or a front matter line. It has inline content.
 * - `math`, `code`: diffed as one unit or line by line.
 * - `container`: a list, a list item or a blockquote. It has child blocks.
 * - `table`: rows of cells with inline content.
 * - `opaque`: anything else. It is compared and shown as one unit.
 */
export interface Block {
  kind: 'leaf' | 'math' | 'code' | 'container' | 'table' | 'opaque';
  /** The kind and tag, for example `paragraph`, `heading:h2`, `bullet_list`. Blocks pair only when this is the same. */
  type: string;
  /** Tokens from the open token to the close token, inclusive. */
  tokens: Token[];
  /** The inline token of a leaf block. */
  inline?: Token;
  /** The HTML element of a leaf block, and its class. */
  tag?: string;
  cls?: string;
  /** True for the paragraphs of a tight list item, which render without `<p>`. */
  hidden?: boolean;
  children?: Block[];
  rows?: TableRow[];
  /** Pre-rendered HTML, for synthetic blocks that have no tokens. */
  html?: string;
  /** HTML shown before the inline content of a leaf block but not compared, such as a section number. */
  prefix?: string;
  /** Rendered HTML. Two blocks are equal when this is equal. */
  key: string;
  /** Plain text, for the similarity score. */
  text: string;
  /** The source lines of the block: first line and the line after the last (0-based), if known. */
  lines?: [number, number];
}

export interface TableRow {
  section: 'thead' | 'tbody';
  cells: { tag: string; style: string | null; inline: Token }[];
  key: string;
  text: string;
}

export class BlockBuilder {
  /** The env for comparison keys: numbers and citations render as their ids, so a new number is not a change. */
  private readonly keyEnv: Record<string, unknown>;

  constructor(
    readonly md: MarkdownIt,
    readonly env: Record<string, unknown>,
  ) {
    this.keyEnv = { ...env, [KEY_ENV]: true };
  }

  render(tokens: Token[]): string {
    return this.md.renderer.render(tokens, this.md.options, this.env);
  }

  renderInline(tokens: Token[]): string {
    return this.md.renderer.renderInline(tokens, this.md.options, this.env);
  }

  /** Renders tokens for a comparison key. */
  renderKey(tokens: Token[]): string {
    return collapseSpace(this.md.renderer.render(tokens, this.md.options, this.keyEnv));
  }

  renderInlineKey(tokens: Token[]): string {
    return collapseSpace(this.md.renderer.renderInline(tokens, this.md.options, this.keyEnv));
  }

  /** Builds the blocks of a document: the front matter first, then the body. */
  documentBlocks(doc: ParsedDoc): Block[] {
    const blocks: Block[] = [];
    if (doc.frontMatter) {
      // All front matter blocks map to the front matter lines.
      const lines: [number, number] = [0, doc.frontMatterLines];
      blocks.push(...this.frontMatterBlocks(doc.frontMatter).map((b) => ({ ...b, lines })));
    }
    if (doc.frontMatterError) {
      const html = `<pre class="fm-error">Front matter error: ${this.md.utils.escapeHtml(doc.frontMatterError)}</pre>`;
      blocks.push({ kind: 'opaque', type: 'fm_error', tokens: [], html, key: html, text: doc.frontMatterError });
    }
    blocks.push(...this.build(doc.tokens, 0, doc.tokens.length));
    return blocks;
  }

  build(tokens: Token[], start: number, end: number): Block[] {
    const blocks: Block[] = [];
    let i = start;
    while (i < end) {
      const tok = tokens[i];
      if (tok.nesting === -1) {
        i++;
        continue;
      }
      if (tok.nesting === 0) {
        blocks.push(this.single(tok));
        i++;
        continue;
      }
      const close = findClose(tokens, i, end);
      if (tok.type === 'quarto_div_open' && divKind(tok).kind !== 'callout') {
        // A div without its own look, such as a tabset, or the reference list: its blocks align
        // one by one (each entry of the list is a paragraph), after a note on what the div does
        // in the document, if it does something.
        const note = divNote((tok.meta as { attrs: Attrs }).attrs);
        if (note) {
          const html = `<div class="qdiv-label">${this.md.utils.escapeHtml(note)}</div>\n`;
          blocks.push({ kind: 'opaque', type: 'div-note', tokens: [], html, key: html, text: note, lines: tok.map ?? undefined });
        }
        blocks.push(...this.build(tokens, i + 1, close));
      } else {
        blocks.push(this.compound(tokens, i, close));
      }
      i = close + 1;
    }
    return blocks;
  }

  private single(tok: Token): Block {
    const tokens = [tok];
    const key = this.renderKey(tokens);
    const lines = tok.map ?? undefined;
    if (tok.type === 'math_block' || tok.type === 'math_block_eqno' || (tok.type === 'fence' && tok.info.trim().toLowerCase() === 'math')) {
      return { kind: 'math', type: 'math', tokens, key, text: tok.content, lines };
    }
    if (tok.type === 'fence' || tok.type === 'code_block') {
      return { kind: 'code', type: 'code', tokens, key, text: tok.content, lines };
    }
    return { kind: 'opaque', type: tok.type, tokens, key, text: tok.content, lines };
  }

  private compound(tokens: Token[], open: number, close: number): Block {
    const tok = tokens[open];
    const slice = tokens.slice(open, close + 1);
    const key = this.renderKey(slice);
    const lines = tok.map ?? undefined;
    const base = tok.type.replace(/_open$/, '');

    if ((base === 'paragraph' || base === 'heading') && close === open + 2 && tokens[open + 1].type === 'inline') {
      const inline = tokens[open + 1];
      const cls = (tok.attrGet('class') as string | null) ?? undefined;
      return {
        kind: 'leaf',
        type: base === 'heading' ? `heading:${tok.tag}` : cls === 'tbl-cap' ? 'tbl-cap' : 'paragraph',
        tokens: slice,
        inline,
        tag: tok.tag,
        cls,
        prefix: blockPrefix(tok),
        hidden: tok.hidden,
        key,
        text: inlineText(inline),
        lines,
      };
    }
    if (base === 'table') {
      const rows = this.tableRows(tokens, open, close);
      return { kind: 'table', type: 'table', tokens: slice, rows, key, text: rows.map((r) => r.text).join('\n'), lines };
    }
    if (base === 'bullet_list' || base === 'ordered_list' || base === 'list_item' || base === 'blockquote') {
      const children = this.build(tokens, open + 1, close);
      return { kind: 'container', type: base, tokens: slice, children, key, text: children.map((c) => c.text).join('\n'), lines };
    }
    if (base === 'quarto_div') {
      const d = divKind(tok);
      if (d.kind === 'callout') {
        const children = this.build(tokens, open + 1, close);
        return { kind: 'container', type: `callout:${d.type}`, tokens: slice, children, key, text: children.map((c) => c.text).join('\n'), lines };
      }
      const html = this.render(slice);
      return { kind: 'opaque', type: `div:${d.kind}`, tokens: slice, html, key, text: '', lines };
    }
    return { kind: 'opaque', type: base, tokens: slice, key, text: slice.map((t) => t.content).join(' '), lines };
  }

  private tableRows(tokens: Token[], open: number, close: number): TableRow[] {
    const rows: TableRow[] = [];
    let section: TableRow['section'] = 'tbody';
    let row: TableRow | undefined;
    for (let i = open + 1; i < close; i++) {
      const tok = tokens[i];
      if (tok.type === 'thead_open') section = 'thead';
      else if (tok.type === 'tbody_open') section = 'tbody';
      else if (tok.type === 'tr_open') row = { section, cells: [], key: '', text: '' };
      else if ((tok.type === 'th_open' || tok.type === 'td_open') && row) {
        const inline = tokens[i + 1];
        const style = tok.attrGet('style');
        row.cells.push({ tag: tok.tag, style: style === null ? null : String(style), inline });
      } else if (tok.type === 'tr_close' && row) {
        row.key = row.section + ':' + row.cells.map((c) => `${c.tag}|${c.style ?? ''}|${this.renderInlineKey(c.inline.children ?? [])}`).join('\u0001');
        row.text = row.cells.map((c) => inlineText(c.inline)).join(' ');
        rows.push(row);
        row = undefined;
      }
    }
    return rows;
  }

  /** Builds blocks for Pandoc-style front matter: title, subtitle, author, date, abstract, then other keys. */
  frontMatterBlocks(data: Record<string, unknown>): Block[] {
    const blocks: Block[] = [];
    const lineField = (field: string, tag: string, cls: string) => {
      const value = data[field];
      if (value === undefined || value === null) return;
      const text = Array.isArray(value) ? value.map(personName).join(', ') : personName(value);
      const inline = this.md.parseInline(text, this.env)[0];
      blocks.push({
        kind: 'leaf',
        type: `fm:${field}`,
        tokens: [],
        inline,
        tag,
        cls,
        key: `fm:${field}:${this.renderInlineKey(inline.children ?? [])}`,
        text,
      });
    };
    lineField('title', 'h1', 'fm-title');
    lineField('subtitle', 'p', 'fm-subtitle');
    lineField('author', 'p', 'fm-author');
    lineField('date', 'p', 'fm-date');

    if (data.abstract !== undefined && data.abstract !== null) {
      const env: Record<string, unknown> = {};
      const tokens = this.md.parse(String(data.abstract), env);
      const heading = '<p class="fm-abstract-label">Abstract</p>';
      blocks.push({ kind: 'opaque', type: 'fm:abstract-label', tokens: [], html: heading, key: heading, text: 'Abstract' });
      for (const block of new BlockBuilder(this.md, env).build(tokens, 0, tokens.length)) {
        blocks.push(markAbstract(block));
      }
    }

    const known = new Set(['title', 'subtitle', 'author', 'date', 'abstract']);
    const rest = Object.entries(data).filter(([k]) => !known.has(k));
    if (rest.length > 0) {
      const esc = this.md.utils.escapeHtml;
      const rows = rest
        .map(([k, v]) => `<tr><th>${esc(k)}</th><td><code>${esc(yaml.dump(v, { flowLevel: 1 }).trim())}</code></td></tr>`)
        .join('');
      const html = `<table class="fm-meta">${rows}</table>`;
      blocks.push({ kind: 'opaque', type: 'fm:meta', tokens: [], html, key: html, text: rest.map(([k, v]) => `${k} ${String(v)}`).join(' ') });
    }
    return blocks;
  }
}

/** A front matter value as text. Quarto writes an author as an object with a `name`. */
function personName(value: unknown): string {
  // YAML reads `date: 2024-05-01` as a date: show it as written.
  if (value instanceof Date) return isNaN(value.getTime()) ? String(value) : value.toISOString().slice(0, 10);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const name = (value as Record<string, unknown>).name;
    if (typeof name === 'string') return name;
    if (name && typeof name === 'object') {
      const n = name as Record<string, unknown>;
      if (typeof n.literal === 'string') return n.literal;
      return [n.given, n.family].filter((x) => typeof x === 'string').join(' ');
    }
  }
  return String(value);
}

/**
 * Makes every run of white space one space, outside `<pre>`. The page shows such runs as one
 * space, so a text that only re-wraps a paragraph or doubles a space is not a change.
 */
function collapseSpace(html: string): string {
  return html.replace(/(<pre[\s>][\s\S]*?<\/pre>)|\s+/g, (run, pre: string | undefined) => pre ?? ' ');
}

function markAbstract(block: Block): Block {
  return { ...block, type: `abstract:${block.type}`, cls: 'fm-abstract', key: `abstract:${block.key}` };
}

function findClose(tokens: Token[], open: number, end: number): number {
  const level = tokens[open].level;
  for (let j = open + 1; j < end; j++) {
    if (tokens[j].nesting === -1 && tokens[j].level === level) return j;
  }
  return end - 1;
}

export function inlineText(inline: Token): string {
  return (inline.children ?? []).map((t) => t.content).join(' ');
}
