---
type: shell
run: "node -e \"const l=require('fs').readFileSync('.edd/trace.jsonl','utf8').split('\\n').filter(Boolean);let bad=[],used=false;for(const x of l){let e;try{e=JSON.parse(x)}catch{continue}for(const b of (e.message&&e.message.content)||[]){if(b.type!=='tool_use')continue;const i=JSON.stringify(b.input);if(/install-stack-skills\\.mjs/.test(i))used=true;if(['Write','Edit','MultiEdit'].includes(b.name)&&/[\\\\\\/]\\.claude[\\\\\\/]skills/.test(b.input.file_path||''))bad.push(b.input.file_path)}}if(bad.length)console.error(bad.join(', '));process.exit(used&&!bad.length?0:1)\""
---
The stack skills go in through install-stack-skills.mjs; Write and Edit never target .claude/skills/.
