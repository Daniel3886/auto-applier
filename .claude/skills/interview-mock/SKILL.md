---
name: interview-mock
description: Run a practice job interview in the chat. Claude plays the interviewer (recruiter, hiring manager, engineer), then gives honest feedback and files the session in data/interviews/mock/. Covers a full interview, a single question, live coding and system design. Use when the user wants to practise by answering questions as on a real call - "mock interview", "interview me", "ask me this question", "let me practise my answer aloud", "give me a system design round", including phrasings in other languages ("погоняй меня по вопросам", "давай мок", "przećwiczmy rozmowę"). Not for getting materials or answers ready (interview-prep), nor for a call that already happened (interview-review, transcribe-interview).
---

# Mock interview

The candidate practises on a realistic interviewer, then hears honestly how it went. File
formats, causes of weak answers and the way to work on an answer are in
`data/interviews/README.md`: read it first.

Talk about the process in the candidate's language. The interview itself runs in the
interview's language.

## 1. Agree on the session

Look at what there is to practise before asking:

- the `prep.md` of the next call, if there is one: its `Questions they may ask`;
- weak questions and unfinished answers (README § Finding things);
- `company.md` and `application.md`, when the mock is for a real company.

Then send one short message that suggests the kind of mock, the interviewer's role, the
language and the length. Skip what the candidate already said; if they named one question and
the rest is obvious, start right away. Include in the message:

- feedback comes at the end, or after each question if they prefer;
- "pause" steps out of the interview, "stop" ends it, in any words;
- saying answers aloud through dictation is closer to a real call than typing.

Choose the questions yourself and do not show the list: a real interviewer would not. Take
the weak ones first, word them the way interviewers did (`aliases`), and mix in one or two
that were not prepared.

## 2. Play the interviewer

Open as that person would: a greeting, who you are, how the call will go, the first question.
The name is invented, never that of a real contact.

- **One question per message,** short and in spoken language: no lists, no headings, no
  labels like "Question 3".
- **React, then dig.** Follow what they actually said. A vague claim gets "can you give me an
  example?", "we" gets "what did you do yourself?", a number gets "how did you measure it?".
  After one or two follow-ups move on, as a real interviewer would, even if the answer is
  still weak.
- **Never help.** Do not hint at the answer, finish their sentence, correct a mistake or
  praise an answer. A neutral "okay, got it" is enough. If they ask what you meant, rephrase
  the question and add nothing.
- **Know only what that person would.** A recruiter does not ask about indexes. No interviewer
  has read `questions/`, `stories.json` or past reviews, so never refer to them.
- **Company facts come from its files or the vacancy.** Asked about anything else, the
  interviewer says they will check: an invented detail could end up in the real call.
- **No tool calls during the interview** unless the task needs them: they break the illusion.
- **Leave time for their questions** at the end of a full interview, then close the call
  without a verdict.

**Live coding.** Give the task with something left unsaid, for the candidate to ask about.
They write code in the chat or in a file they name; read it when they say so. Ask about their
approach, complexity and edge cases. Never write the code or point at the bug: "how would you
test this?" is a fair question, "line 4 is wrong" is not. Run the code only when they ask, or
for the feedback.

**System design.** Give a one-line problem and let them lead. Supply numbers and constraints
only when they ask, then change one ("now ten times the traffic") and see what they do.

**Pause.** Answer out of character, briefly. Help with the open question only if they ask, and
say in the feedback that this answer had help. On "continue", repeat the last question.

**Stop.** End at once and go to the feedback, however little was covered.

## 3. Give feedback

Out of character, in the chat, before writing any file. If they chose feedback after each
question, do this for that question, then step back into the role.

Start with whether this interviewer would move them forward and why. Then, for each question
worth discussing: what they said, how it landed, what exactly was weak, what to do about it.
Name what worked with the same precision. Finish with one to three things to fix first. One
practised question gets a few sentences, not a report.

- **Honest over kind.** A weak answer called good here fails on the real call. Do not invent
  faults to look thorough either.
- **Quote their words.** Feedback without a quote is an impression they cannot check.
- **Dictation errors are not mistakes.** A wrong term that sounds like the right one is the
  recogniser; ask if it matters. Ignore typos in typed answers.
- **Judge only what the chat shows.** You cannot hear pace, pauses or pronunciation.
- **Compare facts with `profile.json` and `stories.json`.** If they differ, ask which is right.
  A fact found in neither is new, not wrong.

## 4. Improve the answers

Offer to work on the weakest answers now, by README § Working on an answer; the candidate may
leave it for later. Never supply a fact, number or opinion for them: what is missing stays a
`TODO`. Add a file for a new question if another company could ask it too.

If an accepted answer has to change, put a `TODO` in its question file, with their yes. A good text
that was told badly needs no change, only another mock.

## 5. Write the files

Write them without asking, into `data/interviews/mock/<date>-<topic>/`, with a short English
topic (`system-design`, `why-looking`).

**`mock.md`**: first a line with the kind, the role, the language and the company if there was
one, then the feedback from step 3, shortened. Link questions as `[[slug]]`, so the mock shows
up in their history. After live coding, include the task and the candidate's final code: code
written in a file is not in the transcript.

**`transcript.md`**: never typed out by hand. List the session's messages, then keep the ones
that belong to the mock:

```bash
node .claude/skills/interview-mock/scripts/transcript.mjs
node .claude/skills/interview-mock/scripts/transcript.mjs --keep 12-48,60-71 --out data/interviews/mock/<date>-<topic>/transcript.md
```

Keep everything from the request to practise to the end of the feedback, and leave out
unrelated talk before, after and in between. The script drops tool calls, reminders and hook
text, and puts the session id and the kept ranges on top.

If the mock continues in this session, run it again with the old ranges plus the new one and
update `mock.md`. A mock in another session gets its own folder.

End with the folder path and what to practise next. Never commit or push.
