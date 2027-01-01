# Estimating the cost of a change

A cost estimate is three numbers: the unit price (from the provider's page, read today, with its date), the expected volume (from traffic, logs or the product's plan) and their product per month. Write it in one line in the delivery's notes; round generously, the point is the order of magnitude.

```text
price sync cron: 43,200 runs/month x 2 s x 1 vCPU at 0.000024 USD/vCPU-s = 2.07 USD, plus the database kept awake: ~730 h at the tier's hourly price
```

## Contents

- [Price points read on 2027-01-01](#price-points-read-on-2027-01-01)
- [Common traps](#common-traps)

## Price points read on 2027-01-01

Starting points only. Regions, plans and contracts change them; re-read the page before quoting.

| Item | Price | Source |
|---|---|---|
| Cloud Run, request-based, active CPU | 0.000024 USD per vCPU-second; idle minimum instances 0.0000025 USD per vCPU-second; free 180,000 vCPU-s a month | cloud.google.com/run/pricing |
| NAT gateway, us-east-1 | 0.045 USD per hour and 0.045 USD per GB processed (third-party source; AWS's page lists the charge without the rate) | encore.dev, 2026-12-12 |
| Gateway VPC endpoint (S3, DynamoDB) | no hourly or data processing charge | aws.amazon.com/vpc/pricing |
| DynamoDB on-demand, N. Virginia | 0.625 USD per million writes, 0.125 USD per million reads | aws.amazon.com/dynamodb/pricing |
| BigQuery on-demand | 6.25 USD per TiB scanned, first TiB a month free, `LIMIT` does not reduce it | cloud.google.com/bigquery/pricing |
| Datadog | logs 0.10 USD per GB ingested; custom metrics 5 USD per 100 a month | datadoghq.com/pricing/list |
| Grafana Cloud Pro | metrics from 6.50 USD per 1k series; logs 0.40 USD per GB written; free tier 10k series and 50 GB | grafana.com/pricing |
| Claude API | Opus 5.6 4/20 USD, Sonnet 5.6 2/10 USD, Haiku 5.5 from 0.10/0.50 USD per million input/output tokens; cache read 0.1x input or less, 5-minute cache write 1.25x, 1-hour write 2x; Batch 50% off | platform.claude.com pricing |
| GitHub Actions | hosted runner prices cut up to 39% on 2026-01-01; cache 10 GB per repository free; the self-hosted platform fee postponed | github.com resources, 2025-12-15 (old) |

## Common traps

- **A health check or keep-warm ping** on a scale-to-zero service or database makes it always-on.
- **Per-request server rendering** of a page that changes once a day: render static and revalidate.
- **Retries without a cap** on a paid API multiply the bill during an outage.
- **Debug logging left on,** and logs of full request and response bodies.
- **Metric tags with ids** (user, order, URL path with ids): each value is a new series.
- **Cross-region reads** from a service in one region and a database in another: latency and egress both.
- **Artifacts and logs kept for the maximum retention** when a week would do.
- **An LLM call per keystroke** or per list item, where a debounce, a batch or a cache would do; an uncached system prompt of several thousand tokens on every call.
- **Development agents** reading the same large files in every session: a project skill or a codegraph index answers the question cheaper.
