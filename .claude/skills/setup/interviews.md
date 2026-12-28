# Set up interview recordings

Two things: a folder for the audio and an ElevenLabs key. Run this from `setup`, or from
`transcribe-interview` on the first recording.

## 1. The recordings folder

The audio is large and carries other people's voices, so it never goes into git. It sits in
a folder the user chooses, reached through the `data/recordings` symlink.

| Folder | What is known |
|---|---|
| An ordinary folder, `~/Interviews` by default, added to Google Drive | **Recommend this** |
| `~/Library/CloudStorage/…` (Google Drive, OneDrive, Dropbox) | Does not work: "Operation not permitted" (checked on Google Drive) |
| A folder inside iCloud Drive | Reading works, writing is not checked. iCloud can evict a file from the disk |
| An external drive | Not checked |

```bash
.claude/skills/transcribe-interview/scripts/link-recordings.sh [<folder>]
```

Without an argument it uses `~/Interviews`, creating it and `_inbox/` inside. It checks that
a file can be written, read and deleted there, and refuses to replace a link that already
points elsewhere.

The backup is the cloud client's job. In Google Drive for desktop: Settings → My Mac → Add
folder → `~/Interviews` → Sync with Google Drive. iCloud syncs only its own folders, so it
cannot back up `~/Interviews`. Tell the user this once, when the link is made.

## 2. The ElevenLabs key

The user puts `ELEVENLABS_API_KEY=…` into `data/.env.local` (git-ignored) themselves. Never
ask for the key in chat and never print it or the file.

## Verify

```bash
ls -ld data/recordings                                  # a symlink to the folder they chose
grep -c '^ELEVENLABS_API_KEY=.' data/.env.local         # 1 once the key is in; prints no value
```
