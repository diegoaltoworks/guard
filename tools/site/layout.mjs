/** The one HTML document that holds every page. style.css and browser.js go inside it. */
import { readFileSync } from 'node:fs';
import { GROUPS } from './pages.mjs';
import { escapeHtml } from './render.mjs';

const HOME = 'https://diegoaltoworks.github.io/guard/';
const beside = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

export const FONTS = [
  ...[400, 600, 700, 800, 900].map((weight) => ({ family: 'Overpass', weight })),
  ...[400, 600].map((weight) => ({ family: 'Overpass Mono', weight })),
].map(({ family, weight }) => {
  const name = family.toLowerCase().replace(' ', '-');
  return { family, weight, name, file: `${name}-latin-${weight}-normal.woff2` };
});

const fontFaces = FONTS.map(
  ({ family, weight, file }) =>
    `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(fonts/${file}) format('woff2')}`,
).join('\n');

const stripes = Array.from({ length: 24 }, (_, i) => `M${130 + i * 100} 62h50l-24 38h-50Z`);
const barrier = `<svg viewBox="40 0 2400 158" aria-hidden="true">
<path d="M48 40h64a8 8 0 0 1 8 8v110H40V48a8 8 0 0 1 8-8Z" fill="#16181d"/>
<path d="M80 62H2440v38H80Z" fill="#fff"/>
<path fill="#c8321e" d="${stripes.join('')}"/>
<path d="M80 92H2440v8H80Z" fill="#000" opacity=".16"/>
<circle cx="80" cy="81" r="25" fill="#16181d"/>
<circle cx="80" cy="81" r="17" fill="#f6be17"/>
<circle cx="80" cy="81" r="6" fill="#16181d"/>
</svg>`;

const head = () => `<meta charset="utf-8">
<title>Guard docs</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="Gate what matters. A check before every action, and a code for the ones that matter.">
<meta property="og:title" content="Guard">
<meta property="og:description" content="Gate what matters.">
<meta property="og:type" content="website">
<meta property="og:url" content="${HOME}">
<meta property="og:image" content="${HOME}social.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="icon" href="icon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="icon-180.png">
<style>
${fontFaces}
${beside('style.css')}</style>`;

const contents = (pages) =>
  GROUPS.map(([group, files]) => {
    const items = files.map((file) => {
      const { id, title, minutes } = pages.get(file);
      return `<li><a href="#${id}"><span>${title}</span><small>${minutes} min</small></a></li>`;
    });
    return `<section><h2>${group}</h2><ul>${items.join('')}</ul></section>`;
  }).join('');

const article = ({ id, title, html }, next) => {
  const plain = escapeHtml(title.replace(/&\w+;/g, ''));
  const onward = next ? `<a class="next" href="#${next.id}">Next: ${next.title}</a>` : '';
  return `<article id="${id}" data-title="${plain}">${html}<nav>${onward}<a href="#contents">All pages</a></nav></article>`;
};

/** `pages` is a map from a file to its rendered page, in order. */
export function layout(pages) {
  const list = [...pages.values()];
  return `<!DOCTYPE html>
<html lang="en">
<head>
${head()}
</head>
<body>
<div id="contents">
<header id="hero"><div>
<h1>Guard</h1>
<p class="tag">Gate what matters.</p>
<p>A check before every action, and a code for the ones that matter.</p>
<a id="go" href="#overview">Start here</a>
${barrier}
</div></header>
<main class="toc">${contents(pages)}</main>
</div>
<div id="bar" hidden><a href="#contents">Contents</a><span></span></div>
${list.map((page, i) => article(page, list[i + 1])).join('\n')}
<script type="module">
${beside('browser.js')}</script>
</body>
</html>
`;
}
