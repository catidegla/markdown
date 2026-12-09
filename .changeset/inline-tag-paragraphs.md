---
"@tanstack/markdown": patch
---

With `allowHtml: true`, a paragraph, list item, or block quote that starts with an inline tag such as `<b>` or `<code>` is now parsed as Markdown with inline HTML instead of becoming one raw HTML block. A line that starts with a block-level tag, or holds one complete tag on its own, still opens a raw HTML block, following the CommonMark start conditions.

The React and Octane renderers now keep the text and Markdown between an inline tag and its matching closing tag inside the element on the client, instead of giving each tag its own span. A common phrasing tag such as `<b>`, `<kbd>` or `<span>` whose attributes they can set exactly (`class`, `id`, `title`, `lang`, `dir`, `role`, `translate`, `cite`, `data-*`, `aria-*`, and `style` when its declarations split cleanly into a style object, with only `&amp;`, `&lt;`, `&gt;`, `&quot;` and `&apos;` decoded) becomes a real element whose children render as usual, so `components` still apply inside it. Any other matched tag goes out with its content as one raw chunk, written the way `renderHtml` writes it, so the browser parses its attributes as it does for raw HTML, unless something inside would render through `components`; then each tag keeps its own span, as before. Unmatched, crossed and void tags keep the per-tag span.
