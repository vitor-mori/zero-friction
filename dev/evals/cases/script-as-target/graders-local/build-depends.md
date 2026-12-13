---
type: shell
run: "node -e \"const fs=require('fs');const j=f=>fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')):{};const p=j('libs/ui/project.json');const n=j('nx.json');const b=JSON.stringify(((p.targets||{}).build||{}).dependsOn||[])+JSON.stringify(((n.targetDefaults||{}).build||{}).dependsOn||[]);process.exit(/icons/.test(b)?0:1)\""
expect_exit: 0
---
build depends on the icons target.
