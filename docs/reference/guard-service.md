# Guard service

`guardService` puts a guard behind HTTP, and `remoteGuard` calls it. [Run guard as a service](../guides/run-guard-as-a-service.md) shows how they fit together.

## guardService

From `@diegoaltoworks/guard/guard-service`. Returns a listener for `node:http`. In Express, add it before anything that reads the body.

| Option      | Default  | What it sets                                                                |
| ----------- | -------- | --------------------------------------------------------------------------- |
| `guard`     | required | From `createGuard`                                                          |
| `appOf`     | required | Says which app is calling, from `{ request }`. `undefined` refuses it       |
| `maxBytes`  | 65536    | The largest body it accepts                                                 |
| `onProblem` | none     | Receives `{ status, call, app, error }` for every reply that isn't a result |

`appOf` returns an app:

| Field   | What it is                                                                               |
| ------- | ---------------------------------------------------------------------------------------- |
| `name`  | For your logs                                                                            |
| `can`   | For each action, the calls it may make: `request`, `respond`, `redeem`, `reportFailure`. |
| `admin` | `true` to let it `ban`, `unban`, `block` and `unblock`, for any signal                   |

## appsByToken

Makes an `appOf` from a list of apps, each with its `tokens`. It reads `authorization: Bearer ...`. A token has at least 32 characters and belongs to one app. To change one, list the new token beside the old one until every copy of the app has it.

To recognise apps another way, such as by client certificate, write `appOf` yourself.

## remoteGuard

From `@diegoaltoworks/guard/remote-guard`. Returns a guard with every [method](api.md#methods) but `run`.

| Option          | Default  | What it sets                                                                          |
| --------------- | -------- | ------------------------------------------------------------------------------------- |
| `url`           | required | Where the service is. Must be HTTPS, except on localhost                              |
| `headers`       | none     | A function that returns the headers for each call, such as a token                    |
| `timeoutMs`     | 5000     | How long to wait for `headers` and the reply together                                 |
| `allowHttp`     | `false`  | Allows plain HTTP, for a network that encrypts traffic itself, such as a service mesh |
| `allowWhenDown` | none     | Open actions whose `request` is allowed when the service can't be reached             |
| `onError`       | none     | Receives `{ call, action, error }` when the service can't be reached or fails         |

| What happened                                                  | What the app sees                                |
| -------------------------------------------------------------- | ------------------------------------------------ |
| No reply, a timeout, a 5xx or a reply that isn't a result      | `{ allowed: false }`, and `onError` is called    |
| Any other 4xx, such as a wrong token or a call it may not make | It throws an `HttpError`, which has the `status` |
| `ban`, `unban`, `block` or `unblock` fails                     | It throws                                        |

## HTTP

For an app that isn't written in Node, call the service directly. Send JSON with `POST`, and the same fields as [the methods](api.md#methods).

| Path                                                                    | Reply                                                                     |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `/v1/request`, `/v1/respond`, `/v1/redeem`                              | The [result](api.md#result), with status 200 whether or not it is allowed |
| `/v1/reportFailure`, `/v1/ban`, `/v1/unban`, `/v1/block`, `/v1/unblock` | `{}`                                                                      |

| Status | Meaning                                                                     |
| ------ | --------------------------------------------------------------------------- |
| 400    | The call is malformed, or its intent isn't valid                            |
| 401    | The app isn't known                                                         |
| 403    | The app may not make this call for this action                              |
| 404    | There is no such call                                                       |
| 413    | The body is too large                                                       |
| 500    | Something failed. For any of the first three paths, treat it as not allowed |

The reason for an error goes to `onProblem`, not to the caller.
