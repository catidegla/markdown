import { createElement as createReactElement } from 'react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderReact } from 'react-dom/server'
import { createElement as createOctaneElement } from 'octane'
import type { OctaneNode } from 'octane'
import { renderToStaticMarkup as renderOctane } from 'octane/server'
import { describe, expect, it, vi } from 'vitest'
import { renderHtml } from '../src/html.js'
import { parseMarkdown } from '../src/parser.js'
import { Markdown as ReactMarkdown } from '../src/react.js'
import { Markdown as OctaneMarkdown } from '../src/octane.js'
import type { CodeHighlighter, InlineComponentNode, InlineNode, MarkdownDocument, MarkdownExtension, RenderOptions } from '../src/types.js'
import { headingCollectionExtension } from '../src/extensions/headings.js'
import { normalizeStaticMarkup } from './helpers/normalize-html.js'

function renderAll(source: string | MarkdownDocument, options: RenderOptions = {}) {
  const html = renderHtml(source, options)
  expect(normalizeStaticMarkup(renderReact(createReactElement(ReactMarkdown, { children: source, ...options })))).toBe(normalizeStaticMarkup(html))
  expect(normalizeStaticMarkup(renderOctane(OctaneMarkdown, { children: source, ...options }).html)).toBe(normalizeStaticMarkup(html))
  return html
}

function expectMarked(source: string | MarkdownDocument, expected: string) {
  const reactMark = (tag: string) => ({ children }: { children?: ReactNode }) => createReactElement('mark', { 'data-custom': tag }, children)
  const octaneMark = (tag: string) => (props: { children?: OctaneNode }) => createOctaneElement('mark', { 'data-custom': tag }, props.children)
  const react = renderReact(createReactElement(ReactMarkdown, { children: source, allowHtml: true, components: { a: reactMark('a'), strong: reactMark('strong') } }))
  const octane = renderOctane(OctaneMarkdown, { children: source, allowHtml: true, components: { a: octaneMark('a'), strong: octaneMark('strong') } }).html
  expect(normalizeStaticMarkup(react)).toContain(normalizeStaticMarkup(expected))
  expect(normalizeStaticMarkup(octane)).toContain(normalizeStaticMarkup(expected))
}

describe('GitHub issue triage', () => {
  it.each([
    ['*a **b** c*', '<em>a <strong>b</strong> c</em>'],
    ['*see **the docs** here*', '<em>see <strong>the docs</strong> here</em>'],
    ['_italic __bold__ tail_', '<em>italic <strong>bold</strong> tail</em>'],
    ['*outer **inner***', '<em>outer <strong>inner</strong></em>'],
  ])('keeps the closed nested-emphasis report fixed: %s (#2)', (source, expected) => {
    expect(renderAll(source)).toBe(`<p>${expected}</p>`)
  })

  it.each(['\n', '\r\n', '\r'])('normalizes line endings without losing content: %j (#6)', newline => {
    expect(renderAll(`first${newline}second${newline}${newline}third`)).toBe('<p>first\nsecond</p>\n<p>third</p>')
  })

  it('preserves raw code metadata for applications rendering an AST (#7)', () => {
    const source = '```js renderer="demo" {1}\nconsole.log(1)\n```'
    const document = parseMarkdown(source)
    expect(document.children[0]).toEqual({
      type: 'code', value: 'console.log(1)', lang: 'js', meta: 'renderer="demo" {1}', highlightLines: [1],
    })
    expect(renderAll(JSON.parse(JSON.stringify(document)))).toBe(renderHtml(source))
  })

  it('forwards escaped fence metadata to pre elements and unescaped metadata to highlighters (#7)', () => {
    const meta = 'renderer="demo" {1} & <unsafe>'
    const highlighter = vi.fn<CodeHighlighter>(() => '<b>highlighted</b>')
    const html = renderAll(`\`\`\`js ${meta}\nconsole.log(1)\n\`\`\``, { highlighter, codeLineNumbers: false })
    expect(html).toContain('data-meta="renderer=&quot;demo&quot; {1} &amp; &lt;unsafe&gt;"')
    expect(html).toContain('<code class="language-js"><b>highlighted</b></code>')
    expect(highlighter).toHaveBeenCalledTimes(3)
    for (const call of highlighter.mock.calls) {
      expect(call).toEqual(['console.log(1)', 'js', { meta, highlightLines: [1], lineNumbers: false }])
    }
  })

  it('exposes fence metadata to framework pre replacements (#7)', () => {
    const source = '> ```js renderer="demo"\n> code\n> ```'
    const reactMeta: unknown[] = []
    const octaneMeta: unknown[] = []
    renderReact(createReactElement(ReactMarkdown, { children: source, components: {
      pre: (props: Record<string, unknown>) => {
        reactMeta.push(props['data-meta'])
        return createReactElement('pre', null, 'replacement')
      },
    } }))
    renderOctane(OctaneMarkdown, { children: source, components: {
      pre: (props: Record<string, unknown>) => {
        octaneMeta.push(props['data-meta'])
        return createOctaneElement('pre', null, 'replacement')
      },
    } })
    expect(reactMeta).toEqual(['renderer="demo"'])
    expect(octaneMeta).toEqual(reactMeta)
  })

  it('leaves metadata-free code output and highlighter options unchanged (#7)', () => {
    const highlighter = vi.fn(() => 'code')
    expect(renderAll('```js\ncode\n```', { highlighter })).toBe('<pre class="tm-code" data-lang="js"><code class="language-js">code</code></pre>')
    expect(highlighter).toHaveBeenCalledWith('code', 'js', {})
  })

  it('renders application-validated data images through the existing AST input (#11)', () => {
    const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
    const document: MarkdownDocument = { type: 'root', children: [{ type: 'paragraph', children: [{
      type: 'image', src, alt: 'Pixel',
    }] }] }
    expect(renderAll(document)).toBe(`<p><img src="${src}" alt="Pixel"></p>`)
    expect(renderHtml(`![Pixel](${src})`)).toBe('<p><img src="" alt="Pixel"></p>')
    expect(renderHtml('[unsafe](javascript:alert%281%29)')).toBe('<p>unsafe</p>')
  })

  it('supports semantic block components without enabling raw HTML (#13)', () => {
    const document: MarkdownDocument = { type: 'root', children: [{
      type: 'component', name: 'math', tagName: 'math-block', attributes: {},
      properties: { tex: 'E = mc^2 <script>' }, children: [],
    }] }
    expect(renderAll(document)).toBe('<math-block tex="E = mc^2 &lt;script&gt;"></math-block>')
    const react = renderReact(createReactElement(ReactMarkdown, { children: document, components: {
      'math-block': ({ tex }: { tex: string }) => createReactElement('span', null, tex),
    } }))
    const octane = renderOctane(OctaneMarkdown, { children: document, components: {
      'math-block': ({ tex }: { tex: string }) => createOctaneElement('span', null, tex),
    } }).html
    expect(react).toBe('<span>E = mc^2 &lt;script&gt;</span>')
    expect(octane).toBe(react)
  })

  it('renders nested inline components as escaped, serializable phrasing content (#9)', () => {
    const node: InlineComponentNode = {
      type: 'inlineComponent', name: 'badge', attributes: { label: '"<>&' },
      properties: { 'data-status': '"<>&' }, children: [
        { type: 'text', value: 'before ' },
        { type: 'inlineComponent', name: 'inner', tagName: 'mark', attributes: {}, children: [
          { type: 'strong', children: [{ type: 'text', value: '<ready>' }] },
        ] },
        { type: 'text', value: ' after' },
      ],
    }
    const document: MarkdownDocument = { type: 'root', children: [{ type: 'paragraph', children: [node] }] }
    const html = renderAll(JSON.parse(JSON.stringify(document)))
    expect(html).toBe('<p><span data-status="&quot;&lt;&gt;&amp;" data-component="badge" data-attributes="{&quot;label&quot;:&quot;\\&quot;&lt;&gt;&amp;&quot;}">before <mark><strong>&lt;ready&gt;</strong></mark> after</span></p>')
    expect(renderAll(document)).toBe(html)
  })

  it('uses inline transforms in headings, links, emphasis, lists, and table cells (#9)', () => {
    const badge: InlineComponentNode = {
      type: 'inlineComponent', name: 'badge', tagName: 'md-badge', attributes: {},
      properties: { 'data-status': 'ready' }, children: [{ type: 'text', value: 'Ready' }],
    }
    const replace = (nodes: InlineNode[]): InlineNode[] => nodes.map(node => {
      if (node.type === 'text' && node.value === ':ready:') return badge
      return 'children' in node ? { ...node, children: replace(node.children) } : node
    })
    const extension: MarkdownExtension = { name: 'badge', transformInline: replace }
    const source = '# :ready:\n\n[:ready:](/docs) and **:ready:**\n\n- :ready:\n\n| Status |\n| --- |\n| :ready: |'
    const document = parseMarkdown(source, { extensions: [extension, headingCollectionExtension()] })
    expect(document.headings).toEqual([{ id: 'ready', text: 'Ready', level: 1 }])
    const html = renderAll(document)
    const tag = '<md-badge data-status="ready">Ready</md-badge>'
    expect(html).toContain(`<h1 id="ready">${tag}</h1>`)
    expect(html).toContain(`<a href="/docs">${tag}</a> and <strong>${tag}</strong>`)
    expect(html).toContain(`<li>${tag}</li>`)
    expect(html).toContain(`<td>${tag}</td>`)
    expect(renderAll(source, { extensions: [extension] })).toBe(html)

    const react = renderReact(createReactElement(ReactMarkdown, { children: document, components: {
      'md-badge': ({ children, ...props }: { children: ReactNode; 'data-status': string }) => createReactElement('mark', props, children),
    } }))
    const octane = renderOctane(OctaneMarkdown, { children: document, components: {
      'md-badge': ({ children, ...props }: { children: OctaneNode; 'data-status': string }) => createOctaneElement('mark', props, children),
    } }).html
    const htmlOptions: RenderOptions = { extensions: [{ name: 'badge-html', renderHtml(node, context) {
      if (node.type === 'inlineComponent' && node.name === 'badge') {
        return `<mark data-status="ready">${node.children.map(context.renderInline).join('')}</mark>`
      }
    } }] }
    expect(normalizeStaticMarkup(react)).toBe(normalizeStaticMarkup(renderHtml(document, htmlOptions)))
    expect(normalizeStaticMarkup(octane)).toBe(normalizeStaticMarkup(react))
  })

  it.each([
    [
      '<b>Note</b> see [the docs](https://example.com) and **this**',
      '<p><b>Note</b> see <a href="https://example.com">the docs</a> and <strong>this</strong></p>',
    ],
    [
      '- <code>id</code> renamed ([PR](https://example.com))',
      '<ul>\n<li><code>id</code> renamed (<a href="https://example.com">PR</a>)</li>\n</ul>',
    ],
    [
      '> <b>q</b> see [link](https://example.com)',
      '<blockquote>\n<p><b>q</b> see <a href="https://example.com">link</a></p>\n</blockquote>',
    ],
    ['</b> closes *late*', '<p></b> closes <em>late</em></p>'],
    ['<img src="a.png" alt="A"> caption *x*', '<p><img src="a.png" alt="A"> caption <em>x</em></p>'],
    ['text\n<b>Note</b> [link](/docs)', '<p>text\n<b>Note</b> <a href="/docs">link</a></p>'],
  ])('parses Markdown after a leading inline tag: %j (#46)', (source, expected) => {
    expect(renderHtml(source, { allowHtml: true })).toBe(expected)
  })

  it.each([
    '<div data-x="1">\n*raw*\n</div>',
    '<details open><summary>More</summary> *raw*',
    '</div> *raw*',
    '<DIV>*raw*</DIV>',
    '<pre>*raw*',
    '<!-- note --> *raw*',
    '<img src="a.png" alt=\'A\'>\n*raw*',
    '<my-element data-a="1" />',
    '</span>',
  ])('keeps raw HTML blocks for block-level tags and tags alone on a line: %j (#46)', source => {
    expect(parseMarkdown(source, { allowHtml: true }).children).toEqual([{ type: 'html', value: source }])
  })

  it('still escapes a leading inline tag when raw HTML is disabled (#46)', () => {
    expect(renderAll('<b>Note</b> see [the docs](/docs)')).toBe('<p>&lt;b&gt;Note&lt;/b&gt; see <a href="/docs">the docs</a></p>')
  })

  it.each([
    ['<b>Note</b> keep **bold**', '<b>Note</b>', false],
    ['- <code>id</code> is *required*', '<code>id</code>', false],
    ['> <em>Quoted</em> with `code`', '<em>Quoted</em>', false],
    ['see <a href="/x?a=1&amp;b=2" class="ext">the *docs*</a>', '<a href="/x?a=1&amp;b=2" class="ext">the <em>docs</em></a>', true],
    ['<b>a <b>nested</b> b</b> after', '<b>a <b>nested</b> b</b>', false],
    ['<b title="&copy;">Note</b> keep **bold**', '<b title="&copy;">Note</b>', true],
    ['<b title="&#65;">Note</b> keep **bold**', '<b title="&#65;">Note</b>', true],
    ['<b title="&#x110000; &#0; &#xD800; &#x80; &#13; &#xZZ; &#65 &copy &notin; &AMP;">Note</b> x', '<b title="&#x110000; &#0; &#xD800; &#x80; &#13; &#xZZ; &#65 &copy &notin; &AMP;">Note</b>', true],
    [
      '<span style="font-family: &quot;A;B&quot;; color:red /* ; */; background: url(data:image/png;base64,AAAA)">*Note*</span> x',
      '<span style="font-family: &quot;A;B&quot;; color:red /* ; */; background: url(data:image/png;base64,AAAA)"><em>Note</em></span>',
      true,
    ],
    ['<B data-flag hidden="hidden" class=x onclick="go()">Mixed</b> *case*', '<B data-flag hidden="hidden" class=x onclick="go()">Mixed</b>', true],
    ['<kbd>[docs](/x "T") ![i](/i.png "I") `c` ~~s~~ a\\\nb</kbd> x', '<kbd><a href="/x" title="T">docs</a> <img src="/i.png" alt="i" title="I"> <code>c</code> <del>s</del> a<br>b</kbd>', false],
    ['<b>x[^1]</b> y\n\n[^1]: note', '<b>x<sup><a id="user-content-fnref-1" data-footnote-ref="" aria-describedby="footnote-label" href="#user-content-fn-1">1</a></sup></b>', false],
    ['x <textarea>*a*</textarea>', '<textarea><em>a</em></textarea>', true],
    ['<b><i>crossed</b></i> x', '<b><i>crossed</b>', true],
    [`${'a<br>'.repeat(40)}<b>x</b>`, '<b>x</b>', false],
  ])('renders a matched inline tag with its content as renderHtml writes it: %j (#46)', (source, chunk, raw) => {
    expect(renderHtml(source, { allowHtml: true })).toContain(chunk)
    // Tags React and Octane can set exactly become elements; the rest goes out
    // as one raw chunk in a span.
    const expected = normalizeStaticMarkup(raw ? `<span>${chunk}</span>` : chunk)
    expect(normalizeStaticMarkup(renderReact(createReactElement(ReactMarkdown, { children: source, allowHtml: true })))).toContain(expected)
    expect(normalizeStaticMarkup(renderOctane(OctaneMarkdown, { children: source, allowHtml: true }).html)).toContain(expected)
  })

  it('sets the attributes of a matched tag only when they come out exactly as the browser parses them (#46)', () => {
    const source = `<SPAN class="a b" id=x data-x="1&amp;2" title='&lt;&gt;&quot;&apos; & &=' Class=y lang=en dir=rtl role=note translate=no aria-label="A\nB">*t*</span> z`
    const expected = '<p><span class="a b" id="x" data-x="1&amp;2" title="&lt;&gt;&quot;&#x27; &amp; &amp;=" lang="en" dir="rtl" role="note" translate="no" aria-label="A\nB"><em>t</em></span> z</p>'
    expect(normalizeStaticMarkup(renderReact(createReactElement(ReactMarkdown, { children: source, allowHtml: true })))).toBe(normalizeStaticMarkup(expected))
    expect(normalizeStaticMarkup(renderOctane(OctaneMarkdown, { children: source, allowHtml: true }).html)).toBe(normalizeStaticMarkup(expected))
  })

  it('sets a style attribute when its declarations split the way the CSS parser splits them (#46)', () => {
    const source = `<span style="color:red; font-family: 'A;B'; --Accent: blue; background: url(data:image/png;base64,AAAA); -webkit-text-stroke: 1px blue; FONT-WEIGHT: bold">*t*</span> z`
    const expected = `<p><span style="color:red;font-family:'A;B';--Accent:blue;background:url(data:image/png;base64,AAAA);-webkit-text-stroke:1px blue;font-weight:bold"><em>t</em></span> z</p>`
    expect(normalizeStaticMarkup(renderReact(createReactElement(ReactMarkdown, { children: source, allowHtml: true })))).toBe(normalizeStaticMarkup(expected))
    expect(normalizeStaticMarkup(renderOctane(OctaneMarkdown, { children: source, allowHtml: true }).html)).toBe(normalizeStaticMarkup(expected))
  })

  it.each([
    'color:red !important',
    'color:red; COLOR:blue',
    'content:"a\\"b"',
    'background:url(a"b")',
    'font-family:"A',
    'font-family:"A\nB"; color:red',
    '(color:red',
    'color red',
    'ms-foo:1',
  ])('keeps a style without an exact object form on the raw path: %j (#46)', style => {
    const source = `<span style='${style}'>*a*</span> x`
    expect(renderReact(createReactElement(ReactMarkdown, { children: source, allowHtml: true }))).toMatch(/^<p><span><span style=/)
    expect(renderOctane(OctaneMarkdown, { children: source, allowHtml: true }).html).toMatch(/^<p><span><span style=/)
  })

  it.each([
    ['before <b>[docs](/x)</b>', '<p>before <b><mark data-custom="a">docs</mark></b></p>'],
    ['before <b>**bold**</b>', '<p>before <b><mark data-custom="strong">bold</mark></b></p>'],
    ['<b>Note</b> keep **bold**', '<p><b>Note</b> keep <mark data-custom="strong">bold</mark></p>'],
    ['<span class="x" data-k="1">*a* [docs](/x)</span> z', '<p><span class="x" data-k="1"><em>a</em> <mark data-custom="a">docs</mark></span> z</p>'],
    ['<span style="color:red">[docs](/x)</span> z', '<p><span style="color:red"><mark data-custom="a">docs</mark></span> z</p>'],
    [
      `<span class="x" style="color:red; font-family: 'A;B'; background: url(data:image/png;base64,AAAA)">**bold** [docs](/x)</span> z`,
      `<p><span class="x" style="color:red;font-family:'A;B';background:url(data:image/png;base64,AAAA)"><mark data-custom="strong">bold</mark> <mark data-custom="a">docs</mark></span> z</p>`,
    ],
    ['<b>open *x* [docs](/x)', '<p><b>open <em>x</em> <mark data-custom="a">docs</mark></b></p>'],
  ])('keeps components inside a matched inline tag: %j (#46)', (source, expected) => {
    expectMarked(source, expected)
  })

  // A paragraph that starts with a tag used to be one raw HTML block, where every
  // tag kept its content and no component ran. A tag the adapters can't build
  // exactly still goes out raw with its content there, written as renderHtml
  // writes it, so its formatting is kept as before.
  it.each([
    ['<span style="color:red /* c */">[docs](/x)</span> z', '<p><span><span style="color:red /* c */"><a href="/x">docs</a></span></span> z</p>'],
    ['<b title="&copy;">**bold**</b> z', '<p><span><b title="&copy;"><strong>bold</strong></b></span> z</p>'],
    ['<a href="/y">[docs](/x)</a>', '<p><span><a href="/y"><a href="/x">docs</a></a></span></p>'],
    ['<b>see <i title="&copy;">[docs](/x)</i></b> z', '<p><b>see <span><i title="&copy;"><a href="/x">docs</a></i></span></b> z</p>'],
    ['<b>x</b> and <i title="&copy;">[docs](/x)</i>', '<p><b>x</b> and <span><i title="&copy;"><a href="/x">docs</a></i></span></p>'],
    ['<b title="&copy;">open [docs](/x)', '<p><span><b title="&copy;">open <a href="/x">docs</a></span></p>'],
    ['- <b title="&copy;">[docs](/x)</b> z', '<li><span><b title="&copy;"><a href="/x">docs</a></b></span> z</li>'],
    ['> <b title="&copy;">[docs](/x)</b> z', '<blockquote><p><span><b title="&copy;"><a href="/x">docs</a></b></span> z</p></blockquote>'],
    [
      '<i>x[^1]</i> <i style="x">y[^1]</i>\n\n[^1]: n',
      '<p><i>x<sup><mark data-custom="a">1</mark></sup></i> <span><i style="x">y<sup><a id="user-content-fnref-1-2" data-footnote-ref="" aria-describedby="footnote-label" href="#user-content-fn-1">1</a></sup></i></span></p>',
    ],
    ['x[^1]\n\n[^1]: <b title="&copy;">[docs](/x)</b> n', '<li id="user-content-fn-1"><p><span><b title="&copy;"><a href="/x">docs</a></b></span> n'],
  ])('keeps the content of a tag it cannot build in a paragraph that starts with a tag: %j (#46)', (source, expected) => {
    expectMarked(source, expected)
  })

  // Anywhere else those tags keep their own spans, so components still run.
  it.each([
    ['x <b title="&copy;">**bold**</b> z', '<p>x <span><b title="&copy;"></span><mark data-custom="strong">bold</mark><span></b></span> z</p>'],
    ['x <b>open [docs](/x)', '<p>x <span><b></span>open <mark data-custom="a">docs</mark></p>'],
    ['# <b title="&copy;">[docs](/x)</b> z', '<h1 id="docs-z"><span><b title="&copy;"></span><mark data-custom="a">docs</mark><span></b></span> z</h1>'],
  ])('keeps components outside a paragraph that starts with a tag: %j (#46)', (source, expected) => {
    expectMarked(source, expected)
  })

  // The parser sets htmlStart from the source line, and only that keeps the tags of a
  // paragraph raw. A document built by hand or by an extension keeps the per-tag spans.
  it('marks a paragraph that starts with a tag when it is parsed, and keeps the mark through JSON (#46)', () => {
    const source = '<b title="&copy;">[docs](/x)</b> z'
    const document = parseMarkdown(source, { allowHtml: true })
    expect(document.children[0]).toMatchObject({ type: 'paragraph', htmlStart: true })
    expect(parseMarkdown(`x ${source}`, { allowHtml: true }).children[0]).not.toHaveProperty('htmlStart')
    expect(parseMarkdown(source).children[0]).not.toHaveProperty('htmlStart')
    expectMarked(JSON.parse(JSON.stringify(document)), '<p><span><b title="&copy;"><a href="/x">docs</a></b></span> z</p>')
  })

  it('keeps components in a document paragraph that starts with a tag without htmlStart (#46)', () => {
    const document: MarkdownDocument = { type: 'root', children: [{ type: 'paragraph', children: [
      { type: 'inlineHtml', value: '<b title="&copy;">' },
      { type: 'link', href: '/x', children: [{ type: 'text', value: 'docs' }] },
      { type: 'inlineHtml', value: '</b>' },
    ] }] }
    expectMarked(document, '<p><span><b title="&copy;"></span><mark data-custom="a">docs</mark><span></b></span></p>')
  })

  it('keeps components when an extension puts a tag at the start of a paragraph (#46)', () => {
    const extension: MarkdownExtension = {
      name: 'bold-links',
      transformInline: nodes => nodes.flatMap((node): InlineNode[] =>
        node.type === 'link' ? [{ type: 'inlineHtml', value: '<b title="&copy;">' }, node, { type: 'inlineHtml', value: '</b>' }] : [node]),
    }
    const document = parseMarkdown('[docs](/x) z', { allowHtml: true, extensions: [extension] })
    expect(document.children[0]).not.toHaveProperty('htmlStart')
    expectMarked(document, '<p><span><b title="&copy;"></span><mark data-custom="a">docs</mark><span></b></span> z</p>')
  })

  it.each([
    ['x <b>open only *x*', '<p>x <span><b></span>open only <em>x</em></p>'],
    ['<b><i>crossed</b></i>', '<p><span><b><i>crossed</b></span><span></i></span></p>'],
    ['<i><b>crossed</i></b>', '<p><span><i><b>crossed</i></span><span></b></span></p>'],
  ])('leaves tags outside a matched pair on the per-tag span: %j (#46)', (source, expected) => {
    expect(renderReact(createReactElement(ReactMarkdown, { children: source, allowHtml: true }))).toBe(expected)
    expect(renderOctane(OctaneMarkdown, { children: source, allowHtml: true }).html).toBe(expected)
  })

  it.each([
    ['', '<b>', '<p><b><mark>Ready</mark></b></p>'],
    ['', '<b title="&copy;">', '<p><span><b title="&copy;"><md-badge>Ready</md-badge></b></span></p>'],
    ['x ', '<b title="&copy;">', '<p>x <span><b title="&copy;"></span><mark>Ready</mark><span></b></span></p>'],
  ])('renders an inline component inside a matched pair: %j %j (#46)', (text, open, expected) => {
    const badge: InlineComponentNode = { type: 'inlineComponent', name: 'badge', tagName: 'md-badge', attributes: {}, children: [{ type: 'text', value: 'Ready' }] }
    // htmlStart as the parser sets it for a line that starts with the tag
    const document: MarkdownDocument = { type: 'root', children: [{ type: 'paragraph', htmlStart: !text, children: [
      ...(text ? [{ type: 'text' as const, value: text }] : []), { type: 'inlineHtml', value: open }, badge, { type: 'inlineHtml', value: '</b>' },
    ] }] }
    const mark = ({ children }: { children: ReactNode }) => createReactElement('mark', null, children)
    expect(renderReact(createReactElement(ReactMarkdown, { children: document, allowHtml: true, components: { 'md-badge': mark } }))).toBe(expected)
    expect(renderOctane(OctaneMarkdown, { children: document, allowHtml: true, components: {
      'md-badge': (props: { children: OctaneNode }) => createOctaneElement('mark', null, props.children),
    } }).html).toBe(expected)
  })

  it('writes an inline component in a raw chunk the way renderHtml does (#46)', () => {
    const badge: InlineComponentNode = {
      type: 'inlineComponent', name: 'badge', attributes: { tone: 'a"b' }, properties: { class: 'x' }, children: [{ type: 'text', value: '<Ready>' }],
    }
    const document: MarkdownDocument = { type: 'root', children: [{ type: 'paragraph', htmlStart: true, children: [
      { type: 'inlineHtml', value: '<b title="&copy;">' }, badge, { type: 'inlineHtml', value: '</b>' },
    ] }] }
    const chunk = '<b title="&copy;"><span class="x" data-component="badge" data-attributes="{&quot;tone&quot;:&quot;a\\&quot;b&quot;}">&lt;Ready&gt;</span></b>'
    expect(renderHtml(document, { allowHtml: true })).toBe(`<p>${chunk}</p>`)
    expect(renderReact(createReactElement(ReactMarkdown, { children: document, allowHtml: true }))).toBe(`<p><span>${chunk}</span></p>`)
    expect(renderOctane(OctaneMarkdown, { children: document, allowHtml: true }).html).toBe(`<p><span>${chunk}</span></p>`)
  })
})
