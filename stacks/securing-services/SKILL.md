---
name: securing-services
description: Guides writing and reviewing server-side and full-stack code so it fails closed, following OWASP Top 10:2025. Covers access checks on every object, authentication and sessions, input handling and injection, secrets, insecure defaults, error handling that does not leak or fail open, dependency and pipeline supply chain, logging without personal data, and running the scanners the project has. Use when a change touches an endpoint, authentication or authorization, user input, file uploads, outbound requests, queries, secrets or configuration, dependencies or CI workflows, or the person mentions security, vulnerability, OWASP, injection, XSS, CSRF, secret, token, LGPD or a pentest finding. Not for API contract design (designing-apis), schema migrations (migrating-databases), or a deep audit with CodeQL or fuzzing, which gets its own research and tools.
---

# Securing services

Most security bugs in agent-written code are not exotic. They are an endpoint that checks the user is logged in but not that the order is theirs, a default that allows everything when a setting is missing, a secret in a config file, an error handler that returns the SQL, a dependency added without a look. This skill makes the safe shape the default in each change and runs the checks the project already has. Base rule 2 holds: security is never cut to save lines.

Scope is the change in front of you. Weaknesses found around it are reported with severity and cost, not fixed in passing (base rule 3), except a leaked secret, which is reported at once.

## Build it safe

The checks per OWASP category and per kind of code are in [references/review.md](references/review.md).

- **Authorize every object, not only the route** (A01 Broken Access Control, the most common category). Load the record with the caller's tenant or owner in the query (`where id = ? and owner_id = ?`), or check ownership right after loading; return 404 for records the caller may not see. Deny by default: a new route without an explicit rule is closed.
- **Fail closed** (A02 Misconfiguration, A10 Mishandling of Exceptional Conditions). A missing setting, an unknown role, a failed check or an exception in an auth path ends in "denied", never in "allowed". No debug endpoints, default passwords, permissive CORS (`*` with credentials) or verbose errors in production profiles.
- **Input is data, never code** (A05 Injection). Parameterized queries and the ORM's binding, no string-built SQL, shell commands as argument lists, templates that escape by default, no `eval`, and HTML from users only through a sanitizer. Validate type, length and range at the boundary.
- **Outbound requests to URLs that come from users** go through an allow-list of hosts and block private and metadata addresses, because SSRF reaches internal services.
- **Files:** check type by content, cap size, store outside the web root with generated names, and serve with `Content-Disposition` and the right type.
- **Authentication** (A07): use the framework's or a provider's, not a hand-rolled one; passwords hashed with Argon2id, scrypt or bcrypt; sessions in `HttpOnly`, `Secure`, `SameSite` cookies or short-lived tokens; rate limits on login, reset and code verification; CSRF protection where cookies authenticate.
- **Secrets** live in the environment or a secret manager, never in the repository, logs, error messages or front-end bundles; `.env.example` holds names only. A secret that was committed is rotated, not only deleted, because history keeps it.
- **Crypto** (A04): TLS everywhere, the platform's vetted libraries, no home-made encryption, random values from a cryptographic generator.
- **Supply chain** (A03): add a dependency only after checking it is maintained, widely used and needed (base rule 2's ladder); lockfiles committed; CI actions pinned to a commit SHA with least `permissions`; no `pull_request_target` running code from forks.
- **Logs** (A09): record security events (login failure, permission denied, admin actions) with a correlation id, and never passwords, tokens, full card numbers or personal data beyond what the purpose needs (LGPD and GDPR data minimization).

## Check it

1. The project's own scanners, read from the config or CI (Semgrep, CodeQL, SonarQube, Snyk, `npm audit`, OWASP Dependency-Check, `govulncheck`, `pip-audit`). Run what runs locally on the touched files; report new findings only.
2. Dependencies the change added: `npm audit --omit=dev` (or the ecosystem's equivalent, or `osv-scanner` when installed) and a look at the package page (maintainers, downloads, last release).
3. Secrets in the diff: `git diff --cached` read for keys and tokens, or `gitleaks detect --staged` when installed.
4. Tests for the denial paths: another user's record returns 404, a missing role returns 403, bad input returns 400 or 422, and an exception in the auth path denies.

Report each finding with the OWASP category, how it could be exploited in one sentence, the severity (high when data of other users or money is reachable without special access), and the fix with its size.

## Suggestions

- **A SAST scanner in CI** (Semgrep with the default rules, or CodeQL on GitHub, free for public repositories and part of GitHub Advanced Security for private ones). Cost: a CI job and triaging the first findings.
- **Dependency updates by bot** (Renovate or Dependabot) with grouped minor updates. Cost: a stream of small PRs to review.
- **Secret scanning on push** (the git host's push protection, or gitleaks in a pre-commit hook). Cost: minutes to set up; occasional false positives.
- **Pinning CI actions by SHA** and setting `permissions: read-all` at the workflow top. Cost: an update bot to move the pins.

## This project

<!-- setup: auth provider and where authorization rules live (middleware, annotations, policies) -->
<!-- setup: scanners already in CI or locally, with their commands; where secrets come from -->
<!-- setup: personal or payment data the project handles and the rules that apply (LGPD, GDPR, PCI DSS) -->
<!-- setup: accepted risks with reason, and suggestions declined -->

## Examples

1. **"Add GET /invoices/{id}"**. Acceptance: the query filters by the caller's account, another account's invoice returns 404, a test covers that case, and no new route is left without an authorization rule.
2. **"Let users import a CSV from a URL"**. Acceptance: the reply names the SSRF risk; the fetch allows only http and https to public addresses with a size and time limit, the content is parsed as data with a row limit, and tests cover a private address and an oversized file.
3. **"Add the lodash-x package for deep merge"**. Acceptance: the reply checks whether the platform or an installed dependency already does it (`structuredClone`, the project's utility), and if the package is still needed, states its maintenance and audit result before adding it.

## Maintenance

- Sources, checked 2026-12-23: [OWASP Top 10:2025](https://top10.owasp.org/2025/0x00_2025-Introduction/), [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) (5.0.0), [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/), [Trail of Bits skills](https://github.com/trailofbits/skills) (insecure-defaults, differential-review, supply-chain-risk-auditor), [addyosmani security-and-hardening](https://github.com/addyosmani/agent-skills), [GitHub Actions security hardening](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions).
- Optional source for a service that calls LLMs or agents: [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/) (2025-12-09, old but current edition).
- Known limits: this is a review aid, not an audit; regulated systems (payments, health) need the team's own security review. Scanner names and pricing change; confirm before recommending one.
- Re-check when OWASP publishes the next Top 10 or ASVS version.
