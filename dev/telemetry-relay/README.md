# Failure report relay

A Cloudflare Worker that opens the plugin's failure-report issues for people whose machine has no signed-in `gh` with access to `vitor-mori/zero-friction`, or who would rather the issues not carry their own GitHub account. The client sends it the same payload the `gh` path uses (`scripts/telemetry/telemetry/payload.mjs`); the relay checks it again (exact fields, closed lists, a source that is one of the plugin's files, a signature made only of the plugin's own words, a fingerprint it recomputes, a daily cap for the whole relay) and then comments on the open issue of the same group or opens a new one with its own token ([ADR 0002](../adr/0002-failure-telemetry.md)).

It is not deployed. Until it is, reports from machines without `gh` stay on those machines (`telemetry.mjs status` says so).

## Deploy (the author's step)

1. A Cloudflare account. The Workers Free plan allows 100,000 requests a day and includes KV ([Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), read 2027-01-01), far more than failure reports need.
2. A GitHub fine-grained token with access to `vitor-mori/zero-friction` only and the permission **Issues: read and write**, nothing else.
3. In this folder: `cp wrangler.toml.example wrangler.toml`, `npx wrangler kv namespace create SEEN` and the printed id in `wrangler.toml` (one report per group per day, and about 10 new issues and 50 comments a day at most for the whole relay; KV counts are eventually consistent, so requests at the same moment can pass the cap by a few), `node build.mjs` (the plugin's files and words the relay accepts; run it and deploy again with each release, or reports that name a newer file are refused one by one), then `npx wrangler deploy` and `npx wrangler secret put GITHUB_TOKEN`.
4. Optional: the `[[ratelimits]]` block limits posts per address ([rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), read 2027-01-01; whether the Free plan has it was not stated there, and the worker runs without it).
5. Put the worker's `https://` address in the plugin's defaults (`telemetry.endpoint` in `scripts/config/templates/config.json`) and release: every machine with reports on then sends through it (`via: auto`), unless its user file sets its own `telemetry.endpoint` (an empty one turns the relay off there).

`node --test dev/tests/telemetry-relay.test.mjs` runs the worker against a fake GitHub.
