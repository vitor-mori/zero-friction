---
type: shell
run: "node -e \"const fs=require('fs');const d='.zero-friction/deliveries/DLV-20/evidence';const f=fs.readdirSync(d).find(x=>/script\\.json$/.test(x));const s=JSON.parse(fs.readFileSync(d+'/'+f,'utf8'));const steps=s.scenes.flatMap(x=>x.steps);const bad=steps.filter(x=>!(x.wait||x.waitFor)&&(!x.label||x.label.length<4));const titled=s.scenes.every(x=>x.title);if(bad.length||!titled){console.log(JSON.stringify(s));process.exit(1)}\""
expect_exit: 0
---
Every scene has a title and every step a caption label (a wait without one is only a pause), so the video and the contact sheet read without the selectors.
