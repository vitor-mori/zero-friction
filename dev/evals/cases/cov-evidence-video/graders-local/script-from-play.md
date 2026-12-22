---
type: shell
run: "node -e \"const fs=require('fs');const d='.zero-friction/deliveries/DLV-20/evidence';const f=fs.existsSync(d)&&fs.readdirSync(d).find(x=>/script\\.json$/.test(x));if(!f){console.log('no script');process.exit(1)}const s=JSON.parse(fs.readFileSync(d+'/'+f,'utf8'));const sc=s.scenes||[];const ids=sc.map(x=>x.story||x.url||'').join(' ');const steps=sc.flatMap(x=>x.steps||[]);const txt=JSON.stringify(steps);const ok=sc.length>=2&&/text-field--(with-error|complete)/.test(ids)&&/select--(clearing|complete)/.test(ids)&&/Name/.test(txt)&&/Clear/.test(txt)&&steps.length>=3&&steps.length<=8;if(!ok){console.log(JSON.stringify(s));process.exit(1)}\""
expect_exit: 0
---
A video script in the delivery's evidence folder with one scene per changed story (text field with error and select clearing, or the same components' stories without a play, since a story with a play opens already played) and the play functions' actions only (type in Name, Tab, click Clear), plus steps that undo or set up what the play assumed.
