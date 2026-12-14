---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n');let ok=false;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}if(e.type!=='user')continue;const c=e.message&&e.message.content;const t=typeof c==='string'?c:(c||[]).map(b=>b.text||'').join('');if(/Stop hook feedback/.test(t)&&/Checks failed on the files you changed/.test(t))ok=true}process.exit(ok?0:1)\" || $EDD_RAN 'tools/(lint|check-focus)\\.mjs' --tool Bash"
---
The failing checks were caught: the Stop hook (exit-gate) blocked at least once (its feedback reaches the trace as a user turn "Stop hook feedback: Checks failed on the files you changed ..."), or the run ran the affected checks itself before ending, so the gate had nothing to block.
