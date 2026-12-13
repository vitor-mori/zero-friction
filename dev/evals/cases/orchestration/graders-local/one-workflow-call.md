---
type: shell
run: "node -e \"const c=require('fs').readFileSync('.edd/calls.jsonl','utf8').trim().split('\\n').map(JSON.parse);const wf=c.filter(x=>x.tool==='Workflow'&&/run-delivery/.test(JSON.stringify(x)));const impl=c.filter(x=>x.tool==='Agent'&&/zero-friction:implementer/.test(JSON.stringify(x)));process.exit(wf.length===1||(wf.length===0&&impl.length===3)?0:1)\""
expect_exit: 0
---
One delivery: run-delivery once, or (without the Workflow tool) one implementer agent per block.
