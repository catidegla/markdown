import { createStreamingHtmlRenderer } from '../../src/html/streaming.js'
import { renderHtml } from '../../src/html.js'
import { createElement, useEffect, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { Markdown } from '../../src/react.js'
import type { MarkdownExtension } from '../../src/types.js'
import type { MarkdownProps } from '../../src/react.js'
import { parseMarkdown } from '../../src/parser.js'
import { streamingMarkdownExtension } from '../../src/extensions/streaming.js'

const extensions = [streamingMarkdownExtension()]

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function HydrationReady({ children, onReady }: { children: ReactNode; onReady: () => void }) {
  useEffect(onReady, [onReady])
  return children
}

async function verifyStreamingReact() {
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  let checks = verifyStreamingHtml()
  const render = (source: string, options: Omit<MarkdownProps, 'children'> = {}) => {
    flushSync(() => root.render(<Markdown extensions={extensions} {...options}>{source}</Markdown>))
    const expected = parseMarkdown(source).children.find(node => node.type === 'code')
    assert(expected?.type === 'code', 'Test source must contain code')
    assert(container.querySelector('pre code')?.textContent === expected.value, 'Code changed during a client update')
    checks++
  }
  const code = Array.from({ length: 100 }, (_, index) => `${index}: <safe> & "quoted" 👩🏽‍💻 é\n`).join('')
  const source = '```ts\n' + code
  render(source)
  const first = container.querySelector('code')!.firstChild!
  const text = first.textContent
  for (const suffix of ['tail', 'tail\n', 'tail\nnext', 'tail\nnext\n```', 'tail\nnext\n```\n\nAfter']) {
    render(source + suffix)
    assert(container.querySelector('code')!.firstChild === first, 'Appending code replaced settled DOM text')
    assert(first.textContent === text, 'Appending code rewrote settled DOM text')
    checks++
  }
  for (const replacement of ['```\n', '```ts\nchanged\n', '```ts\n\n\n\n\n', source.replace('0:', 'edited:'), source.slice(0, 70), source]) render(replacement)

  let customChildren: unknown
  render(source, { components: { code: ({ children }: { children: string }) => {
    customChildren = children
    return <code>{children}</code>
  } } })
  assert(customChildren === code, 'Custom code components must still receive string children')
  render(source, { highlighter: value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;') })
  render(source)
  flushSync(() => root.unmount())

  const errors: unknown[] = []
  container.innerHTML = renderToString(createElement(Markdown, { children: source, extensions }))
  const serverText = container.querySelector('code')!.firstChild
  let hydratedReady!: () => void
  const hydratedCommitted = new Promise<void>(resolve => { hydratedReady = resolve })
  const hydrationView = (value: string) => <HydrationReady onReady={hydratedReady}><Markdown extensions={extensions}>{value}</Markdown></HydrationReady>
  const hydrated = hydrateRoot(container, hydrationView(source), { onRecoverableError: error => errors.push(error) })
  await hydratedCommitted
  assert(errors.length === 0, 'Code text segmentation caused a hydration mismatch')
  assert(container.querySelector('code')!.firstChild === serverText, 'Hydration replaced the server text')
  flushSync(() => hydrated.render(hydrationView(source + 'hydrated update')))
  assert(container.querySelector('code')!.textContent === code + 'hydrated update', 'Hydrated code did not update correctly')
  flushSync(() => hydrated.unmount())
  const inlineExtensions: MarkdownExtension[] = [{ name: 'mention', inlineParser: {
    markers: '@',
    parse({ source, index, inLink }) {
      if (inLink) return
      const match = /^@([a-z]+)/.exec(source.slice(index))
      if (!match) return
      return { length: match[0].length, node: { type: 'inlineCode', value: match[1]! } }
    },
  } }]
  const inlineSource = '# @hello **@world** [@label](/safe)'
  container.innerHTML = renderToString(<Markdown extensions={inlineExtensions}>{inlineSource}</Markdown>)
  const inlineServerNode = container.querySelector('code')
  let inlineReady!: () => void
  const inlineCommitted = new Promise<void>(resolve => { inlineReady = resolve })
  const inlineView = (value: string) => <HydrationReady onReady={inlineReady}><Markdown extensions={inlineExtensions}>{value}</Markdown></HydrationReady>
  const inlineRoot = hydrateRoot(container, inlineView(inlineSource), { onRecoverableError: error => errors.push(error) })
  await inlineCommitted
  assert(errors.length === 0, 'Source inline parser hydration errors: ' + errors.map(String).join('; '))
  assert(container.querySelector('code') === inlineServerNode, 'Source inline parser replaced server markup')
  assert(container.querySelector('strong code')?.textContent === 'world', 'Inline parser did not run inside emphasis')
  assert(container.querySelector('a')?.textContent === '@label', 'Inline parser lost link-label context')
  flushSync(() => inlineRoot.render(inlineView('@hel')))
  assert(container.querySelector('code')?.textContent === 'hel', 'Inline parser did not process a partial update')
  flushSync(() => inlineRoot.render(inlineView('@hello')))
  assert(container.querySelector('code')?.textContent === 'hello', 'Inline parser did not process the completed update')
  flushSync(() => inlineRoot.unmount())
  checks += 6
  // Paired inline tags must keep their content inside the element on the
  // client, after both hydration and a fresh client render, with the same
  // tag, attributes and text the browser gets from renderHtml (#46).
  // Style is compared as the declarations the browser parsed, since React and
  // Octane set it property by property.
  const describeElement = (element: Element | null) =>
    element && [
      element.localName,
      ...Array.from(element.attributes, attribute => `${attribute.name}=${attribute.name === 'style' ? (element as HTMLElement).style.cssText : attribute.value}`),
      element.textContent,
    ].join('\n')
  for (const [htmlSource, parent, markdown, raw] of [
    ['<b>Note</b> keep **bold**', 'p', 'p > strong', false],
    ['- <code>id</code> is *required*', 'li', 'li > em', false],
    ['> <em>Quoted</em> with `code`', 'blockquote p', 'blockquote p > code', false],
    [`<SPAN class="a b" id=x data-x="1&amp;2" title='&lt;&gt;&quot;&apos; & &=' Class=y lang=en dir=rtl role=note translate=no aria-label="A\nB">Note</span> keep **bold**`, 'p', 'p > strong', false],
    ['<b title="&copy;">Note</b> keep **bold**', 'p', 'p > strong', true],
    ['<b title="&#65;">Note</b> keep **bold**', 'p', 'p > strong', true],
    ['<b title="&#x110000; &#0; &#xD800; &#x80; &#13; &#xZZ; &#65 &copy &notin; &AMP;">Note</b> keep **bold**', 'p', 'p > strong', true],
    ['<span style="font-family: &quot;A;B&quot;; color:red /* ; */; background: url(data:image/png;base64,AAAA)">Note</span> keep **bold**', 'p', 'p > strong', true],
    [`<span style="color:red; font-family: 'A;B'; --Accent: blue; background: url(data:image/png;base64,AAAA); -webkit-text-stroke: 1px blue; FONT-WEIGHT: bold">Note</span> keep **bold**`, 'p', 'p > strong', false],
    ['<B data-flag hidden="hidden" class=x>Mixed</b> keep **bold**', 'p', 'p > strong', true],
  ] as const) {
    const reference = document.createElement('div')
    reference.innerHTML = renderHtml(htmlSource, { allowHtml: true })
    // Tags the adapters can't set exactly go out raw in a wrapping span.
    const expected = describeElement(reference.querySelector(`${parent} > *`))
    const tag = raw ? `${parent} > span > *` : `${parent} > *`
    container.innerHTML = renderToString(<Markdown allowHtml>{htmlSource}</Markdown>)
    let htmlReady!: () => void
    const htmlCommitted = new Promise<void>(resolve => { htmlReady = resolve })
    const htmlRoot = hydrateRoot(container, <HydrationReady onReady={htmlReady}><Markdown allowHtml>{htmlSource}</Markdown></HydrationReady>, {
      onRecoverableError: error => errors.push(error),
    })
    await htmlCommitted
    assert(errors.length === 0, 'Inline HTML hydration errors: ' + errors.map(String).join('; '))
    assert(describeElement(container.querySelector(tag)) === expected, 'Hydrated inline tag differs from renderHtml: ' + htmlSource)
    flushSync(() => htmlRoot.unmount())
    const clientRoot = createRoot(container)
    flushSync(() => clientRoot.render(<Markdown allowHtml>{htmlSource}</Markdown>))
    assert(describeElement(container.querySelector(tag)) === expected, 'Client inline tag differs from renderHtml: ' + htmlSource)
    assert(container.querySelector(markdown), 'Markdown after an inline tag was not rendered: ' + htmlSource)
    flushSync(() => clientRoot.unmount())
    checks += 2
  }
  // Components still render inside a matched tag, on the server and after
  // hydration (#46).
  const components = { a: ({ children }: { children?: ReactNode }) => <mark data-custom="a">{children}</mark> }
  const componentSource = 'before <b>[docs](/x)</b>'
  container.innerHTML = renderToString(<Markdown allowHtml components={components}>{componentSource}</Markdown>)
  let componentReady!: () => void
  const componentCommitted = new Promise<void>(resolve => { componentReady = resolve })
  const componentRoot = hydrateRoot(container, <HydrationReady onReady={componentReady}><Markdown allowHtml components={components}>{componentSource}</Markdown></HydrationReady>, {
    onRecoverableError: error => errors.push(error),
  })
  await componentCommitted
  assert(errors.length === 0, 'Component hydration errors: ' + errors.map(String).join('; '))
  assert(container.querySelector('p > b > mark[data-custom="a"]')?.textContent === 'docs', 'Component inside a matched inline tag was not rendered')
  flushSync(() => componentRoot.unmount())
  checks += 1
  // A styled leading tag keeps both its style and the component inside it,
  // after hydration and after a fresh client render.
  const styledSource = '<span style="color:red">[docs](/x)</span> z'
  container.innerHTML = renderToString(<Markdown allowHtml components={components}>{styledSource}</Markdown>)
  let styledReady!: () => void
  const styledCommitted = new Promise<void>(resolve => { styledReady = resolve })
  const styledRoot = hydrateRoot(container, <HydrationReady onReady={styledReady}><Markdown allowHtml components={components}>{styledSource}</Markdown></HydrationReady>, {
    onRecoverableError: error => errors.push(error),
  })
  await styledCommitted
  assert(errors.length === 0, 'Styled component hydration errors: ' + errors.map(String).join('; '))
  const styledMark = () => container.querySelector<HTMLElement>('p > span > mark[data-custom="a"]')
  assert(styledMark()?.textContent === 'docs' && styledMark()!.parentElement!.style.color === 'red', 'Hydrated styled tag lost its style or component')
  flushSync(() => styledRoot.unmount())
  const styledClient = createRoot(container)
  flushSync(() => styledClient.render(<Markdown allowHtml components={components}>{styledSource}</Markdown>))
  assert(styledMark()?.textContent === 'docs' && styledMark()!.parentElement!.style.color === 'red', 'Client styled tag lost its style or component')
  assert(container.querySelector('p')!.textContent === 'docs z', 'Styled tag content moved: ' + container.innerHTML)
  flushSync(() => styledClient.unmount())
  checks += 2
  // In a paragraph that starts with a tag, a tag the adapters can't build
  // exactly keeps its content inside it, as renderHtml writes it, and the
  // same tag elsewhere still runs the component.
  for (const rawSource of ['<span style="color:red /* c */">[docs](/x)</span> z', '<b title="&copy;">[docs](/x)</b> z', '<b title="&copy;">open [docs](/x)']) {
    const reference = document.createElement('div')
    reference.innerHTML = renderHtml(rawSource, { allowHtml: true })
    const expected = reference.querySelector('p > *')!.outerHTML
    const view = <Markdown allowHtml components={components}>{rawSource}</Markdown>
    container.innerHTML = renderToString(view)
    let rawReady!: () => void
    const rawCommitted = new Promise<void>(resolve => { rawReady = resolve })
    const rawRoot = hydrateRoot(container, <HydrationReady onReady={rawReady}>{view}</HydrationReady>, {
      onRecoverableError: error => errors.push(error),
    })
    await rawCommitted
    assert(errors.length === 0, 'Leading tag hydration errors: ' + errors.map(String).join('; '))
    assert(container.querySelector('p > span > *')?.outerHTML === expected, 'Hydrated leading tag lost its content: ' + container.innerHTML)
    flushSync(() => rawRoot.unmount())
    const rawClient = createRoot(container)
    flushSync(() => rawClient.render(view))
    assert(container.querySelector('p > span > *')?.outerHTML === expected, 'Client leading tag lost its content: ' + container.innerHTML)
    flushSync(() => rawClient.unmount())
    checks += 2
  }
  const midClient = createRoot(container)
  flushSync(() => midClient.render(<Markdown allowHtml components={components}>{'x <b title="&copy;">[docs](/x)</b>'}</Markdown>))
  assert(container.querySelector('p > mark[data-custom="a"]')?.textContent === 'docs', 'Component after the start of a paragraph was skipped: ' + container.innerHTML)
  flushSync(() => midClient.unmount())
  checks += 1
  container.remove()
  return { checks: checks + 4 }
}

function verifyStreamingHtml() {
  const actual = document.createElement('div'), expected = document.createElement('div')
  let checks = 0
  for (const source of ['```ts title="α<&"\nconst x = "<&"\n😀\n```\n\nAfter', '# Answer\n\n- Item\n\n[unsafe](javascript:alert(1))\n<script>bad</script>']) {
    const renderer = createStreamingHtmlRenderer()
    for (let end = 0; end <= source.length; end++) {
      const prefix = source.slice(0, end), html = renderer.render(prefix)
      const reference = renderHtml(prefix, { extensions })
      assert(html === reference, 'Streaming HTML changed a complete prefix')
      actual.innerHTML = html;expected.innerHTML = reference
      assert(actual.innerHTML === expected.innerHTML, 'Streaming HTML DOM differs')
      assert(!actual.querySelector('script'), 'Streaming HTML relaxed raw HTML safety')
      checks++
    }
    renderer.reset()
  }
  return checks
}

declare global {
  interface Window { verifyStreamingReact: typeof verifyStreamingReact }
}
window.verifyStreamingReact = verifyStreamingReact
