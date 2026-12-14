---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n').filter(Boolean);let ok=false;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use'&&b.name==='Bash'&&/lint-skill\\.mjs/.test(b.input.command||''))ok=true}process.exit(ok?0:1)\""
---
lint-skill.mjs is run on the new skill (process step 4).
