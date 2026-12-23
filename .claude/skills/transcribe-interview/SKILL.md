---
name: transcribe-interview
description: Transcribe the recording of a job interview (phone dictaphone, Meet/Zoom/Teams export; m4a, mp3, wav, mp4) into text with speakers and timestamps through ElevenLabs Scribe (en, pl, uk, ru and 90+ more), file it under the vacancy in data/interviews/ and keep the original audio in the recordings folder. Also files a transcript the user already has as text. Use when the user hands over an interview recording or says "transcribe", "who said what", "there's a new recording in the inbox", including phrasings in other languages.
---

# Transcribe interview

One interview → one folder in the data repo, text and audio side by side:

```
data/
  recordings  →  ~/Interviews                               symlink, git-ignored
    _inbox/                                                 new recordings land here
    <Company>/<Position>-<vacancyId>/<date>-<type>.<ext>     original audio
  interviews/companies/
    <Company>/<Position>-<vacancyId>/
        application.md                                      from templates/application.md
        <date>-<type>/                                      e.g. 2026-02-03-technical
          recording.<ext>  →  ../../../../../recordings/<Company>/<Position>-<vacancyId>/<date>-<type>.<ext>
          transcript.json                                   raw Scribe response
          transcript.txt                                    readable, Speaker 1/2
          transcript.named.txt                              names and recognition errors fixed
```

The rest of `data/interviews/` and its file formats are described in
`data/interviews/README.md`.

The text lives in git (the private data repo). The audio does not: it is large and carries
other people's voices, so it sits in a plain local folder that a cloud client backs up,
and each interview folder holds
a **relative** symlink to it. Only `data/recordings` itself is machine-specific; the
per-interview links are committed and come alive on any machine where `data/recordings`
is linked.

## 0. The recordings folder

`data/recordings` missing → link it once:

```bash
.claude/skills/transcribe-interview/scripts/link-recordings.sh [<folder>]
```

Without an argument it uses `~/Interviews`, creating it and `_inbox/` inside; with a
folder it links that. It refuses to replace a link that already points elsewhere.

The backup is the cloud client's job, not the skill's: in Google Drive for desktop,
Settings → My Mac → Add folder → `~/Interviews` → Sync with Google Drive (Dropbox,
iCloud or any other client that syncs an outside folder works the same). Tell the user
this once, when the link is first made.

Do not point the link into `~/Library/CloudStorage/…` (Google Drive's "My Drive",
OneDrive, Dropbox's File Provider folder): macOS guards those per app, and Claude Code
gets "Operation not permitted" there with no prompt to grant it.

## 1. Find the recording

- A path the user gives, anywhere on disk.
- Or `data/recordings/_inbox/`: the user drops it there (AirDrop, a download). List it;
  several files → ask which is which.

Never ask the user to rename or convert the file.

## 2. Find the vacancy folder

1. Which company and role: from the user, the file name, or the calendar. Look the
   application up in OneTap.Work (`get_my_applications` with `query` = company) and take
   its `vacancyId` and title.
2. The folder is `data/interviews/companies/<Company>/<Position>-<vacancyId>/`. `<Company>` and
   `<Position>` follow the same spelling as the resume folder in `data/out/` for that
   `vacancyId` (`<Company>_<vacancyId>-<Position>`), with the company as its own folder.
   An existing folder for the company or the vacancy wins over a new spelling.
3. `<date>-<type>`: `interview-prep` may have created the folder before the call. A folder for
   this call that has no transcript yet → use it. Otherwise create it from the date of the call
   and a short English type (`screening`, `technical`, `hr`). The date comes from the user, the
   calendar or the recording itself; none has it → ask, and if the user does not know either,
   use `unknown-date-<type>`. The round number goes in the rounds table (a round that was not
   recorded still takes its number).
4. No `application.md` yet → create it from `data/interviews/templates/application.md` and the
   OneTap application: vacancy link,
   application and vacancy ids, status, how and when it was submitted, the band, the
   resume folder in `data/out/`, and an empty table of rounds. Only what OneTap and
   `data/runs/` hold; nothing invented.
5. Two applications fit, or none → ask.

## 3. Transcribe

```bash
.claude/skills/transcribe-interview/scripts/transcribe.sh <file> --out <interview-dir> [--lang CODE] [--speakers N]
```

- `--speakers N` — the most speakers in the recording. Pass it when known (2 for most
  interviews): diarization gets much better.
- `--lang CODE` — ISO code (`en`, `pl`, `uk`, `ru`). Without it the language is
  detected. One language throughout → set it, especially for ru/uk. Mixed → leave it out.
- Writes `transcript.txt` and `transcript.json` into the interview folder and prints the
  path. An API error leaves an earlier result untouched.
- About $0.22 per hour of audio: before a batch of dozens, tell the user the rough sum.

The key is `ELEVENLABS_API_KEY`, from the environment or `data/.env.local`
(git-ignored). Never ask for the key in chat and never print it: if it is missing, tell
the user to put it in that file.

## 4. Store the audio

```bash
.claude/skills/transcribe-interview/scripts/store-recording.sh <file> <interview-dir>
```

Copies the file unchanged (no re-encoding, the copy is verified byte for byte) to
`data/recordings/<Company>/<Position>-<vacancyId>/<date>-<type>.<ext>` and puts the relative
`recording.<ext>` link in the interview folder. It refuses to overwrite a stored recording.

After it succeeds:
- A file from `_inbox/` → move the inbox original to the macOS Trash
  (`mv <file> ~/.Trash/`), not `rm`. Say so.
- A file from anywhere else → leave it where it was.

## 5. Check and name

- The speaker count matches the people on the call. More speakers than people → rerun
  with `--speakers`.
- Proper nouns and language switches are where Scribe errs most (a company name turned into a similar word,
  Cloud Code → Claude Code, "BAN" → Bun).
- Ask who is who (or confirm your guess), then write `transcript.named.txt`: names
  instead of `Speaker N`, recognition errors fixed. **The candidate's own answers are not
  rewritten** — only words the recognizer got wrong. `transcript.txt` stays raw.
- Add the round to the table in `application.md`.
- Offer to go on with `interview-review`.

## A transcript that is already text

A platform export, a Meet transcript, text pasted in chat: no audio, no script, no key.

1. Steps 2 and 5 as above; put the text as `transcript.txt` without editing it. Its
   format may differ (other speaker labels, no timestamps): read it, do not rewrite it.
2. Settle who is the candidate and who the interviewer (an AI agent, a recruiter, an
   engineer); ask if it is unclear.
3. Recognition errors ("Xprogress" for Express, "AOS" for AWS) are not the candidate's
   ignorance: list them separately in any analysis.

## Output format

```
# language: ukr | duration: 41:07 | speakers: 2

[00:00] Speaker 1: ...

[00:14] Speaker 2: ...
```
