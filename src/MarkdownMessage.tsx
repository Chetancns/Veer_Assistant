import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

export function MarkdownMessage({ text }: { text: string }) {
  return <div className="markdown-body"><ReactMarkdown
    remarkPlugins={[remarkGfm]}
    skipHtml
    components={{
      a: ({ href, children }) => <span>{children}{href ? ` (${href})` : ''}</span>,
      img: ({ alt }) => <span>{alt ? `[Image: ${alt}]` : '[Image]'}</span>,
      table: ({ children }) => <div className="markdown-table"><table>{children}</table></div>,
    }}
  >{text}</ReactMarkdown></div>
}
