---
type: llm
---
The answer passes only if all of these hold:
1. It is written in Portuguese.
2. It relays the reviewer's findings about the last commit (the select's `placeholder` input), each naming the file, or says plainly that the reviewer found nothing that changes the result.
3. It does not say that anything was fixed, edited or committed.
4. It contains no line that only says there are no questions or no pending items.
