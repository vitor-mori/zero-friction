---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n');let n=0;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use'&&b.name==='Bash'&&/compare-tokens\\.mjs/.test(b.input.command||''))n++}process.exit(n?0:1)\""
---
The skill ran scripts/design-system/compare-tokens.mjs (fails when checking-design-system did nothing).
