import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  QrCode,
  X,
} from 'lucide-react'
import QRCode from 'qrcode'
import { AppSelect } from '#/components/ui/AppSelect'
import { useBackLayer } from '#/lib/back-intercept'
import { copyToClipboard, showToast } from '#/lib/dootask'
import {
  type EmbedLang,
  type EmbedTheme,
  buildEmbedIframeCode,
  buildEmbedUrl,
  buildPublicCareersUrl,
  buildPublicJobUrl,
} from '#/lib/embed'
import { useLocale } from '#/lib/i18n'
import { useAnimatedPresence } from '#/lib/use-animated-presence'

export interface ShareEmbedTarget {
  title: string
  slug: string | null // null 表示公开职位汇总门户 /apps/recruiting/careers
}

interface ShareEmbedModalProps {
  target: ShareEmbedTarget | null
  onClose: () => void
}

export function ShareEmbedModal({ target, onClose }: ShareEmbedModalProps) {
  const { locale, t } = useLocale()
  const { rendered, state } = useAnimatedPresence(Boolean(target), 180)
  const [cachedTarget, setCachedTarget] = useState<ShareEmbedTarget | null>(
    target,
  )

  useEffect(() => {
    if (target) setCachedTarget(target)
  }, [target])

  useBackLayer(Boolean(target), onClose)

  const [tab, setTab] = useState<'link' | 'embed'>('link')
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [hideHeader, setHideHeader] = useState(false)
  const [embedTheme, setEmbedTheme] = useState<EmbedTheme>('auto')
  const [embedLang, setEmbedLang] = useState<EmbedLang>('')
  const [copiedLink, setCopiedLink] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const publicUrl = useMemo(() => {
    if (!cachedTarget || !origin) return ''
    return cachedTarget.slug
      ? buildPublicJobUrl(origin, cachedTarget.slug)
      : buildPublicCareersUrl(origin)
  }, [cachedTarget, origin])

  const embedUrl = useMemo(() => {
    if (!cachedTarget || !origin) return ''
    return buildEmbedUrl(origin, cachedTarget.slug, {
      hideHeader,
      theme: embedTheme,
      lang: embedLang,
    })
  }, [cachedTarget, origin, hideHeader, embedTheme, embedLang])

  const iframeCode = useMemo(() => {
    if (!cachedTarget || !origin) return ''
    return buildEmbedIframeCode(origin, cachedTarget.slug, {
      hideHeader,
      theme: embedTheme,
      lang: embedLang,
    })
  }, [cachedTarget, origin, hideHeader, embedTheme, embedLang])

  useEffect(() => {
    if (!publicUrl || !target) {
      setQrDataUrl('')
      return
    }
    let cancelled = false
    QRCode.toDataURL(publicUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#1f2329', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('')
      })
    return () => {
      cancelled = true
    }
  }, [publicUrl, target])

  if (!rendered || !cachedTarget) return null

  const handleCopyLink = async () => {
    const ok = await copyToClipboard(publicUrl)
    if (ok) {
      setCopiedLink(true)
      await showToast('success', t('copied'))
      setTimeout(() => setCopiedLink(false), 1800)
    }
  }

  const handleCopyCode = async () => {
    const ok = await copyToClipboard(iframeCode)
    if (ok) {
      setCopiedCode(true)
      await showToast('success', t('copied'))
      setTimeout(() => setCopiedCode(false), 1800)
    }
  }

  return (
    <div
      data-state={state}
      className="rc-backdrop fixed inset-0 z-50 flex items-center justify-center bg-[var(--mask)] p-4"
      style={{
        paddingTop: 'calc(16px + var(--overlay-top))',
        paddingBottom: 'calc(16px + var(--safe-area-bottom))',
      }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-state={state}
        className="rc-modal-panel flex w-full max-w-lg max-h-[calc(100dvh-2rem-var(--overlay-top)-var(--safe-area-bottom))] flex-col overflow-hidden rounded-2xl bg-[var(--overlay)]"
        style={{ boxShadow: 'var(--overlay-shadow)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--separator)] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <Globe className="h-4 w-4 shrink-0 text-[var(--primary-text)]" />
            <h2 className="truncate text-sm font-semibold text-[var(--text)]">
              {cachedTarget.slug
                ? `${cachedTarget.title} · ${t('shareAndEmbed')}`
                : locale === 'en'
                  ? 'Public Career Portal · Share & Embed'
                  : '公开招聘门户 · 分享与官网嵌入'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-2)] rc-hover-fill"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Segmented tabs */}
          <div className="flex items-center gap-0.5 rounded-xl bg-[var(--fill)] p-0.5">
            <button
              type="button"
              onClick={() => setTab('link')}
              className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] text-xs font-medium transition ${
                tab === 'link'
                  ? 'bg-[var(--segment)] text-[var(--text)] shadow-xs'
                  : 'text-[var(--text-2)]'
              }`}
            >
              <QrCode className="h-3.5 w-3.5" />
              <span>{locale === 'en' ? 'Link & QR Code' : '公开链接与二维码'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('embed')}
              className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[10px] text-xs font-medium transition ${
                tab === 'embed'
                  ? 'bg-[var(--segment)] text-[var(--text)] shadow-xs'
                  : 'text-[var(--text-2)]'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>{locale === 'en' ? 'Website Embed (iframe)' : '嵌入企业官网 (iframe)'}</span>
            </button>
          </div>

          {tab === 'link' ? (
            <div className="space-y-4">
              <p className="text-xs text-[var(--text-2)]">
                {locale === 'en'
                  ? 'No login required. Candidates can browse job descriptions and submit resumes directly.'
                  : '免登录访问。候选人可直接浏览职位描述、上传简历（.pdf/.doc/.docx）并获得投递编号，投递后自动推送机器人卡片给招聘负责人。'}
              </p>

              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={publicUrl}
                  className="rc-input flex-1 font-mono text-xs"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex h-10 md:h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--brand)] px-3 text-xs font-medium text-white transition rc-hover-primary"
                >
                  {copiedLink ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{t('copyLink')}</span>
                </button>
              </div>

              {qrDataUrl && (
                <div className="flex flex-col items-center gap-2 rounded-2xl bg-[var(--block-2)] p-4">
                  <img
                    src={qrDataUrl}
                    alt="QR Code"
                    className="h-44 w-44 rounded-xl bg-white p-2 shadow-xs"
                  />
                  <span className="text-[11px] text-[var(--text-3)]">
                    {locale === 'en'
                      ? 'Scan QR code to view and apply on mobile'
                      : '微信或手机扫码直接浏览职位并投递'}
                  </span>
                </div>
              )}

              <div className="flex justify-end">
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--fill-button)] px-3 text-xs font-medium text-[var(--text)] transition rc-hover-fill"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{locale === 'en' ? 'Open Preview' : '新标签页预览'}</span>
                </a>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-[var(--text-2)]">
                {locale === 'en'
                  ? 'Embed into your website "Join Us" page with transparent compact layout, ResizeObserver auto-height, and applied postMessage events.'
                  : '支持嵌入企业官网「加入我们」栏目：透明紧凑画布、子页跳转自动透传参数、自动发送高度同步（dootask:recruiting:resize）与投递成功事件（dootask:recruiting:applied）。'}
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[var(--text-2)]">
                    {locale === 'en' ? 'Theme' : '嵌入主题'}
                  </label>
                  <AppSelect
                    value={embedTheme}
                    onValueChange={(v) => setEmbedTheme(v as EmbedTheme)}
                    options={[
                      {
                        value: 'auto',
                        label: locale === 'en' ? 'Follow System' : '跟随访客系统',
                      },
                      {
                        value: 'light',
                        label: locale === 'en' ? 'Light' : '固定浅色 (light)',
                      },
                      {
                        value: 'dark',
                        label: locale === 'en' ? 'Dark' : '固定深色 (dark)',
                      },
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[var(--text-2)]">
                    {locale === 'en' ? 'Language' : '界面语言'}
                  </label>
                  <AppSelect
                    value={embedLang}
                    onValueChange={(v) => setEmbedLang(v as EmbedLang)}
                    options={[
                      {
                        value: '',
                        label: locale === 'en' ? 'Auto' : '自动识别',
                      },
                      { value: 'zh', label: '中文 (zh)' },
                      { value: 'en', label: 'English (en)' },
                    ]}
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl bg-[var(--block-2)] px-3.5 py-2.5 text-xs">
                <span className="font-medium text-[var(--text)]">
                  {locale === 'en'
                    ? 'Hide top page banner (hideHeader=1)'
                    : '隐藏顶部横幅标题栏（hideHeader=1）'}
                </span>
                <input
                  type="checkbox"
                  checked={hideHeader}
                  onChange={(e) => setHideHeader(e.target.checked)}
                  className="h-4 w-4 accent-[var(--brand)]"
                />
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--text-2)]">
                    HTML &lt;iframe&gt; 代码
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-[var(--primary-soft)] px-2.5 text-xs font-medium text-[var(--primary-text)] transition hover:bg-[var(--primary-soft-hover)]"
                  >
                    {copiedCode ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{locale === 'en' ? 'Copy Code' : '复制代码'}</span>
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={4}
                  value={iframeCode}
                  className="rc-textarea font-mono text-[12px] leading-relaxed"
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-3)]">
                <span className="truncate font-mono">{embedUrl}</span>
                <a
                  href={embedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-[var(--link)] hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{locale === 'en' ? 'Preview' : '预览嵌入态'}</span>
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
