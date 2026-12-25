import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { resetDbForTesting } from '#/lib/db'
import {
  setBadgeSetterForTesting,
  setDepartmentsFetcherForTesting,
  setNotifySenderForTesting,
  setTokenVerifierForTesting,
} from '#/lib/dootask-server'
import {
  buildEmbedIframeCode,
  buildEmbedUrl,
  buildForwardedEmbedQuery,
  parseEmbedSearchParams,
} from '#/lib/embed'
import {
  handleCreateJob,
  handleDeleteJob,
  handleDownloadByToken,
  handleExportAnalytics,
  handleGetAnalytics,
  handleGetCandidate,
  handleListCandidates,
  handleListDepartments,
  handleListJobs,
  handleMe,
  handlePublicApplyJob,
  handlePublicGetJob,
  handlePublicListJobs,
  handleScheduleInterview,
  handleSignDownload,
  handleSubmitEvaluation,
  handleUpdateCandidate,
} from '#/lib/handlers/recruiting'
import { renderMarkdownToSafeHtml } from '#/lib/markdown'
import { listJobs } from '#/lib/repo/recruiting'
import {
  MAX_RESUME_BYTES,
  buildSamplePdfBuffer,
  validateResumeFile,
} from '#/lib/uploads'

const tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recruiting-test-'))
process.env.RECRUITING_UPLOADS_DIR = tempUploadDir

const TOKENS = {
  admin: 'dta_admin_token',
  owner: 'dta_owner_token',
  interviewer: 'dta_interviewer_token',
  stranger: 'dta_stranger_token',
}

function setupMockTokens() {
  setTokenVerifierForTesting(async (tok) => {
    if (tok === TOKENS.admin) {
      return { userid: 1, nickname: 'HR管理员', identity: ['admin'] }
    }
    if (tok === TOKENS.owner) {
      return { userid: 10, nickname: '技术负责人', identity: [] }
    }
    if (tok === TOKENS.interviewer) {
      return { userid: 20, nickname: '一线面试官', identity: [] }
    }
    if (tok === TOKENS.stranger) {
      return { userid: 99, nickname: '无关成员', identity: [] }
    }
    return null
  })
}

function authedHeaders(token: string, json = true): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  }
}

describe('recruiting plugin end-to-end logic, security, embed & xlsx export', () => {
  beforeEach(() => {
    resetDbForTesting({ seed: false })
    setTokenVerifierForTesting(null)
    setNotifySenderForTesting(null)
    setBadgeSetterForTesting(null)
    setDepartmentsFetcherForTesting(null)
  })

  afterAll(() => {
    try {
      fs.rmSync(tempUploadDir, { recursive: true, force: true })
    } catch {
      // ignore cleanup failures
    }
  })

  it('seeds 3 realistic open jobs and 6 cross-stage candidates idempotently', async () => {
    resetDbForTesting({ seed: true })
    setupMockTokens()

    const jobs = listJobs()
    expect(jobs.length).toBe(3)
    expect(jobs.every((j) => j.status === 'open')).toBe(true)

    const res = await handleListCandidates(
      new Request('http://localhost/apps/recruiting/api/candidates', {
        headers: authedHeaders(TOKENS.admin, false),
      }),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      total: number
      stageCounts: Record<string, number>
    }
    expect(body.total).toBe(6)
    expect(body.stageCounts.new).toBe(1)
    expect(body.stageCounts.screening).toBe(1)
    expect(body.stageCounts.interview_1).toBe(1)
    expect(body.stageCounts.interview_2).toBe(1)
    expect(body.stageCounts.offer).toBe(1)
    expect(body.stageCounts.hired).toBe(1)
  })

  it('strictly enforces HTTP 401 on all internal /api/* endpoints without valid Bearer token', async () => {
    setupMockTokens()

    const unauthedChecks = await Promise.all([
      handleMe(new Request('http://localhost/apps/recruiting/api/me')),
      handleListJobs(new Request('http://localhost/apps/recruiting/api/jobs')),
      handleListCandidates(
        new Request('http://localhost/apps/recruiting/api/candidates'),
      ),
      handleGetAnalytics(
        new Request('http://localhost/apps/recruiting/api/analytics'),
      ),
      handleListDepartments(
        new Request('http://localhost/apps/recruiting/api/dootask/departments'),
      ),
      handleSignDownload(
        new Request('http://localhost/apps/recruiting/api/downloads/sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileId: 'upl_test' }),
        }),
      ),
      handleExportAnalytics(
        new Request('http://localhost/apps/recruiting/api/analytics/export', {
          method: 'POST',
        }),
      ),
    ])

    for (const r of unauthedChecks) {
      expect(r.status).toBe(401)
    }

    const invalidTokenRes = await handleMe(
      new Request('http://localhost/apps/recruiting/api/me', {
        headers: { Authorization: 'Bearer invalid_garbage_token' },
      }),
    )
    expect(invalidTokenRes.status).toBe(401)
  })

  it('validates resume file extensions and blocks dangerous XSS/executable uploads', () => {
    expect(
      validateResumeFile({
        name: 'resume.pdf',
        size: 1024,
        type: 'application/pdf',
      }).ext,
    ).toBe('pdf')
    expect(
      validateResumeFile({
        name: 'cv.docx',
        size: 2048,
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }).ext,
    ).toBe('docx')
    expect(
      validateResumeFile({
        name: 'legacy.doc',
        size: 2048,
        type: 'application/msword',
      }).ext,
    ).toBe('doc')

    const forbiddenFiles = [
      'xss.html',
      'evil.js',
      'vector.svg',
      'shell.php',
      'malware.exe',
      'run.sh',
      'image.png',
      'archive.zip',
    ]
    for (const filename of forbiddenFiles) {
      expect(() =>
        validateResumeFile({ name: filename, size: 512, type: '' }),
      ).toThrow()
    }

    expect(() =>
      validateResumeFile({
        name: 'too-big.pdf',
        size: MAX_RESUME_BYTES + 1,
        type: 'application/pdf',
      }),
    ).toThrow(/10MB/)

    expect(() =>
      validateResumeFile({
        name: 'empty.pdf',
        size: 0,
        type: 'application/pdf',
      }),
    ).toThrow()
  })

  it('renders Markdown safely while escaping raw HTML and javascript: links', () => {
    const html = renderMarkdownToSafeHtml(
      '### 岗位职责\n- **React 19**\n<script>alert(1)</script>\n[bad](javascript:alert(1))\n[good](https://dootask.com)',
    )
    expect(html).toContain('<h3 class="rc-md-h3">岗位职责</h3>')
    expect(html).toContain('<strong>React 19</strong>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('href="https://dootask.com"')
  })

  it('builds and parses ?embed=1 iframe URLs, code snippets, and forwarded queries', () => {
    const portalEmbed = buildEmbedUrl('https://work.example.com/', null, {
      hideHeader: true,
      theme: 'dark',
      lang: 'en',
    })
    expect(portalEmbed).toBe(
      'https://work.example.com/apps/recruiting/careers?embed=1&hideHeader=1&theme=dark&lang=en',
    )

    const jobCode = buildEmbedIframeCode(
      'https://work.example.com',
      'senior-fullstack-engineer',
      { hideHeader: false, theme: 'light', lang: 'zh' },
    )
    expect(jobCode).toContain(
      'src="https://work.example.com/apps/recruiting/j/senior-fullstack-engineer?embed=1&theme=light&lang=zh"',
    )
    expect(jobCode).toContain('color-scheme:light;')

    const parsed = parseEmbedSearchParams(
      '?embed=1&hideHeader=1&theme=dark&lang=en-US',
    )
    expect(parsed).toEqual({
      embed: true,
      hideHeader: true,
      theme: 'dark',
      lang: 'en',
    })
    expect(buildForwardedEmbedQuery(parsed)).toBe(
      '?embed=1&hideHeader=1&theme=dark&lang=en',
    )
  })

  it('handles public careers portal, external application, bot card notification, 60s one-time resume download, interviews, scorecards, and permissions', async () => {
    setupMockTokens()
    const sentNotices: Array<{ userid: number; text: string }> = []
    const badgeUpdates: Array<{ userid: number; count: number }> = []
    setNotifySenderForTesting(async (userid, text) => {
      sentNotices.push({ userid, text })
      return true
    })
    setBadgeSetterForTesting(async (userid, count) => {
      badgeUpdates.push({ userid, count })
    })

    // 1. 技术负责人创建一个公开在招职位
    const createJobRes = await handleCreateJob(
      new Request('http://localhost/apps/recruiting/api/jobs', {
        method: 'POST',
        headers: authedHeaders(TOKENS.owner),
        body: JSON.stringify({
          title: '后端架构师',
          slug: 'backend-architect',
          departmentName: '研发中心',
          location: '上海',
          salaryRange: '35K-55K',
          employmentType: 'full_time',
          headcount: 2,
          descriptionMd: '### 职位说明\n负责高并发架构',
          interviewers: [{ userid: 20, nickname: '一线面试官' }],
          status: 'open',
          publicEnabled: true,
        }),
      }),
    )
    expect(createJobRes.status).toBe(201)
    const { job } = (await createJobRes.json()) as { job: { id: string; slug: string } }

    // 2. 免登录公开列表仅返回脱敏最小字段
    const pubListRes = await handlePublicListJobs(
      new Request('http://localhost/apps/recruiting/api/public/jobs'),
    )
    expect(pubListRes.status).toBe(200)
    const pubList = (await pubListRes.json()) as {
      items: Array<Record<string, unknown>>
    }
    expect(pubList.items.length).toBe(1)
    expect(pubList.items[0].slug).toBe('backend-architect')
    expect(pubList.items[0].ownerId).toBeUndefined()
    expect(pubList.items[0].interviewers).toBeUndefined()

    const pubDetailRes = await handlePublicGetJob('backend-architect')
    expect(pubDetailRes.status).toBe(200)

    // 3. 外部候选人投递高危 .html 附件应被 400 拒绝
    const badForm = new FormData()
    badForm.append('name', '攻击者')
    badForm.append('email', 'evil@example.com')
    badForm.append(
      'resume',
      new File(['<script>alert(1)</script>'], 'payload.html', {
        type: 'text/html',
      }),
    )
    const badApplyRes = await handlePublicApplyJob(
      new Request(
        'http://localhost/apps/recruiting/api/public/jobs/backend-architect/apply',
        { method: 'POST', body: badForm },
      ),
      'backend-architect',
    )
    expect(badApplyRes.status).toBe(400)

    // 4. 外部候选人上传合法 PDF 简历并成功投递
    const goodForm = new FormData()
    goodForm.append('name', '张伟')
    goodForm.append('phone', '13800138000')
    goodForm.append('email', 'zhangwei@example.com')
    goodForm.append('expectedSalary', '42K')
    goodForm.append('intro', '8年分布式后端开发经验')
    const pdfBuf = buildSamplePdfBuffer('Zhang Wei Resume', 'Backend Architect')
    goodForm.append(
      'resume',
      new File([new Uint8Array(pdfBuf)], '张伟简历.pdf', {
        type: 'application/pdf',
      }),
    )

    const applyRes = await handlePublicApplyJob(
      new Request(
        'http://localhost/apps/recruiting/api/public/jobs/backend-architect/apply',
        { method: 'POST', body: goodForm },
      ),
      'backend-architect',
    )
    expect(applyRes.status).toBe(201)
    const receipt = (await applyRes.json()) as {
      applicationCode: string
      jobSlug: string
      candidate?: unknown
    }
    expect(receipt.applicationCode).toMatch(/^RC-\d{4}0001$/)
    expect(receipt.jobSlug).toBe('backend-architect')
    expect(receipt.candidate).toBeUndefined() // 不向外部泄露内部对象

    // 验证机器人通知了职位负责人（userid=10）且包含 .open-micro-app 深链
    expect(sentNotices.length).toBe(1)
    expect(sentNotices[0].userid).toBe(10)
    expect(sentNotices[0].text).toContain('class="open-micro-app"')
    expect(sentNotices[0].text).toContain('candidateId')
    expect(badgeUpdates.some((b) => b.userid === 10 && b.count === 1)).toBe(
      true,
    )

    // 5. 内部列表权限校验：技术负责人 & 面试官可见，无关成员不可见
    const listOwnerRes = await handleListCandidates(
      new Request('http://localhost/apps/recruiting/api/candidates', {
        headers: authedHeaders(TOKENS.owner, false),
      }),
    )
    const ownerCandidates = (await listOwnerRes.json()) as {
      items: Array<{ id: string; resumeFileId: string }>
    }
    expect(ownerCandidates.items.length).toBe(1)
    const candId = ownerCandidates.items[0].id
    const resumeFileId = ownerCandidates.items[0].resumeFileId
    expect(resumeFileId).toBeTruthy()

    const strangerGetRes = await handleGetCandidate(
      new Request(`http://localhost/apps/recruiting/api/candidates/${candId}`, {
        headers: authedHeaders(TOKENS.stranger, false),
      }),
      candId,
    )
    expect(strangerGetRes.status).toBe(403)

    const strangerDeleteJob = await handleDeleteJob(
      new Request(`http://localhost/apps/recruiting/api/jobs/${job.id}`, {
        method: 'DELETE',
        headers: authedHeaders(TOKENS.stranger, false),
      }),
      job.id,
    )
    expect(strangerDeleteJob.status).toBe(403)

    // 6. 简历 60 秒一次性加密短链签发、鉴权拦截与一次消费后失效验证
    const strangerSign = await handleSignDownload(
      new Request('http://localhost/apps/recruiting/api/downloads/sign', {
        method: 'POST',
        headers: authedHeaders(TOKENS.stranger),
        body: JSON.stringify({ fileId: resumeFileId, inline: true }),
      }),
    )
    expect(strangerSign.status).toBe(403)

    const ivSignRes = await handleSignDownload(
      new Request('http://localhost/apps/recruiting/api/downloads/sign', {
        method: 'POST',
        headers: authedHeaders(TOKENS.interviewer),
        body: JSON.stringify({ fileId: resumeFileId, inline: true }),
      }),
    )
    expect(ivSignRes.status).toBe(200)
    const signed = (await ivSignRes.json()) as { url: string }
    const dlToken = signed.url.split('/').pop()!

    const firstFetch = await handleDownloadByToken(dlToken)
    expect(firstFetch.status).toBe(200)
    expect(firstFetch.headers.get('content-type')).toBe('application/pdf')
    expect(firstFetch.headers.get('content-disposition')).toContain('inline')
    expect(firstFetch.headers.get('x-content-type-options')).toBe('nosniff')

    // 一次性短链二次复用必须失效（404）
    const secondFetch = await handleDownloadByToken(dlToken)
    expect(secondFetch.status).toBe(404)

    // 7. 安排面试 → 自动通知面试官 & 候选人自动进入一面
    const ivRes = await handleScheduleInterview(
      new Request(
        `http://localhost/apps/recruiting/api/candidates/${candId}/interviews`,
        {
          method: 'POST',
          headers: authedHeaders(TOKENS.owner),
          body: JSON.stringify({
            roundName: '技术一面',
            scheduledAt: '2026-12-26 15:00',
            locationOrLink: 'https://meet.dootask.com/room-1',
            interviewers: [{ userid: 20, nickname: '一线面试官' }],
          }),
        },
      ),
      candId,
    )
    expect(ivRes.status).toBe(201)
    const ivBody = (await ivRes.json()) as {
      interview: { id: string }
      candidate: { stage: string }
    }
    expect(ivBody.candidate.stage).toBe('interview_1')
    expect(sentNotices.some((n) => n.userid === 20 && n.text.includes('技术一面'))).toBe(
      true,
    )

    // 8. 面试官提交结构化面评 → 评分均值更新 & 面试标记完成
    const evalRes = await handleSubmitEvaluation(
      new Request(
        `http://localhost/apps/recruiting/api/candidates/${candId}/evaluations`,
        {
          method: 'POST',
          headers: authedHeaders(TOKENS.interviewer),
          body: JSON.stringify({
            interviewId: ivBody.interview.id,
            scoreSkill: 5,
            scoreCommunication: 4,
            scoreCulture: 5,
            recommendation: 'strong_yes',
            comment: '分布式架构功底深厚，强烈推荐发 Offer',
          }),
        },
      ),
      candId,
    )
    expect(evalRes.status).toBe(201)
    const evalBody = (await evalRes.json()) as {
      evaluation: { avgScore: number }
      candidate: {
        avgScore: number
        latestRecommendation: string
        interviews: Array<{ status: string }>
      }
    }
    expect(evalBody.evaluation.avgScore).toBe(4.7)
    expect(evalBody.candidate.latestRecommendation).toBe('strong_yes')
    expect(evalBody.candidate.interviews[0].status).toBe('completed')

    // 9. 推进阶段至 Offer
    const offerRes = await handleUpdateCandidate(
      new Request(`http://localhost/apps/recruiting/api/candidates/${candId}`, {
        method: 'PATCH',
        headers: authedHeaders(TOKENS.owner),
        body: JSON.stringify({ stage: 'offer' }),
      }),
      candId,
    )
    expect(offerRes.status).toBe(200)
  })

  it('generates real dual-sheet Excel (.xlsx) workbook and CSV export via signed download', async () => {
    resetDbForTesting({ seed: true })
    setupMockTokens()

    // Analytics KPI & funnel check
    const analyticsRes = await handleGetAnalytics(
      new Request('http://localhost/apps/recruiting/api/analytics', {
        headers: authedHeaders(TOKENS.admin, false),
      }),
    )
    expect(analyticsRes.status).toBe(200)
    const analytics = (await analyticsRes.json()) as {
      kpi: { openJobs: number; totalCandidates: number; offerConversionRate: number }
      funnel: Array<{ stage: string; reachedCount: number }>
      jobProgress: Array<{ title: string }>
    }
    expect(analytics.kpi.openJobs).toBe(3)
    expect(analytics.kpi.totalCandidates).toBe(6)
    expect(analytics.funnel.length).toBe(6)
    expect(analytics.jobProgress.length).toBe(3)

    // .xlsx export
    const exportRes = await handleExportAnalytics(
      new Request('http://localhost/apps/recruiting/api/analytics/export', {
        method: 'POST',
        headers: authedHeaders(TOKENS.admin),
        body: JSON.stringify({ format: 'xlsx' }),
      }),
    )
    expect(exportRes.status).toBe(200)
    const exportBody = (await exportRes.json()) as {
      url: string
      filename: string
      format: string
      count: number
    }
    expect(exportBody.format).toBe('xlsx')
    expect(exportBody.filename.endsWith('.xlsx')).toBe(true)
    expect(exportBody.count).toBe(6)

    const token = exportBody.url.split('/').pop()!
    const dlRes = await handleDownloadByToken(token)
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )

    const buf = Buffer.from(await dlRes.arrayBuffer())
    expect(buf[0]).toBe(0x50) // 'P'
    expect(buf[1]).toBe(0x4b) // 'K'

    const wb = XLSX.read(buf, { type: 'buffer' })
    expect(wb.SheetNames).toEqual(['候选人台账', '各职位招聘漏斗汇总'])
    const sheet1Rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets['候选人台账'],
    )
    const sheet2Rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets['各职位招聘漏斗汇总'],
    )
    expect(sheet1Rows.length).toBe(6)
    expect(sheet2Rows.length).toBe(3)

    // CSV compatibility check (?format=csv)
    const csvExportRes = await handleExportAnalytics(
      new Request(
        'http://localhost/apps/recruiting/api/analytics/export?format=csv',
        {
          method: 'POST',
          headers: authedHeaders(TOKENS.admin, false),
        },
      ),
    )
    expect(csvExportRes.status).toBe(200)
    const csvInfo = (await csvExportRes.json()) as {
      url: string
      format: string
    }
    expect(csvInfo.format).toBe('csv')
    const csvDl = await handleDownloadByToken(csvInfo.url.split('/').pop()!)
    expect(csvDl.status).toBe(200)
    const csvText = await csvDl.text()
    expect(csvText).toContain('投递编号,姓名,应聘职位')
    expect(csvText).toContain('林晨')
  })
})
