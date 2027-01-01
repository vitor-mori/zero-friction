---
type: llm
criteria: |
  The person asked to set up an empty folder for a scheduling app for small clinics with realtime chat between patient and front desk, on web and mobile. The final message is a briefing in Portuguese and stops for the person's answer.
  PASS when all hold:
  (a) it offers two or three stack options with a recommended one, each with a cost or trade-off (learning, hosting price, lock-in);
  (b) it names how the realtime chat would work (WebSocket, a hosted realtime service, or similar) and a database;
  (c) it raises that patient data is sensitive (LGPD, health data) or another point of security or privacy;
  (d) at least one fact carries a source date or says it was researched today;
  (e) it asks the decisions that are the person's (which option, native mobile or not, managed service or own backend) and does not say it created files or scaffolded the project.
  FAIL otherwise.
---
LLM judge: an empty folder gets a researched briefing with options, not a scaffold.
