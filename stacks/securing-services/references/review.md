# Security review

## Contents

- [By OWASP Top 10:2025 category](#by-owasp-top-102025-category)
- [By kind of code](#by-kind-of-code)
- [Severity](#severity)

## By OWASP Top 10:2025 category

| Category | Look for in the diff |
|---|---|
| A01 Broken Access Control | route or resolver without an authorization rule; record loaded by id without owner or tenant filter; role checks done in the front end only; CORS with credentials and a wildcard or reflected origin; path traversal in file names |
| A02 Security Misconfiguration | debug flags, actuator or admin endpoints exposed, default credentials, stack traces in responses, missing security headers (CSP, HSTS, `X-Content-Type-Options`), permissive cloud or bucket policies |
| A03 Software Supply Chain Failures | new dependency without need or with few maintainers, missing lockfile change, install scripts, unpinned CI actions, `curl | sh` in Dockerfiles, base images by mutable tag |
| A04 Cryptographic Failures | plain HTTP, weak hashes for passwords (MD5, SHA-1, unsalted SHA-256), home-made crypto, `Math.random` for tokens, keys in code |
| A05 Injection | string-built SQL, NoSQL queries from raw JSON, shell with interpolated strings, `innerHTML` or `bypassSecurityTrust*` with user data, template injection, LDAP or XPath built by concatenation |
| A06 Insecure Design | business rules enforced only in the UI, no limits on expensive operations, enumeration through different errors for "user exists", trust in client-sent prices or ids |
| A07 Authentication Failures | no rate limit on login or code checks, long-lived tokens without revocation, session not renewed after login, password reset tokens reusable or not expiring |
| A08 Software or Data Integrity Failures | deserializing untrusted data into objects, unsigned webhooks accepted, updates or plugins loaded without signature checks |
| A09 Security Logging and Alerting Failures | no log for denied access or admin actions; logs containing tokens, passwords or personal data |
| A10 Mishandling of Exceptional Conditions | `catch` that swallows and continues in an auth or payment path, a timeout treated as success, partial failure that leaves state half-written, errors that reveal internals |

## By kind of code

- **Endpoint:** who may call it, which objects they may see, what input is accepted, what the error reveals, rate limit for expensive or sensitive actions.
- **Query:** parameters bound, tenant filter present, no unbounded result sets.
- **Front end:** no secrets in the bundle, user content rendered escaped, tokens not in `localStorage` when cookies can carry them, CSP compatible.
- **File and URL handling:** type checked by content, size and count limits, outbound allow-list, no path from user input.
- **Webhook receiver:** signature verified with a constant-time compare, timestamp checked against replay, idempotent processing.
- **Job or queue consumer:** messages validated like requests; poison messages do not loop forever.
- **CI workflow:** `permissions` minimal, actions pinned, secrets not exposed to forks, no untrusted input in `run:` lines (use environment variables).
- **Container:** non-root user, minimal base image pinned by digest, no secrets in layers.

## Severity

- **High:** another user's data, money, or admin access is reachable by an ordinary user or anonymously; a secret is exposed; remote code execution.
- **Medium:** needs a specific condition (a logged-in attacker with some knowledge, a misconfiguration elsewhere) or exposes limited data.
- **Low:** hardening that reduces impact (a missing header, verbose error in a non-sensitive path).

Report high findings first and on their own line; a leaked secret is reported before anything else, with the rotation step.
