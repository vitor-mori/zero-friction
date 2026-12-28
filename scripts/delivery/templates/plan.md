# {{ID}} {{Title}}

Specs: {{area/subject, area/subject}}
Decisions: {{decision records this delivery adds or changes (file names in paths.decisions), or none}}
Reason: {{why the change is made, in one line in the specs' language; it becomes the History row's Reason}}

## Blocks

### {{block-name}}
Files: {{paths or globs}}
Interfaces: {{public names this block changes, or none}}
Depends on: {{other block or none}}

Reuse and generation:
- Similar code found: {{paths of existing code of the same shape, or none after searching}}
- Generator: {{generator and command used or proposed, or none exists}}
- Shared piece: {{existing piece reused, abstraction proposed, or why the copies stay apart}}

- [ ] {{item}} (check: {{how this item is proven}})

## State (updated at every stop)

Summary: {{2-3 sentences}}
Pending decisions: none
Limits: {{what the person said they cannot do or check, and what the session did instead, or none}}
Next step: {{one line}}

## Manual test

{{for a visible change, before the person validates: a first line "Running: <the URLs serve.mjs printed>", servers left running for the person, never the commands to start them; then one numbered line per change, where to open it, what to do, what to see}}
