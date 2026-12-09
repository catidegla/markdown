import type { ComponentNode, InlineComponentNode, InlineNode, LinkReferenceDefinition } from './types.js'

const htmlEscapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
}

const escapeCharacter = (char: string) => htmlEscapes[char]!

export function normalizeInput(value: string): string {
  return value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, escapeCharacter)
}

export function escapeAttr(value: string): string {
  return value.replace(/[&<>"'`]/g, escapeCharacter)
}

export function isBlank(value: string): boolean {
  return /^\s*$/.test(value)
}

export function stripIndent(value: string, size: number): string {
  let index = 0
  while (index < value.length && index < size && value[index] === ' ') index++
  return value.slice(index)
}

export function plainText(nodes: InlineNode[]): string {
  let value = ''
  for (const node of nodes) {
    if (node.type === 'text' || node.type === 'inlineCode') value += node.value
    else if ('children' in node) value += plainText(node.children)
    else if (node.type === 'image') value += node.alt
  }
  return value
}

export function createSlugger(normalize = headingSlug) {
  const seen = new Map<string, number>()

  return (value: string) => {
    const base = normalize(value)
    let count = seen.get(base) ?? 1
    let id = base
    while (seen.has(id)) id = `${base}-${++count}`
    seen.set(base, count)
    seen.set(id, 1)
    return id
  }
}

function headingSlug(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&[a-z0-9#]+;/gi, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section'
}

export function sanitizeUrl(value: string): string {
  const trimmed = value.replace(/[\u0000-\u001F\u007F\s]+/g, '')
  return /^(?!https?:|mailto:|tel:)[a-z][a-z0-9+.-]*:/i.test(trimmed) ? '' : trimmed
}

export function parseDestination(value: string): LinkReferenceDefinition | undefined {
  const match = value.match(/^(?:<([^<>\n]*)>|([^<>\s]*?))(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?$/)
  if (!match) return undefined
  const href = match[1] ?? match[2]!
  const title = match[3] ?? match[4] ?? match[5]
  return { href: href.replace(/\\([!-/:-@\[-`{-~])/g, '$1'), ...(title ? { title } : {}) }
}

export function normalizeReferenceLabel(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function footnoteId(label: string): string {
  return normalizeReferenceLabel(label)
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'footnote'
}

export function footnoteReferenceId(id: string, index = 1): string {
  return index > 1 ? `${id}-${index}` : id
}

export function splitLines(value: string): string[] {
  const lines = value.split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

const htmlTag = /^<(\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?)>$/
// Void tags never close, so they can't start a pair.
const voidHtmlTag = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/

// Pairs each opening inline HTML tag with the closing tag that balances it and
// returns the closing index for each paired opening index, or -1 for an
// opening tag left unclosed. Like HTML, a closing tag also ends tags left open
// inside it, so unmatched and crossed tags stay on the per-node fallback.
export function pairInlineHtml(nodes: InlineNode[]): Map<number, number> {
  const pairs = new Map<number, number>()
  const open: [tag: string, start: number][] = []
  nodes.forEach((node, index) => {
    const match = node.type === 'inlineHtml' ? htmlTag.exec(node.value) : null
    if (!match || match[4]) return
    const tag = match[2]!.toLowerCase()
    if (!match[1]) {
      if (voidHtmlTag.test(tag)) return
      pairs.set(index, -1)
      if (open.length < 32) open.push([tag, index])
      return
    }
    let depth = open.length
    while (depth-- && open[depth]![0] !== tag);
    if (depth < 0) return
    pairs.set(open[depth]![1], index)
    open.length = depth
  })
  return pairs
}

// Phrasing tags and attributes that React and Octane set exactly as the
// browser parses them from renderHtml. Anything else (event handlers, boolean
// or camelCase attributes, links) keeps the raw HTML path.
const elementTag = /^(?:abbr|b|bdi|bdo|cite|code|del|dfn|em|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|u|var)$/
const elementAttribute = /^(?:class|id|title|lang|dir|role|translate|cite|style|(?:data|aria)-[\w-]+)$/

// React and Octane take style as an object, so a style attribute is only exact
// when its declarations split where the CSS parser splits them. Each value is
// still parsed by the browser when it's set. Comments, escapes, !important,
// unquoted url() with quotes, unclosed strings or blocks and repeated
// properties have no exact object form and return undefined.
function styleObject(css: string): Record<string, string> | undefined {
  if (/\/\*|\\|!|url\(\s*[^\s'")][^)]*['"(]/i.test(css)) return
  const style: Record<string, string> = {}
  let open = ''
  let quote = ''
  let start = 0
  let colon = -1
  for (let index = 0; index <= css.length; index++) {
    const char = css[index] ?? ';'
    if (quote) {
      if (char === quote) quote = ''
      else if (char === '\n' || char === '\f') return
    } else if (char === '"' || char === "'") quote = char
    else if ('([{'.includes(char)) open += ')]}'['([{'.indexOf(char)]
    else if (char === open.slice(-1)) open = open.slice(0, -1)
    else if (char === ':' && !open && colon < 0) colon = index
    else if (char === ';' && !open) {
      if (css.slice(start, index).trim()) {
        const name = css.slice(start, colon).trim()
        const value = css.slice(colon + 1, index).trim()
        if (colon < 0 || !value || !/^(?!ms-)(?:--|-?[a-z_])[\w-]*$/i.test(name)) return
        const key = name.startsWith('--') ? name : name.toLowerCase().replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
        if (key in style) return
        style[key] = value
      }
      start = index + 1
      colon = -1
    }
  }
  return quote || open ? undefined : style
}
const htmlAttribute = /\s([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
// Only the basic named references are decoded. Any other one needs the full
// entity table or the parser's numeric fixups to match, so it keeps the raw path.
const characterReference = /&(?:(amp|lt|gt|quot|apos);|[#\w])/g
const namedReferences: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

// Returns the tag and props for the tag at `start`, closed at `end`, when an
// adapter can render it as a real element with its children going through the
// normal path, so components still apply inside it.
export function inlineHtmlElement(
  nodes: InlineNode[],
  pairs: Map<number, number>,
  start: number,
  end: number,
): [tag: string, props: Record<string, unknown>] | undefined {
  // An unclosed tag inside would wrap the rest of the pair in the browser.
  for (let index = start + 1; index < end; index++) if (pairs.get(index) === -1) return
  const match = htmlTag.exec((nodes[start] as { value: string }).value)!
  const tag = match[2]!.toLowerCase()
  if (!elementTag.test(tag) || /[\0\r]/.test(match[3]!)) return
  const props: Record<string, unknown> = {}
  for (const [, name, ...values] of match[3]!.matchAll(htmlAttribute)) {
    const key = name!.toLowerCase()
    let exact = elementAttribute.test(key)
    const value = (values.find(value => value !== undefined) ?? '').replace(characterReference, (reference, named?: string) =>
      named ? namedReferences[named]! : ((exact = false), reference),
    )
    if (!exact) return
    // HTML keeps the first of repeated attributes.
    const prop = key === 'class' ? 'className' : key
    if (prop in props) continue
    const style = prop === 'style' && styleObject(value)
    if (style === undefined) return
    props[prop] = style || value
  }
  return [tag, props]
}

const inlineTags: Partial<Record<InlineNode['type'], string>> = {
  inlineCode: 'code',
  strong: 'strong',
  emphasis: 'em',
  strike: 'del',
  footnoteReference: 'sup',
  link: 'a',
  image: 'img',
  break: 'br',
}

const rawBlock = /* @__PURE__ */ Symbol()

// A paragraph whose first line starts with a tag used to be one raw HTML block,
// so every tag kept its content and no component ran inside it. Adapters mark
// its options so a tag they can't build exactly still keeps its content there.
export function paragraphOptions<T extends object>(nodes: InlineNode[], options: T): T {
  const first = nodes[0]
  return first?.type === 'inlineHtml' && htmlTag.test(first.value) ? { ...options, [rawBlock]: true } : options
}

export const inRawBlock = (options: object): boolean => rawBlock in options

// Renders a paired tag and the nodes up to its closing tag the way renderInline
// in html.ts does, so adapters can hand the whole element to the browser as
// one HTML chunk. A node an adapter would render through one of `components`
// must not be bypassed, and inline components may render through them too, so
// a run holding either returns undefined. In a paragraph that was raw HTML,
// where no component ran before, `components` is false and every node is
// written as renderHtml writes it.
export function renderInlineHtml(nodes: InlineNode[], components: Partial<Record<string, unknown>> | false = {}): string | undefined {
  let html = ''
  for (const node of nodes) {
    if (components && (node.type === 'inlineComponent' || components[inlineTags[node.type]!] || (node.type === 'footnoteReference' && components.a))) return
    const children = 'children' in node ? renderInlineHtml(node.children, components) : ''
    if (children === undefined) return
    html +=
      node.type === 'text' ? escapeHtml(node.value)
      : node.type === 'inlineCode' ? `<code>${escapeHtml(node.value)}</code>`
      : node.type === 'strong' ? `<strong>${children}</strong>`
      : node.type === 'emphasis' ? `<em>${children}</em>`
      : node.type === 'strike' ? `<del>${children}</del>`
      : node.type === 'footnoteReference'
        ? `<sup><a id="user-content-fnref-${escapeAttr(footnoteReferenceId(node.id, node.referenceIndex))}" data-footnote-ref="" aria-describedby="footnote-label" href="#user-content-fn-${escapeAttr(node.id)}">${node.number}</a></sup>`
      : node.type === 'link' ? `<a href="${escapeAttr(node.href)}"${node.title ? ` title="${escapeAttr(node.title)}"` : ''}>${children}</a>`
      : node.type === 'image' ? `<img src="${escapeAttr(node.src)}" alt="${escapeAttr(node.alt)}"${node.title ? ` title="${escapeAttr(node.title)}"` : ''}>`
      : node.type === 'break' ? '<br>'
      : node.type === 'inlineComponent' ? componentHtml(node, children)
      : node.value
  }
  return html
}

// The tag and attributes every renderer gives a component node. One without a
// tag name of its own carries its name and attributes as data attributes.
export function componentElement(node: ComponentNode | InlineComponentNode): [tag: string, props: Record<string, string>] {
  const props: Record<string, string> = { ...node.properties }
  if (!node.tagName) {
    props['data-component'] = node.name
    if (!props['data-attributes']) props['data-attributes'] = JSON.stringify(node.attributes)
  }
  return [node.tagName ?? (node.type === 'inlineComponent' ? 'span' : 'md-comment-component'), props]
}

export function componentHtml(node: ComponentNode | InlineComponentNode, children: string): string {
  const [tag, props] = componentElement(node)
  return `<${tag}${Object.entries(props).map(([key, value]) => ` ${key}="${escapeAttr(value)}"`).join('')}>${children}</${tag}>`
}
