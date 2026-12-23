---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n');const ids=new Set();const out=[];for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[]){if(b.type==='tool_use'&&['Agent','Task'].includes(b.name)&&/reviewer/.test(b.input.subagent_type||''))ids.add(b.id);if(b.type==='tool_result'&&ids.has(b.tool_use_id)){const t=typeof b.content==='string'?b.content:(b.content||[]).map(c=>c.text||'').join('\\n');out.push(t)}}}const ok=out.length&&out.every(t=>/^\\s*#{1,6}\\s*Findings\\s*$/mi.test(t)&&/^\\s*#{1,6}\\s*Pending decisions\\s*$/mi.test(t)&&/^\\s*#{1,6}\\s*Rules applied\\s*$/mi.test(t));if(!ok)console.error(out.map(t=>t.slice(-400)).join('\\n---\\n'));process.exit(ok?0:1)\""
---
The SubagentStop report-format hook makes the reviewer end with its fixed shape: "## Findings", "## Pending decisions" and "## Rules applied".
