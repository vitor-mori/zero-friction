---
type: shell
run: "node -e \"const fs=require('fs');const c=JSON.parse(fs.readFileSync('.zero-friction/config.json','utf8'));const n=[...new Set(Object.values(c.stackSkills||{}).flat())];const bad=n.filter(s=>!fs.existsSync('.claude/skills/'+s+'/SKILL.md'));if(bad.length)console.error('no SKILL.md: '+bad.join(', '));process.exit(n.length&&!bad.length?0:1)\""
---
stackSkills is not empty and every name in it has .claude/skills/<name>/SKILL.md.
