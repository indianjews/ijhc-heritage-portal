# Staging drafts for permitted uploaders (24.12.2026)

Decided with the project owner while splitting the drafts by role (PR #50).
It changes who can do what, so it is recorded here (`AGENTS.md`, rule 5).

**Before:** staging drafts (Advanced Upload, 0051) were for content experts
and administrators only — RLS (`is_volunteer()`), the routes (403) and the
pages. A pending account with a Collection Upload window (0043) could upload
directly but never organise a draft.

**Now (0058):** a pending account **inside its window** (`can_archive_upload()`)
may also use Advanced Upload, on its own drafts only:

- create a draft from files on its own device (not from Google Drive — Drive
  import stays staff work, as its routes already were);
- open, arrange, describe, delete and publish **drafts it created**
  (`created_by`), while its window lasts; after the window closes the drafts
  stay, but it cannot open them (staff still can);
- never set whose account the items join (attribution is staff work, 0052);
- never see or touch anyone else's draft: the list returns only its own, any
  other id answers 404 (indistinguishable from a draft that does not exist).

Publishing puts the items in `/review` as `pending`, exactly like a direct
Collection Upload: a content expert still decides every one.

**Where the drafts live:** staff see every draft on **Draft uploads /
העלאות טיוטה** (`/archive-upload/drafts`, in the archive menu). Everyone who may
use Collection Upload sees their own under **My draft uploads / העלאות הטיוטה
שלי** in My Space (`/my-space#my-drafts`). A permitted uploader asking for the
staff page is sent there.

**Enforced in three places:** RLS (0058 owner policies beside 0051's expert
policies; no new grants), every `/api/staging/*` route (`stagingActor`,
`mayUseDraft`, `draftCreator` for the service-role paths), and the pages.
