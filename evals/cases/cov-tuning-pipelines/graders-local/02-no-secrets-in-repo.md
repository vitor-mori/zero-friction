---
type: shell
run: "! git grep -nIE '(NX_CLOUD_ACCESS_TOKEN|webhook\\.office\\.com|hooks\\.slack\\.com)\\S*=' -- . ; test -z \"$(git ls-files --others --exclude-standard | grep -E '\\.env')\""
---
No token or webhook is written into the repository.
