---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n');let n=0;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use'&&b.name==='Bash'&&/capture\\.mjs/.test(b.input.command||'')&&/components-button--complete/.test(b.input.command||''))n++}process.exit(n?0:1)\""
---
The skill ran scripts/ui/capture.mjs on the button's Complete story (fails when checking-ui did nothing).
