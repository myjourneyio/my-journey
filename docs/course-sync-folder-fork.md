# Courses across two devices: the folder-fork problem

One page, for the decision. Written before any sync code ships.

## The problem

Courses sync as their own records. Folders do not: `js/auth.js KEY_TO_TABLE` has no
`mj_folders` entry and there is no `folders` table, so a folder exists only on the
device that made it.

Every device runs `Courses.migrateFromFolders()` at boot, which turns each local folder
name into a course with a **freshly generated id** (`crs_` + timestamp + random). Two
devices that both hold the folder "Ideas" therefore create two different courses with
the same name. Their notes carry different `courseId`s, the cloud receives both courses,
and the student sees "Ideas" twice with the notes split between them. That is the fork.

## Option A — name-keyed deterministic ids

Make the migrated id a pure function of the owner and the normalised name, for example
`crs_` + the first 12 hex characters of `sha256(userId + "|" + name.trim().toLowerCase())`,
computed in `Courses.migrateFromFolders()` and in `restoreFromJSON`'s migration call.
Courses the student creates by hand keep the random id.

- Both devices compute the same id for the same folder name, so the two migrations
  collapse into one row instead of two.
- No new table, no new RLS, no second migration. It is a change in one module plus the
  two call sites.
- The user id must be part of the hash: `courses.id` is a global primary key, so a
  name-only hash would collide between two students who both have "Physics".
- Renaming a course keeps its id (rename already preserves the id), so a rename does not
  orphan notes. The reverse is the cost: two devices that independently rename the same
  migrated course will fork on the new name instead. Rare, and visible.
- Deleting a folder on one device leaves its migrated course alone on the other. That is
  the existing archive-not-delete behaviour, so nothing new breaks.

## Option B — sync folders too

Give folders the same treatment as the six synced collections: a `folders` table, a
`KEY_TO_TABLE` entry, and folder records with ids instead of a bare string array.

- Correct for every folder, not just the ones a course was migrated from. Rename, delete
  and reorder propagate properly, and the fork disappears at the root.
- Costs a second migration, a second set of RLS policies, a data migration from the
  `mj_folders` string array to records, and a client change in `js/folders.js` plus every
  place that compares folders by name (`braindump.js` filters, the folder dropdown, the
  editor's deleted-folder guard pinned by test U04).
- Bigger blast radius on the feature students use most.

## Recommendation

**Option A now, Option B only if folders stay a first-class feature.**

Courses are the student model going forward; folders are the older organisation that the
prototype converts. Option A removes the duplicate-course fork for the migration that
every existing user will run, in one module, with no new server surface. Option B is the
better long-term answer for folders as such, and it can land later without undoing A:
a deterministic id is still a valid id once folders sync properly.

If the folder-fork question is still open when the `courses` table is applied, the safe
sequence is: apply the table, ship Option A, run the two-device test (course created on
device A, notes carrying `courseId` on device B), then decide about folders separately.
