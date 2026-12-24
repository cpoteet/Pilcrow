# Pilcrow

A fast, native Markdown editor for the Mac. You write on a page that looks finished, and Pilcrow keeps your files exactly as you wrote them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/images/screenshot-dark.png">
  <img src=".github/images/screenshot-light.png" alt="Pilcrow with a folder of notes in the sidebar and a formatted document open on the page">
</picture>

## Install

1. Download **Pilcrow-1.4.0.zip** from the [Releases page](https://github.com/cpoteet/Pilcrow/releases).
2. Unzip it and drag **Pilcrow** into your Applications folder.
3. Open it. The first time, a short tour shows you around.

Pilcrow runs on Apple silicon Macs with macOS 14.5 (Sonoma) or later.

To open Markdown files in Pilcrow when you double-click them, choose **Pilcrow › Make Pilcrow the Default for Markdown**. Pilcrow also offers to do it, at the bottom of the window, the first time you open or save a file.

## A quick tour

### Three ways to see a document

- **Canvas** is the finished page. Type and format as you would in any word processor.
- **Markdown** is the text behind it.
- **Split** shows both side by side and scrolls them together.

### Formatting

The toolbar has headings, lists, links, tables, code and the rest. **Help › Quick Reference** (⌘/) shows the Markdown each button writes, and every keyboard shortcut.

You can also type `/` on an empty line, or after a space, and pick what you want from the menu. Keep typing to narrow it down, as in `/table` or `/todo`. If you already know Markdown, just type it: `## ` starts a heading, and `**bold**` turns bold.

Click a footnote's number to go to its note, and the arrow after the note to come back. Rest the pointer on the number to read the note where you are.

Markdown that probably doesn't say what you meant gets a notice at the bottom of the window: a code block or an HTML comment that is never closed, and so takes in the rest of the document, a table row with more cells than the header, whose extra cells don't show, and a footnote or a link whose note or address is missing. Click it to go there. Close it and it stays away until something new turns up.

### The page

Pinch on the trackpad to zoom in or out. **Aa** at the bottom of the window sets the typeface and how wide the lines are. Click the word count for characters, sentences, and reading and speaking time.

### Spelling

Pilcrow checks spelling as you type. The toolbar's **Spelling and grammar** button goes through a document's mistakes one at a time. Grammar checking starts off: **Edit › Spelling and Grammar** turns it on and has the rest, and **Edit › Substitutions** turns smart quotes and dashes on or off. They never change code or anything you type in the Markdown view.

### Files and outline

Choose **File › Open Folder…** to keep a folder of notes in the sidebar. It shows the folders and files that matter for writing and leaves out the rest. **File › Close Folder**, or a right-click on the folder at the top of the sidebar, takes it away again.

The **Outline** tab lists your headings and highlights where you are. Click one to go there.

To rename a file, click its name at the top of the window and type a new one.

Drag a tab sideways to put your open documents in another order.

### Find and replace

Press ⌘F. Matches light up as you type, and **Aa** makes capitals count.

### Links, images and tables

Select some text and press ⌘K to add a link. For pictures, use the **Image** button and choose a file or paste a web address. The **Table** button lets you pick a size, and the **⋯** button beside a table adds, aligns and removes rows and columns.

### Cut, copy and paste

Cut a whole list, quote, code block, table, or whole rows or columns of one, and it's gone, with nothing left behind. Paste it straight back and it returns exactly as it was. Paste it somewhere else and it fits in: list items join the list you paste into, and rows and columns go in beside the ones at the cursor.

Copying and pasting within Pilcrow keeps formatting, footnotes and front matter. **Edit › Paste as Plain Text** leaves the formatting out.

### Sharing

The **Export** button makes a PDF, a Word document, or a web page with your pictures built in. In Word, headings, lists, footnotes and links are Word's own, so the document is easy to keep working on. **Copy as Rich Text** is for pasting into an email or a word processor.

### Your files stay yours

- Opening a file never reformats it. When you save, only the parts you edited are rewritten, in the style the file already uses. Line endings stay as they were, and UTF-16 files stay UTF-16.
- You can quit at any time without being asked to save. Your tabs, including ones you never saved, are there when you come back. If they can't be backed up, for example because the disk is full, Pilcrow tells you and asks before it quits.
- If another app changes a file you have open, Pilcrow picks up the change. If you have edits of your own, it asks before saving over it.

### Updates

When there is a new version, a notice at the bottom of the window links to it. Close it and it stays away until the next one. To find out, Pilcrow asks GitHub for the latest release, and sends nothing about you or your documents.

## Keyboard shortcuts

Press ⌘/ in Pilcrow for all of them, next to the Markdown for each kind of formatting.

| To do this                         | Press               |
| ---------------------------------- | ------------------- |
| New, open, save                    | ⌘N, ⌘O, ⌘S          |
| Open a folder                      | ⌥⌘O                 |
| Canvas, Split, Markdown            | ⌘1, ⌘2, ⌘3          |
| Show or hide the sidebar           | ⌃⌘S                 |
| Show or hide the outline           | ⇧⌘O                 |
| Next or previous tab               | ⌃Tab, ⌃⇧Tab         |
| Headings 1 to 6, text              | ⌥⌘1 to ⌥⌘6, ⌥⌘0     |
| Bold, italic, code                 | ⌘B, ⌘I, ⌘E          |
| Link                               | ⌘K                  |
| Bulleted, numbered, task list      | ⇧⌘8, ⇧⌘7, ⇧⌘9       |
| Clear formatting                   | ⌘\                  |
| Find, next match, previous match   | ⌘F, ⌘G, ⇧⌘G         |
| Bigger or smaller text             | ⌘+, ⌘−              |

## Building from source

You need Apple's Command Line Tools (`xcode-select --install`), not Xcode. `./build.sh` builds Pilcrow and opens it. [CLAUDE.md](CLAUDE.md) explains how the project is put together.

## License

Pilcrow is free to use for anything, including paid work, but not to sell or redistribute. See the [license](LICENSE.md). The open-source libraries and fonts it includes are listed in [NOTICES.md](NOTICES.md).
