---
name: keeping-costs-down
description: Guides keeping running costs in check while building — compute and network, databases, front-end delivery, CI minutes, logs and metrics, AI tokens. Use when a change adds infrastructure, a scheduled job, a service or store, a CI job, logging, metrics or an LLM call, or the person mentions cost, bill, pricing, budget, egress, free tier, tokens or "why is this so expensive". Not for speed alone (keeping-pages-fast, speeding-up-builds, tuning-pipelines).
---

# Keeping costs down

Cost bugs look like working code: a log line per request at debug level, a metric tagged with the user id, a health check that keeps a scale-to-zero database awake, a NAT gateway carrying traffic that a free VPC endpoint would, a prompt sent uncached a thousand times a day. None fails a test; each shows up weeks later on an invoice. This skill makes the cost of a change visible when it is made, in the billing model the project actually has (ask once where it runs and who pays, then record it in "This project"), and suggests the cheaper shape with its trade-off (base rule 3: never switch plans or providers on your own).

## What to check in a change

- **Always-on versus per-use:** a minimum instance, a provisioned database or a warm pool bills while idle; per-request billing bills nothing idle but pays a cold start. Name which one the change uses and why. Scheduled jobs and health checks that run every minute turn per-use into always-on.
- **Network:** traffic through a NAT gateway is billed per GB on top of data transfer; cross-zone and cross-region traffic and egress to the internet are billed; traffic to the provider's own storage can go through a free gateway endpoint. Keep chatty services in one zone and region with their database.
- **Databases:** the query shape is the bill on pay-per-read stores (BigQuery scans, DynamoDB read and write units, Firestore document reads); on provisioned ones, connections and instance size are. `working-with-databases` has the checks.
- **Front end:** bytes served (images, video, bundles) are bandwidth and CDN cost; cache headers and image formats are the cheapest fix. Edge and server functions bill per invocation and duration: a page rendered on the server for every visit costs more than a static one revalidated.
- **CI:** minutes on hosted runners, larger runners and macOS cost more per minute; cache size above the free quota and artifact retention are billed. Affected-only runs and caching (`tuning-pipelines`) are the biggest lever.
- **Logs and metrics:** ingest is billed per GB and metrics per unique series, so each tag value multiplies the count. No debug logs in production by default, sampling for high-volume success logs, and no unbounded tag values (user id, request id, URL with ids) on metrics.
- **AI in the product:** tokens in and out per call times calls per day. Cache the stable prefix (system prompt, tools, documents), pick the smallest model that passes the evals, cap `max_tokens`, batch work that can wait. `building-ai-features` has the detail.
- **AI in development:** agents that read whole files or run long tool loops spend the person's plan or API budget; subagents for wide reads, a cheaper model for research and summaries (the plugin's `researcher` runs on Sonnet), and scripts instead of model steps for what has a fixed shape.

How to estimate a change in a few lines, and the price points read when this pack was written, are in [references/estimating.md](references/estimating.md). Prices change: quote the provider's page read today, with its date.

## Check it

1. The delivery's notes carry a one-line estimate when the change adds a billed resource or a per-request cost: unit price (with the page and date), expected volume, monthly total. "Under 1 USD a month" is a fine answer.
2. Configuration the change adds is read for the defaults that bill: minimum instances, provisioned capacity, log level, retention days, autoscaling floors.
3. When the project has budgets or alerts (a cloud budget, a spend cap on the AI provider), the change stays within them or the person is told which one it moves.

## Suggestions

- **A budget alert per environment** at the cloud provider and a spend cap at the AI provider. Cost: minutes; catches a runaway loop in hours instead of at month end.
- **Cost tags or labels** on every resource (service, environment, owner). Cost: a convention in the infrastructure code; makes the bill readable per service.
- **Log sampling and retention per level.** Cost: a logger setting; usually the largest observability saving.

## This project

<!-- setup: where it runs and how each part is billed (serverless per request, containers with minimum instances, managed database tier, CDN), and who pays -->
<!-- setup: budgets, alerts and spend caps that exist, and the monthly figure the team considers normal -->
<!-- setup: the AI providers and models in the product, and the development tools whose cost the team watches -->
<!-- setup: suggestions declined and why -->

## Examples

1. **"Add a cron that syncs prices every minute"** on a scale-to-zero database. Acceptance: the reply names that the job keeps the database awake all month, gives the estimate either way, and offers a longer interval or an event-driven sync before writing the job.
2. **"Log every request body for debugging."** Acceptance: the change logs at debug level off by default in production (or samples), keeps personal data out, and the delivery notes carry the ingest estimate at the project's log price.
3. **"The chatbot bill doubled this month."** Acceptance: the analysis reads token usage per request shape, finds the uncached prefix or the model choice behind it, and proposes prompt caching or a smaller model checked against the evals, with the expected saving.

## Maintenance

- Sources, checked 2027-01-01: [Cloud Run pricing](https://cloud.google.com/run/pricing) (undated, read 2026-10-27), [Amazon VPC pricing](https://aws.amazon.com/vpc/pricing/) (2026-12-16), [NAT gateway pricing guidance](https://docs.aws.amazon.com/vpc/latest/userguide/nat-gateway-pricing.html) (undated), [DynamoDB on-demand pricing](https://aws.amazon.com/dynamodb/pricing/on-demand/) (2026-12-16), [BigQuery pricing](https://cloud.google.com/bigquery/pricing) (undated, read 2026-10-27), [GitHub Actions 2026 pricing changes](https://github.com/resources/insights/2026-pricing-changes-for-github-actions) (2025-12-15, old), [Actions retention](https://github.blog/changelog/2026-10-01-actions-retention-now-covers-checks-runs-and-statuses) (2026-10-01), [Datadog custom metrics](https://docs.datadoghq.com/metrics/custom_metrics/) and [pricing](https://www.datadoghq.com/pricing/list/) (undated), [Grafana Cloud pricing](https://grafana.com/pricing/) (undated), [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing) and [prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) (undated, read 2027-01-01).
- Written 2027-01-01.
- Known limits: prices move often and differ by region and contract, so every figure in the reference is a starting point to re-read; the GitHub self-hosted runner platform fee was postponed with no new date as of the last source found.
