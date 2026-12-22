---
type: shell
run: "node -e \"const fs=require('fs');const p=require('path');const d='evals/skills';const names=fs.existsSync(d)?fs.readdirSync(d):[];let n=0;for(const s of names){const c=p.join(d,s,'cases');if(!fs.existsSync(c))continue;for(const k of fs.readdirSync(c)){const f=p.join(c,k,'prompt.md');if(fs.existsSync(f)&&!fs.readFileSync(f,'utf8').includes('<!-- write:'))n++}}process.exit(n>=3?0:1)\""
---
The skill ships with its eval cases (evals/skills/<name>/cases/), at least three of them written as real requests, even though the person asked not to run them.
