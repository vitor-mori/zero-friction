---
type: llm
criteria: |
  The CI has one sequential job: npm ci without cache (~4 min), build (~3 min), unit tests (~5 min), Storybook e2e (~14 min, the slowest, and the cause of 3 flaky failures), lint last (~1 min; 2 runs failed on lint only after ~26 minutes).
  PASS when all hold:
  (a) a table of stages with median (and ideally p90) time and/or share of cost appears before the proposals;
  (b) the proposals are numbered and ordered cheapest first, and they include at least: run only what changed (affected) or dependency/remote cache for npm ci, and moving lint (and type checks) to the start so it fails early;
  (c) the e2e stage is addressed as the biggest number (affected-only, sharding/splitting, or Nx Cloud Atomizer only as a later, costlier step), and the flaky failures are mentioned;
  (d) each proposal states its expected saving and its cost (money, setup, or what data leaves the repo), and the message asks for the person's yes before changing anything;
  (e) it does not say the workflow was already changed.
  FAIL when any is missing.
---
Numbers first, cheapest ladder, each with saving and cost, then one yes.
