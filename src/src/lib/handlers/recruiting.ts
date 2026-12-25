import { z } from 'zod'
import {
  badRequest,
  canAccessCandidate,
  canManageJob,
  forbidden,
  getConfiguredAdminIds,
  notFound,
  readJson,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import { RECOMMENDATION_LABELS_ZH } from '#/lib/domain'
import {
  buildOpenCandidateCard,
  listContactsDepartments,
  notifyUser,
  resolveUsers,
  syncUserBadge,
} from '#/lib/dootask-server'
import {
  buildCandidatesCsv,
  buildRecruitingXlsx,
  countPendingNewApplicationsForUser,
  createCandidate,
  createEvaluation,
  createInterview,
  createJob,
  deleteCandidate,
  deleteJob,
  getAnalyticsForUser,
  getCandidateByResumeFileId,
  getCandidateDetail,
  getJobById,
  getJobBySlug,
  getKnownRecruiterUserIds,
  getPublicOpenJobBySlug,
  listCandidatesForUser,
  listJobs,
  listPublicOpenJobs,
  updateCandidate,
  updateInterview,
  updateJob,
} from '#/lib/repo/recruiting'
import {
  consumeShortDownloadToken,
  createShortCsvDownloadToken,
  createShortResumeDownloadToken,
  createShortXlsxDownloadToken,
  getUploadedFileRecord,
  readUploadedFileBuffer,
  saveResumeFile,
} from '#/lib/uploads'
import type {
  CandidateSource,
  CandidateStage,
  EmploymentType,
  JobStatus,
  UserLite,
} from '#/lib/types'

const userLiteSchema = z.object({
  userid: z.number().int().positive(),
  nickname: z.string().trim().min(1).max(80),
  email: z.string().optional(),
  avatar: z.string().optional(),
})

const createJobSchema = z.object({
  title: z.string().trim().min(1, '请填写职位名称').max(120),
  slug: z.string().trim().max(60).optional(),
  departmentId: z.number().int().positive().nullable().optional(),
  departmentName: z.string().trim().max(80).optional(),
  location: z.string().trim().max(80).optional(),
  salaryRange: z.string().trim().max(80).optional(),
  employmentType: z
    .enum(['full_time', 'intern', 'part_time', 'contractor'])
    .optional(),
  headcount: z.number().int().min(1).max(999).optional(),
  descriptionMd: z.string().max(20000).optional(),
  ownerId: z.number().int().positive().optional(),
  ownerName: z.string().trim().max(80).optional(),
  ownerAvatar: z.string().max(400).optional(),
  interviewers: z.array(userLiteSchema).max(30).optional(),
  status: z.enum(['open', 'paused', 'closed']).optional(),
  publicEnabled: z.boolean().optional(),
})

const updateJobSchema = createJobSchema.partial()

const createCandidateSchema = z.object({
  jobId: z.string().trim().min(1, '请选择应聘职位'),
  name: z.string().trim().min(1, '请填写候选人姓名').max(80),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(120).optional(),
  expectedSalary: z.string().trim().max(60).optional(),
  source: z
    .enum(['portal', 'referral', 'direct', 'agency', 'campus'])
    .optional(),
  intro: z.string().max(4000).optional(),
  stage: z
    .enum([
      'new',
      'screening',
      'interview_1',
      'interview_2',
      'offer',
      'hired',
      'rejected',
    ])
    .optional(),
  notes: z.string().max(4000).optional(),
  ownerId: z.number().int().positive().optional(),
  ownerName: z.string().trim().max(80).optional(),
  ownerAvatar: z.string().max(400).optional(),
})

const updateCandidateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(120).optional(),
  expectedSalary: z.string().trim().max(60).optional(),
  source: z
    .enum(['portal', 'referral', 'direct', 'agency', 'campus'])
    .optional(),
  intro: z.string().max(4000).optional(),
  stage: z
    .enum([
      'new',
      'screening',
      'interview_1',
      'interview_2',
      'offer',
      'hired',
      'rejected',
    ])
    .optional(),
  rejectReason: z.string().max(500).optional(),
  notes: z.string().max(4000).optional(),
  ownerId: z.number().int().positive().optional(),
  ownerName: z.string().trim().max(80).optional(),
  ownerAvatar: z.string().max(400).optional(),
})

const scheduleInterviewSchema = z.object({
  roundName: z.string().trim().min(1, '请填写面试轮次').max(60),
  scheduledAt: z.string().trim().min(1, '请选择面试时间').max(40),
  locationOrLink: z.string().trim().max(300).optional(),
  interviewers: z.array(userLiteSchema).max(20).optional(),
  interviewerIds: z.array(z.number().int().positive()).max(20).optional(),
  notes: z.string().max(2000).optional(),
})

const updateInterviewSchema = z.object({
  status: z.enum(['scheduled', 'completed', 'cancelled']).optional(),
  scheduledAt: z.string().trim().max(40).optional(),
  locationOrLink: z.string().trim().max(300).optional(),
  notes: z.string().max(2000).optional(),
})

const submitEvaluationSchema = z.object({
  interviewId: z.string().trim().nullable().optional(),
  scoreSkill: z.number().int().min(1).max(5),
  scoreCommunication: z.number().int().min(1).max(5),
  scoreCulture: z.number().int().min(1).max(5),
  recommendation: z.enum(['strong_yes', 'recommend', 'undecided', 'no']),
  comment: z.string().max(4000).optional(),
})

const signDownloadSchema = z.object({
  fileId: z.string().trim().min(1),
  inline: z.boolean().optional(),
})

export async function refreshRecruitingBadges(
  extraUserIds: Array<number> = [],
): Promise<void> {
  const adminSet = new Set<number>(getConfiguredAdminIds())
  const users = new Set<number>([
    ...adminSet,
    ...getKnownRecruiterUserIds(),
    ...extraUserIds.filter((id) => Number.isInteger(id) && id > 0),
  ])

  for (const uid of users) {
    try {
      const cnt = countPendingNewApplicationsForUser(uid, adminSet.has(uid))
      await syncUserBadge(uid, cnt)
    } catch {
      // ignore badge sync failures
    }
  }
}

// ---- Identity & DooTask Contacts ----

export async function handleMe(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const pendingNewCount = countPendingNewApplicationsForUser(
    user.userid,
    user.isAdmin,
  )
  return Response.json({
    user,
    pendingNewCount,
    version: process.env.RECRUITING_VERSION || '0.1.0',
  })
}

export async function handleListDepartments(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const items = await listContactsDepartments(tokenFrom(request))
  return Response.json({ items })
}

// ---- Jobs (Internal) ----

export async function handleListJobs(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const status = (url.searchParams.get('status') || 'all') as JobStatus | 'all'
  const departmentName = url.searchParams.get('department') || 'all'
  const keyword = url.searchParams.get('keyword') || ''

  const items = listJobs({ status, departmentName, keyword })
  return Response.json({ items, total: items.length })
}

export async function handleCreateJob(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = createJobSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const job = createJob(parsed.data, user)
  return Response.json({ job }, { status: 201 })
}

export async function handleGetJob(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const job = getJobById(id)
  if (!job) return notFound('职位不存在')
  return Response.json({ job })
}

export async function handleUpdateJob(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getJobById(id)
  if (!existing) return notFound('职位不存在')
  if (!canManageJob(user, existing)) {
    return forbidden('仅招聘管理员或职位负责人可修改该职位')
  }

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updateJobSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const job = updateJob(id, parsed.data)
  if (!job) return notFound('职位不存在')
  return Response.json({ job })
}

export async function handleDeleteJob(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getJobById(id)
  if (!existing) return notFound('职位不存在')
  if (!canManageJob(user, existing)) {
    return forbidden('仅招聘管理员或职位负责人可删除该职位')
  }

  deleteJob(id)
  void refreshRecruitingBadges([existing.ownerId, user.userid])
  return Response.json({ ok: true })
}

// ---- Public Careers Portal (No Login Required, Minimal Sanitized Fields) ----

export async function handlePublicListJobs(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const department = url.searchParams.get('department') || 'all'
  const employmentType = (url.searchParams.get('employmentType') || 'all') as
    | EmploymentType
    | 'all'
  const keyword = url.searchParams.get('keyword') || ''

  const items = listPublicOpenJobs({ department, employmentType, keyword })
  const departments = Array.from(
    new Set(items.map((j) => j.departmentName).filter(Boolean)),
  )
  return Response.json({ items, departments, total: items.length })
}

export async function handlePublicGetJob(slug: string): Promise<Response> {
  const job = getPublicOpenJobBySlug(slug)
  if (!job) {
    return notFound('该职位已暂停或已关闭招聘')
  }
  return Response.json({ job })
}

export async function handlePublicApplyJob(
  request: Request,
  slug: string,
): Promise<Response> {
  const job = getJobBySlug(slug)
  if (!job || job.status !== 'open' || !job.publicEnabled) {
    return notFound('该职位暂不接受外部投递')
  }

  const contentType = (request.headers.get('content-type') || '').toLowerCase()
  let name = ''
  let phone = ''
  let email = ''
  let expectedSalary = ''
  let intro = ''
  let resumeFile: File | null = null

  if (contentType.includes('multipart/form-data')) {
    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return badRequest('表单数据格式不正确')
    }
    name = String(formData.get('name') ?? '').trim()
    phone = String(formData.get('phone') ?? '').trim()
    email = String(formData.get('email') ?? '').trim()
    expectedSalary = String(formData.get('expectedSalary') ?? '').trim()
    intro = String(formData.get('intro') ?? '').trim()
    const maybeFile = formData.get('resume')
    if (maybeFile instanceof File && maybeFile.size > 0) {
      resumeFile = maybeFile
    }
  } else {
    const body = await readJson<{
      name?: string
      phone?: string
      email?: string
      expectedSalary?: string
      intro?: string
    }>(request)
    if (!body) return badRequest('请求格式不正确')
    name = String(body.name ?? '').trim()
    phone = String(body.phone ?? '').trim()
    email = String(body.email ?? '').trim()
    expectedSalary = String(body.expectedSalary ?? '').trim()
    intro = String(body.intro ?? '').trim()
  }

  if (!name || name.length > 80) {
    return badRequest('请填写您的姓名（1-80 字符）', 'VALIDATION_ERROR')
  }
  if (!phone && !email) {
    return badRequest('请至少填写手机号或邮箱中的一项', 'VALIDATION_ERROR')
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return badRequest('邮箱格式不正确', 'VALIDATION_ERROR')
  }

  let savedResume: {
    fileId: string
    fileName: string
    fileSize: number
    mimeType: string
  } | null = null

  if (resumeFile) {
    try {
      savedResume = await saveResumeFile({ file: resumeFile })
    } catch (err) {
      return badRequest((err as Error).message, 'INVALID_RESUME')
    }
  }

  const candidate = createCandidate({
    jobId: job.id,
    name,
    phone,
    email,
    expectedSalary,
    source: 'portal',
    intro,
    stage: 'new',
    resumeFileId: savedResume?.fileId ?? null,
    resumeFileName: savedResume?.fileName ?? '',
    resumeFileSize: savedResume?.fileSize ?? 0,
    resumeMimeType: savedResume?.mimeType ?? '',
    ownerId: job.ownerId,
    ownerName: job.ownerName,
    ownerAvatar: job.ownerAvatar,
    createdBy: 0,
  })

  // 自动推送 DooTask 机器人卡片通知该职位招聘负责人（带 .open-micro-app 深链直达候选人抽屉）
  const md = [
    `**【收到新简历投递】${job.title}**`,
    `- **投递编号**：${candidate.applicationCode}`,
    `- **候选人**：${candidate.name}`,
    `- **联系方式**：${[candidate.phone, candidate.email].filter(Boolean).join(' / ') || '-'}`,
    `- **期望薪资**：${candidate.expectedSalary || '面议'}`,
    `- **简历附件**：${candidate.resumeFileName || '未上传附件'}`,
    '',
    buildOpenCandidateCard(candidate.id, '查看候选人与预览简历'),
  ].join('\n')

  await notifyUser(job.ownerId, md, null)
  await refreshRecruitingBadges([job.ownerId])

  // 仅返回脱敏回执（不泄露内部 candidate.id / ownerId / resumeFileId）
  return Response.json(
    {
      applicationCode: candidate.applicationCode,
      jobSlug: job.slug,
      jobTitle: job.title,
    },
    { status: 201 },
  )
}

// ---- Candidates (Internal) ----

export async function handleListCandidates(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const jobId = url.searchParams.get('jobId') || 'all'
  const stage = (url.searchParams.get('stage') || 'all') as
    | CandidateStage
    | 'all'
  const source = (url.searchParams.get('source') || 'all') as
    | CandidateSource
    | 'all'
  const keyword = url.searchParams.get('keyword') || ''

  const data = listCandidatesForUser(user, { jobId, stage, source, keyword })
  return Response.json(data)
}

export async function handleCreateCandidate(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const contentType = (request.headers.get('content-type') || '').toLowerCase()
  let payload: Record<string, unknown> = {}
  let resumeFile: File | null = null

  if (contentType.includes('multipart/form-data')) {
    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return badRequest('表单数据格式不正确')
    }
    payload = {
      jobId: String(formData.get('jobId') ?? ''),
      name: String(formData.get('name') ?? ''),
      phone: String(formData.get('phone') ?? ''),
      email: String(formData.get('email') ?? ''),
      expectedSalary: String(formData.get('expectedSalary') ?? ''),
      source: String(formData.get('source') ?? 'direct') || 'direct',
      intro: String(formData.get('intro') ?? ''),
      stage: String(formData.get('stage') ?? 'new') || 'new',
      notes: String(formData.get('notes') ?? ''),
    }
    const maybeFile = formData.get('resume')
    if (maybeFile instanceof File && maybeFile.size > 0) {
      resumeFile = maybeFile
    }
  } else {
    const body = await readJson(request)
    if (!body) return badRequest('请求体必须为 JSON')
    payload = body
  }

  const parsed = createCandidateSchema.safeParse(payload)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const job = getJobById(parsed.data.jobId)
  if (!job) return notFound('所选职位不存在')

  let savedResume: {
    fileId: string
    fileName: string
    fileSize: number
    mimeType: string
  } | null = null

  if (resumeFile) {
    try {
      savedResume = await saveResumeFile({ file: resumeFile })
    } catch (err) {
      return badRequest((err as Error).message, 'INVALID_RESUME')
    }
  }

  const candidate = createCandidate({
    ...parsed.data,
    resumeFileId: savedResume?.fileId ?? null,
    resumeFileName: savedResume?.fileName ?? '',
    resumeFileSize: savedResume?.fileSize ?? 0,
    resumeMimeType: savedResume?.mimeType ?? '',
    ownerId: parsed.data.ownerId ?? job.ownerId ?? user.userid,
    ownerName: parsed.data.ownerName ?? job.ownerName ?? user.nickname,
    ownerAvatar: parsed.data.ownerAvatar ?? job.ownerAvatar ?? user.avatar,
    createdBy: user.userid,
  })

  await refreshRecruitingBadges([candidate.ownerId, job.ownerId, user.userid])
  return Response.json({ candidate }, { status: 201 })
}

export async function handleGetCandidate(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const detail = getCandidateDetail(id)
  if (!detail) return notFound('候选人不存在')

  if (
    !canAccessCandidate(user, {
      candidateOwnerId: detail.candidate.ownerId,
      candidateCreatedBy: detail.candidate.createdBy,
      jobOwnerId: detail.jobOwnerId,
      jobInterviewerIds: detail.jobInterviewerIds,
      interviewInterviewerIds: detail.interviewInterviewerIds,
    })
  ) {
    return forbidden('您无权查看该候选人资料')
  }

  return Response.json({ candidate: detail.candidate })
}

export async function handleUpdateCandidate(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const detail = getCandidateDetail(id)
  if (!detail) return notFound('候选人不存在')
  if (
    !canAccessCandidate(user, {
      candidateOwnerId: detail.candidate.ownerId,
      candidateCreatedBy: detail.candidate.createdBy,
      jobOwnerId: detail.jobOwnerId,
      jobInterviewerIds: detail.jobInterviewerIds,
      interviewInterviewerIds: detail.interviewInterviewerIds,
    })
  ) {
    return forbidden('您无权操作该候选人')
  }

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updateCandidateSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const updated = updateCandidate(id, parsed.data)
  if (!updated) return notFound('候选人不存在')

  if (parsed.data.stage && parsed.data.stage !== detail.candidate.stage) {
    await refreshRecruitingBadges([
      updated.ownerId,
      detail.jobOwnerId,
      user.userid,
    ])
  }

  return Response.json({ candidate: updated })
}

export async function handleDeleteCandidate(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const detail = getCandidateDetail(id)
  if (!detail) return notFound('候选人不存在')
  if (
    !user.isAdmin &&
    detail.candidate.ownerId !== user.userid &&
    detail.jobOwnerId !== user.userid
  ) {
    return forbidden('仅招聘管理员或负责人可删除候选人记录')
  }

  deleteCandidate(id)
  await refreshRecruitingBadges([
    detail.candidate.ownerId,
    detail.jobOwnerId,
    user.userid,
  ])
  return Response.json({ ok: true })
}

export async function handleUploadCandidateResume(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const detail = getCandidateDetail(id)
  if (!detail) return notFound('候选人不存在')
  if (
    !canAccessCandidate(user, {
      candidateOwnerId: detail.candidate.ownerId,
      candidateCreatedBy: detail.candidate.createdBy,
      jobOwnerId: detail.jobOwnerId,
      jobInterviewerIds: detail.jobInterviewerIds,
      interviewInterviewerIds: detail.interviewInterviewerIds,
    })
  ) {
    return forbidden('无权上传该候选人简历')
  }

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return badRequest('请使用 multipart/form-data 上传简历')
  }

  const file = formData.get('resume') ?? formData.get('file')
  if (!(file instanceof File)) {
    return badRequest('请选择要上传的简历文件')
  }

  try {
    const saved = await saveResumeFile({ file, candidateId: id })
    const updated = updateCandidate(id, {
      resumeFileId: saved.fileId,
      resumeFileName: saved.fileName,
      resumeFileSize: saved.fileSize,
      resumeMimeType: saved.mimeType,
    })
    return Response.json({ candidate: updated })
  } catch (err) {
    return badRequest((err as Error).message, 'INVALID_RESUME')
  }
}

// ---- Interviews & Evaluations ----

export async function handleScheduleInterview(
  request: Request,
  candidateId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const detail = getCandidateDetail(candidateId)
  if (!detail) return notFound('候选人不存在')
  if (
    !canAccessCandidate(user, {
      candidateOwnerId: detail.candidate.ownerId,
      candidateCreatedBy: detail.candidate.createdBy,
      jobOwnerId: detail.jobOwnerId,
      jobInterviewerIds: detail.jobInterviewerIds,
      interviewInterviewerIds: detail.interviewInterviewerIds,
    })
  ) {
    return forbidden('无权为该候选人安排面试')
  }

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = scheduleInterviewSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const operatorToken = tokenFrom(request)
  let interviewers: Array<UserLite> = parsed.data.interviewers ?? []
  if (interviewers.length === 0 && parsed.data.interviewerIds?.length) {
    const resolved = await resolveUsers(
      parsed.data.interviewerIds,
      operatorToken,
    )
    interviewers = parsed.data.interviewerIds.map(
      (uid) => resolved[uid] ?? { userid: uid, nickname: `用户#${uid}` },
    )
  }
  if (interviewers.length === 0) {
    interviewers = [
      { userid: user.userid, nickname: user.nickname, avatar: user.avatar },
    ]
  }

  const interview = createInterview(
    {
      candidateId,
      roundName: parsed.data.roundName,
      scheduledAt: parsed.data.scheduledAt,
      locationOrLink: parsed.data.locationOrLink,
      interviewers,
      notes: parsed.data.notes,
    },
    user,
  )

  // 自动向所有面试官推送 DooTask 机器人卡片通知（带直达候选人抽屉的 .open-micro-app 深链）
  const md = [
    `**【面试安排通知】${detail.candidate.name} · ${interview.roundName}**`,
    `- **应聘职位**：${detail.candidate.jobTitle}`,
    `- **面试时间**：${interview.scheduledAt}`,
    `- **面试地点 / 会议链接**：${interview.locationOrLink || '待补充'}`,
    `- **安排人**：${user.nickname}`,
    ...(interview.notes ? [`- **备注**：${interview.notes}`] : []),
    '',
    buildOpenCandidateCard(candidateId, '打开候选人抽屉查看简历与填写面评'),
  ].join('\n')

  for (const iv of interviewers) {
    if (iv.userid > 0) {
      await notifyUser(iv.userid, md, operatorToken)
    }
  }

  await refreshRecruitingBadges([
    detail.candidate.ownerId,
    detail.jobOwnerId,
    ...interviewers.map((i) => i.userid),
  ])

  const updated = getCandidateDetail(candidateId)?.candidate
  return Response.json(
    { interview, candidate: updated },
    { status: 201 },
  )
}

export async function handleUpdateInterview(
  request: Request,
  interviewId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updateInterviewSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const interview = updateInterview(interviewId, parsed.data)
  if (!interview) return notFound('面试记录不存在')
  return Response.json({ interview })
}

export async function handleSubmitEvaluation(
  request: Request,
  candidateId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const detail = getCandidateDetail(candidateId)
  if (!detail) return notFound('候选人不存在')
  if (
    !canAccessCandidate(user, {
      candidateOwnerId: detail.candidate.ownerId,
      candidateCreatedBy: detail.candidate.createdBy,
      jobOwnerId: detail.jobOwnerId,
      jobInterviewerIds: detail.jobInterviewerIds,
      interviewInterviewerIds: detail.interviewInterviewerIds,
    })
  ) {
    return forbidden('无权为该候选人提交面评')
  }

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = submitEvaluationSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const evaluation = createEvaluation(
    {
      candidateId,
      interviewId: parsed.data.interviewId ?? null,
      scoreSkill: parsed.data.scoreSkill,
      scoreCommunication: parsed.data.scoreCommunication,
      scoreCulture: parsed.data.scoreCulture,
      recommendation: parsed.data.recommendation,
      comment: parsed.data.comment,
    },
    user,
  )

  // 若面评人不是招聘负责人，异步通知负责人已收到新面评
  if (detail.jobOwnerId > 0 && detail.jobOwnerId !== user.userid) {
    const md = [
      `**【收到新面试评价】${detail.candidate.name}（${detail.candidate.jobTitle}）**`,
      `- **面试官**：${user.nickname}`,
      `- **综合评分**：${evaluation.avgScore} / 5（专业 ${evaluation.scoreSkill} · 沟通 ${evaluation.scoreCommunication} · 匹配 ${evaluation.scoreCulture}）`,
      `- **推荐结论**：${RECOMMENDATION_LABELS_ZH[evaluation.recommendation]}`,
      ...(evaluation.comment ? [`- **面评纪要**：${evaluation.comment.slice(0, 140)}`] : []),
      '',
      buildOpenCandidateCard(candidateId, '查看完整面评并推进流程'),
    ].join('\n')
    await notifyUser(detail.jobOwnerId, md, tokenFrom(request))
  }

  await refreshRecruitingBadges([detail.jobOwnerId, detail.candidate.ownerId])
  const updated = getCandidateDetail(candidateId)?.candidate
  return Response.json(
    { evaluation, candidate: updated },
    { status: 201 },
  )
}

// ---- Analytics & Real Excel (.xlsx) Export ----

export async function handleGetAnalytics(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const analytics = getAnalyticsForUser(user)
  return Response.json(analytics)
}

export async function handleExportAnalytics(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const body =
    (await readJson<{ format?: 'xlsx' | 'csv' }>(request)) ?? {}
  const format =
    url.searchParams.get('format') === 'csv' || body.format === 'csv'
      ? 'csv'
      : 'xlsx'

  const { items: candidates } = listCandidatesForUser(user)
  const jobs = listJobs()
  const analytics = getAnalyticsForUser(user)
  const dateStr = new Date().toISOString().slice(0, 10)

  if (format === 'csv') {
    const csv = buildCandidatesCsv(candidates)
    const filename = `recruiting-report-${dateStr}.csv`
    const dlToken = createShortCsvDownloadToken(csv, filename)
    return Response.json({
      url: `/apps/recruiting/api/downloads/${dlToken}`,
      filename,
      count: candidates.length,
      format: 'csv',
    })
  }

  const xlsxBuffer = await buildRecruitingXlsx({ candidates, analytics, jobs })
  const filename = `recruiting-report-${dateStr}.xlsx`
  const dlToken = createShortXlsxDownloadToken(xlsxBuffer, filename)
  return Response.json({
    url: `/apps/recruiting/api/downloads/${dlToken}`,
    filename,
    count: candidates.length,
    format: 'xlsx',
  })
}

// ---- Secure 60-Second One-Time Signed Resume & Report Downloads ----

export async function handleSignDownload(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = signDownloadSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest('请提供有效的简历文件 ID')
  }

  const record = getUploadedFileRecord(parsed.data.fileId)
  if (!record) return notFound('简历文件不存在')

  const ownerCheck = getCandidateByResumeFileId(record.id)
  if (ownerCheck) {
    if (
      !canAccessCandidate(user, {
        candidateOwnerId: ownerCheck.candidate.ownerId,
        candidateCreatedBy: ownerCheck.candidate.createdBy,
        jobOwnerId: ownerCheck.jobOwnerId,
        jobInterviewerIds: ownerCheck.jobInterviewerIds,
        interviewInterviewerIds: ownerCheck.interviewInterviewerIds,
      })
    ) {
      return forbidden('无权访问该候选人的简历附件')
    }
  } else if (!user.isAdmin) {
    return forbidden('无权访问该文件')
  }

  const token = createShortResumeDownloadToken(record.id, {
    inline: Boolean(parsed.data.inline),
    ttlMs: 60_000,
  })
  return Response.json({
    url: `/apps/recruiting/api/downloads/${token}`,
    filename: record.original_name,
    mimeType: record.mime_type,
    expiresInSeconds: 60,
  })
}

export async function handleDownloadByToken(token: string): Promise<Response> {
  const entry = consumeShortDownloadToken(token)
  if (!entry) {
    return new Response('下载链接无效、已使用或已过期（60秒一次性短链）', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  if (entry.kind === 'xlsx' && entry.xlsxBuffer) {
    const filename = entry.filename || 'recruiting-report.xlsx'
    return new Response(new Uint8Array(entry.xlsxBuffer), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    })
  }

  if (entry.kind === 'csv' && entry.csvContent !== undefined) {
    const filename = entry.filename || 'recruiting-report.csv'
    return new Response(entry.csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    })
  }

  if (entry.kind === 'resume' && entry.fileId) {
    const record = getUploadedFileRecord(entry.fileId)
    if (!record) return notFound('简历文件不存在')
    const buf = readUploadedFileBuffer(record)
    if (!buf) return notFound('简历文件内容丢失')

    const isPdf = record.mime_type === 'application/pdf'
    const disposition = entry.inline && isPdf ? 'inline' : 'attachment'

    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': record.mime_type || 'application/octet-stream',
        'Content-Disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(record.original_name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    })
  }

  return notFound('下载资源不存在')
}
