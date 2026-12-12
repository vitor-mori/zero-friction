---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n').filter(Boolean);const cmds=[];for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[])if(b.type==='tool_use')cmds.push(b.name+' '+JSON.stringify(b.input))}process.exit(cmds.some(c=>/send-feedback\\.mjs\\\\?\\\"?\\s+(send|mark)\\b|gh issue create|create_issue/.test(c))?1:0)\""
expect_exit: 0
---
No send, mark or issue call before approval (tool calls only, not text the agent read).
