# Security

## Reporting a vulnerability

Report it in private: open the repository's **Security** tab on GitHub and choose **Report a vulnerability**. Please do not open a public issue or pull request.

Include the effect, the settings needed, and the steps or a failing test.

## Status

Guard is provided as is, under the [MIT licence](LICENSE).

- **What is tested:** parallel calls on every storage adapter, and what happens when storage fails. The tests run on every change.
- **What depends on you:** a single app and a distributed system carry different risks. Decide what you need to protect, and test your own setup against it.
- **Reviews:** no outside party has reviewed or certified it.

## What it does not do

- **Authorise.** `allowed` means the caller passed the guard, not that they may touch the subject. Check that yourself.
- **Limit overall traffic.** Do that at your CDN or network edge.
- **Tell the owner from another person with the same details, on an open action.** Limits count requests. Make an action `sensitive` to require a challenge, and show only part of a value on open views.
- **Promise single use across a failover.** Redis copies to its replicas a moment later. If it fails in that moment, a used grant can come back, and a new ban can be lost. For anything that cannot be undone, also use an idempotency key in your own database.
- **Verify identity strongly.** An emailed or texted code is as strong as the inbox or phone that receives it.

## What you must get right

- Take the IP from a proxy you trust. The caller can set any header.
- Have your challenge provider look the address up in your own records. Never send a code to an address from the request.
- If another service sends or checks codes, have it accept calls only from the guard's app. A direct call skips the limits on codes and tries.
- Keep a grant between your own services, and out of URLs and logs. Until `redeem`, whoever holds it can perform that one action.
- If one service calls `respond` and another performs the action, call `redeem` in the second, whether or not it was given a grant. Without it, that service relies on its caller.
- If that action is `open`, also set `grants: 'always'`. Otherwise `redeem` can't tell whether `request` was called, or whether a limit was full.
- If several apps use the guard, [run it as a service](docs/guides/run-guard-as-a-service.md). Give each app its own token and only the calls it makes, and let only the service reach the storage. The service relies on the signals that apps send.
- Keep `secret` private and random. Changing it resets all counters, blocks, bans and challenges held in storage.
- Use `protect` for a `subject`, not a wait, block or ban. Those would also apply to its owner.
- Pass `device` and `ip` on every call. They stop one source from using up all the codes for a subject, and they keep a share for a device that has passed before. When the total for a subject is used up, an owner on a new device waits for the window to pass. See [Codes are shared out](docs/escalation.md#codes-are-shared-out).
- Have your provider answer `true` only when the challenge was really sent. Until then, no answer to it is right. Wrong details use up no codes if it answers `false` for them.
- Set a high limit for failures counted across a whole action. Reaching it turns on challenges for everyone.
