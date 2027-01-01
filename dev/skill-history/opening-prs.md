# opening-prs: history

Dated changes to the skill. The plugin's own history is in dev/SPEC.md, "Histórico".

- Written 2027-01-01 (0.58.0), on a request: after a cloud session opens a pull request, checking out its branch, installing, opening VS Code and starting the playground were done by hand each time.
- 0.58.1 (2027-01-01), on two failures in a real run from WSL: three or four empty VS Code windows beside the right one (Nx's daemon calling `code` without WSL_DISTRO_NAME), and no page (rundll32.exe not on PATH). Fixed in the scripts; the skill gained one known limit.
