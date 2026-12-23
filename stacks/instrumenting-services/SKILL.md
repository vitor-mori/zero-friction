---
name: instrumenting-services
description: Guides making a service observable so problems in production can be found and explained. Covers structured logs with levels and correlation ids, the RED metrics (rate, errors, duration) per endpoint and dependency, traces with OpenTelemetry propagated across calls, health and readiness checks, alerts on symptoms, and keeping personal data and secrets out of telemetry, working with the vendor or library the project already uses. Use when a change adds an endpoint, a job, a queue consumer or a call to another service, touches logging or error handling, or the person mentions logs, metrics, tracing, OpenTelemetry, monitoring, alerts, Grafana, Datadog, Sentry or "why is this slow in production". Not for browser performance (keeping-pages-fast), security event rules beyond logging them (securing-services), or CI and build time (tuning-pipelines).
---

# Instrumenting services

When something fails in production, the only witnesses are the logs, metrics and traces the code left behind. Agent-written code usually logs a free-text line in the happy path and nothing when it fails, or logs the whole request including the password. This skill adds the few signals that answer "what failed, for whom, since when, and where" with the tools the project already has. OpenTelemetry is the vendor-neutral default for new instrumentation; a project on Datadog, New Relic, Sentry or Micrometer keeps its tool, and the rules below apply through it (base rule 3).

## Signals

- **Structured logs,** one event per line as JSON (or the logger's structured mode), with `level`, a stable `message`, and fields instead of interpolated text: `log.info("order placed", { orderId, amountCents, traceId })`. Levels mean something: `error` needs a person, `warn` is unusual but handled, `info` is a business event, `debug` is off in production.
- **Log at the boundary of failure,** once, with the cause and the context; do not log and rethrow at every layer. Every caught exception is either handled (and logged as such) or rethrown, never swallowed.
- **Correlation:** a trace id on every log line and in error responses (`instance` or `traceId`, `designing-apis`), propagated to downstream calls and queue messages through W3C `traceparent` headers. OpenTelemetry's auto-instrumentation does this for common frameworks and HTTP clients.
- **RED metrics per endpoint and per dependency:** request rate, error rate, duration as a histogram (not an average), with low-cardinality labels (route template, method, status class; never user ids or raw URLs). Add a business counter when it is how the team knows the feature works (orders placed, payments failed).
- **Traces** for requests that cross services or do several slow things; spans around external calls, queries and queue handling, with attributes from the OpenTelemetry semantic conventions.
- **Health:** liveness says the process is alive (no dependency checks, or a stuck database restarts every pod); readiness says it can serve (dependencies reachable). Spring Boot Actuator, ASP.NET health checks and the framework equivalents provide both.
- **Alerts on symptoms people feel** (error rate, latency over the objective, queue age), not on every cause (CPU), each with a runbook line on what to check first.

## What stays out

Passwords, tokens, cookies, full card numbers, and personal data beyond what the purpose needs (LGPD and GDPR minimization) stay out of logs, metric labels and span attributes. Redact at the logger or the collector, not by hoping each call remembers. Request and response bodies are not logged by default.

## Check it

1. Run the changed path locally or in a test and read the output: one structured line per event, the trace id present, no secrets or personal data, the error path logs once with its cause.
2. For metrics, hit the metrics endpoint (`/actuator/prometheus`, `/metrics`) or the exporter's debug output and confirm the new series and its labels.
3. For traces, the console exporter or a local collector shows the new spans as children of the request span.

## Suggestions

- **OpenTelemetry SDK with auto-instrumentation** sending to the backend the team already uses (most vendors accept OTLP). Cost: a dependency and an agent or SDK setup; traces and metrics from common libraries without code changes.
- **A log redaction rule** for known sensitive fields at the logger or the collector. Cost: a small config; protects every future log call.
- **Service level objectives** for the main flows (for example 99.5% of checkouts succeed under 1 s) with alerts on the error budget burn. Cost: agreeing the numbers with the team and a dashboard.

## This project

<!-- setup: logger and format, metrics library and endpoint, tracing (OpenTelemetry, vendor agent, none) and where telemetry goes -->
<!-- setup: correlation id or trace id convention and how it reaches error responses -->
<!-- setup: fields that must never be logged in this domain, and the data rules that apply -->
<!-- setup: suggestions declined and why -->

## Examples

1. **"Add a consumer for the payment-confirmed queue"**. Acceptance: the handler continues the trace from the message headers, logs one structured line per message with the order id and outcome, counts processed and failed messages, and an exception is logged once with its cause before the message goes to retry or dead-letter.
2. **"Log the request so we can debug the 500s"**. Acceptance: the reply proposes logging route, status, duration and trace id with the error cause instead of the full body, says why (personal data, size), and adds the body only for a specific field the person names.
3. **"Checkout is slow in production"**. Acceptance: the reply reads the existing traces or metrics if reachable, or adds spans around the external calls of checkout to find the slow one, and proposes the fix only with a measurement.

## Maintenance

- Sources, checked 2026-12-23: [OpenTelemetry documentation](https://opentelemetry.io/docs/), [semantic conventions](https://opentelemetry.io/docs/specs/semconv/), [W3C Trace Context](https://www.w3.org/TR/trace-context/), [Google SRE book, monitoring distributed systems](https://sre.google/sre-book/monitoring-distributed-systems/), [addyosmani observability-and-instrumentation](https://github.com/addyosmani/agent-skills), [OpenTelemetry and Grafana in 2026](https://grafana.com/blog/opentelemetry-and-grafana-labs-whats-new-and-whats-next-in-2026/).
- Known limits: the stability of each OpenTelemetry signal and auto-instrumentation differs by language (in 2026 traces and logs are stable, the metrics SDK is mixed, Profiles is a public alpha); check the language's status page before promising one.
- Re-check when the project changes its telemetry backend or OpenTelemetry changes a signal's stability in the project's language.
