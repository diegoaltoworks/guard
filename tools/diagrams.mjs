/** Draws assets/diagrams/*.svg, light and dark. Run: bun run diagrams */
import { mkdirSync, writeFileSync } from 'node:fs';
import { flows } from './flows.mjs';

const themes = {
  light: {
    bg: '#ffffff',
    band: '#eef1f4',
    ink: '#1e1e1e',
    dim: '#566573',
    line: '#566573',
    net: '#1d4ed8',
    box: '#ffffff',
    edge: '#aab4bd',
    key: '#ecf7f5',
    keyEdge: '#0f766e',
    keyInk: '#0b5a54',
    stop: '#fdf1ec',
    stopEdge: '#b4461f',
    stopInk: '#8a3417',
  },
  dark: {
    bg: '#0d1117',
    band: '#1c232c',
    ink: '#e6edf3',
    dim: '#9aa7b3',
    line: '#8b98a5',
    net: '#7aa7ff',
    box: '#161b22',
    edge: '#3d4752',
    key: '#0c2b29',
    keyEdge: '#2dd4bf',
    keyInk: '#7fe3d6',
    stop: '#331a10',
    stopEdge: '#f0875f',
    stopInk: '#f7b79d',
  },
};
const sans = `font-family="Geist, system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"`;
const mono = `font-family="'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"`;

function kit(t) {
  const colours = {
    plain: [t.box, t.edge, t.ink, t.dim],
    key: [t.key, t.keyEdge, t.ink, t.keyInk],
    stop: [t.stop, t.stopEdge, t.ink, t.stopInk],
  };
  return {
    t,
    box(x, y, w, h, title, sub, kind = 'plain') {
      const [fill, edge, ink, dim] = colours[kind];
      const mid = x + w / 2;
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}" stroke="${edge}" stroke-width="1.2"/>
<text x="${mid}" y="${y + h / 2 - (sub ? 4 : -5)}" fill="${ink}" font-size="15" font-weight="600" ${sans} text-anchor="middle">${title}</text>
${sub ? `<text x="${mid}" y="${y + h / 2 + 15}" fill="${dim}" font-size="11" ${mono} text-anchor="middle">${sub}</text>` : ''}`;
    },
    arrow: (d, dash, net) =>
      `<path d="${d}" fill="none" stroke="${net ? t.net : t.line}" stroke-width="${net ? 2.4 : 1.3}" ${dash ? 'stroke-dasharray="5,4"' : ''} marker-end="url(#${net ? 'n' : 'a'})"/>`,
    label: (x, y, text, anchor = 'middle') =>
      `<text x="${x}" y="${y}" fill="${t.dim}" font-size="10" letter-spacing="0.05em" ${mono} text-anchor="${anchor}">${text}</text>`,
    head: (x, y, text) =>
      `<text x="${x}" y="${y}" fill="${t.ink}" font-size="14" font-weight="600" ${sans}>${text}</text>`,
  };
}

const diagrams = {
  flow: {
    w: 960,
    h: 372,
    title: 'Request, respond, redeem',
    desc: 'When request or respond allows it, the action can run. If another service performs it, respond gives a grant, and that service redeems it first. Storage holds the counts, then the challenge, then the grant.',
    draw: ({ box, arrow, label }) => [
      arrow('M 120 104 L 120 56 Q 120 48 128 48 L 832 48 Q 840 48 840 56 L 840 102'),
      arrow('M 360 104 L 360 50'),
      label(600, 38, 'ALLOWED: ACT'),
      label(600, 90, 'OR, IN ANOTHER SERVICE'),
      box(32, 106, 176, 64, 'request', 'may I do this?'),
      box(272, 106, 176, 64, 'respond', 'here is my answer'),
      box(512, 106, 176, 64, 'redeem', 'use the grant'),
      box(752, 106, 176, 64, 'Your action', 'runs once', 'key'),
      arrow('M 210 138 L 270 138'),
      label(240, 128, 'CHALLENGE'),
      arrow('M 450 138 L 510 138'),
      label(480, 128, 'GRANT'),
      arrow('M 690 138 L 750 138'),
      label(720, 128, 'ALLOWED'),
      arrow('M 120 172 L 120 254'),
      label(130, 218, 'COUNTS', 'start'),
      arrow('M 360 172 L 360 254'),
      label(370, 218, 'USES A TRY', 'start'),
      arrow('M 600 172 L 600 254'),
      label(610, 218, 'READS AND WIPES', 'start'),
      box(32, 256, 176, 64, 'Counts and stops', 'limits, blocks, bans', 'key'),
      box(272, 256, 176, 64, 'Challenge', 'one id, 5 min, 5 tries', 'key'),
      box(512, 256, 176, 64, 'Grant', 'new id, 10 min, one use', 'key'),
      arrow('M 450 288 L 510 288'),
      label(480, 278, 'SWAPS'),
      label(752, 292, 'HELD BY THE STORAGE PORT', 'start'),
    ],
  },
  client: {
    w: 960,
    h: 404,
    title: 'What the client shows',
    desc: 'The client sends the action and shows one of four things: success, a code box, a countdown, or a full stop.',
    draw: ({ box, arrow, label }) => {
      const rows = [
        ['Done', '200', 'key', 'SAY THAT IT WORKED'],
        ['Enter the code', '202', 'plain', 'SEND IT WITH THE ID AND THE SAME DETAILS'],
        ['Wait', '429', 'stop', 'COUNT DOWN, THEN UNLOCK THE BUTTON'],
        ['Stopped', '403', 'stop', 'OFFER A NEW CODE, OR END HERE'],
      ];
      return [
        box(32, 170, 160, 64, 'Ready', 'one button'),
        box(252, 170, 160, 64, 'Sending', 'button locked'),
        arrow('M 194 202 L 250 202'),
        ...rows.flatMap(([title, sub, kind, what], i) => {
          const y = 32 + i * 92;
          const mid = y + 32;
          return [
            arrow(`M 414 202 L 444 202 L 444 ${mid} L 474 ${mid}`),
            box(476, y, 176, 64, title, sub, kind),
            label(672, mid + 4, what, 'start'),
          ];
        }),
      ];
    },
  },
  escalation: {
    w: 960,
    h: 404,
    title: 'Escalate the source, protect the subject',
    desc: 'A source climbs from wait to challenge to block to ban, one strike at a time, and a burst jumps to block. A subject with too many failures becomes protected and returns to normal when the time ends.',
    draw: ({ box, arrow, label, head }) => [
      head(32, 34, 'The source: escalate'),
      arrow('M 120 118 L 120 74 Q 120 66 128 66 L 592 66 Q 600 66 600 74 L 600 116', true),
      label(360, 56, 'BURST: 20 IGNORED IN A MINUTE'),
      box(32, 120, 176, 64, 'Wait', 'strike 1', 'stop'),
      box(272, 120, 176, 64, 'Challenge', 'strike 2', 'stop'),
      box(512, 120, 176, 64, 'Block', 'strike 3', 'stop'),
      box(752, 120, 176, 64, 'Ban', 'strike 4', 'stop'),
      arrow('M 210 152 L 270 152'),
      arrow('M 450 152 L 510 152'),
      arrow('M 690 152 L 750 152'),
      label(32, 208, 'WAITING NEVER ADDS A STRIKE. STRIKES ARE FORGOTTEN AFTER A DAY.', 'start'),
      head(32, 262, 'The subject: protect'),
      box(32, 282, 176, 64, 'Normal', 'failures counted', 'key'),
      box(392, 282, 176, 64, 'Protected', 'challenge everyone', 'key'),
      box(752, 282, 176, 64, 'Normal', 'challenge lifted', 'key'),
      arrow('M 210 314 L 390 314'),
      label(300, 304, 'TOO MANY FAILURES'),
      arrow('M 570 314 L 750 314'),
      label(660, 304, 'TIME ENDS'),
    ],
  },
  issuers: {
    w: 960,
    h: 452,
    title: 'Local and remote issuers',
    desc: 'Three ways to set up codes. Local issuer, local delivery: the app with the guard makes, sends and checks the code. Local issuer, remote delivery: the app makes and checks the code, and another service sends it. Remote issuer: another service makes, sends and checks the code, and the app asks it.',
    draw: ({ t, box, arrow, label, head }) => [
      ...[
        [12, 'LOCAL: THE APP THAT RUNS THE GUARD'],
        [404, 'REMOTE: ANOTHER SERVICE'],
      ].map(
        ([x, words]) =>
          `<rect x="${x}" y="12" width="376" height="400" rx="10" fill="${t.band}"/>${label(x + 16, 36, words, 'start')}`,
      ),
      head(32, 70, '1. Local issuer, local delivery'),
      box(32, 82, 336, 64, 'localIssuer', 'makes, sends and checks the code', 'key'),
      arrow('M 370 114 L 806 114', false, true),
      label(876, 72, 'ANY KIND OF MESSAGE'),
      head(32, 192, '2. Local issuer, remote delivery'),
      box(32, 204, 336, 64, 'localIssuer', 'makes and checks the code', 'key'),
      box(424, 204, 336, 64, 'Delivery service', 'sends the code'),
      arrow('M 370 236 L 422 236', false, true),
      arrow('M 762 236 L 806 236', false, true),
      head(32, 314, '3. Remote issuer'),
      box(32, 326, 336, 64, 'remoteIssuer', 'asks the service', 'key'),
      box(424, 326, 336, 64, 'Issuer service', 'makes, sends and checks the code'),
      arrow('M 370 358 L 422 358', false, true),
      arrow('M 762 358 L 806 358', false, true),
      ...[82, 204, 326].map((y) => box(808, y, 136, 64, 'User', 'gets the code')),
      legend(t, 12, 436),
    ],
  },
  cluster: {
    w: 960,
    h: 372,
    title: 'Guard as a service, in a cluster',
    desc: 'Three apps each call the guard service with their own token, and may make only the calls listed for them. The downstream server sends the change to the upstream server itself. Only the guard service reaches the storage, and the delivery service that sends codes.',
    draw: ({ t, box, arrow, label }) => [
      ...[
        [12, 256, 'YOUR APPS'],
        [340, 280, 'THE GUARD SERVICE'],
        [692, 256, 'ONLY THE GUARD CALLS THESE'],
      ].map(
        ([x, w, words]) =>
          `<rect x="${x}" y="12" width="${w}" height="316" rx="10" fill="${t.band}"/>${label(x + 16, 36, words, 'start')}`,
      ),
      ...[
        ['Downstream server', 'may request, respond'],
        ['Upstream server', 'may redeem'],
        ['Support tool', 'may ban, block'],
      ].flatMap(([name, sub], i) => {
        const y = 56 + i * 88;
        return [
          box(28, y, 224, 64, name, sub),
          ...(i === 0
            ? [
                arrow('M 60 121 L 60 142', false, true),
                label(72, 136, 'THE CHANGE, WITH THE GRANT', 'start'),
              ]
            : []),
          arrow(
            i === 1 ? 'M 254 176 L 354 176' : `M 254 ${y + 32} L 304 ${y + 32} L 304 176 L 354 176`,
            false,
            true,
          ),
        ];
      }),
      box(356, 130, 248, 92, 'Guard', 'rules, secrets, issuer', 'key'),
      label(480, 252, 'CHECKS EACH TOKEN, AND WHAT IT MAY DO'),
      box(708, 88, 224, 64, 'Storage', 'counts, challenges, grants'),
      box(708, 200, 224, 64, 'Delivery service', 'sends the code'),
      arrow('M 606 176 L 656 176 L 656 120 L 706 120', false, true),
      arrow('M 606 176 L 656 176 L 656 232 L 706 232', false, true),
      `<path d="M 12 350 h 28" stroke="${t.net}" stroke-width="2.4" marker-end="url(#n)"/><text x="50" y="354" fill="${t.dim}" font-size="12.5" ${sans}>crosses the network</text>`,
    ],
  },
  ports: {
    w: 960,
    h: 560,
    title: 'Ports and adapters',
    desc: 'The core makes decisions and holds no state. Eight ports connect it to strategies, storage, challenges, limiters, metrics, logs, events and bans.',
    draw: ({ box, arrow, label }) => {
      const rows = [
        ['Strategies', 'optional', 'flags: OpenFeature, or your own'],
        ['Storage', 'required', 'memory, redis, postgres, mysql, mongodb, dynamodb, sqlite'],
        ['Challenge', 'when challenging', 'local-issuer, stored-code, memory, remote-issuer'],
        ['Limiter', 'optional', 'rate-limiter-flexible'],
        ['Metrics', 'optional', 'opentelemetry, prometheus'],
        ['Logger', 'optional', 'json, pino, winston'],
        ['Events', 'optional', 'yours'],
        ['Bans', 'optional', 'yours'],
      ];
      return [
        box(32, 229, 208, 88, 'The core', 'decides, holds no state', 'key'),
        label(424, 28, 'PORT'),
        label(560, 28, 'ADAPTERS', 'start'),
        ...rows.flatMap(([name, need, adapters], i) => {
          const y = 40 + i * 62;
          const mid = y + 24;
          const d =
            mid === 273 ? 'M 242 273 L 322 273' : `M 242 273 L 282 273 L 282 ${mid} L 322 ${mid}`;
          return [
            arrow(d),
            box(324, y, 200, 48, name, need),
            label(560, mid + 4, adapters, 'start'),
          ];
        }),
      ];
    },
  },
};

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** What the colours mean, and the calls that are not drawn. */
const legend = (t, x, y) =>
  `<path d="M ${x} ${y - 4} h 28" stroke="${t.net}" stroke-width="2.4" marker-end="url(#n)"/><text x="${x + 38}" y="${y}" fill="${t.dim}" font-size="12.5" ${sans}>crosses the network. So do the guard's calls to its storage, which are not drawn.</text>`;

/** A flow: one column for each party, and one row for each step. */
function sequence({ title, who, where, steps, note }) {
  const at = where.split(' ');
  if (at.length !== who.length) throw new Error(`${title}: one letter for each party`);
  const crosses = (from, to) =>
    at[from] !== at[to] &&
    at[from] !== '*' &&
    at[to] !== '*' &&
    `${at[from]}${at[to]}` !== 'uc' &&
    `${at[from]}${at[to]}` !== 'cu';
  const apps = at.flatMap((a, i) =>
    a !== '*' && a !== at[i - 1] && a === at[i + 1] ? [[i, at.lastIndexOf(a)]] : [],
  );
  const w = 960;
  const HEAD = apps.length ? 72 : 52;
  const ROW = 40;
  const lane = w / who.length;
  const x = (i) => lane * (i + 0.5);
  const boxW = Math.min(lane - 20, 196);
  let y = HEAD + 58;
  let n = 0;
  const rows = [];
  const words = [];
  for (const step of steps) {
    if (typeof step === 'string') {
      y += 34;
      rows.push({ kind: 'phase', y, text: step });
      y += 6;
      words.push(`${step}.`);
      continue;
    }
    const [from, to, text, more] = step;
    n += 1;
    y += ROW;
    rows.push({ kind: from === to ? 'self' : 'arrow', y, from, to, more, text: `${n}. ${text}` });
    words.push(
      `${n}. ${who[from][0]}${from === to ? '' : ` to ${who[to][0]}`}${crosses(from, to) ? ', over the network' : ''}: ${text}.`,
    );
  }
  const end = y + 26;
  const h = end + (note ? 60 : 36);
  const draw = ({ t, box, arrow, label, head }) => {
    const words = (at, yy, s, weight = 400) =>
      `<text x="${at}" y="${yy}" fill="${t.ink}" font-size="12.5" font-weight="${weight}" ${sans} text-anchor="middle" stroke="${t.bg}" stroke-width="5" paint-order="stroke">${esc(s)}</text>`;
    return [
      head(20, 30, esc(title)),
      ...apps.map(
        ([a, b]) =>
          `<rect x="${lane * a + 3}" y="${HEAD - 26}" width="${lane * (b - a + 1) - 6}" height="${end - HEAD + 30}" rx="10" fill="none" stroke="${t.dim}" stroke-width="1.2" stroke-dasharray="2,4"/>${label(lane * a + 16, HEAD - 11, 'ONE APP', 'start')}`,
      ),
      ...who.map(
        (_, i) =>
          `<path d="M ${x(i)} ${HEAD + 50} V ${end}" stroke="${t.edge}" stroke-width="1.2"/>`,
      ),
      ...who.map(([name, sub, kind], i) =>
        box(x(i) - boxW / 2, HEAD, boxW, 50, esc(name), esc(sub), kind),
      ),
      ...rows.map((r) => {
        if (r.kind === 'phase')
          return `<rect x="12" y="${r.y - 14}" width="${w - 24}" height="20" rx="4" fill="${t.band}"/>${label(20, r.y, esc(r.text), 'start')}`;
        if (r.kind === 'self') {
          const [fill, edge] = r.more === 'act' ? [t.key, t.keyEdge] : [t.box, t.edge];
          return `<rect x="${x(r.from) - boxW / 2}" y="${r.y - 21}" width="${boxW}" height="27" rx="6" fill="${fill}" stroke="${edge}" stroke-width="1.2"/><text x="${x(r.from)}" y="${r.y - 3}" fill="${t.ink}" font-size="12.5" font-weight="${r.more === 'act' ? 600 : 400}" ${sans} text-anchor="middle">${esc(r.text)}</text>`;
        }
        const way = Math.sign(r.to - r.from);
        // A line that only passes a party hops over it, and its words stay beside whoever sends it.
        const passed = who
          .map((_, i) => i)
          .filter((i) => (i - r.from) * way > 0 && (r.to - i) * way > 0)
          .sort((a, b) => (a - b) * way);
        const hops = passed
          .map((i) => `H ${x(i) - way * 8} a 8 8 0 0 ${way > 0 ? 1 : 0} ${way * 16} 0`)
          .join(' ');
        const net = crosses(r.from, r.to);
        return (
          `<circle cx="${x(r.from)}" cy="${r.y}" r="3.5" fill="${net ? t.net : t.line}"/>` +
          arrow(
            `M ${x(r.from) + way * 3} ${r.y} ${hops} H ${x(r.to) - way * 3}`,
            r.more === 'reply',
            net,
          ) +
          words(x(r.from) + (way * lane) / 2, r.y - 7, r.text)
        );
      }),
      rows.some((r) => r.kind === 'arrow' && crosses(r.from, r.to))
        ? legend(t, 20, h - 14)
        : `<text x="20" y="${h - 14}" fill="${t.dim}" font-size="12.5" ${sans}>Every step here is inside one app. Only the guard's calls to its storage cross the network.</text>`,
      ...(note
        ? [
            `<text x="20" y="${h - 38}" fill="${t.dim}" font-size="12.5" ${sans}>${esc(note)}</text>`,
          ]
        : []),
    ];
  };
  return { w, h, title: esc(title), desc: esc([...words, note ?? ''].join(' ').trim()), draw };
}
for (const [name, flow] of Object.entries(flows)) diagrams[name] = sequence(flow);

const out = new URL('../assets/diagrams/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const [name, d] of Object.entries(diagrams)) {
  for (const [theme, t] of Object.entries(themes)) {
    writeFileSync(
      new URL(`${name}-${theme}.svg`, out),
      `<svg viewBox="0 0 ${d.w} ${d.h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="t d">
<title id="t">${d.title}</title>
<desc id="d">${d.desc}</desc>
<defs><marker id="a" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${t.line}"/></marker><marker id="n" markerUnits="userSpaceOnUse" markerWidth="13" markerHeight="12" refX="11" refY="6" orient="auto"><polygon points="0 0, 13 6, 0 12" fill="${t.net}"/></marker></defs>
<rect width="100%" height="100%" fill="${t.bg}"/>
${d.draw(kit(t)).join('\n')}
</svg>
`,
    );
  }
}
