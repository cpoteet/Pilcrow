# A tour of Pilcrow

This page is a sample document. Everything on it is live, so click in and change something, or press **⌘N** for a blank page.

## Format from the toolbar

Select some words and make them **bold**, *italic*, ~~struck out~~ or `code`. Add a [link](https://commonmark.org/help/) or a footnote[^1]. Rest the pointer on any button to see the Markdown it writes and its keyboard shortcut. Or type **/** on an empty line and pick a block from the list. Press **⌘/** for all of them at once.

> The bar at the bottom names whatever your cursor is in, and the Markdown behind it.

### Lists

- [x] Tick a task by clicking its box
- [ ] Use the indent buttons, or Tab, to nest an item
- [ ] Press Return twice to leave the list

1. Numbered lists renumber themselves
2. Any list can turn into another kind from the toolbar

### Tables

| Put your cursor in a cell | Then        | Shortcut |
| ------------------------- | ----------- | :------: |
| Move to the next cell     | Keep typing |   Tab    |
| Move down a row           | Keep typing |  Return  |

### Code

```js
// Set the language in the corner of the block
const pages = words => Math.ceil(words / 300)
```

---

## See the Markdown

Switch to **Split** to watch the Markdown change as you write, or to **Markdown** to edit it directly. Opening a file never reformats it: only the blocks you edit are rewritten.

[^1]: The note itself sits at the end of the document.
