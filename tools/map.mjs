/**
 * The whole decision map, and every path through it. tools/paths.mjs draws it.
 * test/paths.test.ts runs each path against the real guard, so the drawings can't be wrong.
 *
 * An exit: [id, words, result, event detail]. `next` carries on down the map.
 */
export const calls = {
  request: {
    title: 'request',
    sub: 'may I?',
    rows: [
      [
        'mode',
        'Which mode?',
        'enforce goes on',
        [
          ['off', 'Off', 'allowed', 'mode_off'],
          ['observe', 'Observe: checks only recorded', 'allowed'],
          ['closed', 'Closed', 'stop', 'mode_closed'],
          ['lost', 'No strategy to use', 'stop', 'strategy_error'],
        ],
      ],
      [
        'facts',
        'Every signal there?',
        'that a limit or escalation names',
        [['missing', 'One is missing', 'stop', 'signal_missing']],
      ],
      [
        'stop',
        'Banned or blocked?',
        'the caller first, then what is shared',
        [
          ['ban', 'Banned', 'stop', 'ban_active'],
          ['block', 'Blocked', 'wait', 'block_active'],
          ['down', 'Storage is down', 'stop', 'storage_error'],
          ['downok', 'Storage is down, you allow it', 'allowed', 'storage_error'],
        ],
      ],
      [
        'told',
        'Already told to wait?',
        'or already challenged',
        [
          ['still', 'Still waiting', 'wait', 'wait_active'],
          ['burst', '20 requests in a minute: block', 'wait', 'burst'],
          ['persist', 'Ignored 50 times: next step', 'wait', 'block_started'],
          ['challenged', 'Challenge still open', 'next', 'challenge_active'],
        ],
      ],
      [
        'limit',
        'Over a limit?',
        'count, then onHit',
        [
          ['full', 'onHit wait', 'wait', 'window_full'],
          ['external', 'Your own limiter is full', 'wait', 'external_limit'],
          ['stepWait', 'onHit escalate: wait step', 'wait', 'wait_started'],
          ['stepChallenge', 'onHit escalate: challenge step', 'next', 'challenge_started'],
          ['stepBlock', 'onHit escalate: block step', 'wait', 'block_started'],
          ['stepBan', 'onHit escalate: ban step', 'stop', 'ban_started'],
          ['protect', 'onHit protect: subject protected', 'next', 'protected'],
        ],
      ],
      [
        'need',
        'Challenge needed?',
        'sensitive, or asked above',
        [
          ['no', 'No: open, nothing asked', 'allowed'],
          ['grant', 'No, and grants: always', 'allowed', 'grant_issued'],
          ['held', 'No: already has a grant', 'allowed', 'grant_active'],
        ],
      ],
      [
        'sent',
        'Came with a challenge id?',
        'from an earlier result',
        [
          ['same', 'Yes, same intent: not reissued', 'challenge', 'challenge_pending'],
          ['replace', 'Yes, other intent: old one ends', 'next'],
        ],
      ],
      [
        'issue',
        'Issue the challenge',
        'your provider finds who to ask',
        [
          ['nobody', 'Nobody to ask, and sensitive', 'stop', 'no_recipient'],
          ['decoy', 'Nobody to ask, and open', 'challenge', 'decoy_issued'],
          ['many', 'Too many this hour', 'wait', 'issue_limit'],
          ['failed', 'Issuing failed', 'stop', 'issue_error'],
          ['ok', 'Issued, with a new challenge id', 'challenge', 'challenge_issued'],
        ],
      ],
    ],
  },
  respond: {
    title: 'respond',
    sub: 'here is my answer',
    rows: [
      [
        'mode',
        'Which mode?',
        'enforce goes on',
        [
          ['off', 'Off', 'allowed', 'mode_off'],
          ['observe', 'Observe', 'allowed', 'mode_observe'],
          ['closed', 'Closed', 'stop', 'mode_closed'],
        ],
      ],
      [
        'facts',
        'Every signal there?',
        'that a limit or escalation names',
        [['missing', 'One is missing', 'stop', 'signal_missing']],
      ],
      [
        'stop',
        'Banned or blocked?',
        'a wait does not matter here',
        [
          ['ban', 'Banned', 'stop', 'ban_active'],
          ['block', 'Blocked', 'wait', 'block_active'],
          ['down', 'Storage is down', 'stop', 'storage_error'],
        ],
      ],
      [
        'live',
        'Challenge still live?',
        'this challenge id, this intent',
        [
          ['gone', 'Expired, or no such challenge id', 'stop', 'answer_missing'],
          ['changed', 'It was for another intent', 'stop', 'intent_changed'],
        ],
      ],
      [
        'right',
        'Right answer?',
        'your provider says. Uses one try',
        [
          ['ok', 'Right: swapped for a grant', 'allowed', 'answer_correct'],
          ['full', 'Right, but a shared limit is full', 'wait', 'window_full'],
          ['wrong', 'Wrong, tries left', 'challenge', 'answer_wrong'],
          ['last', 'Wrong, last try: a strike', 'stop', 'answer_exhausted'],
          ['broken', 'Your provider is down', 'challenge', 'verify_error'],
        ],
      ],
    ],
  },
  redeem: {
    title: 'redeem',
    sub: 'only if another service acts',
    rows: [
      [
        'mode',
        'Which mode?',
        'enforce goes on',
        [
          ['off', 'Off', 'allowed', 'mode_off'],
          ['observe', 'Observe', 'allowed', 'mode_observe'],
          ['closed', 'Closed', 'stop', 'mode_closed'],
        ],
      ],
      [
        'facts',
        'Every signal there?',
        'that a limit or escalation names',
        [['missing', 'One is missing', 'stop', 'signal_missing']],
      ],
      [
        'stop',
        'Banned or blocked since?',
        'the grant is kept',
        [
          ['ban', 'Banned', 'stop', 'ban_active'],
          ['block', 'Blocked', 'wait', 'block_active'],
          ['wait', 'Told to wait, and open', 'wait', 'wait_active'],
          ['down', 'Storage is down', 'stop', 'storage_error'],
        ],
      ],
      [
        'need',
        'Grant needed?',
        'sensitive, challenged, or always',
        [['no', 'No, and none was sent', 'allowed', 'grant_not_needed']],
      ],
      [
        'grant',
        'Grant for this intent?',
        'read and wiped in one step',
        [
          ['yes', 'Yes, and now it is gone', 'allowed', 'grant_redeemed'],
          ['used', 'Already used', 'stop', 'no_grant'],
          ['changed', 'It was for another intent', 'stop', 'no_grant'],
          ['late', 'Too old', 'stop', 'no_grant'],
          ['none', 'Never had one', 'stop', 'no_grant'],
        ],
      ],
    ],
  },
  report: {
    title: 'reportFailure',
    sub: 'only you saw it fail',
    rows: [
      [
        'count',
        'Failure limit full?',
        'per source, subject or action',
        [
          ['counted', 'Not yet', 'counted', 'failure_recorded'],
          ['strike', 'onHit escalate: the source', 'a step up', 'wait_started'],
          ['protect', 'onHit protect: the subject', 'challenged', 'protect_started'],
        ],
      ],
    ],
  },
};

const sent = ['request', 'issue.ok', 'A challenge is issued: a code is sent.'];
const right = ['respond', 'right.ok', 'The answer is right. The challenge becomes a grant.'];
const used = ['redeem', 'grant.yes', 'The grant is wiped, and the action runs once.'];
const free = ['redeem', 'need.no', 'Nothing to redeem. The action runs.'];

/** [id, title, what it shows, calls: [call, exit, note, { via, shadow }?]] */
export const groups = [
  [
    'Modes',
    [
      [
        'enforce-open',
        'Enforce, open action',
        'Within every limit, so nothing is asked.',
        [['request', 'need.no', 'Every check passes.'], free],
      ],
      [
        'enforce-sensitive',
        'Enforce, sensitive action',
        'Prove it, then do it once.',
        [sent, right, used],
      ],
      [
        'observe',
        'Observe',
        'Everyone gets through. Events say what would have happened.',
        [
          [
            'request',
            'mode.observe',
            'The checks run and are recorded. Nobody is stopped.',
            { shadow: 'need' },
          ],
          ['redeem', 'mode.observe', 'The action runs, unprotected.'],
        ],
      ],
      [
        'off',
        'Off',
        'Nothing is checked.',
        [
          ['request', 'mode.off', 'No checks at all.'],
          ['redeem', 'mode.off', 'The action runs, unprotected.'],
        ],
      ],
      [
        'closed',
        'Closed',
        'The action is paused. Everyone is refused.',
        [['request', 'mode.closed', 'Refused before any check.']],
      ],
      [
        'to-off',
        'Switched to off in mid-flow',
        'A challenge was issued, then the mode changed.',
        [
          sent,
          ['respond', 'mode.off', 'Any answer passes.'],
          ['redeem', 'mode.off', 'The action runs, unprotected.'],
        ],
      ],
      [
        'to-observe',
        'Switched to observe in mid-flow',
        'A challenge was issued, then the mode changed.',
        [
          sent,
          ['respond', 'mode.observe', 'Any answer passes.'],
          ['redeem', 'mode.observe', 'The action runs, unprotected.'],
        ],
      ],
      [
        'closed-before-respond',
        'Closed before the answer',
        'Closing stops work already in progress.',
        [sent, ['respond', 'mode.closed', 'Refused, even with the right answer.']],
      ],
      [
        'closed-before-redeem',
        'Closed just before the action',
        'The mode is checked on every call.',
        [sent, right, ['redeem', 'mode.closed', 'The action does not run.']],
      ],
      [
        'no-strategy',
        'No strategy to use',
        'The flag service is down, with no last good strategy and no default.',
        [['request', 'mode.lost', 'Refused.']],
      ],
    ],
  ],
  [
    'Refused at the start',
    [
      [
        'banned',
        'Banned',
        'Lasts until the ban ends or you lift it.',
        [['request', 'stop.ban', 'No time is given.']],
      ],
      [
        'blocked',
        'Blocked',
        'A long wait, with a time.',
        [['request', 'stop.block', 'retryAfter says how long is left.']],
      ],
      [
        'signal-missing',
        'A signal is missing',
        'A limit names a device, and the call has none. Every named signal is required.',
        [['request', 'facts.missing', 'Refused before anything is counted.']],
      ],
      [
        'storage-down',
        'Storage is down',
        'The safe default: refuse.',
        [['request', 'stop.down', 'Refused.']],
      ],
      [
        'storage-down-allowed',
        'Storage is down, and you allow it',
        'Open actions can set onStorageError to allowed.',
        [['request', 'stop.downok', 'Let through, unchecked.']],
      ],
    ],
  ],
  [
    'Limits and escalation',
    [
      [
        'limit-wait',
        'A full limit: wait',
        'onHit: wait. No strike.',
        [['request', 'limit.full', 'retryAfter says when a place opens.']],
      ],
      [
        'limit-external',
        'Your own limiter is full',
        'A limit counted by rate-limiter-flexible, or yours.',
        [['request', 'limit.external', 'The limiter supplies the time.']],
      ],
      [
        'step-wait',
        'Escalate to a wait',
        'onHit: escalate. This strike lands on a wait step.',
        [['request', 'limit.stepWait', 'One strike.']],
      ],
      [
        'step-challenge',
        'Escalate to a challenge',
        'An open action now challenges this source.',
        [
          [
            'request',
            'issue.ok',
            'One strike, and a challenge is issued.',
            { via: ['limit.stepChallenge'] },
          ],
          right,
          used,
        ],
      ],
      [
        'shared-full',
        'A shared limit is full by the time they answer',
        'A challenged source counts towards shared limits only once it passes.',
        [
          [
            'request',
            'issue.ok',
            'One strike, and a challenge is issued. Shared limits are left alone.',
            { via: ['limit.stepChallenge'] },
          ],
          ['respond', 'right.full', 'The answer can be sent again while tries are left.'],
        ],
      ],
      [
        'step-block',
        'Escalate to a block',
        'This strike lands on a block step.',
        [['request', 'limit.stepBlock', 'One strike.']],
      ],
      [
        'step-ban',
        'Escalate to a ban',
        'The last step.',
        [['request', 'limit.stepBan', 'No time is given.']],
      ],
      [
        'protect',
        'Protect the subject',
        'Too many tries on one subject. Its owner passes a challenge and carries on.',
        [
          [
            'request',
            'issue.ok',
            'Everyone is challenged for this subject.',
            { via: ['limit.protect'] },
          ],
          right,
          used,
        ],
      ],
      [
        'still-waiting',
        'Asked again during a wait',
        'Asking early never shortens it.',
        [['request', 'told.still', 'The time that is left.']],
      ],
      [
        'burst',
        '20 requests in a minute',
        'Ignoring a wait or a challenge that fast jumps straight to block.',
        [['request', 'told.burst', 'Skips the steps between.']],
      ],
      [
        'persist',
        'Ignored a challenge 50 times',
        'Counted over an hour.',
        [['request', 'told.persist', 'Moves up one step: here, a block.']],
      ],
      [
        'challenge-open',
        'Asked again during a challenge',
        'The first challenge is still waiting for an answer.',
        [
          [
            'request',
            'sent.same',
            'Not issued again. This request counts as ignoring it.',
            { via: ['told.challenged'] },
          ],
          right,
          used,
        ],
      ],
    ],
  ],
  [
    'Issuing the challenge',
    [
      [
        'grant-held',
        'Already proved it',
        'You still hold a grant for this exact intent, and send it.',
        [['request', 'need.held', 'No second challenge.'], used],
      ],
      [
        'no-recipient',
        'Nobody to ask',
        'A sensitive action, and your provider finds nobody for this subject.',
        [['request', 'issue.nobody', 'Refused.']],
      ],
      [
        'decoy',
        'Wrong details, same reply',
        'An open action under protection. The reply never shows that the details are wrong.',
        [
          [
            'request',
            'issue.decoy',
            'Looks the same as a challenge being issued.',
            { via: ['limit.protect'] },
          ],
          ['respond', 'right.wrong', 'No answer can be right.'],
        ],
      ],
      [
        'already-sent',
        'Same intent asked twice',
        'A refresh that kept its challenge id.',
        [
          sent,
          ['request', 'sent.same', 'Not issued again. The first challenge still works.'],
          right,
          used,
        ],
      ],
      [
        'lost-id',
        'The challenge id was lost',
        'A refresh that kept nothing. The guard cannot tell it is the same person.',
        [
          sent,
          ['request', 'issue.ok', 'A second challenge, with a new challenge id.'],
          ['respond', 'right.ok', 'The second answer works with the second challenge id.'],
          used,
        ],
      ],
      [
        'replaced',
        'A changed mind',
        'The same challenge id, with a different intent.',
        [
          sent,
          [
            'request',
            'issue.ok',
            'The first challenge ends, and a new one is issued.',
            { via: ['sent.replace'] },
          ],
          ['respond', 'live.changed', 'The first intent is refused.'],
        ],
      ],
      [
        'too-many-codes',
        'Too many challenges for one subject',
        'A subject has a set number an hour, and each source has a share.',
        [['request', 'issue.many', 'retryAfter says when.']],
      ],
      [
        'send-failed',
        'Issuing failed',
        'Your email or text service is down. Asking again tries again.',
        [['request', 'issue.failed', 'Refused.']],
      ],
    ],
  ],
  [
    'Answering',
    [
      [
        'wrong-then-right',
        'A wrong answer, then the right one',
        'One mistake costs one try.',
        [sent, ['respond', 'right.wrong', 'Try again.'], right, used],
      ],
      [
        'out-of-tries',
        'Out of tries',
        'The challenge ends, and the source gets a strike.',
        [sent, ['respond', 'right.last', 'A new request issues a new challenge.']],
      ],
      [
        'code-expired',
        'The challenge expired',
        'Five minutes, unless you change it.',
        [sent, ['respond', 'live.gone', 'A new request issues a new challenge.']],
      ],
      [
        'respond-missing',
        'A signal is missing from the answer',
        'Every call needs the same signals.',
        [sent, ['respond', 'facts.missing', 'Refused. No try is used.']],
      ],
      [
        'respond-banned',
        'Banned before answering',
        'Bans come before answers.',
        [sent, ['respond', 'stop.ban', 'Refused.']],
      ],
      [
        'respond-blocked',
        'Blocked before answering',
        'No try is used.',
        [sent, ['respond', 'stop.block', 'retryAfter says how long is left.']],
      ],
      [
        'respond-storage-down',
        'Storage fails while answering',
        'respond always refuses when it cannot check.',
        [sent, ['respond', 'stop.down', 'Refused.']],
      ],
      [
        'checker-down',
        'Your provider is down',
        'It could not say whether the answer is right, so it never counts as right.',
        [sent, ['respond', 'right.broken', 'One try is used.']],
      ],
    ],
  ],
  [
    'Using the grant',
    [
      [
        'used-twice',
        'The same grant twice',
        'A double click, or two servers at once.',
        [sent, right, used, ['redeem', 'grant.used', 'The action does not run again.']],
      ],
      [
        'open-used-twice',
        'The same grant twice, on an open action',
        'A grant that is sent has to be good, even where none is needed.',
        [
          [
            'request',
            'issue.ok',
            'One strike, and a challenge is issued.',
            { via: ['limit.stepChallenge'] },
          ],
          right,
          used,
          ['redeem', 'grant.used', 'The action does not run again.'],
        ],
      ],
      [
        'grant-each-time',
        'A grant for every allowed request',
        'grants: always, for an open action that another service performs.',
        [['request', 'need.grant', 'Every check passes, and it comes with a grant.'], used],
      ],
      [
        'grant-left-out',
        'No grant, where one is always given',
        'With grants: always, redeem never takes the word of whoever calls it.',
        [
          ['request', 'need.grant', 'Every check passes, and it comes with a grant.'],
          ['redeem', 'grant.none', 'The grant was not passed on, so the action does not run.'],
        ],
      ],
      [
        'details-changed',
        'The intent changed',
        'The details differ from the ones approved.',
        [sent, right, ['redeem', 'grant.changed', 'The action does not run.']],
      ],
      [
        'grant-late',
        'The grant is too old',
        'Ten minutes, unless you change it.',
        [sent, right, ['redeem', 'grant.late', 'The action does not run.']],
      ],
      [
        'now-protected',
        'Protected in the meantime',
        'It was open when asked. By the time it ran, it needed a challenge.',
        [
          ['request', 'need.no', 'Every check passes.'],
          ['redeem', 'grant.none', 'The action does not run.'],
        ],
      ],
      [
        'redeem-missing',
        'A signal is missing before the action',
        'Every call needs the same signals.',
        [sent, right, ['redeem', 'facts.missing', 'The action does not run. The grant is kept.']],
      ],
      [
        'redeem-banned',
        'Banned before the action',
        'Bans are checked on every call.',
        [sent, right, ['redeem', 'stop.ban', 'The action does not run.']],
      ],
      [
        'redeem-blocked',
        'Blocked before the action',
        'The grant is kept for later.',
        [sent, right, ['redeem', 'stop.block', 'The action does not run.']],
      ],
      [
        'redeem-waiting',
        'Told to wait before the action',
        'Only open actions check this.',
        [
          ['request', 'need.no', 'Every check passes.'],
          ['redeem', 'stop.wait', 'The action does not run.'],
        ],
      ],
      [
        'redeem-storage-down',
        'Storage fails before the action',
        'redeem always refuses when it cannot check.',
        [sent, right, ['redeem', 'stop.down', 'The action does not run.']],
      ],
    ],
  ],
  [
    'Failures only you can see',
    [
      [
        'failure-counted',
        'A wrong password',
        'The guard says yes, then your own check says no.',
        [
          ['request', 'need.no', 'Every check passes.'],
          ['report', 'count.counted', 'One failure is counted.'],
        ],
      ],
      [
        'failure-escalates',
        'Too many failures from one source',
        'The source moves up a step.',
        [
          ['request', 'need.no', 'Every check passes.'],
          ['report', 'count.strike', 'Its next request is told to wait.'],
        ],
      ],
      [
        'failure-protects',
        'Too many failures on one subject',
        'The subject is protected. Its owner passes a challenge and carries on.',
        [
          ['request', 'need.no', 'Every check passes.'],
          ['report', 'count.protect', 'From now on, everyone is challenged for it.'],
        ],
      ],
    ],
  ],
];
export const paths = groups.flatMap(([group, list]) =>
  list.map(([id, title, text, steps]) => ({ group, id, title, text, steps })),
);
