# Pilcrow

Native macOS Markdown editor. A Swift/AppKit shell around a WKWebView page.
README.md is the user guide. Everything about the code is here.

## Layout

- `Sources/` is the app, compiled with `swiftc` directly:
  - `main.swift`, `AppDelegate.swift`: start up, files opened from Finder, quitting.
  - `EditorController.swift`: the one window, its title bar, printing and PDF,
    and calls into the page (`window.pilcrow`).
  - `EditorWebView.swift`: the web view, files dropped on it, its context menu.
  - `Bridge.swift`: everything the page asks of the app, as `{ cmd, ...args }`.
  - `FileOps.swift`: reading, saving, renaming and listing files.
  - `FolderWatcher.swift`: the sidebar's folder. Lists it, hides folders
    without Markdown, and reports changes from FSEvents.
  - `UpdateChecker.swift`: asks GitHub if there is a newer release, on opening and
    once a day while open. The page shows it in the status bar until that version
    is dismissed.
  - `StateStore.swift`: preferences, recent files and tab backups.
  - `Pictures.swift`: a document's pictures as PNG, JPEG or GIF, for a Word file.
  - `Credits.swift`: the About window's credits, drawn from LICENSE.md and NOTICES.md.
  - `SchemeHandler.swift`: serves the page at `pilcrow://app/` and pictures on
    disk at `pilcrow://file/`.
  - `MainMenu.swift`: the menu bar. Most items run a named action in the page.
  - `JSLiteral.swift`: strings and arrays written safely into JavaScript, for
    calls into the page.
- `web/src/` is the editor page:
  - `mdast.js` parses Markdown, and `background.js` does so in a worker,
    `parser.js`, for long documents.
  - `source-step.js`: edits from the Markdown view, in the canvas's undo history.
  - `markdown.js` reads and writes Markdown, keeping the source of every block
    that hasn't been edited.
  - `cursor.js`: the cursor carried between the canvas and the Markdown view when
    the view changes, parsing only the block it is in.
  - `schema.js`, `editor.js`, `commands.js`: the canvas (ProseMirror).
  - `cut.js`: cutting the whole of any block removes it, and pasting puts it
    back. Whole means all its text, even to the next line's start or from the
    end of the line before; a picture alone on its line; a whole table, or whole
    rows or columns of one. When a block can't go alone (a list's only item),
    what holds it goes; the document is left an empty line. The clipboard holds
    the blocks as themselves (items in their list), except prose that is only
    copied, which pastes into a line. Pasting where the cut left the cursor
    puts back exactly what it took. The cursor never lands in code, which takes
    a paste as plain text. Lists pasted into a list become items, whole rows or
    columns pasted into a table go in beside the cursor's (other cells
    overwrite), blocks pasted into a table cell become its text, and text from a
    line's start in a list or quote pastes back without a second one around it.
    Dragging whole blocks moves them. Its `handlePaste` must come before
    `tableEditing`'s (`cut.test.js`).
    Copied HTML carries what the schema needs to read it back the same
    (`clipboard.test.js`).
  - `source-view.js`: the Markdown view (CodeMirror, reading GitHub's Markdown),
    loaded the first time it is used. It also says which toolbar buttons show
    pressed there (`activeFormats`), from the syntax tree at the cursor.
    `source-commands.js`: the toolbar's commands there, which leave the cursor
    where you'd type next, as on the canvas.
  - `app.js`: tabs, toolbar, views, outline, popovers, messages, saving.
  - `encoding.js`: a file's bytes to text and back, keeping its encoding and
    each line's ending.
  - `files.js`: the Files tab. `find.js`: find and replace, for both views.
  - `tab-drag.js`: dragging tabs to reorder them, with pointer events, since
    HTML drag and drop would reach the app as a file dropped on the window.
  - `languages.js`: the code block languages the language field offers, by name.
  - `slash.js`: the menu that typing "/" opens. `clear.js`: Clear Formatting,
    one set of rules for both views.
  - `reference.js`: the Quick Reference card. Its formatting rows are the toolbar's
    commands, and a test checks the rest against `MainMenu.swift`.
  - `counts.js`: words, sentences and reading time, for the status bar.
  - `problems.js`: Markdown that likely isn't meant (blocks never closed, extra
    table cells, footnotes and links to nothing), for the status bar. Found when
    the text is parsed, and after canvas edits in the worker.
  - `zoom.js`: pinching the canvas. It sets `--zoom`, so anything on the page
    that is sized in pixels uses `calc(n*var(--px))`.
  - `typing.js`: keeps smart quotes, replacements and spell checking out of code.
  - `footnotes.js`: the links between a footnote's number and its note.
  - `export.js`, `export.css`: exported HTML and rich text.
  - `word.js`: exported Word files, written from the document itself. Nothing but
    Word itself shows whether a change there is right, so open the file in Word.
  - `native.js`: the page's side of the bridge, and saved state.
  - `paths.js`: file paths for display, and the errno-style errors from file calls.
  - `dom.js`: small DOM helpers. `icons.js`: the toolbar's Lucide icons,
    redrawn a little so they look equally heavy. At 18px a line is three pixels wide
    on a Retina screen, and sharp only where its coordinate is an odd number of
    thirds (3.667, 12.333, 19). A new icon needs the same, and boxes 16.667 tall.
- `Resources/web/` is what ships: `index.html` (markup and styles), fonts, and
  `app.js`, `source-view.js`, `chunk.js` (what those two share), `word.js` and
  `parser.js`, which are built from `web/src/` and committed.
- `website/` is the home page, published to GitHub Pages by
  `.github/workflows/pages.yml` when a change to it is pushed. It is one paragraph
  and a download button, on purpose. `entrance.js` drops the toolbar's buttons in,
  cut from the screenshots by the positions in `KEYS`: retaking the screenshots
  (the README's are the same files) means checking those. Look at it over HTTP, as
  Safari doesn't load its font from a file.
- `Tests/main.swift` checks the Swift side; `web/test/` the page: the Markdown
  engine, cutting and pasting, the Markdown view's commands and more. CodeMirror looks at the page as it loads, so a
  test that imports `source-view.js` stubs `document` first (`source-enter.test.js`).

## Build and test

- `./build.sh` (zsh) builds `dist/Pilcrow.app`, signs it with the Developer ID in
  the keychain (ad hoc without one) and opens it. It closes a copy that is
  running from there. `PILCROW_BUILD_ONLY=1` skips the launch, `PILCROW_DEBUG=1`
  makes the page inspectable in Safari's Develop menu, and
  `PILCROW_APP=/path/Pilcrow.app` builds somewhere else.
- `./install.sh` builds and copies it to /Applications. That is the copy the owner
  uses, so only run it when they say to. Builds for them to try stay in `dist/`.
  Your own tests run in a separate copy: see Testing in the app.
- `./test.sh` runs the Swift checks, a full compile, and `npm test` in `web/`
  when its node_modules exist.
- After editing `web/src/`, run `web/build.sh` (Node 20 or later) and commit the
  rebuilt files in `Resources/web/` with the source change.
- Keep the project free of Xcode projects and Swift Package Manager. The Command
  Line Tools are the only build requirement.
- The oldest macOS is 14.5, because the page's colors use `light-dark()`
  (Safari 17.5). It is set in `Info.plist`, `build.sh` and `test.sh`.
- Apple silicon only: there is no Intel build.

## Release

`./release.sh` makes `release/Pilcrow-<version>.zip` from a clean commit: tests,
an Apple silicon build, a Developer ID signature with the hardened runtime,
notarization, stapling, and a Gatekeeper check of the unpacked zip.

A release, in order:

1. `./test.sh` passes, and `web/build.sh` leaves `Resources/web/` unchanged.
2. `./build.sh`, then the owner tries `dist/Pilcrow.app` and says OK.
3. Set the version in `Resources/Info.plist` and in the README's download line
   (`Pilcrow-<version>.zip`). Commit it alone as "Pilcrow <version>".
4. `./release.sh`, in the background: notarization takes minutes. Check that the
   log ends with the zip and its SHA-256, and says "source=Notarized Developer ID".
5. Write the notes in the last release's shape (`gh release view v<last>`): a
   one-line summary, What's New, Improvements, Fixes, Install. They are for people
   who use the app, drawn from `git log v<last>..`, so tooling changes stay out.
6. Show the owner the notes and ask before pushing. Then push `main` and run
   `gh release create v<version> release/Pilcrow-<version>.zip --draft
   --title "Pilcrow <version>" --notes-file <notes> --target <full SHA>`.
   GitHub refuses a short SHA. The tag is made when the owner publishes, and
   only the owner publishes: `UpdateChecker` tells every copy about it.
7. Once the owner has published it, change the download link in
   `website/index.html` to the new zip, and the size under it if that changed.
   Before then the link would lead nowhere.
8. Only when the owner asks, install the published build, not `./install.sh`,
   which builds a copy that isn't notarized. With Pilcrow quit, move
   `/Applications/Pilcrow.app` to the Trash, `ditto -x -k` the zip to a scratch
   folder, `ditto` the app into /Applications, and check it with `spctl`.

- The version is in `Resources/Info.plist`, twice: `CFBundleShortVersionString`
  and `CFBundleVersion` are always the same.
- It needs the Developer ID certificate and a notarytool login in the keychain.
  `PILCROW_SIGNING_IDENTITY` and `PILCROW_NOTARY_PROFILE` name others. Never
  create or type credentials; if one is missing, stop and say so.
- No entitlements are needed: WebKit runs the page in its own process.
- Pilcrow is not open source: `LICENSE.md` has the same terms as Quill's. After
  adding or updating a library that ends up in the page, or a font, update
  `NOTICES.md`. The build puts both in the app and shows them in About.

## Rules that matter

- Markdown round-tripping is the core promise: `serializeDoc` must return the
  input byte for byte for an unedited document, and rewrite only edited blocks,
  each in its own style (`ownStyle`). Add a case to `web/test/markdown.test.js`
  for any change there.
- Saving goes through `FileOps.write`, which swaps in a new file and keeps the
  old one's tags, dates and permissions. Don't write documents any other way.
- File work runs off the main thread with `FileOps.inBackground`. Writes are in
  one queue, and quitting waits for it.
- The page talks to Swift only through `web/src/native.js` and `Bridge.swift`.
  Errors from file calls start with an errno-style code (ENOENT, EACCES, EISDIR,
  EEXIST, EFBIG) because the page branches on them.
- The page has no localStorage: `StateStore` injects the saved state before the
  page loads and gets every change back through `storeSet`/`storeDrop`. State is
  one small file per key in `~/Library/Application Support/Pilcrow/State/`.
- Quitting never prompts, as every tab is backed up as you type, unless a backup
  can't be written, or the page doesn't answer within seconds: the app then asks,
  and keeps the backups it has. Command-Q goes to the menu bar before the page,
  which would hold it while stuck. `StateStore` then keeps trying, the page says so in
  `#problem`, and quitting asks if there are changes it would lose.
  `applicationShouldTerminate` asks the page to flush, and the page returns what
  the app hasn't confirmed, since messages on their way would be lost.
- A document is untrusted. Its HTML is shown as text, links are limited to web
  and mail addresses, the web view only ever navigates to `pilcrow://app`, and
  `index.html` has a Content Security Policy.
- Keyboard shortcuts belong to the menu bar. Don't also bind them in the page:
  the page sees the key first and the menu never would. `notInMenu` in `source-view.js`
  keeps CodeMirror's own bindings out of the way. Control-Tab is the exception,
  since WebKit doesn't pass it on.
- While there is a cursor anywhere on the page, WebKit spends time on every block
  it draws that grows with the document (its writing suggestions look for where
  they would go), so drawing a long one is quadratic. Wrap whatever redraws the
  whole canvas in `canvas.redrawing`, which takes the cursor away meanwhile.
- Parsing in the worker is only for opening a file and for pauses in typing.
  `flushEdits` parses on the spot, since saving and quitting can't wait.
- A cursor on the page has WebKit draw it about 60 times a second as it blinks, and
  each time go over every render layer in the document. So nothing that repeats in
  a document (cells, code, tasks) may have its own `position` or `overflow` without
  need. A `wheel` listener has WebKit go over all of it once more, so the page has
  none: `EditorWebView.onWheel` tells it when a scroll by hand begins.
- A font that arrives after a document is drawn lays all of it out again, so
  `app.js` loads the code font as it starts.
- The window is on screen, see-through, from the start, and shown once the page has
  drawn, as WebKit doesn't draw in a window that isn't. `startEditor` runs before
  the app does, so that WebKit's processes start up meanwhile.
- Parsing leaves garbage many times the size of the text, and WebKit is slow to
  collect it in the page. The worker stops after a few idle seconds, and takes
  its garbage along.
- CodeMirror takes about 15 MB, so only `source-view.js` imports it, and `source`
  in `app.js` is null until Split or Markdown view is first on show. Until then
  a tab keeps the text it was opened with (`opened`), which the view starts from
  so that canvas edits can be undone there.
- Every pause in typing in the Markdown view replaces the whole canvas document.
  The undo history keeps the text of each version (`SourceStep`) and parses it
  again when undone. Keeping the documents took a megabyte a pause for 50 KB.
- Smart quotes, dashes, text replacement and correction are WebKit's, for prose
  on the canvas only. `typing.js` refuses them in code, and everywhere in the
  Markdown view, where they broke tables and front matter. `spellcheck="false"`
  doesn't stop them. The Edit menu's items go straight to the web view, which
  keeps the choices in the app's preferences.
- Grammar checking starts off. For each word typed, WebKit marks what it finds in
  the paragraph again and animates a picture of it, which flickers, stays behind
  when the page scrolls, and took the page from 120 to 570 MB in a test.
- Hide Pilcrow takes the web view out of the window, which then gives back the
  30 to 50 MB that hold what the page last drew. WebKit only does that while the
  window is on screen, so the window turns see-through, and the app hides 0.1 s
  later. Minimizing and Hide Others keep it, as the Dock's animation needs it.
- AppKit calls a print operation's `didRun` off the main thread, so that callback
  must be `nonisolated` or the app crashes.
- The title bar is transparent; the page draws the bar. The traffic lights are
  moved into it by `EditorController.layoutTrafficLights`, and the page's `.mac`
  class leaves 86px for them.
- Red means unsaved or not found. Everything else that is colored uses the blue
  accent.

## Testing in the app

- Test in a separate copy, never in the one the owner has open: build with
  `PILCROW_APP` to another path, change its bundle identifier, and run its binary
  with `CFFIXED_USER_HOME` set to a scratch folder so it has its own saved state.
- The VMPal macOS VM that `./vm-test.sh` uses is a scratch machine. Do
  whatever testing needs in it, files and settings included, without asking,
  and don't take snapshots of it first.
- When using the VM's screen, always pass `mask` with a few words on what you're
  doing (`--mask` with `vmpal ui`). It shows VMPal's agent mascot, which the owner
  likes to watch.
- Keep screenshots and scratch files out of the repository, apart from the
  README's in `.github/images/`.

## Set aside for later

- Split view parses the whole document again for every key typed on the canvas, as
  scrolling both sides together needs where each block starts in the Markdown
  (`anchors` in `app.js`). Moving those places along with the typing instead took
  most of that work away: with it, CPU a key at 90 KB went from 57 to 28 ms, part of
  that from other changes. It was built in December 2026 and left out, since letters
  appeared no sooner to the eye. If it is tried again: it must fall back to parsing
  when the Markdown changes by more than what was typed (escapes, a list that is
  tidied) and when it has no places to move, or the sides scroll out of step.
