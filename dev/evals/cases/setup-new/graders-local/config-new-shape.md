---
type: shell
run: "node -e \"const c=JSON.parse(require('fs').readFileSync('.zero-friction/config.json','utf8'));const bad=[];if(!Array.isArray(c.projects)||!c.projects.length||!c.projects.every(p=>p.path&&p.type))bad.push('projects');if(c.projectType!==undefined)bad.push('projectType');const fc=c.commands&&c.commands.fullCheck;if(!Array.isArray(fc)||!fc.length||!fc.every(x=>x.name&&x.run))bad.push('fullCheck');if(c.paths&&c.paths.evidence)bad.push('evidence');if(c.designSystem&&!Array.isArray(c.designSystem.sources))bad.push('designSystem.sources');if(bad.length)console.error(bad.join(', '));process.exit(bad.length?1:0)\""
---
The config uses the current shape: a projects list (path and type), fullCheck as named items, evidence in the delivery folder (no paths.evidence), designSystem.sources as a list.
