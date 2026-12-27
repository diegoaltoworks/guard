/**
 * The judging rules, on one row. `JUDGE` in ../../redis/scripts.ts is the same rules in Lua, so
 * change both together. `bun run stress` fails if they ever differ.
 */
import type { JudgeInput, Judgement, LadderStep, Window } from '../../../ports/storage.js';
import type { OpenRow } from './view.js';

type Marks = readonly (readonly [member: string, at: number])[];

const isHard = ({ kind }: LadderStep) => kind === 'block' || kind === 'ban';

export function judge(row: OpenRow, input: JudgeInput): Judgement {
  const { counts } = row;
  const { mode, keys } = input;
  const ladder = createLadder(row, input);
  const { say } = ladder;

  if (counts.has(keys.ban)) return say('ban', { retryMs: counts.left(keys.ban) });
  if (counts.has(keys.block)) return say('block', { retryMs: counts.left(keys.block) });
  if (mode === 'check') return say('ok');

  const active = findActivePenalty(row, input);
  const unchanged = () =>
    active ? say(active, { retryMs: active === 'wait' ? counts.left(keys.wait) : 0 }) : say('ok');
  if (mode === 'peek') return unchanged();
  if (mode === 'exhausted' && active === 'challenge')
    return input.ladder.length ? ladder.strike() : unchanged();
  if (mode === 'failure') return countFailure(row, input, ladder, active !== undefined);
  if (active) return ignorePenalty(row, input, ladder, active) ?? unchanged();
  if (mode === 'request') return countRequest(row, input, ladder);
  return ladder.strike();
}

type Ladder = ReturnType<typeof createLadder>;

/** Moves up the ladder, and words the answers. */
function createLadder({ counts, now }: OpenRow, { keys, ladder, memoryMs }: JudgeInput) {
  const say = (state: Judgement['state'], more: Partial<Judgement> = {}): Judgement => ({
    state,
    started: false,
    retryMs: 0,
    burst: false,
    ...more,
    protected: counts.has(keys.protect),
  });

  /** Puts one step in force, in place of whatever was. */
  const start = (index: number, burst = false) => {
    const step = ladder[index];
    if (!step) return say('ok');
    for (const key of [keys.wait, keys.challenge, keys.ignored, keys.persisted]) counts.remove(key);
    const ms = step.kind === 'challenge' ? memoryMs : step.ms || null;
    counts.set(keys[step.kind], { n: 1, until: ms === null ? null : now + ms });
    return say(step.kind, { started: true, retryMs: step.ms, burst });
  };

  const setStrikes = (n: number) => counts.set(keys.strikes, { n, until: now + memoryMs });

  return {
    say,
    /** One more strike, and its step. */
    strike: () => {
      if (!ladder.length) return say('ok');
      const strikes = (counts.get(keys.strikes)?.n ?? 0) + 1;
      setStrikes(strikes);
      return start(Math.min(strikes, ladder.length) - 1);
    },
    /** Straight to the first block or ban. Undefined if there is none. */
    jump: () => {
      const index = ladder.findIndex(isHard);
      if (index < 0) return undefined;
      setStrikes(index + 1);
      return start(index, true);
    },
  };
}

function findActivePenalty({ counts }: OpenRow, { keys }: JudgeInput) {
  if (counts.has(keys.wait)) return 'wait';
  return counts.has(keys.challenge) ? 'challenge' : undefined;
}

/** A call made in spite of a wait or a challenge. Undefined if that has no consequence yet. */
function ignorePenalty(
  { counts, now }: OpenRow,
  { mode, keys, ladder, burst, burstMs, persist, persistMs }: JudgeInput,
  { strike, jump }: Ladder,
  active: 'wait' | 'challenge',
): Judgement | undefined {
  const addOne = (key: string, ms: number) => {
    const { n, until } = counts.get(key) ?? { n: 0, until: now + ms };
    counts.set(key, { n: n + 1, until });
    return n + 1;
  };

  const ignored = addOne(keys.ignored, burstMs);
  if (burst > 0 && ignored >= burst) {
    const jumped = jump();
    if (jumped) return jumped;
  }
  const persists = mode === 'request' && active === 'challenge' && persist > 0 && ladder.length > 0;
  return persists && addOne(keys.persisted, persistMs) >= persist ? strike() : undefined;
}

/** What is still in a rolling window. */
function findMarks({ windows, now }: OpenRow, { key, windowMs }: Window): Marks {
  return Object.entries(windows.get(key)?.marks ?? {}).filter(([, at]) => at > now - windowMs);
}
const keepMarks = ({ windows, now }: OpenRow, { key, windowMs }: Window, marks: Marks) =>
  windows.set(key, { marks: Object.fromEntries(marks), until: now + windowMs });

const protect = ({ counts, now }: OpenRow, { keys }: JudgeInput, { protectMs }: Window) =>
  counts.set(keys.protect, { n: 1, until: now + protectMs });

/** Counts against every window. At most one of them strikes. */
function countFailure(
  row: OpenRow,
  input: JudgeInput,
  { say, strike }: Ladder,
  penalised: boolean,
): Judgement {
  let result: Judgement | undefined;
  for (const window of input.windows) {
    const others = findMarks(row, window).filter(([member]) => member !== window.member);
    const marks: Marks = [...others, [window.member, row.now]];
    if (marks.length < window.max) {
      keepMarks(row, window, marks);
      continue;
    }
    row.windows.remove(window.key);
    if (window.onHit === 'protect') {
      protect(row, input, window);
      result ??= say('protect', { started: true });
    } else if (input.ladder.length && !penalised && (!result || result.state === 'protect')) {
      result = strike();
    }
  }
  return result ?? say('ok');
}

/** Counts against each window in turn, and stops at the first one that refuses. */
function countRequest(row: OpenRow, input: JudgeInput, { say, strike }: Ladder): Judgement {
  for (const window of input.windows) {
    const marks = findMarks(row, window);
    const others = marks.filter(([member]) => member !== window.member);
    if (others.length < marks.length || marks.length < window.max) {
      keepMarks(row, window, [...others, [window.member, row.now]]);
      continue;
    }
    if (window.onHit === 'protect') {
      protect(row, input, window);
      continue;
    }
    const [oldest, ...rest] = [...marks].sort(([, a], [, b]) => a - b);
    if (window.onHit === 'wait')
      return say('limited', { retryMs: (oldest?.[1] ?? row.now) + window.windowMs - row.now });
    // Free one place, so whoever waits as told gets another go.
    keepMarks(row, window, rest);
    return strike();
  }
  return say('ok');
}
