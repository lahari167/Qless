import { Check, Copy, Download, ExternalLink } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { Button } from './ui'

export function publicQueueUrl(slug: string) {
  return `${window.location.origin}/q/${slug}`
}

export function CopyButton({ text, label = 'Copy link', size = 'sm' as const }: { text: string; label?: string; size?: 'sm' | 'md' }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(t)
  }, [copied])
  return (
    <Button
      size={size}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
        } catch {
          window.prompt('Copy this link', text)
        }
      }}
      icon={copied ? <Check className="size-3.5 text-accent" /> : <Copy className="size-3.5" />}
    >
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </Button>
  )
}

function download(name: string, href: string) {
  const a = document.createElement('a')
  a.href = href
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function QrShare({ slug, queueName, orgName }: { slug: string; queueName: string; orgName?: string }) {
  const url = publicQueueUrl(slug)
  const [svg, setSvg] = useState<string>('')

  useEffect(() => {
    QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } }).then(setSvg)
  }, [url])

  const fileBase = `queueless-${queueName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

  async function downloadPng() {
    // Printable poster-size PNG: QR + queue name + instruction.
    const size = 1200
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size + 260
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const qr = document.createElement('canvas')
    await QRCode.toCanvas(qr, url, { width: size - 160, margin: 0, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } })
    ctx.drawImage(qr, 80, 80)
    ctx.fillStyle = '#111111'
    ctx.textAlign = 'center'
    ctx.font = '600 56px "Geist Variable", system-ui, sans-serif'
    ctx.fillText(queueName, size / 2, size + 60)
    ctx.fillStyle = '#52524e'
    ctx.font = '400 36px "Geist Variable", system-ui, sans-serif'
    ctx.fillText(orgName ? `${orgName} · Scan to join the queue` : 'Scan to join the queue', size / 2, size + 120)
    ctx.font = '400 30px "Geist Mono Variable", ui-monospace, monospace'
    ctx.fillText(url.replace(/^https?:\/\//, ''), size / 2, size + 180)
    download(`${fileBase}.png`, canvas.toDataURL('image/png'))
  }

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div
        className="size-36 shrink-0 rounded-control border border-line bg-white p-2 [&>svg]:size-full"
        role="img"
        aria-label={`QR code linking to ${url}`}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] text-ink-2">Customers scan this or open the link to take a token. No app or account needed.</p>
        <p className="mt-2 truncate rounded-control border border-line bg-subtle px-2.5 py-1.5 font-mono text-[12px] text-ink" title={url}>
          {url}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <CopyButton text={url} />
          <Button size="sm" icon={<Download className="size-3.5" />} onClick={downloadPng}>
            Poster PNG
          </Button>
          <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => download(`${fileBase}.svg`, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)} disabled={!svg}>
            SVG
          </Button>
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 px-2 text-[13px] text-ink-2 hover:text-ink">
            <ExternalLink className="size-3.5" aria-hidden />
            Open
          </a>
        </div>
      </div>
    </div>
  )
}
