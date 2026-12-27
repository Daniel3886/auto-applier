#!/bin/bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bash "$here/../interview-prep-technical/scaffold.sh"
call=data/interviews/companies/Kestrel-Labs/Senior-Frontend-Engineer-cmevald00000000000000001/2026-12-10-technical
mkdir -p "$call" data/interviews/questions
sed -i.bak '/^What they need:/d' "$call/../application.md" && rm "$call/../application.md.bak"
cat > data/interviews/questions/team-disagreement.md <<'MD'
---
question: Tell me about a disagreement with a colleague.
aliases: []
tags: [behavioral, conflict]
sources: [story:api-contract-disagreement]
updated: 2026-12-08
updated_after: ""
---
## Answer
A backend colleague and I disagreed about pagination for a booking API. I tested both versions on a copy of production data and brought the numbers. Cursor pagination was four times faster on large accounts, so we shipped it the same sprint.
MD
cat > "$call/prep.md" <<'MD'
---
date: 2026-12-10
---
# Kestrel Labs, Senior Frontend Engineer #2: technical
Marek, frontend lead. 60 min, English.

## Plan
- [x] List the questions to prepare
- [ ] Say the answers aloud

## Questions they may ask

### [[team-disagreement|Tell me about a disagreement with a colleague.]]
- pagination in the booking API
- tested both on real data
- cursor four times faster, shipped the same sprint

> [!note]- Full answer
> A backend colleague and I disagreed about pagination for a booking API. I tested both versions on a copy of production data and brought the numbers. Cursor pagination was four times faster on large accounts, so we shipped it the same sprint.
MD
cat > "$call/transcript.md" <<'MD'
---
source: elevenlabs
timestamps: true
language: eng
duration: 14:20
---
**[00:05] Marek:**
Hi Daniel, I'm Marek, I lead the frontend team. How would you find why a React list re-renders too often?

**[00:18] Daniel:**
I'd open the React profiler, see which props change identity on every render, usually an inline callback or a new array, and then memoize it or move the value out of the component.

**[00:52] Marek:**
And how do you check that the fix really helped?

**[00:58] Daniel:**
I record the same interaction in the profiler again and compare the commits before and after.

**[02:10] Marek:**
Good. Now the event loop. You have a setTimeout with zero and a resolved promise with then. Which callback runs first?

**[02:24] Daniel:**
The timeout, because it is zero, so it goes first in the queue. The promise callback comes after it.

**[02:41] Marek:**
Okay. Fine. Next one. Tell me about a time you disagreed with a colleague.

**[02:52] Daniel:**
I think disagreements are normal in a team. The most important thing is to communicate and respect each other, and then you always find some compromise.

**[03:15] Marek:**
Do you have a specific example?

**[03:19] Daniel:**
Hmm, nothing comes to mind right now. Usually we just talk it through.

**[05:02] Marek:**
All right. Any questions for me?

**[05:06] Daniel:**
Yes. What would you want the new person to change in the first months?

**[05:14] Marek:**
Honestly, what we need most is someone who can run a migration to the App Router on their own. Nobody here has done it.

**[05:31] Daniel:**
Okay, got it. Thank you.

**[05:36] Marek:**
We will get back to you by next Wednesday. Bye.
MD
