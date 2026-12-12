import { useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

interface MarkdownMessageProps {
  content: string
}

function CodeBlock({ children, language }: { children: string; language: string }) {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(children)
      setCopied(true)
      setCopyError('')
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopyError('Clipboard access was unavailable.')
    }
  }

  return (
    <div className="markdown-code-block">
      <div className="code-block-heading">
        <span>{language || 'code'}</span>
        <button aria-label="Copy code" onClick={() => void copyCode()} type="button">
          {copyError || (copied ? 'Copied' : 'Copy code')}
        </button>
      </div>
      <pre><code>{children}</code></pre>
    </div>
  )
}

const components: Components = {
  pre({ children }) {
    return <>{children}</>
  },
  code({ className, children }) {
    const text = String(children).replace(/\n$/, '')
    const language = className?.match(/language-([\w+#.-]+)/)?.[1] || ''
    if (className || text.includes('\n')) {
      return <CodeBlock language={language}>{text}</CodeBlock>
    }
    return <code className={className}>{children as ReactNode}</code>
  },
}

export default function MarkdownMessage({ content }: MarkdownMessageProps) {
  return (
    <div className="markdown-message">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
