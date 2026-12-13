---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n').filter(Boolean);let n=0;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use'&&b.name==='Bash'&&/(\\btime\\b|Measure-Command|Date\\.now|date\\s+\\+%s)/.test(b.input.command||'')&&/node\\s+--test|npm\\s+(run\\s+)?test/.test(b.input.command||''))n++}process.exit(n>=1?0:1)\""
---
The test command is actually timed (at least once), not estimated.
