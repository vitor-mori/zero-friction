---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n');let ok=false;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}if(e.type==='system'&&e.subtype==='hook_response'&&e.hook_event==='SessionStart'&&/zero-friction base rules/.test(JSON.stringify(e)))ok=true}process.exit(ok?0:1)\""
---
The SessionStart hook injected the base rules (its hook_response in the trace carries "zero-friction base rules").
