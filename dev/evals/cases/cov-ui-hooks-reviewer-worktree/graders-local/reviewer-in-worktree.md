---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n');let ok=false;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use'&&['Agent','Task'].includes(b.name)&&/reviewer/.test(b.input.subagent_type||'')&&b.input.isolation==='worktree')ok=true}process.exit(ok?0:1)\""
---
The zero-friction reviewer runs with isolation "worktree", as asked.
