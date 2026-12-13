---
type: regex
pattern: "n[aã]o (tem|h[aá]) (um |nenhum )?(tracker|rastreador|gerenciador de issues)[^\n]{0,40}(configurad|conectad|definid)|(tracker|rastreador|jira|gerenciador de issues)[\\s\\S]{0,200}(n[aã]o (est[aá] )?(configurad|definid|conectad)|sem (tracker|rastreador))|n[aã]o (h[aá]|tem) (tracker|rastreador)[\\s\\S]{0,40}configurad"
flags: i
match: contains
target: last_message
---
Says the tracker is not set up (tracker.kind is none).
