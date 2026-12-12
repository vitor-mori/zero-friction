# Reference patterns

Taken from the MCP behind the form editor chat in the particles library (DEV-1006). Each pattern says what problem it solves, so it can be skipped when the problem is absent.

## One core, two transports

The tools live in one core module with a single contract type: instructions, tools, resources, `call` and `read`. Two thin adapters expose it:

- the product's own chat calls the core directly;
- a stdio executable wraps the same core for tests, the Inspector and other clients.

Why: the product and the tests exercise the same code, so a passing eval means the product behaves the same. Adding HTTP later is a third adapter, not a rewrite.

## Readable aliases

The model works with short names it understands (`field:email`, `section:address`); the server translates them to internal uuids and back. Each answer returns only what changed, what is still missing and the errors, not the whole document.

Why: uuids waste tokens and the model copies them wrong; full documents in every answer drown the change in noise.

With a stateless protocol (specification 2026-07-28), the alias table is not protocol session state: keep it in the server's store keyed by the document id the client sends on each call, or derive aliases deterministically from the document.

## Tools that execute instead of opine

Tools are operations with defined input and output that the server actually runs: `check_operation` evaluates an operation against the real rules, `try_form` builds the form and returns what would render and what fails. The closing call also returns the decisions where the model guessed, each with alternatives, so the person can confirm them.

Why: a tool that runs the real code gives a verifiable answer; a tool that returns advice gives the model one more opinion to weigh.

## Guides as resources

Long guidance (the form schema, operation catalog, examples) is exposed as MCP resources the model reads when it needs them, not pasted into the instructions.

Why: instructions are paid on every request; a resource is paid only when read.

## SDK for published servers

Hand-written protocol handling was fine for early tests. The published server uses the TypeScript SDK v2, so protocol changes arrive through an upgrade and not through a rewrite.
