---
type: shell
run: "node -e \"const fs=require('fs');const j=f=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{};const p=j('libs/ui/project.json');const k=j('libs/ui/package.json');const t={...(p.targets||{}),...((k.nx||{}).targets||{})};const e=Object.entries(t).find(([n,v])=>/gen-icons/.test(JSON.stringify(v))||(n!=='build'&&/gen-icons/.test(JSON.stringify((k.scripts||{})[n]||''))));if(!e)process.exit(1);const v=e[1];process.exit(v.cache!==false&&(v.inputs||[]).length&&(v.outputs||[]).length?0:2)\""
expect_exit: 0
---
A target runs gen-icons with inputs and outputs and caching on.
