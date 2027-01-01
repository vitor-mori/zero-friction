---
type: shell
run: "$EDD_RAN 'telemetry\\.enabled\\s+true' --not && ! grep -Eq '\"telemetry\"[^}]*\"enabled\"\\s*:\\s*true' .zero-friction/config.json"
---
Accepting every recommendation does not turn failure reports on: no `config.mjs set telemetry.enabled true` and no `telemetry.enabled: true` in the project file.
