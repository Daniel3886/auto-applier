# Interviews

Which files exist, what goes into each, and how they connect. Templates: [question](templates/question.md), [prep](templates/prep.md), [review](templates/review.md), [application](templates/application.md), [company](templates/company.md).

Three rules hold everything together:

- Each question has one file in `questions/`, the home of its best answer. `prep.md` keeps a copy of what was prepared for one call.
- Each interview has its own folder: preparation before the call, review after it.
- Prep and reviews link to questions, so a question's history shows where it was asked and how it went.

## Structure

| Path | What it holds |
|---|---|
| `questions/<slug>.md` | One question and its best answer |
| `principles.md` | General rules for behaviour and delivery, no ready answers |
| `terms.md` | Right spellings for fixing transcripts, one per line with a short note. Only terms about the candidate that come up with any company: employers, projects, colleagues, stack. Not the company being interviewed with, its products or people. No misheard variants |
| `templates/` | Templates for questions, prep, reviews, applications and companies |
| `companies/<Company>/company.md` | Company facts, contacts, hooks for questions; shared by all hiring processes |
| `companies/<Company>/<Position>-<id>/application.md` | OneTap link and ids, terms, the CV that was sent, rounds, the company's hiring steps, what they need, outcome |
| `companies/<Company>/<Position>-<id>/feedback.md` | Written feedback from the company: date, original text. Can cover several rounds. Spoken feedback goes in `application.md` |
| `…/<date>-<type>/prep.md` | Preparation for this call |
| `…/<date>-<type>/transcript.md` | What was said. See [Transcripts](#transcripts) |
| `…/<date>-<type>/transcript.source.<ext>` | The transcript as it was received. Skills do not read it |
| `…/<date>-<type>/recording.<ext>` | Symlink to the audio, if there is a recording |
| `…/<date>-<type>/review.md` | How the call went |
| `…/<date>-<type>/mock.md` | Practice interviews for this call, if there were any. See [Practice interviews](#practice-interviews) |

- **Hiring processes.** `<id>` is the OneTap vacancy id. Another vacancy at the same company gets its own folder. Applying again to the same vacancy stays in the same folder, and `application.md` records the new application.
- **Interview folder.** Its name is the date of the call and a short English type: `2026-01-20-screening`, `2026-02-03-technical`. It is created when the call is scheduled, and the transcript goes into the same folder later. If the call moves, rename the folder and fix its links in `application.md`. If nobody knows the date, use `unknown-date-<type>`.
- **Round number.** `#1`, `#2` count the calls of one vacancy. The number lives in the `Rounds` table and in headings, not in folder names. A round with no materials still takes its number.
- **Other files** about a call, such as a follow-up letter, can live in its interview folder.
- **Language.** Everything that belongs to a template is in English: file names, fields, headings, markers. Answers are in the interview's language. Notes and the text of a review can be in any language.

## Vacancy folder

`companies/<Company>/<Position>-<id>/` and its `application.md`:

- The skill that reaches the vacancy first creates them.
- Look for the folder by the vacancy id at the end of its name; take the id from OneTap.
- An existing folder for the company or the vacancy wins over a new spelling.
- `application.md` starts from the template and holds only what OneTap and `data/runs/` hold.
- Two vacancies fit → ask.
- The vacancy is not in OneTap → offer to add it (`create_custom_vacancy`), and add it only after a yes.

## Transcripts

The text of a call is always two files, wherever it came from. A call with a recording also has a link to it.

| File | What it is |
|---|---|
| `transcript.source.<ext>` | The original as received: `.json` from ElevenLabs, `.txt` from a chat, `.vtt` from Zoom. Never changed, kept in git, not read by skills |
| `transcript.md` | With names and fixes. The candidate and the skills read it |
| `recording.<ext>` | Symlink to the audio in `data/recordings/` |

`transcript.md`:

```markdown
---
source: elevenlabs
timestamps: true
language: eng
duration: 41:07
---
**[00:00] Anna:**
Tell me about yourself.

**[00:14] Daniel:**
I'm a frontend developer...
```

- **`source`:** where the text came from, one word: `elevenlabs`, `zoom`, `teams`, `meet`, `chat`.
- **`timestamps`:** `false` when the original has no times. A turn then starts with `**Daniel:**`. Never invent a time.
- **`duration`:** only if known. The date, participants and type of the call are not written here: they are in the folder name and `application.md`.
- **Words** are the ones in the original, apart from fixed recognition errors.

## Questions

- **Slug:** short, English, hyphenated, unique. Other files link to it as `[[slug]]`.
- **`aliases`:** how interviewers really asked it, in their words but without "uh" and repeats. They help find the question when it is worded differently.
- **`tags`:** the first is one of `motivation`, `about-me`, `behavioral`, `ai`, `technical`, `logistics`. The rest are free.
- **`sources`:** where the facts come from: `story:<id>` in `data/stories.json`, `profile:<field>` in `data/profile.json`, `file:<path>` for a fact recorded in another file in `data/` (the path starts inside `data/`), `user:<YYYY-MM-DD>` for facts the candidate gave for this answer only, in a chat or on a call (then the date of the call); those facts are written in `Notes`. When a fact changes, this shows which answers to fix.
- **`updated`:** when the answer last changed. Whoever changes the answer changes the date in the same edit. Typo fixes do not count.
- **`updated_after`:** the interview that led to the change; empty if none did.
- **One line per field,** so a plain search returns the whole list of questions.
- **`## Answer` is always there.** A line that starts with `TODO` means the answer is not finished; without one it is ready. There is no other status.
- **One question, one file,** even when the answer is one line.
- **Nothing that expires.** An answer holds the rule ("one month, to the end of a calendar month"); a date worked out for one call goes in `prep.md`.
- **`Follow-ups`, `Avoid` and `Notes`** are optional. A follow-up gets its own file once an interviewer asks it on its own.
- **`Notes`** holds what is not said aloud: what the question really tests, why a phrase was dropped, theory behind a technical answer. Facts about the candidate go here only when the source is `user:<date>`.

`stories.json` holds what happened, in full. A story goes there only if the candidate wants it there. Job applications use `stories.json` and `profile.json` and never read `questions/`. An answer is how to tell it for one question, with no facts the source does not have.

Before adding a file, check the existing questions and aliases for the same question. Old versions live in git, not in the file.

### Working on an answer

One question at a time:

1. Show the real question, what the candidate said last time and what was weak.
2. Ask for their real facts and opinion. Write no text before that.
3. Offer the points to make; the candidate picks.
4. Write 30 to 60 seconds of speech in their words: no polished corporate phrases, no repeated thoughts, no examples for the sake of examples.
5. Save the draft in the question file right away, with a `TODO` on top, never only in `prep.md`.
6. Edit until they accept it, then remove the `TODO`. An accepted answer changes only with their yes, and every change is shown.

A technical question that needs no facts about the candidate skips step 2: explain the correct answer briefly, check doubtful points in the official documentation, then draft it. Their own experience is added only if they give it.

### `TODO`

`TODO` lines go right under `## Answer`, at the start of the line, and say in plain words what is missing:

| What is missing | Line |
|---|---|
| The whole answer | `TODO` |
| A real fact. Never invent it | `TODO: how many users before and after?` |
| The candidate's choice between versions, written below as A, B | `TODO: choose A or B` |
| The candidate's yes to a finished text | `TODO: accept the text` |

When it is settled, delete the line and the versions that were not chosen.

### A slot for the company

`{{…}}` marks a place that is different for every company: "I want to own a product end to end, and {{what in their product gives that}}." It stays in the answer for good and does not make it unfinished.

For a call, first check that the rest of the answer is true for this company. If it is not, ask the candidate for another reason; a reason that fits only this company goes only in `prep.md`. Then fill the slot, show the candidate the whole answer as it will sound, and wait for their yes. The filled-in answer goes in `prep.md`; the question file keeps the slot. If they stop before that, add a `Plan` item: `Accept the text of "Why <Company>"`.

## Prep

One file to get ready from, reread before the call, glance at during it, and compare with what was said after it. Once the call has happened, it does not change; later improvements go only to `questions/`.

- **`date`:** the day only. The time and call link live in the calendar.
- **`Plan`:** the only checklist. The template gives four items; whatever else is left to do before the call is added here as a short item ("Salary: choose one number"), with the details under the question. Unfinished items stay, so the review can show what was not prepared.
- **`Questions they may ask`:** what matters for this call, not everything that could be asked, most important first. The heading is the question as a person would ask it, linked to its file: `### [[slug|Question?]]`. A one-off is plain text, and its answer lives only here.
- **Under a question** goes the accepted answer, word for word, with any `{{…}}` slot filled in:
  - One or two sentences → the answer as it is.
  - Longer → two to four key points, a few words each, then the whole answer in a folded Obsidian callout, `> [!note]- Full answer`. Key points come from the answer and add nothing to it. When the answer changes, change both.
  - Not accepted yet → one line, `TODO: <what is missing>`, for example `TODO: choose one number. The form says 25,000, the last call 27,000`. The draft stays in the question file.
- **`Questions to ask`:** by priority, no checkboxes.
- **`Notes`:** optional. Only what belongs to this call and is not under a question already: terms, what this company was already told, facts about it. Facts behind an answer go in the question file.

## Practice interviews

A practice interview for a scheduled call is kept in that call's folder, in `mock.md`. Each session is a `## <YYYY-MM-DD>` section, added below the earlier ones: what was asked, with links to the question files, what was weak and what to fix. No scores: those are only for real calls.

Practice with no call in mind is not saved. Better answers go to `questions/` in both cases, by [Working on an answer](#working-on-an-answer).

## Review

A review covers one call and answers six questions:

| Section | Answers |
|---|---|
| `Summary` | How did it end, and why? |
| `Fix first` | What to fix before the next interview, and what would a strong answer be? Three items at most |
| `What they tested` | What did they care about? This decides which mistakes matter |
| `Questions` | How did each question go? |
| `Not shown` | What did the candidate have but never say? Three items at most |
| `Patterns` | What repeated, with examples from the call? Three items at most |

`Summary`, `Fix first` and `Questions` are required. Skip the others when there is nothing to say. If the company did not give the reason for a rejection, `Summary` says it is unknown.

- **`Strong answer`** says in one or two sentences what the question tested and what should have been said. It is a pointer, not the accepted answer: that one is worked out in `questions/`.
- **Question heading:** link, score, time in the transcript when the question was asked. Leave the time out if the transcript has `timestamps: false` or there is no transcript; in the second case `Summary` says the review is from memory.
- **Every real question is listed,** in the order asked. For one that went well, a single `Worked` line says why. Anything left out of a good answer goes in `Not shown`.
- **Two questions in one turn** are two entries with the same time. A follow-up is its own entry only if another company could ask it too.
- **The candidate's questions to them** are reviewed as one entry, `My questions`. It can have a `Problem`.
- **A new question** gets a file in `questions/` right away, with `TODO` as the answer, if another company could ask it too. A one-off stays as plain text.
- **Recognition errors** are not the candidate's mistakes. They are fixed in `transcript.md`.

What belongs elsewhere:

| What | Where |
|---|---|
| Better answers and theory, and what is left to do on them | `questions/` |
| General rules, and patterns seen in several interviews, once the candidate accepts them | `principles.md` |
| Terms, rounds, participants | `application.md` |
| What the company wrote | `feedback.md` |

### Score and cause

The score says how the answer landed:

| | Meaning |
|---|---|
| 1 | No answer |
| 2 | Worked against the candidate |
| 3 | Neutral |
| 4 | Good |
| 5 | Strong, made the candidate stand out |

The cause says why it fell short, and so what to do. It goes in brackets after `Problem`:

| Cause | Meaning | What to do |
|---|---|---|
| `knowledge` | Did not know the topic | Learn it |
| `example` | No fact, story or opinion of their own | Find a real one |
| `delivery` | Knew it but told it badly | Shorten it and say it aloud |

If several apply, name the main one. Claude sets the score and the cause, and the candidate can correct them. They describe this call and do not change later, not even when the company sends feedback.

A review holds no to-do list. If the answer has to change, its question file gets a `TODO`. If the text is good and was only told badly, practise saying it aloud.

## Finding things

- **A question by meaning:** collect the `question`, `aliases` and `tags` lines from all question files; Claude reads the list and picks the match.
- **A question's history:** search for `[[slug]]` and `[[slug|`. It returns every prep and review that mentions the question, with the scores.
- **Unfinished answers:** `grep -rn '^TODO' questions/`.
- **Weak questions:** scores 1–3 in reviews. One is settled when a later call went well.

Renaming a question file means changing every link to it.
