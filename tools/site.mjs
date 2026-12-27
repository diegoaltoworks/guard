/**
 * Builds the docs site into _site: one page, its diagrams, its fonts and its icons.
 * Run: npm run site. GitHub Pages runs it for you: see .github/workflows/pages.yml.
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { Marked } from 'marked';
const R = new URL('..', import.meta.url).pathname;
const OUT = join(R, '_site');
const HOME = 'https://diegoaltoworks.github.io/guard/';
const REPO = 'https://github.com/diegoaltoworks/guard';
/** Files that are not pages open on GitHub. `--local` leaves them as plain text. */
const local = process.argv.includes('--local');
const G = [
  [
    'Start',
    [
      'README.md',
      ...['getting-started', 'how-it-works', 'strategies-and-limits', 'escalation'].map(
        (x) => `docs/${x}.md`,
      ),
    ],
  ],
  [
    'Guides',
    [
      'README',
      'choose-a-flow',
      'protect-a-write',
      'protect-an-email-change',
      'protect-a-login-or-lookup',
      'choose-what-to-pass',
      'work-without-a-challenge',
      'build-the-client',
      'handle-every-flow',
      'carry-the-challenge',
      'change-rules-live',
      'vary-rules-by-request',
      'run-guard-as-a-service',
      'run-several-copies',
      'write-a-challenge',
      'local-issuer-remote-delivery',
      'remote-issuer',
      'write-a-storage-adapter',
      'use-rate-limiter-flexible',
    ].map((x) => `docs/guides/${x}.md`),
  ],
  [
    'Reference',
    [
      'README',
      'api',
      'configuration',
      'storage',
      'challenges',
      'guard-service',
      'adapters',
      'metrics',
      'types',
      'every-path',
      'glossary',
    ].map((x) => `docs/reference/${x}.md`),
  ],
  [
    'Example code',
    [
      'quickstart',
      'change-email',
      'login',
      'order',
      'server',
      'client',
      'own-challenge',
      'remote-services',
      'guard-service',
      'registry',
      'env',
    ].map((x) => `examples/${x}.ts`),
  ],
  [
    'Project',
    [
      'SECURITY.md',
      'CHANGELOG.md',
      'CONTRIBUTING.md',
      'src/README.md',
      'docs/README.md',
      'docs/decisions/README.md',
      ...readdirSync(R + 'docs/decisions')
        .filter((f) => f !== 'README.md')
        .sort()
        .map((f) => 'docs/decisions/' + f),
    ],
  ],
];
const NAMES = {
  'README.md': 'Overview',
  'docs/README.md': 'All the documentation',
  'docs/guides/README.md': 'All guides',
  'docs/reference/README.md': 'All reference pages',
  'docs/decisions/README.md': 'Decision records',
  'src/README.md': 'Inside the source',
};
const id = (f) =>
  ({
    'README.md': 'overview',
    'docs/README.md': 'docs',
    'docs/guides/README.md': 'guides',
    'docs/reference/README.md': 'reference',
    'docs/decisions/README.md': 'decisions',
    'src/README.md': 'source',
  })[f] ??
  (f.startsWith('examples/')
    ? 'example-'
    : f.includes('/decisions/')
      ? 'decision-'
      : f.includes('/reference/')
        ? 'ref-'
        : '') +
    f
      .split('/')
      .pop()
      .replace(/\.\w+$/, '')
      .toLowerCase();
const all = G.flatMap((g) => g[1]);
const esc = (s) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
const safe = (s) => s.replace(/^-+/, '');
const svg = (f) => 'data:image/svg+xml;base64,' + readFileSync(f).toString('base64');
function page(f) {
  const text = readFileSync(R + f, 'utf8').replace(
    /<p align="center">\s*<img[^>]*assets\/brand[^>]*>\s*<\/p>\s*/g,
    '',
  );
  const d = id(f);
  if (f.endsWith('.ts'))
    return {
      d,
      title: f.split('/').pop(),
      html: `<h1>${f.split('/').pop()}</h1><pre><code>${esc(text)}</code></pre>`,
      words: text.split(/\s+/).length,
    };
  let title = NAMES[f];
  const link = (h) => {
    if (/^(https?|mailto):/.test(h)) return h;
    const [p, a] = h.split('#');
    let t = p ? normalize(join(dirname(f), p)) : f;
    if (!all.includes(t) && all.includes(join(t, 'README.md'))) t = join(t, 'README.md');
    if (!all.includes(t)) return local ? null : `${REPO}/blob/main/${t}`;
    return '#' + id(t) + (a ? '--' + safe(a) : '');
  };
  const m = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth, text: raw }) {
        const plain = this.parser.parseInline(tokens).replace(/^[^\p{L}\p{N}<"`]+/u, '');
        if (depth === 1) {
          title ??= plain.replace(/<[^>]+>/g, '');
          return `<h1>${plain}</h1>`;
        }
        return `<h${depth} id="${d}--${safe(slug(raw))}">${plain}</h${depth}>`;
      },
      link({ href, tokens }) {
        const h = link(href);
        const t = this.parser.parseInline(tokens);
        return h ? `<a href="${esc(h)}">${t}</a>` : t;
      },
      code({ text }) {
        return `<pre tabindex="0"><code>${esc(text)}</code></pre>`;
      },
    },
  });
  let html = m.parse(text);
  html = html.replace(
    /<p><img src="[^"]*diagrams\/png\/overview-(\w+)\.png" alt="([^"]*)"><\/p>/g,
    (_, n, alt) =>
      `<figure><div class="scroll" tabindex="0"><img class="l" alt="${alt}" src="${svg(R + `assets/diagrams/${n}-light.svg`)}"><img class="d" alt="${alt}" src="${svg(R + `assets/diagrams/${n}-dark.svg`)}"></div><figcaption>Swipe sideways to see it all</figcaption></figure>`,
  );
  html = html.replace(/<table>([\s\S]*?)<\/table>/g, (t) =>
    (t.match(/<th[ >]/g) ?? []).length > 2 ? t.replace('<table>', '<table class="stack">') : t,
  );
  html = html.replace(
    /<p><img src="[^"]*assets\/paths\/([^"]+)" alt="([^"]*)"><\/p>/g,
    (_, n, alt) =>
      `<figure class="map"><div class="scroll"><button aria-label="Zoom: ${alt}"><img loading="lazy" width="1360" height="1560" alt="${alt}" src="paths/${n}"></button></div><small>Tap to zoom, tap again to fit</small></figure>`,
  );
  if (f.includes('every-path')) {
    let jump = '';
    for (const m of html.matchAll(/<h([23]) id="([^"]+)">(.*?)<\/h/g))
      jump +=
        m[1] === '2'
          ? `${jump ? '</ul>' : ''}<p><b>${m[3]}</b></p><ul>`
          : `<li><a href="#${m[2]}">${m[3]}</a></li>`;
    html = html.replace(
      /<h2 /,
      `<details open><summary><b>Jump to a path</b></summary>${jump}</ul></details><h2 `,
    );
  }
  html = html
    .replace(/(<a [^>]*>)?<img [^>]*src="https?:[^>]*>(<\/a>)?/g, '')
    .replace(/<p>\s*<\/p>/g, '');
  return { d, title: title ?? f, html, words: text.split(/\s+/).length };
}
const P = Object.fromEntries(all.map((f) => [f, page(f)]));
const min = (w) => Math.max(1, Math.round(w / 220)) + ' min';
const toc = G.map(
  ([g, fs]) =>
    `<section><h2>${g}</h2><ul>${fs.map((f) => `<li><a href="#${P[f].d}"><span>${P[f].title}</span><small>${min(P[f].words)}</small></a></li>`).join('')}</ul></section>`,
).join('');
const arts = all
  .map((f, i) => {
    const n = P[all[i + 1]];
    return `<article id="${P[f].d}" data-title="${esc(P[f].title.replace(/&\w+;/g, ''))}">${P[f].html}<nav>${n ? `<a class="next" href="#${n.d}">Next: ${n.title}</a>` : ''}<a href="#contents">All pages</a></nav></article>`;
  })
  .join('\n');
const fonts = [
  ...[400, 600, 700, 800, 900].map((w) => ['Overpass', 'overpass', w]),
  ...[400, 600].map((w) => ['Overpass Mono', 'overpass-mono', w]),
];
const out = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Guard docs</title>
<meta name="claude:search" content="The documentation for Guard, a TypeScript package that decides whether an action may run. A contents page links to guides, concepts, reference, example code and decision records, and a map of every decision path, each opened as its own page for reading on a phone. Yellow and black road-sign look. Also called a docs site, manual or handbook.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="Gate what matters. A check before every action, and a code for the ones that matter.">
<meta property="og:title" content="Guard"><meta property="og:description" content="Gate what matters."><meta property="og:type" content="website">
<meta property="og:url" content="${HOME}"><meta property="og:image" content="${HOME}social.png"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="icon.svg" type="image/svg+xml"><link rel="icon" href="icon-32.png" sizes="32x32"><link rel="apple-touch-icon" href="icon-180.png">
<style>
${fonts.map(([family, file, weight]) => `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(fonts/${file}-latin-${weight}-normal.woff2) format('woff2')}`).join('\n')}
:root{color-scheme:light dark;--bg:light-dark(#fff,#16181d);--ink:light-dark(#16181d,#f1efe8);--dim:light-dark(#555a64,#b3b7c0);--line:light-dark(#d9d6cb,#383c45);--code:light-dark(#f5f3ec,#22252c);--link:light-dark(#7a5000,#f6be17);--y:#f6be17}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}html{scroll-padding-top:64px;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 Overpass,system-ui,sans-serif;overflow-x:clip}
a{color:var(--link);text-underline-offset:3px}a:focus-visible,[tabindex]:focus-visible{outline:3px solid var(--link);outline-offset:2px}
code{font:.88em/1.5 'Overpass Mono',ui-monospace,monospace;background:var(--code);border-radius:4px;padding:1px 4px;overflow-wrap:anywhere}
pre{overflow-x:auto;background:var(--code);border-radius:8px;padding:14px;margin:20px 0}pre code{font-size:13.5px;background:none;padding:0;overflow-wrap:normal}
#bar{position:sticky;top:0;z-index:2;background:#16181d;color:#fff;display:flex;align-items:center;gap:16px;padding:0 16px;height:52px}
#bar a{color:var(--y);font-weight:700;line-height:52px;text-decoration:none;flex:none}#bar span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:15px}
article,.toc{max-width:760px;margin:0 auto;padding:28px 16px 72px}
h1{font-size:clamp(34px,8vw,48px);font-weight:900;line-height:1.05;letter-spacing:-.015em;margin:0 0 20px;overflow-wrap:anywhere}
h2{font-size:26px;font-weight:800;line-height:1.15;margin:44px 0 12px}h3{font-size:20px;font-weight:800;line-height:1.25;margin:32px 0 8px}
p,ul,ol{margin:0 0 16px}ul,ol{padding-left:24px}li{margin:6px 0}li:has(>input){list-style:none;margin-left:-22px}
blockquote{margin:20px 0;padding:14px 16px;background:var(--code);border-radius:8px}blockquote p:last-child{margin:0}
table{border-collapse:collapse;width:100%;margin:20px 0;font-size:15px}th,td{text-align:left;vertical-align:top;padding:10px 12px 10px 0;border-bottom:1px solid var(--line)}th{border-bottom:2px solid var(--ink)}
figure{margin:24px 0}figure .scroll{overflow-x:auto;border:1px solid var(--line);border-radius:8px}figure img{display:block;width:100%;min-width:680px}figcaption{display:none;font-size:14px;color:var(--dim);margin-top:6px}
.d{display:none!important}@media(prefers-color-scheme:dark){:root:not([data-theme=light]) .d{display:block!important}:root:not([data-theme=light]) .l{display:none}}:root[data-theme=dark] .d{display:block!important}:root[data-theme=dark] .l{display:none}
.map .scroll{background:#fff}.map button{display:block;border:0;padding:0;background:none;width:100%;cursor:zoom-in}.map img{min-width:0;height:auto}.map.big button{width:1200px;cursor:zoom-out}.map small{color:var(--dim)}
summary{cursor:pointer;padding:10px 0}
article nav{display:flex;flex-wrap:wrap;gap:12px;margin-top:48px}article nav a{padding:12px 18px;border:2px solid var(--ink);border-radius:8px;color:var(--ink);font-weight:700;text-decoration:none}article nav .next{background:var(--y);border-color:var(--y);color:#16181d}
@media(max-width:700px){figcaption{display:block}}
@media(max-width:600px){.stack thead{display:none}.stack tr{display:grid;padding-block:12px;border-bottom:1px solid var(--line)}.stack td{border:0;padding:3px 0 3px 7em;display:flow-root}.stack td::before{content:attr(data-l);float:left;width:6.5em;margin-left:-7em;color:var(--dim);font-weight:600}.stack td:empty{display:none}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body>
<style>#hero{border-bottom:12px solid #16181d;background:var(--y);color:#16181d;overflow:hidden}#hero div{max-width:760px;margin:0 auto;padding:32px 16px 0}#hero h1{font-size:clamp(64px,20vw,120px);margin:0 0 12px}#hero p{font-size:20px;line-height:1.35;max-width:24em}#hero .tag{font-size:clamp(26px,6vw,34px);font-weight:700;line-height:1.15;margin:0 0 10px}#hero a{display:inline-block;background:#16181d;color:#fff;font-weight:700;text-decoration:none;padding:12px 18px;border-radius:8px}#hero svg{display:block;width:auto;max-width:none;height:clamp(96px,14vw,136px);margin-top:12px}
.toc h2{margin-top:28px}.toc ul{list-style:none;padding:0;border-top:2px solid var(--ink)}.toc li{margin:0;border-bottom:1px solid var(--line)}.toc a{display:flex;justify-content:space-between;gap:16px;align-items:baseline;padding:12px 0;color:var(--ink);text-decoration:none;font-weight:600}.toc small{flex:none;color:var(--dim);font-size:14px;font-weight:400}</style>
<div id="contents"><header id="hero"><div><h1>Guard</h1><p class="tag">Gate what matters.</p><p>A check before every action, and a code for the ones that matter.</p><a id="go" href="#overview">Start here</a>
<svg viewBox="40 0 2400 158" aria-hidden="true"><path d="M48 40h64a8 8 0 0 1 8 8v110H40V48a8 8 0 0 1 8-8Z" fill="#16181d"/><path d="M80 62H2440v38H80Z" fill="#fff"/><path fill="#c8321e" d="${Array.from({ length: 24 }, (_, i) => `M${130 + i * 100} 62h50l-24 38h-50Z`).join('')}"/><path d="M80 92H2440v8H80Z" fill="#000" opacity=".16"/><circle cx="80" cy="81" r="25" fill="#16181d"/><circle cx="80" cy="81" r="17" fill="#f6be17"/><circle cx="80" cy="81" r="6" fill="#16181d"/></svg></div></header>
<main class="toc">${toc}</main></div>
<div id="bar" hidden><a href="#contents">Contents</a><span></span></div>
${arts}
<script>{
for(const c of document.querySelectorAll('.stack td'))c.dataset.l=c.closest('table').rows[0].cells[c.cellIndex].textContent;
for(const b of document.querySelectorAll('.map button'))b.onclick=e=>{const f=b.closest('.map'),s=b.parentElement,x=e.offsetX/b.offsetWidth,y=e.offsetY;f.classList.toggle('big');if(f.classList.contains('big')){const g=b.offsetWidth/s.offsetWidth;s.scrollLeft=x*1200-s.offsetWidth/2;scrollBy(0,y*(g-1))}};
const home=document.getElementById('contents'),bar=document.getElementById('bar'),go=document.getElementById('go'),arts=[...document.querySelectorAll('article')],pos={};let cur='';
const resume=()=>{try{const a=arts.find(x=>x.id===localStorage.getItem('guard-docs-last'));if(a){go.href='#'+a.id;go.textContent='Continue: '+a.dataset.title}}catch{}};
const show=()=>{let h='';try{h=decodeURIComponent(location.hash.slice(1))}catch{}
 const a=arts.find(x=>x.id===h.split('--')[0]);const next=a?a.id:'';const same=next===cur;cur=next;
 home.hidden=!!a;bar.hidden=!a;for(const x of arts)x.hidden=x!==a;
 if(a){bar.lastElementChild.textContent=a.dataset.title;try{localStorage.setItem('guard-docs-last',a.id)}catch{}}else resume();
 const t=h.includes('--')&&document.getElementById(h);if(t)t.scrollIntoView();else if(!same||!h.includes('--'))scrollTo(0,0)};
addEventListener('hashchange',show);show();
}</script></body></html>`;

rmSync(OUT, { recursive: true, force: true });
for (const dir of ['paths', 'fonts']) mkdirSync(join(OUT, dir), { recursive: true });
writeFileSync(join(OUT, 'index.html'), out);
writeFileSync(join(OUT, '.nojekyll'), '');
cpSync(join(R, 'assets/paths'), join(OUT, 'paths'), { recursive: true });
for (const f of ['icon.svg', 'icon-32.png', 'icon-180.png', 'social.png'])
  cpSync(join(R, 'assets/brand', f), join(OUT, f));
for (const [, file, weight] of fonts)
  cpSync(
    join(R, `node_modules/@fontsource/${file}/files/${file}-latin-${weight}-normal.woff2`),
    join(OUT, `fonts/${file}-latin-${weight}-normal.woff2`),
  );

// A link to a page that isn't there, or a page nobody listed, should stop the build.
const ids = new Set([...out.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
const missing = [
  ...[...out.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]).filter((h) => !ids.has(h)),
  ...readdirSync(R + 'docs', { recursive: true }).filter(
    (f) => f.endsWith('.md') && !all.includes('docs/' + f),
  ),
];
if (missing.length) {
  console.error('missing:', missing);
  process.exit(1);
}
console.log(`${all.length} pages in _site`);
