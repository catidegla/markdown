---
"@tanstack/markdown": patch
---

With `allowHtml: true`, a paragraph, list item, or block quote that starts with an inline tag such as `<b>` or `<code>` is now parsed as Markdown with inline HTML instead of becoming one raw HTML block. A line that starts with a block-level tag, or holds one complete tag on its own, still opens a raw HTML block, following the CommonMark start conditions.

The React and Octane renderers now render an inline tag and its matching closing tag as one element, with the text and Markdown between them as its children, instead of giving each tag its own span. Content inside inline tags keeps its formatting on the client, and the element goes through `components` like any other tag. Unmatched, crossed and void tags keep the per-tag fallback.
