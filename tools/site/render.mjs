/** Turns one file into the HTML of one page. */
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { Marked } from 'marked';
import { FILES, NAMES, ROOT, buildPageId } from './pages.mjs';

const REPO = 'https://github.com/diegoaltoworks/guard';
/** Files that are not pages open on GitHub. `--local` leaves them as plain text. */
const local = process.argv.includes('--local');

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ENTITIES[c]);

/** GitHub's own rule for the address of a heading. */
const slug = (heading) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
/** An address uses `--` between the page and the heading, so a heading can't start with one. */
const withoutDashes = (anchor) => anchor.replace(/^-+/, '');

export function render(file) {
  const text = readFileSync(ROOT + file, 'utf8');
  const page = file.endsWith('.ts') ? renderCode(file, text) : renderMarkdown(file, text);
  return {
    id: buildPageId(file),
    minutes: Math.max(1, Math.round(text.split(/\s+/).length / 220)),
    ...page,
  };
}

function renderCode(file, text) {
  const title = file.split('/').pop();
  return { title, html: `<h1>${title}</h1><pre><code>${escapeHtml(text)}</code></pre>` };
}

function renderMarkdown(file, text) {
  let title = NAMES[file];
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth, text: raw }) {
        const html = this.parser.parseInline(tokens).replace(/^[^\p{L}\p{N}<"`]+/u, '');
        if (depth === 1) {
          title ??= html.replace(/<[^>]+>/g, '');
          return `<h1>${html}</h1>`;
        }
        return `<h${depth} id="${buildPageId(file)}--${withoutDashes(slug(raw))}">${html}</h${depth}>`;
      },
      link({ href, tokens }) {
        const target = addressOf(href, file);
        const html = this.parser.parseInline(tokens);
        return target ? `<a href="${escapeHtml(target)}">${html}</a>` : html;
      },
      code: ({ text }) => `<pre tabindex="0"><code>${escapeHtml(text)}</code></pre>`,
    },
  });
  const steps = [diagrams, stackedTables, pathMaps, withoutBadges];
  if (file.includes('every-path')) steps.push(withPathList);
  const html = steps.reduce((page, step) => step(page), marked.parse(withoutLogo(text)));
  return { title: title ?? file, html };
}

/** Where a link in `file` leads: inside the site, to GitHub, or nowhere. */
function addressOf(href, file) {
  if (/^(https?|mailto):/.test(href)) return href;
  const [path, anchor] = href.split('#');
  let target = path ? normalize(join(dirname(file), path)) : file;
  const index = join(target, 'README.md');
  if (!FILES.includes(target) && FILES.includes(index)) target = index;
  if (!FILES.includes(target)) return local ? null : `${REPO}/blob/main/${target}`;
  return `#${buildPageId(target)}${anchor ? `--${withoutDashes(anchor)}` : ''}`;
}

const withoutLogo = (markdown) =>
  markdown.replace(/<p align="center">\s*<img[^>]*assets\/brand[^>]*>\s*<\/p>\s*/g, '');

const withoutBadges = (html) =>
  html.replace(/(<a [^>]*>)?<img [^>]*src="https?:[^>]*>(<\/a>)?/g, '').replace(/<p>\s*<\/p>/g, '');

/** The PNG diagrams become SVG, one for light and one for dark. */
const diagrams = (html) =>
  html.replace(
    /<p><img src="[^"]*diagrams\/png\/overview-(\w+)\.png" alt="([^"]*)"><\/p>/g,
    (_, name, alt) => {
      const image = (theme) =>
        `<img class="${theme}-only" alt="${alt}" src="${inlined(`assets/diagrams/${name}-${theme}.svg`)}">`;
      return `<figure><div class="scroll" tabindex="0">${image('light')}${image('dark')}</div><figcaption>Swipe sideways to see it all</figcaption></figure>`;
    },
  );
const inlined = (file) =>
  `data:image/svg+xml;base64,${readFileSync(ROOT + file).toString('base64')}`;

/** Wide tables become a list on a phone. */
const stackedTables = (html) =>
  html.replace(/<table>[\s\S]*?<\/table>/g, (table) =>
    (table.match(/<th[ >]/g) ?? []).length > 2
      ? table.replace('<table>', '<table class="stack">')
      : table,
  );

const pathMaps = (html) =>
  html.replace(
    /<p><img src="[^"]*assets\/paths\/([^"]+)" alt="([^"]*)"><\/p>/g,
    (_, file, alt) =>
      `<figure class="map"><div class="scroll"><button aria-label="Zoom: ${alt}"><img loading="lazy" width="1360" height="1560" alt="${alt}" src="paths/${file}"></button></div><small>Tap to zoom, tap again to fit</small></figure>`,
  );

/** A list of every heading, before the first one. */
function withPathList(html) {
  const groups = [];
  for (const [, depth, id, heading] of html.matchAll(/<h([23]) id="([^"]+)">(.*?)<\/h/g)) {
    if (depth === '2') groups.push({ heading, links: [] });
    else groups.at(-1).links.push(`<li><a href="#${id}">${heading}</a></li>`);
  }
  const list = groups.map(
    ({ heading, links }) => `<p><b>${heading}</b></p><ul>${links.join('')}</ul>`,
  );
  return html.replace(
    /<h2 /,
    `<details open><summary><b>Jump to a path</b></summary>${list.join('')}</details><h2 `,
  );
}
