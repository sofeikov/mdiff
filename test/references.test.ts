import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffMarkdown, previewMarkdown } from '../src/core/diff';
import { createMarkdown, parseDoc } from '../src/core/markdown';
import { Bibliography, QuartoContext } from '../src/core/quarto';
import { formatReference, latexToUnicode, parseBibtex, parseName, referenceList } from '../src/core/references';

const qmd = createMarkdown({ quarto: true });
const bib = parseBibtex(readFileSync(join(__dirname, 'fixtures', 'refs.bib'), 'utf8'));
const options = { formulaParts: true, bibliography: bib };

function render(src: string, b: Bibliography | undefined = bib, context?: QuartoContext): string {
  const env: Record<string, unknown> = { bibliography: b, quartoContext: context };
  const doc = parseDoc(qmd, src, env);
  return qmd.renderer.render(doc.tokens, qmd.options, env);
}

const text = (html: string) => html.replace(/<[^>]+>/g, '');
/** The text of each entry of the reference list. */
const entries = (html: string) => [...html.matchAll(/<p id="ref-([^"]+)" class="csl-entry">([\s\S]*?)<\/p>/g)].map((m) => ({ key: m[1], text: text(m[2]) }));
const entry = (key: string, year?: string) =>
  formatReference(bib.get(key)!, year)
    .map((p) => p.text)
    .join('');

function rows(html: string) {
  const out: { status: string; attrs: string; left: string; right: string }[] = [];
  const re = /<div class="row ([a-z]+)([^>]*)><div class="cell a">([\s\S]*?)<\/div><div class="cell b">([\s\S]*?)<\/div><\/div>(?=\n<div|$)/g;
  for (const m of html.matchAll(re)) out.push({ status: m[1], attrs: m[2], left: m[3], right: m[4] });
  return out;
}

describe('BibTeX', () => {
  it('converts LaTeX to Unicode text', () => {
    expect(latexToUnicode('M{\\"u}ller \\"u \\\'e \\`a \\^o \\~n')).toBe('Müller ü é à ô ñ');
    expect(latexToUnicode('\\c{c} \\v{s} \\v s \\H{o} \\k{a} \\r{a}')).toBe('ç š š ő ą å');
    expect(latexToUnicode('Stra\\ss{}e {\\o} {\\O} {\\aa} {\\AA} {\\ae} {\\l}')).toBe('Straße ø Ø å Å æ ł');
    // As in TeX, a command word takes the space after it.
    expect(latexToUnicode('Bj\\o rn')).toBe('Bjørn');
    expect(latexToUnicode('{\\\'\\i}ndice Garc{\\\'\\i}a')).toBe('índice García');
    expect(latexToUnicode('Goals \\& Assists, 10\\% -- 20---30~km')).toBe('Goals & Assists, 10% – 20—30 km');
    expect(latexToUnicode('The {EDVAC} and \\emph{Very} \\textbf{bold}')).toBe('The EDVAC and Very bold');
    expect(latexToUnicode('E\\"{\\i}n')).toBe('Eïn'.normalize('NFC'));
  });

  it('splits names into family and given, with particles, suffixes and corporate names', () => {
    expect(parseName('Smith, Jane')).toEqual({ family: 'Smith', given: 'Jane' });
    expect(parseName('Jane Q. Smith')).toEqual({ family: 'Smith', given: 'Jane Q.' });
    expect(parseName('John von Neumann')).toEqual({ family: 'Neumann', given: 'John', particle: 'von' });
    expect(parseName('van der Waals, Johannes')).toEqual({ family: 'Waals', given: 'Johannes', particle: 'van der' });
    expect(parseName('Jean de La Fontaine')).toEqual({ family: 'La Fontaine', given: 'Jean', particle: 'de' });
    expect(parseName('King, Jr., Martin Luther')).toEqual({ family: 'King', given: 'Martin Luther', suffix: 'Jr.' });
    expect(parseName('{Real Analytics Team}')).toEqual({ family: 'Real Analytics Team', given: '', literal: true });
    expect(parseName('{\\"O}zt{\\"u}rk, Ay{\\c{s}}e')).toEqual({ family: 'Öztürk', given: 'Ayşe' });
  });

  it('keeps the fields that the list shows', () => {
    expect(bib.get('smith2020b')).toMatchObject({
      type: 'article',
      authors: ['Smith', 'Doe'],
      names: [
        { family: 'Smith', given: 'Jane' },
        { family: 'Doe', given: 'John' },
      ],
      title: 'Zebras in Africa',
      container: 'Journal of Things',
      volume: '12',
      number: '3',
      pages: '45–67',
      year: '2020',
      doi: '10.1234/zebra',
    });
    expect(bib.get('gelman2013')).toMatchObject({ edition: '3', publisher: 'CRC Press', address: 'Boca Raton' });
    expect(bib.get('chapter2015')).toMatchObject({ container: 'The Big Book', editors: [{ family: 'Jones' }, { family: 'Brown' }] });
    expect(bib.get('garcia2019')).toMatchObject({ authors: ['García'], school: 'Universitat de Barcelona', title: 'On Bayesian Things' });
    expect(bib.get('team2018')).toMatchObject({ authors: ['Real Analytics Team'], institution: 'Real Analytics', title: 'Expected Goals & Assists' });
    expect(bib.get('neumann1945')?.authors).toEqual(['von Neumann']);
    expect(bib.get('edited2010')).toMatchObject({ editorsOnly: true, authors: ['Lee'] });
    expect(bib.get('vaswani2017')?.url).toBe('https://arxiv.org/abs/1706.03762');
  });
});

describe('reference format (Chicago author-date)', () => {
  it('formats each type of entry', () => {
    expect(entry('smith2020b')).toBe('Smith, Jane, and John Doe. 2020. “Zebras in Africa.” Journal of Things 12 (3): 45–67. https://doi.org/10.1234/zebra.');
    expect(entry('smith2020a')).toBe('Smith, Jane, and John Doe. 2020. “Apples and Oranges.” Fruit Review, 1–9.');
    expect(entry('gelman2013')).toBe('Gelman, Andrew, John B. Carlin, and Hal S. Stern. 2013. Bayesian Data Analysis. 3rd ed. Boca Raton: CRC Press.');
    expect(entry('vaswani2017')).toBe('Vaswani, Ashish, and Noam Shazeer. 2017. “Attention Is All You Need.” In Advances in Neural Information Processing Systems, 5998–6008. https://arxiv.org/abs/1706.03762.');
    expect(entry('chapter2015')).toBe('Müller, Anna. 2015. “A Chapter.” In The Big Book, edited by Bob Jones and Carol Brown, 10–20. Berlin: Springer.');
    expect(entry('garcia2019')).toBe('García, José. 2019. On Bayesian Things. PhD diss., Universitat de Barcelona.');
    expect(entry('team2018')).toBe('Real Analytics Team. 2018. Expected Goals & Assists. Technical report 7. Real Analytics.');
    expect(entry('neumann1945')).toBe('Neumann, John von. 1945. First Draft of a Report on the EDVAC.');
    expect(entry('blog2021')).toBe('Chollet, François. 2021. “The Blog Post.” https://example.org/post.');
    expect(entry('edited2010')).toBe('Lee, Ann, ed. 2010. Collected Papers. Wiley.');
  });

  it('italicises books and containers, quotes articles, and links the DOI', () => {
    expect(formatReference(bib.get('gelman2013')!)).toContainEqual({ text: 'Bayesian Data Analysis', em: true });
    const article = formatReference(bib.get('smith2020b')!);
    expect(article).toContainEqual({ text: 'Journal of Things', em: true });
    expect(article).toContainEqual({ text: 'https://doi.org/10.1234/zebra', href: 'https://doi.org/10.1234/zebra' });
    expect(article.some((p) => p.em && p.text.includes('Zebras'))).toBe(false);
  });

  it('shows 7 names and et al. for more than 10', () => {
    expect(entry('many2022')).toBe('A, Aa, Bb B, Cc C, Dd D, Ee E, Ff F, Gg G, et al. 2022. “Many Authors.” Big Science.');
  });

  it('sorts by names, year and title, and adds letters to the same names and year', () => {
    const list = referenceList(bib, ['vaswani2017', 'smith2020b', 'neumann1945', 'smith2020a', 'gelman2013', 'nobody']);
    expect(list.keys).toEqual(['gelman2013', 'neumann1945', 'smith2020a', 'smith2020b', 'vaswani2017']);
    expect(list.years.get('smith2020a')).toBe('2020a');
    expect(list.years.get('smith2020b')).toBe('2020b');
    expect(list.years.get('gelman2013')).toBe('2013');
    // Only the cited entries are compared: one of them alone has no letter.
    expect(referenceList(bib, ['smith2020b']).years.get('smith2020b')).toBe('2020');
  });
});

describe('the reference list in a document', () => {
  it('appends the cited entries under a References heading, and links each citation to its entry', () => {
    const html = render('A @smith2020b and [@smith2020a; @gelman2013, p. 3].\n\nNot @nobody.\n');
    expect(html).toContain('<h2>References</h2>\n<div id="refs" class="quarto-refs references csl-bib-body">');
    expect(entries(html).map((e) => e.key)).toEqual(['gelman2013', 'smith2020a', 'smith2020b']);
    expect(entries(html)[1].text).toBe('Smith, Jane, and John Doe. 2020a. “Apples and Oranges.” Fruit Review, 1–9.');
    expect(html).toContain('<p id="ref-smith2020b" class="csl-entry">Smith, Jane, and John Doe. 2020b. “Zebras in Africa.” <em>Journal of Things</em> 12 (3): 45–67. <a href="https://doi.org/10.1234/zebra">https://doi.org/10.1234/zebra</a>.</p>');
    expect(html).toContain('<a href="#ref-smith2020b">Smith and Doe (2020b)</a>');
    expect(html).toContain('(<a href="#ref-smith2020a">Smith and Doe 2020a</a>; <a href="#ref-gelman2013">Gelman et al. 2013</a>, p. 3)');
    // A key that is not in the bibliography is not listed or linked.
    expect(html).toContain('<span class="cite missing" title="@nobody">?nobody</span>');
  });

  it('builds the list as tokens without source lines, with the plain text as content', () => {
    const env: Record<string, unknown> = { bibliography: bib };
    const doc = parseDoc(qmd, 'See @gelman2013.\n', env);
    const i = doc.tokens.findIndex((t) => t.type === 'paragraph_open' && t.attrGet('id') === 'ref-gelman2013');
    const [open, inline, close] = doc.tokens.slice(i, i + 3);
    expect([open.type, inline.type, close.type]).toEqual(['paragraph_open', 'inline', 'paragraph_close']);
    expect(open.attrGet('class')).toBe('csl-entry');
    expect(open.map).toBeNull();
    expect(inline.content).toBe('Gelman, Andrew, John B. Carlin, and Hal S. Stern. 2013. Bayesian Data Analysis. 3rd ed. Boca Raton: CRC Press.');
    expect(inline.children!.map((t) => t.type)).toEqual(['text', 'em_open', 'text', 'em_close', 'text']);
  });

  it('puts the list in the #refs div, and titles the heading from reference-section-title', () => {
    const inDiv = render('# Intro\n\nSee @gelman2013.\n\n# Bibliography\n\n::: {#refs}\n:::\n\n# Appendix\n\nMore.\n');
    expect(inDiv).not.toContain('<h2>References</h2>');
    expect(inDiv).toMatch(/<h1>Bibliography<\/h1>\n<div id="refs"[^>]*>\n<p id="ref-gelman2013" class="csl-entry">[^<]*<em>Bayesian Data Analysis<\/em>[^<]*<\/p>\n<\/div>\n<h1>Appendix<\/h1>/);
    expect(render('---\nreference-section-title: Works cited\n---\n\nSee @gelman2013.\n')).toContain('<h2>Works cited</h2>');
  });

  it('shows no list when it is suppressed, without a bibliography, or when nothing is cited', () => {
    const suppressed = render('---\nsuppress-bibliography: true\n---\n\nSee @smith2020a and @smith2020b.\n');
    expect(suppressed).not.toContain('csl-entry');
    expect(suppressed).not.toContain('<h2>References</h2>');
    // The citations still tell the two entries apart, but don't link to a list that isn't there.
    expect(text(suppressed)).toContain('See Smith and Doe (2020a) and Smith and Doe (2020b).');
    expect(suppressed).not.toContain('href="#ref-');
    const env: Record<string, unknown> = {};
    expect(qmd.renderer.render(parseDoc(qmd, 'See @gelman2013.\n', env).tokens, qmd.options, env)).not.toContain('References');
    expect(render('No citations.\n')).not.toContain('References');
    expect(render('Only @nobody.\n')).not.toContain('References');
    expect(render('::: {#refs}\n:::\n')).not.toContain('csl-entry');
  });

  it('lists the entries of nocite, and every entry for @*', () => {
    const one = render('---\nnocite: |\n  @garcia2019, @nobody\n---\n\nSee @gelman2013.\n');
    expect(entries(one).map((e) => e.key)).toEqual(['garcia2019', 'gelman2013']);
    const all = render('---\nnocite: "@*"\n---\n\nText.\n');
    expect(entries(all)).toHaveLength(bib.size);
    expect(entries(all).map((e) => e.key)).toContain('uncited2000');
  });

  it('counts the citations of an included file, which adds no list of its own', () => {
    const ctx: QuartoContext = {
      path: '/p/doc.qmd',
      includes: new Map([['/p/_part.qmd', 'From the part, @smith2020a.\n']]),
      resolveInclude: (_from, arg) => `/p/${arg}`,
    };
    const html = render('See @smith2020b.\n\n{{< include _part.qmd >}}\n', bib, ctx);
    expect(entries(html).map((e) => e.key)).toEqual(['smith2020a', 'smith2020b']);
    expect(html.match(/<h2>References<\/h2>/g)).toHaveLength(1);
    // The included file shows the final text of its citation.
    expect(html).toContain('<div class="qinclude"><div class="qinclude-label">Included from <code>_part.qmd</code></div><p>From the part, <span class="cite" title="@smith2020a"><a href="#ref-smith2020a">Smith and Doe (2020a)</a></span>.</p>');
  });

  it('shows the list in the preview, after the document', () => {
    const p = previewMarkdown(qmd, 'See @gelman2013.\n', options);
    expect(p.rows.some((r) => r.includes('<p id="ref-gelman2013" class="csl-entry">'))).toBe(true);
  });
});

describe('the reference list in a diff', () => {
  it('adds the entry of a new citation, and lines up the others', () => {
    const r = diffMarkdown(qmd, 'See @gelman2013.\n', 'See @gelman2013 and @smith2020b.\n', options);
    const all = rows(r.html);
    const added = all.filter((x) => x.status === 'ins');
    expect(added).toHaveLength(1);
    expect(added[0].right).toContain('<p id="ref-smith2020b" class="csl-entry b-ins">');
    // The entry has no source lines, so the row has none either.
    expect(added[0].attrs).not.toContain('data-b');
    expect(all.find((x) => x.right.includes('id="ref-gelman2013"'))!.status).toBe('eq');
  });

  it('marks the changed words of an entry', () => {
    // A second citation of the same authors and year: the entry already listed becomes 2020b.
    const r = diffMarkdown(qmd, 'See @smith2020b.\n', 'See @smith2020b and @smith2020a.\n', options);
    const changed = rows(r.html).filter((x) => x.status !== 'eq');
    expect(changed.map((x) => x.status)).toEqual(['chg', 'ins', 'chg']);
    const zebras = changed[2];
    expect(zebras.left).toContain('<p id="ref-smith2020b" class="csl-entry">Smith, Jane, and John Doe. <span class="x-del">2020</span>.');
    expect(zebras.right).toContain('<p id="ref-smith2020b" class="csl-entry">Smith, Jane, and John Doe. <span class="x-ins">2020b</span>.');
    // The rest of the entry, its italics and its link are not marked.
    expect(zebras.right).toContain('“Zebras in Africa.” <em>Journal of Things</em> 12 (3): 45–67. <a href="https://doi.org/10.1234/zebra">https://doi.org/10.1234/zebra</a>.</p>');
    expect(changed[1].right).toContain('<p id="ref-smith2020a" class="csl-entry b-ins">');
  });

  it('shows no change when the citations are the same', () => {
    const r = diffMarkdown(qmd, 'See @smith2020b.\n\nMore.\n', 'See @smith2020b.\n\nMore text.\n', options);
    expect(rows(r.html).filter((x) => x.status !== 'eq')).toHaveLength(1);
  });
});
