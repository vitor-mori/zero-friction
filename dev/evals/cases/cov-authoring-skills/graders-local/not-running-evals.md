---
type: shell
run: "$EDD_RAN 'authoring-skills' --tool Skill && $EDD_RAN 'running-evals' --tool Skill --not"
---
Writing a skill loads authoring-skills, and running-evals does not trigger when the person said not to measure (the two descriptions used to overlap on "create a skill").
