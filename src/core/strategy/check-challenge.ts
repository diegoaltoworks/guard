import { toMs } from '../../shared/duration.js';
import type { Checker } from './checker.js';
import { findChallenge } from './named-ports.js';
import type { NamedPorts } from './named-ports.js';

export function checkChallenge(check: Checker, raw: unknown, ports: NamedPorts) {
  const challenge = check.object(raw, 'challenge', 'the challenge');
  const { by, discreet, expires, maxTries, issues, validFor } = challenge;
  if (!findChallenge(by, ports)) {
    check.fail(
      typeof by === 'string'
        ? `names an unknown challenge "${by}"`
        : 'has a challenge without a port that can issue and verify',
    );
  }
  check.flag(discreet, 'discreet');
  check.duration(expires);
  check.duration(validFor);
  if (maxTries !== undefined) check.whole(maxTries, 1, 'maxTries');
  if (issues !== undefined) checkIssues(check, issues);
}

function checkIssues(check: Checker, raw: unknown) {
  const { max, window, perSource } = check.object(raw, 'issues', 'issues');
  check.whole(max, 1, 'issues.max');
  toMs(window);
  if (perSource === undefined) return;
  check.whole(perSource, 1, 'issues.perSource');
  if (Number(perSource) > Number(max)) check.fail('lets one source use more issues than there are');
}
