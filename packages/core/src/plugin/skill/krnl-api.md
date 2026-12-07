## [API](https://krnl-code.vercel.app/docs/api)

Krnl exposes an HTTP API from its server.

Use your built-in tools first (including `tools.krnl.*` and other Code Mode
namespaces in `search(...)`). Only fall back to `fetch("krnl:///api/...")`
for things they do not cover. It reaches this Krnl server,
already signed in, and uses the session's directory. `current` in place of a
session ID names the calling session:

```js
const session = await (await fetch("krnl:///api/session/current")).json()
```

Read `skill://krnl/api.md` for the available endpoints, then the file it
points to for the group you need.
