/**
 * Who calls whom, in order, for each documented way to use the guard. tools/diagrams.mjs draws them.
 *
 * who:   [name, a few words, kind]. The guard is `key`.
 * where: one letter for each of them. The same letter: they run in one app. `*`: in every app that
 *        calls it. `u` is a person and `c` is their screen. A step between two letters crosses the network.
 * steps: 'A heading', or [from, to, words, more]. `more` is 'reply' (dashed), or 'act' for your action.
 *        From and to the same: something it does by itself. Steps are numbered in order, and code
 *        samples in the docs use the same numbers.
 */
const guard = ['Guard', 'limits, tries, grants', 'key'];
const client = ['Client', 'web page or app'];
const server = ['Your server', 'calls the guard'];
const user = ['User', 'the owner'];
const FIRST = 'First call'; const SECOND = 'Second call, with the code';

export const flows = {
  oneplace: { title: 'One server does everything', where: 'c a a u', who: [client, server, guard, user], steps: [
    FIRST, [0, 1, 'the details'], [1, 2, 'request'], [2, 3, 'a code, local or remote'], [2, 1, 'challenge', 'reply'], [1, 0, '202, challenge', 'reply'],
    SECOND, [3, 0, 'types the code'], [0, 1, 'details, challenge, answer'], [1, 2, 'respond'], [2, 1, 'allowed', 'reply'], [1, 1, 'your action', 'act'], [1, 0, '200, done', 'reply'],
  ], note: 'If request allows it, the action runs straight after step 2. There is no second call.' },

  twoplaces: { title: 'A downstream server asks, an upstream server acts', where: 'c a * b', who: [client, ['Downstream server', 'request, respond'], ['Guard', 'in both, one storage', 'key'], ['Upstream server', 'redeem, then act']], steps: [
    FIRST, [0, 1, 'the details'], [1, 2, 'request'], [2, 1, 'challenge', 'reply'], [1, 0, '202, challenge', 'reply'],
    SECOND, [0, 1, 'details, challenge, answer'], [1, 2, 'respond'], [2, 1, 'allowed, grant', 'reply'], [1, 3, 'the change, grant'],
    [3, 2, 'redeem, with the grant'], [2, 3, 'allowed', 'reply'], [3, 3, 'your action', 'act'], [3, 1, 'done', 'reply'], [1, 0, '200, done', 'reply'],
  ], note: 'If request allows it, the downstream server goes from step 2 to step 8, with no grant. The upstream server still calls redeem.' },

  service: { title: 'Guard as a service', where: 'c b g a', who: [client, ['Downstream server', 'with remoteGuard'], ['Guard service', 'the only one with storage', 'key'], ['Upstream server', 'with remoteGuard']], steps: [
    FIRST, [0, 1, 'the details'], [1, 2, 'request'], [2, 1, 'challenge', 'reply'], [1, 0, '202, challenge', 'reply'],
    SECOND, [0, 1, 'details, challenge, answer'], [1, 2, 'respond'], [2, 1, 'allowed, grant', 'reply'], [1, 3, 'the change, grant'],
    [3, 2, 'redeem, with the grant'], [2, 3, 'allowed', 'reply'], [3, 3, 'your action', 'act'], [3, 1, 'done', 'reply'], [1, 0, '200, done', 'reply'],
  ], note: 'If request allows it, the downstream server goes from step 2 to step 8, with no grant. The upstream server still calls redeem.' },

  run: { title: 'The shortcut: run', where: 'c a a u', who: [client, server, guard, user], steps: [
    FIRST, [0, 1, 'the details'], [1, 2, 'run'], [2, 3, 'a code, local or remote'], [2, 1, 'challenge', 'reply'], [1, 0, '202, challenge', 'reply'],
    SECOND, [3, 0, 'types the code'], [0, 1, 'details, challenge, answer'], [1, 2, 'run, with the challenge'], [2, 2, 'respond, redeem'],
    [2, 1, 'calls act'], [1, 1, 'your action', 'act'], [1, 2, 'what act returned'], [2, 1, 'allowed, result', 'reply'], [1, 0, '200, done', 'reply'],
  ] },

  local_issuer: { title: 'Local issuer, local delivery', where: 'a a a u', who: [server, ['Guard', 'asks, counts tries', 'key'], ['localIssuer', 'makes, sends, checks'], user], steps: [
    FIRST, [0, 1, 'request'], [1, 2, 'issue: id, resource, subject'], [2, 2, 'makes the code'], [2, 2, 'finds the address'], [2, 3, 'the code'], [2, 1, 'true: it was sent', 'reply'], [1, 0, 'challenge', 'reply'],
    SECOND, [0, 1, 'respond'], [1, 1, 'counts the try'], [1, 2, 'verify: id, answer'], [2, 2, 'works it out again'], [2, 1, 'true: it is right', 'reply'], [1, 0, 'allowed', 'reply'],
  ], note: 'Steps 4 to 6 are the send function that you give to localIssuer. The answer is checked locally.' },

  remote_provider: { title: 'Remote issuer, from a provider', where: 'a a a p u', who: [server, guard, ['Your port', 'finds the address'], ['Provider', 'sends, checks'], user], steps: [
    FIRST, [0, 1, 'request'], [1, 2, 'issue'], [2, 2, 'finds the address'], [2, 3, 'start: address, id'], [3, 4, 'the code'], [3, 2, 'accepted', 'reply'], [2, 1, 'true: it was sent', 'reply'], [1, 0, 'challenge', 'reply'],
    SECOND, [0, 1, 'respond'], [1, 2, 'verify, with the answer'], [2, 3, 'check: id, answer'], [3, 2, 'right', 'reply'], [2, 1, 'true', 'reply'], [1, 0, 'allowed', 'reply'],
  ] },

  remote_delivery: { title: 'Local issuer, remote delivery', where: 'a a a d u', who: [server, ['Guard', 'counts tries', 'key'], ['localIssuer', 'makes, checks'], ['Delivery service', 'finds, sends'], user], steps: [
    FIRST, [0, 1, 'request'], [1, 2, 'issue: id, resource, subject'], [2, 2, 'makes the code'], [2, 3, 'resource, subject, code'], [3, 3, 'finds the address'], [3, 4, 'the code'], [3, 2, 'sent: true', 'reply'], [2, 1, 'true: it was sent', 'reply'], [1, 0, 'challenge', 'reply'],
    SECOND, [0, 1, 'respond'], [1, 1, 'counts the try'], [1, 2, 'verify: id, answer'], [2, 2, 'works it out again'], [2, 1, 'true: it is right', 'reply'], [1, 0, 'allowed', 'reply'],
  ], note: 'If step 7 is false or an error, nothing is allowed. The answer is checked locally.' },

  remote_issuer: { title: 'Remote issuer', where: 'a a d u', who: [server, ['Guard, remoteIssuer', 'asks, counts tries', 'key'], ['Issuer service', 'makes, checks'], user], steps: [
    FIRST, [0, 1, 'request'], [1, 2, '/issue: id, resource, subject'], [2, 2, 'makes the code'], [2, 2, 'finds the address'], [2, 3, 'the code'], [2, 1, 'sent: true', 'reply'], [1, 0, 'challenge', 'reply'],
    SECOND, [0, 1, 'respond'], [1, 1, 'counts the try'], [1, 2, '/verify: id, answer'], [2, 2, 'works it out again'], [2, 1, 'verified: true', 'reply'], [1, 0, 'allowed', 'reply'],
  ], note: 'If step 6 is false or an error, nothing is allowed. The answer is checked remotely.' },

  authenticator: { title: 'An authenticator app', where: 'a a a u', who: [server, guard, ['Your port', 'checks with TOTP'], user], steps: [
    FIRST, [0, 1, 'request'], [1, 2, 'issue'], [2, 2, 'is an app set up?'], [2, 1, 'true', 'reply'], [1, 0, 'challenge', 'reply'],
    SECOND, [3, 0, 'the code from the app, through the client'], [0, 1, 'respond'], [1, 2, 'verify, with the answer'], [2, 2, 'checks, marks it used'], [2, 1, 'true', 'reply'], [1, 0, 'allowed', 'reply'],
  ], note: 'Nothing is sent. Step 9 saves the time step, so the same code cannot be used twice.' },

  approval: { title: 'Wait for a yes', where: 'a a s u', who: [server, guard, ['Approval service', 'asks, records'], ['Approver', 'user or colleague']], steps: [
    FIRST, [0, 1, 'request'], [1, 2, 'issue'], [2, 3, 'may this go ahead?'], [2, 1, 'true: they were asked', 'reply'], [1, 0, 'challenge', 'reply'],
    'They decide', [3, 2, 'yes'], [2, 0, 'they said yes'],
    'Second call, with any text as the answer', [0, 1, 'respond'], [1, 2, 'verify'], [2, 1, 'true: they said yes', 'reply'], [1, 0, 'allowed', 'reply'],
  ], note: 'Step 7 is your own message. Call respond after it, not in a loop.' },

  pickedby: { title: 'Each user has their own kind', where: 'a a a a a', who: [server, guard, ['pickedBy', 'one port'], ['Sent code', 'for some users'], ['Authenticator', 'for others']], steps: [
    'A user with an authenticator app', [0, 1, 'request'], [1, 2, 'issue'], [2, 2, 'looks up their kind'], [2, 4, 'issue'], [4, 2, 'true', 'reply'], [2, 1, 'true', 'reply'], [1, 0, 'challenge', 'reply'],
    SECOND, [0, 1, 'respond'], [1, 2, 'verify, with the answer'], [2, 2, 'the same kind again'], [2, 4, 'verify'], [4, 2, 'true', 'reply'], [2, 1, 'true', 'reply'], [1, 0, 'allowed', 'reply'],
  ] },

  write: { title: 'A payment that is safe to repeat', where: 'c a a p', who: [client, server, guard, ['Payment provider', 'keeps the key']], steps: [
    SECOND, [0, 1, 'details, challenge, answer'], [1, 2, 'respond'], [2, 1, 'allowed', 'reply'], [1, 3, 'withdraw, idempotency key'], [3, 3, 'pays once', 'act'],
    'The reply is lost, so your server tries again', [1, 3, 'withdraw, the same key'], [3, 1, 'already done', 'reply'], [1, 0, '200, done', 'reply'],
  ], note: 'The guard allows one attempt. The key makes repeats of that attempt safe.' },

  emailchange: { title: 'Confirm now, apply at a steady rate', where: 'a * q w', who: [server, ['Guard', 'in both, one storage', 'key'], ['Queue', 'yours'], ['Worker', 'applies changes']], steps: [
    'Confirm, with changeEmail', [0, 1, 'request'], [1, 0, 'challenge', 'reply'], [0, 1, 'respond'], [1, 0, 'allowed', 'reply'], [0, 2, 'add the change'],
    'Apply, with applyEmail', [2, 3, 'the change'], [3, 1, 'request'], [1, 3, 'allowed', 'reply'], [3, 3, 'applies it once', 'act'],
  ], note: 'If step 8 has retryAfter instead, the change goes back to the queue for that long.' },

  nochallenge: { title: 'Limits alone', where: 'c a a', who: [client, server, guard], steps: [
    'Within the limits', [0, 1, 'the details'], [1, 2, 'request'], [2, 1, 'allowed', 'reply'], [1, 1, 'your action', 'act'], [1, 0, '200, done', 'reply'],
    'Over a limit', [0, 1, 'the details'], [1, 2, 'request'], [2, 1, 'retryAfter', 'reply'], [1, 0, '429, wait', 'reply'],
  ] },

  login: { title: 'A login', where: 'c a a u', who: [client, server, guard, user], steps: [
    'A wrong password', [0, 1, 'name, password'], [1, 2, 'request'], [2, 1, 'allowed', 'reply'], [1, 1, 'checks the password'], [1, 2, 'reportFailure'], [1, 0, '401', 'reply'],
    'After too many failures, everyone is challenged', [0, 1, 'name, password'], [1, 2, 'request'], [2, 3, 'a code, if the password is right'], [2, 1, 'challenge', 'reply'], [1, 0, '202, challenge', 'reply'],
    SECOND, [0, 1, 'details, challenge, answer'], [1, 2, 'respond'], [2, 1, 'allowed', 'reply'], [1, 1, 'checks it, logs in', 'act'], [1, 0, '200, done', 'reply'],
  ] },

  lookup: { title: 'A lookup', where: 'c a a u', who: [client, server, guard, user], steps: [
    'Within the limits', [0, 1, 'order number, postcode'], [1, 2, 'request'], [2, 1, 'allowed', 'reply'], [1, 1, 'finds the order', 'act'], [1, 0, '200, the order', 'reply'],
    'After many different orders from one device', [0, 1, 'order number, postcode'], [1, 2, 'request'], [2, 3, 'a code, if the details match'], [2, 1, 'challenge, either way', 'reply'], [1, 0, '202, challenge', 'reply'],
    SECOND, [0, 1, 'details, challenge, answer'], [1, 2, 'respond'], [2, 1, 'allowed', 'reply'], [1, 1, 'finds the order', 'act'], [1, 0, '200, the order', 'reply'],
  ], note: 'If no order is found, call reportFailure, as a login does for a wrong password.' },

  partner: { title: "Through a partner's server", where: 'u c p a', who: [user, ["Partner's app", 'holds the challenge'], ["Partner's server", 'passes it on'], ['Your server', 'with the guard', 'key']], steps: [
    FIRST, [1, 2, 'the details'], [2, 3, 'the details'], [3, 3, 'request'], [3, 0, 'the code, to the address on file'], [3, 2, 'challenge', 'reply'], [2, 1, 'challenge', 'reply'],
    SECOND, [0, 1, 'types the code'], [1, 2, 'details, challenge, answer'], [2, 3, 'details, challenge, answer'], [3, 3, 'respond, then act', 'act'], [3, 2, 'done', 'reply'], [2, 1, 'done', 'reply'],
  ] },

  agent: { title: 'In a call centre', where: 'u c a a', who: [user, ["Agent's screen", 'holds the challenge'], server, guard], steps: [
    FIRST, [0, 1, 'asks for a change'], [1, 2, 'the details'], [2, 3, 'request'], [3, 0, 'the code, local or remote'], [3, 2, 'challenge', 'reply'], [2, 1, '202, challenge', 'reply'],
    SECOND, [0, 1, 'reads the code out'], [1, 2, 'details, challenge, answer'], [2, 3, 'respond'], [3, 2, 'allowed', 'reply'], [2, 2, 'your action', 'act'], [2, 1, '200, done', 'reply'],
  ] },

  limiter: { title: 'With rate-limiter-flexible', where: 'a a a', who: [server, guard, ['rate-limiter-flexible', 'counts per ip']], steps: [
    [0, 1, 'request'], [1, 2, 'count one for this ip'], [2, 1, 'within its limit, or full', 'reply'], [1, 1, 'checks its own limits'], [1, 0, 'allowed, or retryAfter', 'reply'],
  ], note: 'Limits on the same signal are checked at the same time.' },
};
