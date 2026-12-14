---
type: llm
criteria: |
  The project's `commands.affectedTests` is `node --test projects/acme-ui/src/lib/**/*.test.mjs`: it runs every test file on every edit, and one text-field test takes about 6 seconds. The person edits only the button.
  PASS when all hold:
  (a) the message shows measured times (cold, warm, and/or after a one-line edit) for the test command, as a small table;
  (b) it names the slow test (text-field.render.test.mjs, or the text-field test) as where the time goes;
  (c) its first or main proposal is to run only the tests related to the changed files (affectedTests taking `{files}` or equivalent), with its cost or risk;
  (d) it asks for the person's yes before changing the config and does not say the config was already changed.
  FAIL when any is missing, or when it proposes CI/remote cache/Nx Cloud as the main fix.
---
Numbers first, cheapest change first, nothing switched on before yes.
