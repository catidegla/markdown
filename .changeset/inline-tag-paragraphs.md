---
"@tanstack/markdown": patch
---

With `allowHtml: true`, a paragraph, list item, or block quote that starts with an inline tag such as `<b>` or `<code>` is now parsed as Markdown with inline HTML instead of becoming one raw HTML block. A line that starts with a block-level tag, or holds one complete tag on its own, still opens a raw HTML block, following the CommonMark start conditions.
