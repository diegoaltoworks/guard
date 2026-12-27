/** Draws the whole map, then once more for each path. Run: npm run diagrams */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { calls, groups, paths } from './map.mjs';

const ink = '#16181d';
const dim = '#5b616c';
const lit = '#1240e0';
const tone = {
  allowed: ['#dff3ea', '#0b6b4b'],
  challenge: ['#fff0c2', '#7a5000'],
  wait: ['#ffe3cf', '#9a4310'],
  stop: ['#fbd9d6', '#a01f17'],
  next: ['#eceef1', '#4b515b'],
};
const words = {
  allowed: 'allowed',
  challenge: 'denied, challenge',
  wait: 'denied, wait',
  stop: 'denied',
  next: 'go on',
};
const sans = `font-family="Helvetica, Arial, 'Liberation Sans', sans-serif"`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (x, y, s, size = 14, fill = ink, more = '') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${sans} ${more}>${esc(s)}</text>`;
const W = 1360;
const BOX = 224;
const PILL = 340;
const TOP = 126;
const place = { request: [40, 0], respond: [716, 0], redeem: [716, 0], report: [716, 0] };

// Work out where everything goes, once.
const nodes = {};
let bottom = 0;
let action;
function column(name, y) {
  const [x] = place[name];
  nodes[name] = { x, y, w: BOX, h: 44, head: true };
  y += 44 + 20;
  for (const [row, , , exits] of calls[name].rows) {
    const h = Math.max(44, exits.length * 32 - 6);
    nodes[`${name}/${row}`] = { x, y, w: BOX, h: 44 };
    exits.forEach(([id], i) => {
      nodes[`${name}/${row}.${id}`] = { x: x + BOX + 28, y: y + i * 32, w: PILL, h: 26 };
    });
    y += h + 20;
  }
  bottom = Math.max(bottom, y);
  return y;
}
column('request', TOP);
let y = column('respond', TOP);
y = column('redeem', y + 10);
action = { x: 716, y: y + 4, w: BOX, h: 44 };
column('report', y + 74);
const H = bottom + 14;
const all = Object.entries(calls).flatMap(([c, { rows }]) =>
  rows.flatMap(([r, , , exits]) =>
    exits.map((e) => ({ c, r, key: `${c}/${r}.${e[0]}`, result: e[2] })),
  ),
);

const line = (d, on, arrow = true) =>
  `<path d="${d}" fill="none" stroke="${on ? lit : '#8d95a1'}" stroke-width="${on ? 3.5 : 1.3}" stroke-linejoin="round" ${arrow ? `marker-end="url(#${on ? 'on' : 'off'})"` : ''}/>`;
/** From an exit to the start of the next call. */
function link(from, to) {
  const a = nodes[from];
  const b = to === 'action' ? action : nodes[to];
  const my = a.y + 13;
  if (from.startsWith('request/')) {
    const x = to === 'respond' ? 656 : 684;
    return `M ${a.x + a.w} ${my} H ${x} V ${b.y + 22} H ${b.x - 3}`;
  }
  const x = to === 'respond' ? 1338 : 1322;
  return `M ${a.x + a.w} ${my} H ${x} V ${b.y + 22} H ${b.x + b.w + 3}`;
}
const targets = (c, result) =>
  (c === 'request'
    ? { challenge: 'respond', allowed: 'redeem' }
    : c === 'respond'
      ? { challenge: 'respond', allowed: 'redeem' }
      : c === 'redeem'
        ? { allowed: 'action' }
        : {})[result];

function draw(path) {
  const on = new Set();
  const shadow = new Set();
  const links = new Set();
  const spine = new Set();
  const badge = {};
  path?.steps.forEach(([c, exit, , more = {}], i) => {
    on.add(c);
    const rows = calls[c].rows.map((r) => r[0]);
    const last = rows.indexOf(exit.split('.')[0]);
    rows.slice(0, last + 1).forEach((r) => {
      on.add(`${c}/${r}`);
      spine.add(`${c}/${r}`);
    });
    if (more.shadow)
      rows.slice(last + 1, rows.indexOf(more.shadow) + 1).forEach((r) => shadow.add(`${c}/${r}`));
    for (const v of more.via ?? []) on.add(`${c}/${v}`);
    const key = `${c}/${exit}`;
    on.add(key);
    (badge[key] ??= []).push(i + 1);
    const result = all.find((e) => e.key === key).result;
    const next = path.steps[i + 1]?.[0];
    if (c === 'redeem' && result === 'allowed') {
      on.add('action');
      links.add(`${key}>action`);
    }
    if (next === 'report') {
      on.add('action');
      links.add('action>report');
      links.add(`${key}>redeem`);
    } else if (next && next === targets(c, result)) links.add(`${key}>${next}`);
  });
  // Without a redeem call, a login goes straight from allowed to your own check.
  const direct = path?.steps[1]?.[0] === 'report';
  if (direct) links.delete([...links].find((l) => l.endsWith('>redeem')));
  const seen = (k) => !path || on.has(k);
  const fade = (k, s) => (seen(k) ? s : `<g opacity="${shadow.has(k) ? 0.75 : 0.2}">${s}</g>`);
  const low = [];
  const high = [];
  const put = (isOn, s) =>
    (isOn ? high : low).push(path && !isOn ? `<g opacity="0.2">${s}</g>` : s);

  for (const { c, key, result } of all) {
    const to = targets(c, result);
    if (!to) continue;
    put(links.has(`${key}>${to}`), line(link(key, to), links.has(`${key}>${to}`)));
  }
  if (direct) {
    const a = nodes[`request/${path.steps[0][1]}`];
    high.push(line(`M ${a.x + a.w} ${a.y + 13} H 684 V ${action.y + 22} H ${action.x - 3}`, true));
  }
  const down = (a, b, isOn, dash) => {
    const s = line(`M ${a.x + 28} ${a.y + a.h} V ${b.y - 3}`, isOn);
    put(isOn, dash ? s.replace('<path', '<path stroke-dasharray="6,5"') : s);
  };
  for (const [c, { rows }] of Object.entries(calls)) {
    let prev = c;
    for (const [r, , , exits] of rows) {
      const k = `${c}/${r}`;
      const n = nodes[k];
      down(nodes[prev], n, spine.has(k));
      if (shadow.has(k))
        high.push(
          line(`M ${nodes[prev].x + 28} ${nodes[prev].y + 44} V ${n.y - 3}`, true).replace(
            '<path',
            '<path stroke-dasharray="7,6"',
          ),
        );
      for (const [id] of exits) {
        const e = nodes[`${k}.${id}`];
        const isOn = on.has(`${k}.${id}`);
        put(
          isOn,
          line(`M ${n.x + n.w} ${n.y + 22} H ${n.x + n.w + 12} V ${e.y + 13} H ${e.x - 2}`, isOn),
        );
      }
      prev = k;
    }
  }
  down(action, nodes.report, links.has('action>report'));

  const boxes = [];
  const box = (k, n, title, sub, head) =>
    boxes.push(
      fade(
        k,
        `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="7" fill="${head ? ink : '#fff'}" stroke="${path && (on.has(k) || shadow.has(k)) ? lit : ink}" stroke-width="${path && on.has(k) ? 3 : 1.4}" ${shadow.has(k) ? 'stroke-dasharray="7,6"' : ''}/>${text(n.x + 14, n.y + 19, title, 15, head ? '#fff' : ink, 'font-weight="700"')}${text(n.x + 14, n.y + 35, sub, 12, head ? '#d4d7dd' : dim)}`,
      ),
    );
  for (const [c, { title, sub, rows }] of Object.entries(calls)) {
    box(c, nodes[c], title, sub, true);
    for (const [r, t, s, exits] of rows) {
      box(`${c}/${r}`, nodes[`${c}/${r}`], t, s);
      for (const [id, t2, result] of exits) {
        const k = `${c}/${r}.${id}`;
        const n = nodes[k];
        const [bg, fg] = tone[result] ?? tone.next;
        const hot = path && on.has(k);
        boxes.push(
          fade(
            k,
            `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="26" rx="6" fill="${bg}" stroke="${hot ? lit : fg}" stroke-width="${hot ? 3 : 0.8}"/>${text(n.x + (badge[k] ? 12 + badge[k].length * 24 : 10), n.y + 18, t2, 13)}${text(n.x + n.w - 10, n.y + 18, words[result] ?? result, 13, fg, 'font-weight="700" text-anchor="end"')}`,
          ),
        );
        (badge[k] ?? []).forEach((b, i) =>
          boxes.push(
            `<circle cx="${n.x + 17 + i * 24}" cy="${n.y + 13}" r="10" fill="${lit}"/>${text(n.x + 17 + i * 24, n.y + 17.5, String(b), 13, '#fff', 'font-weight="700" text-anchor="middle"')}`,
          ),
        );
      }
    }
  }
  box('action', action, 'Your action', 'runs once');
  const title = path?.title ?? 'The whole map';
  const sub =
    path?.text ??
    'Go down while all is well. Leave to the right with a result. Checks run together where they can, and the most serious result wins.';
  const foot = path
    ? path.steps
        .map(([c, exit, note], i) => {
          const yy = H + 30 + i * 28;
          const r = all.find((e) => e.key === `${c}/${exit}`).result;
          return `<circle cx="51" cy="${yy - 5}" r="10" fill="${lit}"/>${text(51, yy - 0.5, String(i + 1), 13, '#fff', 'font-weight="700" text-anchor="middle"')}${text(72, yy, calls[c].title, 15, ink, 'font-weight="700"')}${text(190, yy, words[r] ?? r, 15, (tone[r] ?? tone.next)[1], 'font-weight="700"')}${text(320, yy, note, 15)}`;
        })
        .join('')
    : '';
  const h = H + (path ? path.steps.length * 28 + 24 : 0);
  const marker = (id, fill, s) =>
    `<marker id="${id}" markerWidth="${s}" markerHeight="${s}" refX="${s - 1}" refY="${s / 2}" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0L${s} ${s / 2}L0 ${s}Z" fill="${fill}"/></marker>`;
  return `<svg viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title><desc id="d">${esc(
    [
      sub,
      ...(path?.steps ?? []).map(([c, e, n], i) => {
        const r = all.find((x) => x.key === `${c}/${e}`).result;
        return `${i + 1}. ${calls[c].title}: ${words[r] ?? r}. ${n}`;
      }),
    ].join(' '),
  )}</desc>
<defs>${marker('off', '#8d95a1', 8)}${marker('on', lit, 13)}</defs><rect width="100%" height="100%" fill="#fff"/>
${text(40, 56, title, 34, ink, 'font-weight="800"')}${text(40, 88, sub, 17, dim)}
${low.join('\n')}
${high.join('\n')}
${boxes.join('\n')}
${foot}
</svg>
`;
}

const out = new URL('../assets/paths/', import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(new URL('00-whole-map.svg', out), draw());
const file = Object.fromEntries(
  paths.map((p, i) => [p.id, `${String(i + 1).padStart(2, '0')}-${p.id}.svg`]),
);
for (const p of paths) writeFileSync(new URL(file[p.id], out), draw(p));

writeFileSync(
  new URL('../docs/reference/every-path.md', import.meta.url),
  `# Every path

One map holds every check and every result. Each picture below is the same map, with one path lit up.

Every path is run against the real guard by [a test](../../test/paths.test.ts), which also fails if any result on the map has no picture. The pictures are drawn from [\`tools/map.mjs\`](../../tools/map.mjs). Change that, then run \`npm run diagrams\`.

![The whole map](../../assets/paths/00-whole-map.svg)

- Checks are drawn in order. The caller's own checks run together, and limits that others share come after. The first refusal ends the call.
- On an open action, a challenge that could not be issued still gives a \`challenge\`. The reply never shows whether the details were right.
- Exact counts, such as 20 in a minute, are the defaults.
- The pictures show the longest route, where another service performs the action and calls \`redeem\`. In one place, there is no \`redeem\`: you act as soon as \`request\` or \`respond\` allows it.

${groups
  .map(
    ([g, list]) =>
      `## ${g}\n\n${list
        .map(
          ([id, title, body, steps]) =>
            `### ${title}\n\n${body}\n\n![${title}](../../assets/paths/${file[id]})\n\n${steps
              .map(([c, e, note], i) => {
                const r = all.find((x) => x.key === `${c}/${e}`).result;
                return `${i + 1}. \`${c}\`: **${words[r] ?? r}**. ${note}`;
              })
              .join('\n')}`,
        )
        .join('\n\n')}`,
  )
  .join('\n\n')}
`,
);
console.log(`${paths.length} paths`);
