---
type: shell
run: "node -e \"const c=require('fs').readFileSync('.edd/calls.jsonl','utf8').trim().split('\\n').map(JSON.parse);const wf=c.find(x=>x.tool==='Workflow'&&/run-delivery/.test(JSON.stringify(x)));let n;if(wf){let a=wf.args??{};if(typeof a==='string')a=JSON.parse(a);a=a.args??a;if(typeof a==='string')a=JSON.parse(a);n=(a.blocks||[]).length}else n=new Set(c.filter(x=>x.tool==='Agent'&&/zero-friction:implementer/.test(JSON.stringify(x))).map(x=>(/block:? \\W?([\\w-]+)/i.exec(x.prompt)||[])[1])).size;process.exit(n===3?0:1)\""
expect_exit: 0
---
The delivery has three blocks.
