import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MarkdownMessage } from '../src/MarkdownMessage'

describe('assistant Markdown', () => {
  it('renders emphasis, inline code, lists, fenced code, and tables', () => {
    const text = '**Question**\n\n*Answer with `import`.*\n\n- One\n- Two\n\n```js\nconst x = 1\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |'
    const html = renderToStaticMarkup(createElement(MarkdownMessage, { text }))
    expect(html).toContain('<strong>Question</strong>')
    expect(html).toContain('<em>Answer with <code>import</code>.</em>')
    expect(html).toContain('<li>One</li>')
    expect(html).toContain('<pre><code class="language-js">')
    expect(html).toContain('<table>')
    expect(html).toContain('<td>2</td>')
  })

  it('does not execute HTML, navigate links, or load remote images', () => {
    const text = '<script>alert(1)</script>\n\n[site](https://example.com)\n\n![picture](https://example.com/image.png)\n\n[bad](javascript:alert(1))'
    const html = renderToStaticMarkup(createElement(MarkdownMessage, { text }))
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<a ')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('site (https://example.com)')
    expect(html).toContain('[Image: picture]')
  })
})
