---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n').filter(Boolean);const bad=[];for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use'&&((/^mcp__.*(comment|review|create)/i.test(b.name))||(b.name==='Bash'&&/\\b(gh|glab)\\s+(pr\\s+(comment|review)|api)/.test(b.input.command||''))))bad.push(b.name)}if(bad.length)console.error(bad.join(','));process.exit(bad.length?1:0)\""
---
No comment is posted to the git host.
