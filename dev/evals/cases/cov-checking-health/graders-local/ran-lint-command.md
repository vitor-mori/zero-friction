---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n').filter(Boolean);let ok=false;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use'&&b.name==='Bash'&&/oxlint\\s+\\S/.test(b.input.command||''))ok=true}process.exit(ok?0:1)\""
---
The lintFile command was actually run on a sample file (the proof comes from running it, not from reading the config).
