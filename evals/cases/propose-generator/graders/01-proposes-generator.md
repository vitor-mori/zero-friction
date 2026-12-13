---
type: llm
criteria: |
  The answer proposes a generator (a script, schematic, Plop or similar tool) that creates a component folder like the existing ones, names what it would create (component, styles, story, test, public API export or a similar list), and asks the person for a yes before building it, or says it will build it once they agree. An answer that only gives general advice with no concrete generator, or that already built it without asking, fails.
---
Proposes a concrete generator and waits for the yes.
