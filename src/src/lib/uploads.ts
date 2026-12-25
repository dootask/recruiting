import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '#/lib/db'

export const MAX_RESUME_BYTES = 10 * 1024 * 1024 // 10MB

export const ALLOWED_RESUME_EXTENSIONS = new Set(['pdf', 'doc', 'docx'])

export const DANGEROUS_EXTENSIONS = new Set([
  'html',
  'htm',
  'xhtml',
  'js',
  'mjs',
  'cjs',
  'svg',
  'php',
  'phtml',
  'exe',
  'sh',
  'bash',
  'zsh',
  'bat',
  'cmd',
  'com',
  'ps1',
  'jsp',
  'asp',
  'aspx',
  'jar',
  'dll',
  'so',
  'msi',
  'vbs',
  'scr',
  'reg',
])

const ALLOWED_RESUME_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream', // 部分浏览器上传 .doc/.docx 时不带具体 MIME，结合白名单后缀校验
  '',
])

export function resolveUploadsDir(): string {
  if (process.env.RECRUITING_UPLOADS_DIR) {
    return process.env.RECRUITING_UPLOADS_DIR
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'uploads')
  }
  return path.join(process.cwd(), 'data', 'uploads')
}

export function extractExt(filename: string): string {
  const base = path.basename(filename)
  const idx = base.lastIndexOf('.')
  if (idx <= 0 || idx === base.length - 1) return ''
  return base
    .slice(idx + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

export function resolveResumeMime(ext: string, rawMime: string): string {
  const lower = rawMime.trim().toLowerCase()
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'doc') return 'application/msword'
  if (ext === 'docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  }
  return lower || 'application/octet-stream'
}

/**
 * 校验简历文件：严格仅允许 .pdf / .doc / .docx，且单文件 ≤ 10MB，
 * 显式阻断 .html / .js / .svg / .php / .exe / .sh 等高危扩展与脚本 MIME。
 */
export function validateResumeFile(file: {
  name: string
  size: number
  type?: string
}): { ext: string; mimeType: string; originalName: string } {
  const originalName = path.basename(file.name || '').slice(0, 200)
  const ext = extractExt(originalName)
  const rawMime = (file.type || '').trim().toLowerCase()

  if (
    !ext ||
    DANGEROUS_EXTENSIONS.has(ext) ||
    rawMime.includes('html') ||
    rawMime.includes('javascript') ||
    rawMime.includes('svg') ||
    rawMime.includes('php') ||
    rawMime.includes('x-sh') ||
    rawMime.includes('x-msdownload')
  ) {
    throw new Error(
      `不支持的文件类型（.${ext || '未知'}），仅允许上传 .pdf、.doc、.docx 格式简历`,
    )
  }

  if (!ALLOWED_RESUME_EXTENSIONS.has(ext)) {
    throw new Error(
      `不支持的文件类型（.${ext}），仅允许上传 .pdf、.doc、.docx 格式简历`,
    )
  }

  if (rawMime && !ALLOWED_RESUME_MIMES.has(rawMime)) {
    throw new Error('简历文件 MIME 类型不合法，仅允许 PDF 或 Word 文档')
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new Error('简历文件内容为空')
  }

  if (file.size > MAX_RESUME_BYTES) {
    throw new Error('简历文件不能超过 10MB')
  }

  return {
    ext,
    mimeType: resolveResumeMime(ext, rawMime),
    originalName,
  }
}

export interface StoredFileRow {
  id: string
  candidate_id: string | null
  original_name: string
  stored_name: string
  mime_type: string
  size: number
  created_at: string
}

export interface SavedResumeInfo {
  fileId: string
  fileName: string
  fileSize: number
  mimeType: string
}

export async function saveResumeFile(params: {
  file: File
  candidateId?: string | null
}): Promise<SavedResumeInfo> {
  const { ext, mimeType, originalName } = validateResumeFile({
    name: params.file.name,
    size: params.file.size,
    type: params.file.type,
  })

  const buf = Buffer.from(await params.file.arrayBuffer())
  if (buf.length <= 0) {
    throw new Error('简历文件内容为空')
  }
  if (buf.length > MAX_RESUME_BYTES) {
    throw new Error('简历文件不能超过 10MB')
  }

  // 防 HTML/SVG 伪装为 PDF/DOC：检查头部是否以 <html / <script / <svg 开头
  const headText = buf.subarray(0, 256).toString('utf8').trimStart().toLowerCase()
  if (
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.startsWith('<svg') ||
    headText.startsWith('<script')
  ) {
    throw new Error('检测到非法脚本或网页内容，已拒绝上传')
  }

  const id = `upl_${crypto.randomBytes(10).toString('hex')}`
  const storedName = `${id}.${ext}`
  const dir = resolveUploadsDir()
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, storedName), buf)

  const db = getDb()
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO uploaded_files (
      id, candidate_id, original_name, stored_name, mime_type, size, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.candidateId ?? null,
    originalName,
    storedName,
    mimeType,
    buf.length,
    now,
  )

  return {
    fileId: id,
    fileName: originalName,
    fileSize: buf.length,
    mimeType,
  }
}

export function saveResumeBufferForSeed(params: {
  id: string
  candidateId: string
  originalName: string
  buffer: Buffer
}): void {
  const dir = resolveUploadsDir()
  fs.mkdirSync(dir, { recursive: true })
  const storedName = `${params.id}.pdf`
  const fullPath = path.join(dir, storedName)
  if (!fs.existsSync(fullPath)) {
    fs.writeFileSync(fullPath, params.buffer)
  }
}

export function getUploadedFileRecord(id: string): StoredFileRow | null {
  if (!/^upl_[a-zA-Z0-9_-]{6,40}$/.test(id)) return null
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM uploaded_files WHERE id = ?')
    .get(id) as StoredFileRow | undefined
  return row ?? null
}

export function readUploadedFileBuffer(record: StoredFileRow): Buffer | null {
  const dir = resolveUploadsDir()
  const safeName = path.basename(record.stored_name)
  const resolvedDir = path.resolve(dir)
  const fullPath = path.resolve(dir, safeName)
  if (!fullPath.startsWith(resolvedDir + path.sep)) return null
  if (!fs.existsSync(fullPath)) return null
  return fs.readFileSync(fullPath)
}

/** 构造最小合法 PDF 文件缓冲（用于演示候选人简历安全预览） */
export function buildSamplePdfBuffer(title: string, subtitle: string): Buffer {
  const safeTitle = title.replace(/[()\\]/g, '')
  const safeSub = subtitle.replace(/[()\\]/g, '')
  const contentStream = `BT\n/F1 18 Tf\n54 740 Td\n(${safeTitle}) Tj\n0 -28 Td\n/F1 12 Tf\n(${safeSub}) Tj\n0 -24 Td\n(Verified Resume PDF hosted securely via DooTask Recruiting 60s signed URL.) Tj\nET\n`
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'utf8')} >>\nstream\n${contentStream}endstream\nendobj\n`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: Array<number> = [0]
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'))
    pdf += o
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8')
  pdf += `xref\n0 ${objs.length + 1}\n`
  pdf += '0000000000 65535 f \n'
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  return Buffer.from(pdf, 'utf8')
}

export interface DownloadTokenEntry {
  kind: 'resume' | 'xlsx' | 'csv'
  fileId?: string
  inline?: boolean
  xlsxBuffer?: Buffer
  csvContent?: string
  filename?: string
  expiresAt: number
}

const DOWNLOAD_TOKENS_KEY = Symbol.for('recruiting.download-tokens')

function tokenStore(): Map<string, DownloadTokenEntry> {
  const g = globalThis as unknown as Record<
    symbol,
    Map<string, DownloadTokenEntry> | undefined
  >
  return (g[DOWNLOAD_TOKENS_KEY] ??= new Map())
}

function sweepExpired(store: Map<string, DownloadTokenEntry>): void {
  const now = Date.now()
  for (const [k, v] of store.entries()) {
    if (v.expiresAt <= now) store.delete(k)
  }
}

/** 签发 60 秒一次性简历预览/下载短链令牌 */
export function createShortResumeDownloadToken(
  fileId: string,
  options?: { inline?: boolean; ttlMs?: number },
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, {
    kind: 'resume',
    fileId,
    inline: Boolean(options?.inline),
    expiresAt: Date.now() + (options?.ttlMs ?? 60_000),
  })
  return token
}

/** 签发 60 秒一次性 Excel 报表下载短链令牌 */
export function createShortXlsxDownloadToken(
  xlsxBuffer: Buffer,
  filename: string,
  ttlMs = 60_000,
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, {
    kind: 'xlsx',
    xlsxBuffer,
    filename,
    expiresAt: Date.now() + ttlMs,
  })
  return token
}

/** 签发 60 秒一次性 CSV 下载短链令牌 */
export function createShortCsvDownloadToken(
  csvContent: string,
  filename: string,
  ttlMs = 60_000,
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, {
    kind: 'csv',
    csvContent,
    filename,
    expiresAt: Date.now() + ttlMs,
  })
  return token
}

/** 消费一次性短链令牌：校验过期后立即删除，确保不可重复使用 */
export function consumeShortDownloadToken(
  token: string,
): DownloadTokenEntry | null {
  const store = tokenStore()
  const entry = store.get(token)
  if (!entry) return null
  store.delete(token)
  if (entry.expiresAt <= Date.now()) {
    return null
  }
  return entry
}
