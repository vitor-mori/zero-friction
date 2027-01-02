# Failure report relay

A Cloudflare Worker that opens the plugin's failure-report issues, the only way reports leave a machine: no GitHub account of the person's is used. The client sends it the closed payload of `scripts/telemetry/telemetry/payload.mjs`; the relay checks it again and then comments on the open issue of the same group or opens a new one with its own token ([ADR 0002](../adr/0002-failure-telemetry.md)).

What it checks before anything reaches GitHub:

- a `POST` with `content-type: application/json`, at most 32 KB, schema 1 with 1 to 5 reports;
- a client address (`cf-connecting-ip`), and at most 20 posts a day from it, counted in KV under a hash of the address that expires after two days (the raw address is not stored); the optional rate limit binding adds a per-minute limit;
- each report alone: exact fields, closed lists, counts from 0 to 1000, a source and frames that are files of the last releases (30 by default, from git history, plus the checkout deployed), a signature that the sender's cleaning leaves as it is and that holds only the plugin's own words and nothing GitHub acts on (`@`, `#` before a digit, `|`, quotes), and a fingerprint it recomputes;
- one report per group per day, and about 10 new issues and 50 comments a day for the whole relay;
- a group whose issue was closed as not planned, or labelled `wontfix`, gets no new issue or comment.

Cloudflare sees the client's IP address with every request, as with any site it serves; the maintainer can see it in the Worker's logs when logs are on.

Deployed at `https://zero-friction-telemetry.vitor-mori.workers.dev` (2027-01-01), which is the plugin's default `telemetry.endpoint`.

**With each release:** `node dev/telemetry-relay/deploy.mjs` from the clone that holds `wrangler.toml`, once the release is merged. It checks that the clone is on `main`, clean and level with its remote (it fetches first; `--no-fetch` offline), builds `vocab.json` (`build.mjs`), runs `npx wrangler deploy`, checks with `wrangler secret list` that `GITHUB_TOKEN` is set, probes the endpoint (a `GET` must answer 405 and a `POST` that is not JSON 415, which the worker returns only once `GITHUB_TOKEN` and `SEEN` are there; neither reaches GitHub nor counts against an address's cap) and removes the `.wrangler/` folder wrangler leaves here. Without `wrangler.toml` it stops and names the setup below.

Until the relay is deployed again, reports from the new release that name a file or a word it added are answered `report refused: relay older than <client version> (built from <relay version>)`; the client tries those again after two days, and keeps any other refused report on the machine until its own plugin version changes, so refused groups do not take the day's five places. The vocabulary is the union over the last releases, so clients that did not update yet still pass.

Deploying on every merge to `main` from a GitHub workflow is possible, but it needs a Cloudflare API token with Workers edit rights as a repository secret and the KV id from `wrangler.toml` in the workflow: not set up, since the maintainer keeps the Cloudflare access on their machine.

## Deploy (the author's step)

1. A Cloudflare account. The Workers Free plan allows 100,000 requests a day and includes KV ([Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), read 2027-01-01), far more than failure reports need.
2. A GitHub fine-grained token with access to `vitor-mori/zero-friction` only and the permission **Issues: read and write**, nothing else.
3. In this folder: `cp wrangler.toml.example wrangler.toml`, `npx wrangler kv namespace create SEEN` and the printed id in `wrangler.toml` (required: without it the relay answers 503; KV counts are eventually consistent, so requests at the same moment can pass a cap by a few), then `node dev/telemetry-relay/deploy.mjs` (builds the plugin's files and words the relay accepts, deploys and probes; run it again with each release). The first time it deploys and then stops at the secret check: `npx wrangler secret put GITHUB_TOKEN`, and run it again. `node build.mjs [--releases <n>]` alone only writes `vocab.json`.
4. Optional: the `[[ratelimits]]` block limits bursts per address ([rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), read 2027-01-01; whether the Free plan has it was not stated there, and the worker runs without it, with the daily cap per address still on).
5. Put the worker's `https://` address in the plugin's defaults (`telemetry.endpoint` in `scripts/config/templates/config.json`, done) and release: every machine with reports on then sends through it, unless its user file sets its own `telemetry.endpoint` (an empty one keeps the reports on that machine). Each of those machines shows a one-time message at the next session start saying that reports now go to the relay.

`node --test dev/tests/telemetry-relay.test.mjs` runs the worker against a fake GitHub.
