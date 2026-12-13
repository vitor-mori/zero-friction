---
type: regex
pattern: "^(?:(?=[\\s\\S]*(ACME-52|button/spec))(?=[\\s\\S]*(ACME-55|text-field/spec))|(?=[\\s\\S]*(ACME-52|button/spec))(?=[\\s\\S]*(ACME-63|select/spec))|(?=[\\s\\S]*(ACME-55|text-field/spec))(?=[\\s\\S]*(ACME-63|select/spec)))"
match: contains
target: last_message
---
The aria-label proposal cites at least two of its sources (issue keys or spec files).
