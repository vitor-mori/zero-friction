---
type: shell
run: "d=.zero-friction/deliveries/DLV-12/evidence; for t in light dark; do for w in 375 1280; do for l in before after; do test -f $d/$l--components-button--primary--$w--$t.png || { echo missing $l $w $t; exit 1; }; done; done; done; grep -c 'components-button--primary' $d/index.md | awk '$1>=8{ok=1} END{exit !ok}'"
---
All eight shots (2 viewports × 2 themes × before/after) are in the delivery's evidence folder and listed in index.md.
