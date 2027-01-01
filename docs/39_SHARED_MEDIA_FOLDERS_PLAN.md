# Vault: Shared Media Folders

> **State, 2027-01-01:** In progress. What is left is in "Open steps" at the end.

Builds on `26_MEDIA_LIBRARY_AND_FOLDERS_PLAN.md`, which deferred "shared
folders with edit rights". Everything there still holds unless this plan says
otherwise, including the anyone-with-the-link view page (`/s/<token>`).

## Goal

Share a media folder with named people the way documents are shared: a trip
folder where everyone adds photos and organizes them as they like.

## Decisions (the user, 2027-01-01)

| Decision | Choice | Why |
|---|---|---|
| Who can add files | **Signed-in Vault members only**, invited by name or through a join link | An anonymous upload link lets anyone who gets it fill the owner's storage, with no record of who added what |
| Who owns a contributed file | **The folder's owner**, and it counts against the owner's storage; the uploader is recorded and shown | One owner per tree keeps every folder, Bin, quota and share-link rule intact, and photos don't vanish when someone leaves. Documents differ: their creator owns them |
| Binning other people's files | **Any editor may**; only the owner restores or deletes forever | People should organize freely, and the owner can undo any of it |
| iPhone photos | HEIC gets previews and is accepted from everyone | A trip folder is mostly phone photos |

## Roles

| | Viewer | Editor | Owner |
|---|---|---|---|
| See, download | yes | yes | yes |
| Upload, make subfolders, rename, edit details, move within the share | | yes | yes |
| Move to Bin | | yes | yes |
| Restore, delete forever, public gallery, view links, people | | | yes |

Consequences:

- Changing a folder itself (rename, move, bin) needs edit rights on its
  **parent**, so nobody but the owner can touch the shared folder's own name or
  place.
- A move never crosses libraries: an editor can neither pull files out of the
  share nor push files from their own library in (they upload instead).
- An editor cannot list a file in the public gallery or create a view link.
- An editor gets a confirmation before binning, not an Undo they can't perform.
- Binning the shared folder pauses everyone's access; restoring brings it back.

## Design

- `asset_folder_permissions (folder_id, user_id, role)`, inherited by the live
  subtree. `server/asset-folder-access.ts` is the only place that answers "what
  may this user do in this folder".
- `asset_folder_join_links (folder_id, role)`: at most one per folder. The URL
  token is the row id plus an HMAC under its own context string
  (`lib/share-token.ts`), so a join token is never a view token. Opening it asks
  before joining; joining writes an ordinary permission row and never lowers a
  role. Removing a person replaces the link, or they could walk back in.
- Contributed files are stored under the **owner's** key prefix, which is what
  renditions, restores and the orphan report expect.
- A large upload re-checks the contributor's access when it completes.
- Members hear live notices for every change in the owner's library. Notices
  carry ids only and every refetch is permission-checked.
- A member sees a shared folder as a root: the ids and names of its unshared
  parents are never sent.
- HEIC needs no new dependency: sharp reads the header, and ffmpeg (already in
  the image for video posters) decodes the picture and joins its tiles
  (`server/heic-decode.ts`). Older ffmpeg versions may not join the
  tiles; checked against libheif's own decoder with the `node:22-alpine` image's ffmpeg 9.1 on
  2027-01-01. Browsers get the display copy wherever the original would show,
  and the untouched original on download. On iPhones and iPads the file picker
  leaves HEIC out, so Safari hands over a JPEG that everyone can open.

## Later

- Copy from your own library into a shared folder.
- A per-folder cap on what others may add.

## Open steps

| State | Step | Notes |
|---|---|---|
| [x] | 1. Schema, access rules, tree and file operations, integration tests | 2027-01-01 |
| [x] | 2. API: uploads, members, join link; `/join/<token>` | 2027-01-01 |
| [x] | 3. Library UI: Shared place, roles, people in the Share dialog | 2027-01-01 |
| [x] | 4. HEIC previews | 2027-01-01 |
| [~] | 5. Browser tests, docs, deploy | Browser tests and docs done 2027-01-01. Not deployed. After the deploy, upload one HEIC photo to check the server's ffmpeg |
