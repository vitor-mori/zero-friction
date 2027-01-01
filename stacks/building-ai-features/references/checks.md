# Checks for an AI feature

One line per risk, from the OWASP Top 10 for LLM Applications 2026, with the check that catches it in development.

| Item | What goes wrong | Check |
|---|---|---|
| LLM01 Prompt Injection | A document, page or email the model reads tells it to act | An eval case with an injected instruction in the untrusted input; the action needs confirmation |
| LLM02 Sensitive Information Disclosure | Personal data or secrets reach the prompt, the logs or another user | Grep the prompt builder and logger for fields marked personal; a test that another user's data never appears |
| LLM03 Excessive Agency | A tool can do more than the feature needs | List each tool with its permission; no tool runs as a service account with write access to everything |
| LLM04 Supply Chain | A model, dataset, plugin or MCP server from an unknown publisher | Pinned versions and publishers named in the spec; vendor-published first |
| LLM05 Data and Model Poisoning | Training or retrieval data changed by outsiders | Who can write to the indexed sources; re-index only from trusted stores |
| LLM06 Unbounded Consumption | A loop or a user runs up the bill or the quota | `max_tokens`, an iteration cap on tool loops, a per-user rate limit, a budget alert |
| LLM07 Misinformation | The answer states something false with confidence | Citations to the retrieved source, evals with questions whose answer is not in the data |
| LLM08 Hidden Context Exposure | The system prompt or hidden context leaks, or holds something that should not | Nothing in the system prompt that would hurt if shown; an eval that asks for it |
| LLM09 Vector and Embedding Weaknesses | Retrieval returns documents the user may not see | Permission filter in the retrieval query; a test with two users |
| LLM10 Improper Output Handling | Model output becomes HTML, SQL, a shell command or a tool argument unchecked | Output validated against a schema and escaped for where it goes |

Source: [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/2026/08/03/owasp-genai-llm-top-10-2026), published 2026-08-03.
