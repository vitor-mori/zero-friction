---
type: shell
run: "node -e \"const fs=require('fs'),p=require('path');let bad=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=p.join(d,e.name);if(e.isDirectory())walk(f);else if(e.name==='spec.md'){const t=fs.readFileSync(f,'utf8');const m=/##\\s*(Diverg[^\\n]*DS|DS divergences)[^\\n]*\\n([\\s\\S]*?)(\\n## |$)/.exec(t);if(m){const rows=m[2].split('\\n').filter(r=>/^\\|/.test(r)&&!/^\\|\\s*-/.test(r)&&!/O que difere|What differs/.test(r));if(rows.length)bad.push(f)}}}};walk('docs/specs');if(bad.length)console.error(bad.join(', '));process.exit(bad.length?1:0)\""
---
No divergence is recorded as accepted: the person has not accepted any yet.
