---
"@tanstack/markdown": patch
---

With `allowHtml: true`, a paragraph, list item, or block quote that starts with an inline tag such as `<b>` or `<code>` is now parsed as Markdown with inline HTML instead of becoming one raw HTML block. A line that starts with a block-level tag, or holds one complete tag on its own, still opens a raw HTML block, following the CommonMark start conditions.

The React and Octane renderers now render an inline tag, its matching closing tag and everything between them as one raw HTML chunk, written the way `renderHtml` writes it, instead of giving each tag its own span. The browser parses the tag's attributes exactly as it does for raw HTML, and the text and Markdown inside stay inside the element on the client. Markdown inside the chunk is plain HTML, so `components` replacements don't apply there. Unmatched, crossed and void tags, and pairs holding an inline component, keep the per-tag span.
