# Storage prototype: findings

Run on 2026-12-23, Fedora 44, one NVMe disk with btrfs.

## Verdict

**The store design holds. Four parts of the plan around it do not.** One store class over `FileSystemDirectoryHandle` (`src/project-store.ts`) runs unchanged on a real folder in Chromium and on browser storage in Chromium and Firefox. A snapshot of 300 files takes 35 to 65 ms, so an in-memory snapshot is affordable.

What the evidence contradicts:

1. **Safari is unverified, and no Linux WebKit can verify it.** Playwright's WebKit 26.0 and WebKitGTK 2.54.3 have no browser storage by default. With the feature forced on, both still lack `createWritable` and `createSyncAccessHandle`. MDN's data gives Safari `createWritable` from version 26. A test lane on Linux cannot cover browser-stored projects in WebKit.
2. **Firefox writes are about 50 times slower than Chromium's**: 47 to 56 ms per file in a normal profile, and concurrency does not help. Unpacking 290 files took 18.6 s. The plan has package installation and unpacking "run unchanged" there; they work, but they need write-behind and progress.
3. **Chromium reports most saves in a real folder to Google's download check, and the save waits for the answer.** `.js`, `.ts`, `.step`, `.brep` and `.fluidproj` files each cost one request with the file's name. A slow answer delays the save by up to 7 s, and a bad verdict refuses it. This also touches the planned privacy notice.
4. **The observer can miss changes without saying so.** When Linux ran out of watches, `observe()` still succeeded and changes in uncovered directories produced no record at all, neither `unknown` nor `errored`. Reconciling on focus is mandatory, not a fallback.

Decisions this feeds:

| Decision | Outcome |
|---|---|
| Snapshot | Keep option A. Hold bytes for everything; a 30 MB asset costs 12 to 35 ms to read |
| Watch plan | Records say where to look; the truth is always disk against last-seen stamps. Full pass after `observe()` resolves, on any directory record, on `unknown`, and on every focus. On `errored`, observe again |
| Write ledger | Not needed. The store records the stamp of each of its own writes, so their echoes compare equal |
| Conflict policy | Size and time before each write works, with the two gaps listed below |
| Browser-storage tier | Needs Safari 26 or later, a normal Firefox window, and background writes in Firefox |

## How to read the numbers

Other agents used the machine throughout: load average 3 to 21 on 20 threads. Treat times as orders of magnitude. Medians come from 5 to 100 repeats, p95 beside them. Chromium is Playwright's 145.0.7632.6 (full build, new headless), Firefox is Playwright's 146.0.1 and the installed 162.0, WebKit is 26.0. "Normal" means a persistent profile on disk; Playwright's default contexts are private in Chromium.

Chromium had no access to outside names in the timed folder runs, so those numbers exclude the download check.

## 1. Browser storage (measured)

Normal profiles, milliseconds, median (p95).

| | Chromium 145 | Firefox 146 |
|---|---|---|
| Snapshot, 10 / 290 files / 30 MB asset | 1.7 / 36 / 12 | 2.0 / 66 / 34 |
| Stamps only, 10 / 290 files | 0.8 / 15 | 1.9 / 54 |
| Overwrite 4 KB | 1.1 (1.4) | 47 (60) |
| New file, 4 KB | 1.4 (4.5) | 58 (76) |
| Overwrite 1 MB | 2.5 | 47 |
| 20 writes at once | 8 | 955 |
| Rename a file | 2.2 | 79 |
| Rename a directory of 22 files | 41 | 1,617 |

- **Firefox is waiting for the disk.** The same build with its profile in memory took 1.7 ms per write. One raw `fsync` here took 3.5 ms. Each step costs separately: create 9 ms, open the stream 18 ms, close 28 ms. The installed Firefox 162 gave 46 ms (60), so this is not a test-build effect. A slower disk will be worse (inferred).
- Synchronous handles in a worker do not avoid it: about 10 ms to create, 10 to 27 to open, 3 to flush, 9 to 26 to close. IndexedDB with relaxed durability took 0.2 ms per 4 KB record.
- WebKit: no result. See the verdict. No worker fallback was written, since the Linux builds have neither route.

Inferred for the product: answer from the snapshot at once and write behind it; when unpacking, first store the archive as one file, so a closed tab can resume.

## 2. `.fluidproj` (measured)

Contents were byte-identical after every round trip in all three engines, and `unzip` followed by `diff -r` against the source folder found no difference.

| Milliseconds | Chromium | Firefox | WebKit 26 |
|---|---|---|---|
| Pack 290 files (1.1 MB archive) | 88 to 173 | 122 | 77 |
| Unpack 290 files | 721 | **18,639** (one run) | 31, memory only |
| Pack with a 30 MB asset, level 6 (15.0 MB) | 2,900 to 3,400 | 4,180 | 2,770 |
| Same, level 1 (16.1 MB) | 930 | 1,590 | 760 |
| Unpack with the asset | 370 to 390 | 1,700 | 280, memory only |

- Use level 1: about three times faster for a 7% larger file.
- **JSZip turns `../../evil.js` into `evil.js` on load.** A check on `entry.name` never fires; the archive's own name is in `unsafeOriginalName`. With that, `..`, absolute, drive-letter, backslash and symbolic-link entries are refused.
- **JSZip writes UTC where ZIP means local time.** Files came out an hour off here. `zipDate` corrects it.
- A folder zipped by hand has everything under its own name, and macOS adds `__MACOSX` and `.DS_Store`. The reader strips both. The plan does not mention the wrapper, and "zip a desktop project and open it" fails without this.
- Not kept: file modes, symbolic links, names a browser refuses.

## 3. Quota, persistence, private windows (observed)

| | OPFS | Quota | `persist()` | Handle in IndexedDB |
|---|---|---|---|---|
| Chromium, normal | works | 558 GiB | `false`, also with notifications granted | survives reload and restart |
| Chromium, incognito | works | 1.7 GiB | `false` | survives reload |
| Firefox 146 and 162, normal | works | 10 GiB; 465 GiB once persistent | waits for the user's answer; `true` when allowed | survives reload and restart |
| Firefox 162, private window | **`SecurityError` from `getDirectory()`** | reports 10 GiB | `false` | none |
| WebKit 26.0, WebKitGTK 2.54.3 defaults | absent | no `StorageManager` | absent | not testable |

- A Firefox private window still exposes every interface. **Detect support by calling `getDirectory()`**, not by presence.
- `persist()` in Firefox stays pending while its prompt shows. Never await it before showing a project. Chromium answers `false` silently, so the "download a copy" reminder matters there too.
- An incognito project vanishes with the window, and nothing announces incognito except the small quota.

## 4. A real folder in Chromium

**What can be automated** (observed)

- Dropping a directory with `Input.dispatchDragEvent` gives a real handle, with `read: granted, readwrite: prompt`. No protocol command grants writing.
- Seeding a throwaway profile's preferences reproduces "Allow on every visit". All folder parts use this.
- The native picker and Chromium's prompts work on a hidden X display with `xdotool` (`run.mjs picker`): pick, "Allow this site to edit files?", restart, three-way prompt, "Allow on every visit", restart, granted.

**Permission** (observed)

- After picking: `granted`, still `granted` after a reload, `prompt` after a restart, `granted` for good after "Allow on every visit".
- A folder that was only dropped went back to `prompt` for reading and writing after a reload.
- For a blocked folder Chromium shows its own dialog, "can't open this folder because it contains system files", with "Choose a different folder". The promise stays pending meanwhile. The app needs less explanation than the plan assumes. Home, Documents, Desktop, Downloads, `.config` and `.ssh` gave no handle when dropped; subfolders of Documents and Downloads did.

**Speed without the download check** (measured): snapshot 40 to 45 ms for 290 files; 4 KB overwrite 1.6 to 2.5 ms (p95 up to 7.5); file rename 3 to 4 ms; checked write 1.6 to 6.5 ms. In the first three seconds after the browser starts, the first `observe()`, `.zip` or 1 MB `.bin` write takes 2 to 3 s; the observer started 6 s later took 1 ms.

**The download check** (measured against a local stand-in for `sb-ssl.google.com`)

- Asked for `.js .mjs .ts .svg .step .brep .stl .ttf .html .zip .fluidproj`. Not asked for `.json .md .txt .png .css`.
- The 371-byte request held the page's address, `bracket.part.js`, the locale and the browser version. It held neither file content nor the folder path. It presumably carries a hash and the size (inferred, not decoded).
- Every save asks again. A save took as long as the answer: 303 ms, 2,004 ms, and 7,003 ms when none came for 20 s, after which the write went through. Against the real service, `.js` closes took about 90 ms, 20 at once about 150 ms.
- "Dangerous" and "uncommon" both reject with `AbortError: Blocked by Safe Browsing.` and leave the old file intact. A save can fail for this reason, and the UI needs words for it.
- Turning Safe Browsing off in the profile removes the cost. Browser storage does not show it. Seen in the test build of Chromium only; confirm in Chrome.

Early runs, before this was found, did reach the real service, with generated files on a `localhost` page. Later runs cannot.

**What lands on disk** (observed)

- Existing files are replaced through `<name>.crswap` and a rename: mode kept (755, 600), new inode, so a hard link is cut. Rewriting the same bytes, CRLF and byte-order mark included, leaves `git status` clean; an edit and renames show as exactly that.
- **New files get mode 600**, not 644. Git records them normally, but other users and services on the machine cannot read them.
- A new file is visible as an empty one until its stream closes. An abort leaves it at 0 bytes, so the store removes it.
- Killing the browser during a write leaves the old content and a `.crswap`. No later write cleans it up. The page can list and delete it, so the app should sweep on open.
- A read-only file fails with `NoModificationAllowedError`.
- **Chromium hides some entries from every listing**: symbolic links, `~name`, `*.lnk`, `*.url`, `*.scf`, `desktop.ini`, names with a colon or backslash, and names ending in a dot or space. A linked package or parts folder is simply missing.
- **A recursive removal deletes hidden files unseen**: it took `~unseen.js` with it, then failed on the symbolic link. "Copy, then delete the directory" therefore loses data. The store moves file by file and removes only empty directories.

**Conflicts** (observed)

- A different size, the same size, a temp-file rename and a deletion were all caught.
- Missed: an edit that keeps both size and time, as `cp -p` or `rsync -t` can. `lastModified` is whole milliseconds, which only matters to scripts: two back-to-back writes shared one in 184 to 194 of 200 tries.
- Missed: an edit after the check and before the stream closes. The page's version wins silently. The download check widens this window from a few milliseconds to as long as the answer takes.
- A `File` whose file changed gives `NotReadableError`. Reads must reopen and retry, which the store does.

## 5. `FileSystemObserver` (observed, Chromium 145, Linux)

| Change | Records |
|---|---|
| In-place write | `modified` |
| Temp file, rename over | `appeared`, `modified`, then `moved tmp -> file` |
| Temp from outside the folder | `appeared` for a file that already existed |
| Vim style | `moved` aside, `appeared`, `modified`, `disappeared` |
| Directory renamed / moved in / moved out | one `moved` / `appeared` / `disappeared`; nothing for the files inside |
| Nested directories with files, created at once | only `appeared` for the top one |
| `chmod`, reading | none |
| **The page's own write, rename, delete** | **reported like anyone else's** |
| The folder itself moved | `disappeared`, `errored`; silent for good, even when it comes back |

- Latency from Node's write to the callback: median 0 ms, p95 1 ms.
- `src/project-watcher.ts` matched the disk on every file after each of nine scenarios: page writes, git checkouts touching about 200 files, directory rename and delete, 3,000 files into `node_modules`. A checkout was fully reported 194 to 213 ms after it began. No page write was reported as external.
- Scale: one kernel watch per directory, `node_modules` and `.git` included, with no way to exclude them. 1,000 directories cost 1,055 watches and 8,000 cost 8,055. This machine's limit is 278,159 per user, shared with editors; many systems have less.
- 40,000 and 64,000 touches in one burst all arrived. **No `unknown` record was seen in any run.**
- Limit: with 300 watches allowed (inside a user namespace, the system's limit untouched) and about 1,040 directories, writes to three of five files went unreported and `observe()` succeeded.
- Stamps for 5,000 files take about 0.2 s and for 8,000 directories 1.3 s; `node_modules` is skipped, so a reconcile on every focus is affordable.

## 6. Two tabs (measured)

Web Locks with a `BroadcastChannel`, no heartbeat. Time until the waiting tab becomes the writer:

| | Chromium | Firefox | WebKit 26 |
|---|---|---|---|
| Released | 1 ms | 1 ms | 1 to 3 ms |
| Tab closed | 5 ms | 7 to 11 ms | 2 ms |
| Navigated away / reloaded | 5 / 6 ms | 10 / 17 ms | 51 / 7 ms |
| Tab's process killed | 4 ms | both tabs die together; a new tab gets the lock | 13 ms |

A holder frozen through the protocol kept the lock for the 4 s watched. Whether Chrome freezes such a tab by itself was not tested. A waiting tab should say which tab holds the project.

## Changes for the plan

1. State Safari 26 as the floor, and gate Phase 3 on real Safari. Plan the WebKit test lane on macOS.
2. Firefox: write-behind with progress, and a warning on closing with writes pending.
3. Add the download check to the risks: save latency, refused saves, a sentence in the privacy notice, and an offline check.
4. Reconcile on every focus. Drop the assumption that `unknown` or `errored` announces trouble.
5. Replace the ledger with stamps in the store. Sweep `*.crswap` on open.
6. Rename directories file by file. Tell the user when a folder holds entries the browser hides.
7. Project file: level 1, wrapper folder, original names, local times.

## Not testable here: manual matrix

Run `node run.mjs manual` on each machine and open `http://localhost:8123/?manual`. Use a scratch folder. Answers land in `dist/results/manual.jsonl`.

**Chrome on Windows 11 and on macOS** (then Edge)

| Step | Look for |
|---|---|
| "pick a folder", press Cancel | `AbortError` |
| Pick Home, Desktop, Documents, Downloads, then a subfolder of each | Chrome's own refusal, then success |
| Allow editing, reload, quit and reopen, "reopen the last folder" | `granted`, then the three-way prompt |
| "Allow on every visit", quit and reopen | `before: granted` with no prompt |
| "time the folder", online and with the network off | Cost of the download check in real Chrome |
| Save from VS Code, from Notepad or TextEdit, run `git checkout` of another branch, rename a directory in the file manager | Records shown, and any `unknown` |
| "rename case-test.js to Case-Test.js" | Exactly `Case-Test.js` remains, holding `kept` |
| "start a write and leave it open", then end the browser from the task manager | Old content intact, a `.crswap` left |
| Save while an antivirus scan runs, and while another program holds the file open | Failed renames on Windows |
| Folder in OneDrive, iCloud Drive, on a network share | Picker refusal, missing records, placeholder files |
| `git status` and `git diff` after a page save | No line-ending or mode changes |

**Firefox:** answer the persistent-storage prompt with allow and with block. Try a private window.

**Safari 26 or later on macOS, and once on iPadOS**

| Step | Look for |
|---|---|
| "facts" in a normal and in a private window | `createWritable`, quota, `persist()` |
| "store", "projectFile" | Every time this document lacks for WebKit |
| "handle" after a reload and after quitting | The stored handle still opens |
| Two tabs on one project, one closed or force-quit | The other takes over |
| "facts", then no visit for seven days of using Safari, then "handle" | Whether the project was deleted |
| The same after "Add to Dock", and with `persist()` granted | Whether either prevents it |

Also untested: Brave, real Chrome and Edge, ext4 and exFAT, quota exhaustion, and Chromium's own watch limits on Windows and macOS.

## Running it

`node run.mjs` lists the parts; each ran in under a minute, and engines run one after another. `ENGINES=firefox` narrows them. `--webkit-container` runs parts inside Playwright's image with a profile on disk. `installed-firefox`, `webkitgtk-facts` and `picker` use programs installed on this machine (Firefox, gjs, Xvnc, xdotool). All folders and profiles are generated under `dist/`.
