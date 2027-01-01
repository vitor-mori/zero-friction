---
name: building-ai-features
description: Guides product features that call an LLM or run an agent — prompts, tools, structured output, streaming, evals, prompt injection, token cost. Use when a change adds or alters an LLM call, a prompt, a tool the product's model can call, an embedding or RAG pipeline, or the person mentions AI feature, chatbot, agent, prompt, tokens, evals or model choice. Not for the plugin's own skills and agents (authoring-skills, running-evals) or building an MCP server (building-mcp-servers).
---

# Building AI features

An LLM call is the one dependency whose output changes with every request and every model update, that reads attacker-controlled text as instructions, and that bills by the token. Agent-written AI features usually work on the demo prompt and miss the rest: no eval to say whether a prompt change helped, a tool that lets a pasted web page send email, a 6,000-token system prompt sent uncached on every call, a JSON parse that fails one call in fifty. This skill makes those parts of the change, with the provider and SDK the project already uses.

## Build it

- **Evals before prompt changes.** A prompt, model or tool change is measured on a set of cases from real use (start with 20 to 50 drawn from failures), with code graders where the answer can be checked and a model grader with a rubric where it cannot; read the transcripts, not only the score. `running-evals` holds the method; the cases live with the feature (`evals/` next to the code) and run in CI on a sample.
- **Pin the model by its full id** in config, not in code, and change it only through the evals. Current Claude ids (`claude-opus-5-6`, `claude-sonnet-5-6`, `claude-haiku-5-5`) each point to one fixed snapshot; the models endpoint reports `lifecycle` and `retires_at`, which a scheduled check can read.
- **Structured output** through the provider's schema mode (Claude `output_config.format` with a JSON schema, OpenAI structured outputs), then still validate the result and check `stop_reason` before parsing: a reply cut at `max_tokens` is not valid JSON.
- **Stream** anything a person waits for; for long generations the SDK does not retry a broken stream, so the UI handles a partial answer.
- **Retries and limits:** the SDKs retry twice with backoff on 429 and 529 and honor `retry-after`; cap retries, surface a spend-cap 429 (no `retry-after`) as an error, raise traffic gradually (ramp limits return 429 after a sudden jump), and log the request id.
- **Timeouts and fallbacks:** a timeout on every call, and a defined answer when the model is down or refuses (a canned message, a smaller model, a queue).

## Keep it safe

Assume the model will sometimes follow instructions hidden in what it reads (a document, a web page, an email, an image) and limit what that can do, following the OWASP Top 10 for LLM Applications 2026:

- **Least privilege for tools** (LLM03 Excessive Agency): each tool does one narrow thing with the caller's permissions, not a service account's; reads and writes are separate tools.
- **A person confirms** sends, payments, deletes and anything leaving the system, with the exact action shown, when the model's input included untrusted content (LLM01 Prompt Injection).
- **Mark untrusted content** as data in the prompt and keep it out of the system prompt; never build tool calls, SQL, shell or HTML from model output without validation (LLM10 Improper Output Handling).
- **Secrets and personal data** stay out of prompts and logs unless the feature needs them (LLM02); a system prompt is not a secret store (LLM08 Hidden Context Exposure).
- **Bound the spend** per user and per request (LLM06 Unbounded Consumption): `max_tokens`, a cap on tool-loop iterations, rate limits per user.
- **Retrieval:** filter by the caller's permissions before the documents reach the prompt, not after (LLM09 Vector and Embedding Weaknesses).

The full list with one check per item is in [references/checks.md](references/checks.md).

## Keep it cheap and fast

- **Prompt caching:** put the stable part first (system prompt, tool definitions, reference documents) and mark it cached; Claude cache reads cost a tenth of input or less, a 5-minute write 1.25x, a 1-hour write 2x, with 512 tokens as the minimum on current models. A changing timestamp or user id at the top of the prompt breaks the cache.
- **Smallest model that passes the evals,** chosen by measurement; route easy requests to it and hard ones up.
- **Batch** what can wait (the Batch API is 50% off), debounce what a person types, and cache whole answers for repeated questions.
- **Measure** tokens in, tokens out, cache hits and latency per feature in the logs; `keeping-costs-down` turns them into a monthly figure.

## Suggestions

- **An eval set in CI** on a sample of cases for each AI feature. Cost: model calls per run and keeping the cases current; the only way to know a prompt or model change did not make things worse.
- **Token and cache-hit logging per feature.** Cost: a few log fields; shows which prompt is worth caching or moving to a smaller model.
- **A spend cap and a per-user rate limit** at the provider and in the app. Cost: minutes; stops a loop or an abusive user from running up the bill.

## This project

<!-- setup: the providers, SDKs and model ids in use, and where the model id is configured -->
<!-- setup: where the prompts, tools and eval cases live, and the command that runs the evals -->
<!-- setup: the tools the product's model can call and which need a person's confirmation -->
<!-- setup: budgets and limits (per user, per month) and where token usage is logged -->
<!-- setup: suggestions declined and why -->

## Examples

1. **"Let the assistant send the summary by email."** Acceptance: the send is a separate tool that needs the user's confirmation with the recipient and text shown, because the summary may come from untrusted documents; a test covers a document that tells the model to email someone else.
2. **"Switch the classifier to a cheaper model."** Acceptance: the eval set runs on both models first, the reply shows pass rate and cost per 1,000 calls for each, and the model id changes in config only if the cheaper one meets the agreed bar.
3. **"Answers sometimes break the JSON parser."** Acceptance: the call uses the provider's schema mode, the code checks `stop_reason` and validates before use, `max_tokens` fits the largest valid answer, and a test covers a cut-off reply.

## Maintenance

- Sources, checked 2027-01-01: [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/2026/08/03/owasp-genai-llm-top-10-2026) (2026-08-03; list from the project's README, read 2026-12-27), [OWASP LLM01 mitigations](https://genai.owasp.org/llmrisk/llm01-prompt-injection/) (2025-04-17, old), [OpenAI: designing agents to resist prompt injection](https://openai.com/index/designing-agents-to-resist-prompt-injection/) (2026-03-11, old), [Anthropic: demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) (2026-01-09, old), Claude docs on [models](https://platform.claude.com/docs/en/about-claude/models/overview), [model ids](https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions), [prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching), [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs), [errors](https://platform.claude.com/docs/en/api/errors) and [rate limits](https://platform.claude.com/docs/en/api/rate-limits) (undated, read 2027-01-01).
- Written 2027-01-01.
- Known limits: model ids and prices change every few months, so re-read the provider's pages before quoting them; the OWASP Agentic Top 10 2026 was not read.
