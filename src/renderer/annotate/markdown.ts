import { h } from '../dom';

/** `code`, **bold** and *emphasis*. */
function inline(text: string): (Node | string)[] {
  return text.split(/(`[^`]+`|\*\*.+?\*\*|(?<!\w)\*[^*\s][^*]*\*)/).filter(Boolean).map((piece) => {
    if (/^`.+`$/.test(piece)) return h('code', {}, piece.slice(1, -1));
    if (/^\*\*.+\*\*$/.test(piece)) return h('strong', {}, ...inline(piece.slice(2, -2)));
    if (/^\*.+\*$/.test(piece)) return h('em', {}, piece.slice(1, -1));
    return piece;
  });
}

const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

function block(lines: string[]): HTMLElement {
  const heading = /^(#+)\s+(.*)$/.exec(lines[0]);
  // the page has its own h1 and h2
  if (heading) return h(heading[1].length < 3 ? 'h3' : 'h4', {}, ...inline(heading[2]));
  if (lines[0].startsWith('|')) {
    const [head, , ...rows] = lines.map(cells);
    return h('table', {},
      h('thead', {}, h('tr', {}, ...head.map((c) => h('th', {}, ...inline(c))))),
      h('tbody', {}, ...rows.map((row) => h('tr', {}, ...row.map((c) => h('td', {}, ...inline(c)))))));
  }
  if (lines[0].startsWith('- ')) return h('ul', {}, ...lines.map((l) => h('li', {}, ...inline(l.slice(2)))));
  return h('p', {}, ...inline(lines.join(' ')));
}

/** Shows the Markdown that the rubric uses: headings, paragraphs, one-line list items and tables. */
export function markdown(source: string): HTMLElement[] {
  // a heading is a block of its own, also without an empty line after it
  return source.replace(/^(#+ .*)$/gm, '\n$1\n').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean)
    .map((b) => block(b.split('\n')));
}
