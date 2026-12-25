import crypto from 'node:crypto'
import { canAccessCandidate } from '#/lib/auth'
import { getDb } from '#/lib/db'
import {
  EMPLOYMENT_TYPE_LABELS_ZH,
  JOB_STATUS_LABELS_ZH,
  RECOMMENDATION_LABELS_ZH,
  SOURCE_LABELS_ZH,
  STAGE_LABELS_ZH,
  autoCols,
  computeAnalyticsData,
  computeAvgScore,
  sanitizeSlug,
  slugifyTitle,
  summarizeMarkdown,
} from '#/lib/domain'
import type {
  AnalyticsResponse,
  AuthUser,
  Candidate,
  CandidateSource,
  CandidateStage,
  EmploymentType,
  EvaluationRecommendation,
  EvaluationRecord,
  InterviewRecord,
  InterviewStatus,
  Job,
  JobStatus,
  PublicJobDetail,
  PublicJobSummary,
  StageCountMap,
  UserLite,
} from '#/lib/types'

interface JobRow {
  id: string
  slug: string
  title: string
  department_id: number | null
  department_name: string
  location: string
  salary_range: string
  employment_type: EmploymentType
  headcount: number
  description_md: string
  owner_id: number
  owner_name: string
  owner_avatar: string
  interviewer_ids_json: string
  interviewers_json: string
  status: JobStatus
  public_enabled: number
  created_by: number
  created_at: string
  updated_at: string
}

interface CandidateRow {
  id: string
  application_code: string
  job_id: string
  job_title?: string
  job_department_name?: string
  name: string
  phone: string
  email: string
  expected_salary: string
  source: CandidateSource
  intro: string
  stage: CandidateStage
  reject_reason: string
  resume_file_id: string | null
  resume_file_name: string
  resume_file_size: number
  resume_mime_type: string
  owner_id: number
  owner_name: string
  owner_avatar: string
  notes: string
  created_by: number
  created_at: string
  updated_at: string
}

interface InterviewRow {
  id: string
  candidate_id: string
  job_id: string
  round_name: string
  scheduled_at: string
  location_or_link: string
  interviewer_ids_json: string
  interviewers_json: string
  status: InterviewStatus
  notes: string
  created_by: number
  created_at: string
  updated_at: string
}

interface EvaluationRow {
  id: string
  interview_id: string | null
  candidate_id: string
  reviewer_id: number
  reviewer_name: string
  reviewer_avatar: string
  score_skill: number
  score_communication: number
  score_culture: number
  recommendation: EvaluationRecommendation
  comment: string
  created_at: string
  updated_at: string
}

function parseJsonArray<T>(raw: string, fallback: Array<T> = []): Array<T> {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Array<T>) : fallback
  } catch {
    return fallback
  }
}

export function generateApplicationCode(): string {
  const db = getDb()
  const year = new Date().getFullYear()
  const key = `app_code_seq_${year}`
  const tx = db.transaction(() => {
    const row = db
      .prepare('SELECT value FROM sys_settings WHERE key = ?')
      .get(key) as { value: string } | undefined
    const next = (row ? Number.parseInt(row.value, 10) || 0 : 0) + 1
    db.prepare(
      'INSERT OR REPLACE INTO sys_settings (key, value) VALUES (?, ?)',
    ).run(key, String(next))
    return `RC-${year}${String(next).padStart(4, '0')}`
  })
  return tx()
}

function ensureUniqueSlug(desired: string, excludeJobId?: string): string {
  const db = getDb()
  let base = sanitizeSlug(desired)
  if (!base) {
    base = `job-${crypto.randomBytes(3).toString('hex')}`
  }
  let candidate = base
  for (let i = 0; i < 20; i += 1) {
    const row = db
      .prepare('SELECT id FROM jobs WHERE slug = ?')
      .get(candidate) as { id: string } | undefined
    if (!row || (excludeJobId && row.id === excludeJobId)) {
      return candidate
    }
    candidate = `${base}-${i + 2}`
  }
  return `${base}-${crypto.randomBytes(2).toString('hex')}`
}

function mapJobRow(
  row: JobRow,
  statsMap: Map<string, Job['stats']>,
): Job {
  const stats = statsMap.get(row.id) ?? {
    totalCandidates: 0,
    newCount: 0,
    activeCount: 0,
    offerCount: 0,
    hiredCount: 0,
    rejectedCount: 0,
  }
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    departmentId: row.department_id,
    departmentName: row.department_name,
    location: row.location,
    salaryRange: row.salary_range,
    employmentType: row.employment_type,
    headcount: row.headcount,
    descriptionMd: row.description_md,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    ownerAvatar: row.owner_avatar,
    interviewerIds: parseJsonArray<number>(row.interviewer_ids_json),
    interviewers: parseJsonArray<UserLite>(row.interviewers_json),
    status: row.status,
    publicEnabled: Boolean(row.public_enabled),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    stats,
  }
}

function loadJobStatsMap(): Map<string, Job['stats']> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT job_id, stage, COUNT(*) AS cnt
       FROM candidates
       GROUP BY job_id, stage`,
    )
    .all() as Array<{ job_id: string; stage: CandidateStage; cnt: number }>

  const map = new Map<string, Job['stats']>()
  for (const r of rows) {
    const st = map.get(r.job_id) ?? {
      totalCandidates: 0,
      newCount: 0,
      activeCount: 0,
      offerCount: 0,
      hiredCount: 0,
      rejectedCount: 0,
    }
    st.totalCandidates += r.cnt
    if (r.stage === 'new') st.newCount += r.cnt
    if (r.stage === 'offer') st.offerCount += r.cnt
    if (r.stage === 'hired') st.hiredCount += r.cnt
    if (r.stage === 'rejected') st.rejectedCount += r.cnt
    if (r.stage !== 'rejected' && r.stage !== 'hired') st.activeCount += r.cnt
    map.set(r.job_id, st)
  }
  return map
}

export function listJobs(filters?: {
  status?: JobStatus | 'all'
  departmentName?: string
  keyword?: string
}): Array<Job> {
  const db = getDb()
  const where: Array<string> = []
  const args: Array<unknown> = []

  if (filters?.status && filters.status !== 'all') {
    where.push('status = ?')
    args.push(filters.status)
  }
  if (filters?.departmentName && filters.departmentName !== 'all') {
    where.push('department_name = ?')
    args.push(filters.departmentName)
  }
  if (filters?.keyword?.trim()) {
    const kw = `%${filters.keyword.trim()}%`
    where.push(
      '(title LIKE ? OR department_name LIKE ? OR location LIKE ? OR slug LIKE ?)',
    )
    args.push(kw, kw, kw, kw)
  }

  const sql = `SELECT * FROM jobs ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, updated_at DESC`
  const rows = db.prepare(sql).all(...args) as Array<JobRow>
  const statsMap = loadJobStatsMap()
  return rows.map((r) => mapJobRow(r, statsMap))
}

export function getJobById(id: string): Job | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM jobs WHERE id = ?')
    .get(id) as JobRow | undefined
  if (!row) return null
  return mapJobRow(row, loadJobStatsMap())
}

export function getJobBySlug(slug: string): Job | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM jobs WHERE slug = ?')
    .get(slug) as JobRow | undefined
  if (!row) return null
  return mapJobRow(row, loadJobStatsMap())
}

export function createJob(
  input: {
    title: string
    slug?: string
    departmentId?: number | null
    departmentName?: string
    location?: string
    salaryRange?: string
    employmentType?: EmploymentType
    headcount?: number
    descriptionMd?: string
    ownerId?: number
    ownerName?: string
    ownerAvatar?: string
    interviewers?: Array<UserLite>
    status?: JobStatus
    publicEnabled?: boolean
  },
  actor: AuthUser,
): Job {
  const db = getDb()
  const id = `job_${crypto.randomBytes(8).toString('hex')}`
  const desiredSlug = input.slug?.trim()
    ? input.slug
    : slugifyTitle(input.title, id.slice(-6))
  const slug = ensureUniqueSlug(desiredSlug)
  const now = new Date().toISOString()

  const interviewers = input.interviewers ?? []
  const interviewerIds = interviewers
    .map((u) => Number(u.userid))
    .filter((n) => Number.isInteger(n) && n > 0)

  db.prepare(
    `INSERT INTO jobs (
      id, slug, title, department_id, department_name, location, salary_range,
      employment_type, headcount, description_md,
      owner_id, owner_name, owner_avatar,
      interviewer_ids_json, interviewers_json,
      status, public_enabled, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    slug,
    input.title.trim(),
    input.departmentId ?? null,
    (input.departmentName || '').trim(),
    (input.location || '').trim(),
    (input.salaryRange || '').trim(),
    input.employmentType ?? 'full_time',
    Math.max(1, Math.min(999, Math.floor(input.headcount ?? 1))),
    input.descriptionMd ?? '',
    input.ownerId ?? actor.userid,
    (input.ownerName || actor.nickname || `用户#${actor.userid}`).trim(),
    input.ownerAvatar ?? actor.avatar ?? '',
    JSON.stringify(interviewerIds),
    JSON.stringify(interviewers),
    input.status ?? 'open',
    input.publicEnabled === false ? 0 : 1,
    actor.userid,
    now,
    now,
  )

  return getJobById(id)!
}

export function updateJob(
  id: string,
  patch: Partial<{
    title: string
    slug: string
    departmentId: number | null
    departmentName: string
    location: string
    salaryRange: string
    employmentType: EmploymentType
    headcount: number
    descriptionMd: string
    ownerId: number
    ownerName: string
    ownerAvatar: string
    interviewers: Array<UserLite>
    status: JobStatus
    publicEnabled: boolean
  }>,
): Job | null {
  const existing = getJobById(id)
  if (!existing) return null

  const db = getDb()
  const now = new Date().toISOString()
  const nextSlug =
    patch.slug !== undefined && patch.slug.trim()
      ? ensureUniqueSlug(patch.slug, id)
      : existing.slug

  const interviewers = patch.interviewers ?? existing.interviewers
  const interviewerIds = interviewers
    .map((u) => Number(u.userid))
    .filter((n) => Number.isInteger(n) && n > 0)

  db.prepare(
    `UPDATE jobs SET
      slug = ?, title = ?, department_id = ?, department_name = ?,
      location = ?, salary_range = ?, employment_type = ?, headcount = ?,
      description_md = ?, owner_id = ?, owner_name = ?, owner_avatar = ?,
      interviewer_ids_json = ?, interviewers_json = ?,
      status = ?, public_enabled = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    nextSlug,
    patch.title !== undefined ? patch.title.trim() : existing.title,
    patch.departmentId !== undefined ? patch.departmentId : existing.departmentId,
    patch.departmentName !== undefined
      ? patch.departmentName.trim()
      : existing.departmentName,
    patch.location !== undefined ? patch.location.trim() : existing.location,
    patch.salaryRange !== undefined
      ? patch.salaryRange.trim()
      : existing.salaryRange,
    patch.employmentType ?? existing.employmentType,
    patch.headcount !== undefined
      ? Math.max(1, Math.min(999, Math.floor(patch.headcount)))
      : existing.headcount,
    patch.descriptionMd !== undefined
      ? patch.descriptionMd
      : existing.descriptionMd,
    patch.ownerId ?? existing.ownerId,
    patch.ownerName !== undefined ? patch.ownerName.trim() : existing.ownerName,
    patch.ownerAvatar !== undefined ? patch.ownerAvatar : existing.ownerAvatar,
    JSON.stringify(interviewerIds),
    JSON.stringify(interviewers),
    patch.status ?? existing.status,
    patch.publicEnabled !== undefined
      ? patch.publicEnabled
        ? 1
        : 0
      : existing.publicEnabled
        ? 1
        : 0,
    now,
    id,
  )

  return getJobById(id)
}

export function deleteJob(id: string): boolean {
  const db = getDb()
  const info = db.prepare('DELETE FROM jobs WHERE id = ?').run(id)
  return info.changes > 0
}

/** 公开免登接口：仅返回招聘中且允许公开的职位，且只返回最小脱敏字段 */
export function listPublicOpenJobs(filters?: {
  department?: string
  employmentType?: EmploymentType | 'all'
  keyword?: string
}): Array<PublicJobSummary> {
  const db = getDb()
  const where = ["status = 'open'", 'public_enabled = 1']
  const args: Array<unknown> = []

  if (filters?.department && filters.department !== 'all') {
    where.push('department_name = ?')
    args.push(filters.department)
  }
  if (filters?.employmentType && filters.employmentType !== 'all') {
    where.push('employment_type = ?')
    args.push(filters.employmentType)
  }
  if (filters?.keyword?.trim()) {
    const kw = `%${filters.keyword.trim()}%`
    where.push('(title LIKE ? OR department_name LIKE ? OR location LIKE ?)')
    args.push(kw, kw, kw)
  }

  const rows = db
    .prepare(
      `SELECT slug, title, department_name, location, salary_range,
              employment_type, headcount, description_md, updated_at
       FROM jobs
       WHERE ${where.join(' AND ')}
       ORDER BY updated_at DESC`,
    )
    .all(...args) as Array<
    Pick<
      JobRow,
      | 'slug'
      | 'title'
      | 'department_name'
      | 'location'
      | 'salary_range'
      | 'employment_type'
      | 'headcount'
      | 'description_md'
      | 'updated_at'
    >
  >

  return rows.map((r) => ({
    slug: r.slug,
    title: r.title,
    departmentName: r.department_name,
    location: r.location,
    salaryRange: r.salary_range,
    employmentType: r.employment_type,
    headcount: r.headcount,
    summary: summarizeMarkdown(r.description_md, 110),
    updatedAt: r.updated_at,
  }))
}

export function getPublicOpenJobBySlug(slug: string): PublicJobDetail | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT slug, title, department_name, location, salary_range,
              employment_type, headcount, description_md, updated_at
       FROM jobs
       WHERE slug = ? AND status = 'open' AND public_enabled = 1`,
    )
    .get(slug) as
    | Pick<
        JobRow,
        | 'slug'
        | 'title'
        | 'department_name'
        | 'location'
        | 'salary_range'
        | 'employment_type'
        | 'headcount'
        | 'description_md'
        | 'updated_at'
      >
    | undefined
  if (!row) return null
  return {
    slug: row.slug,
    title: row.title,
    departmentName: row.department_name,
    location: row.location,
    salaryRange: row.salary_range,
    employmentType: row.employment_type,
    headcount: row.headcount,
    summary: summarizeMarkdown(row.description_md, 140),
    descriptionMd: row.description_md,
    updatedAt: row.updated_at,
  }
}

function mapInterviewRow(row: InterviewRow): InterviewRecord {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    jobId: row.job_id,
    roundName: row.round_name,
    scheduledAt: row.scheduled_at,
    locationOrLink: row.location_or_link,
    interviewerIds: parseJsonArray<number>(row.interviewer_ids_json),
    interviewers: parseJsonArray<UserLite>(row.interviewers_json),
    status: row.status,
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapEvaluationRow(row: EvaluationRow): EvaluationRecord {
  return {
    id: row.id,
    interviewId: row.interview_id,
    candidateId: row.candidate_id,
    reviewerId: row.reviewer_id,
    reviewerName: row.reviewer_name,
    reviewerAvatar: row.reviewer_avatar,
    scoreSkill: row.score_skill,
    scoreCommunication: row.score_communication,
    scoreCulture: row.score_culture,
    avgScore: computeAvgScore(
      row.score_skill,
      row.score_communication,
      row.score_culture,
    ),
    recommendation: row.recommendation,
    comment: row.comment,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

interface CandidateEnrichMaps {
  interviewCount: Map<string, number>
  nextInterviewAt: Map<string, string>
  interviewInterviewerIds: Map<string, Array<number>>
  evaluationCount: Map<string, number>
  avgScore: Map<string, number>
  latestRecommendation: Map<string, EvaluationRecommendation>
}

function loadCandidateEnrichMaps(): CandidateEnrichMaps {
  const db = getDb()
  const interviews = db
    .prepare(
      'SELECT candidate_id, scheduled_at, status, interviewer_ids_json FROM interviews ORDER BY scheduled_at ASC',
    )
    .all() as Array<{
    candidate_id: string
    scheduled_at: string
    status: InterviewStatus
    interviewer_ids_json: string
  }>

  const interviewCount = new Map<string, number>()
  const nextInterviewAt = new Map<string, string>()
  const interviewInterviewerIds = new Map<string, Array<number>>()

  for (const iv of interviews) {
    if (iv.status !== 'cancelled') {
      interviewCount.set(
        iv.candidate_id,
        (interviewCount.get(iv.candidate_id) ?? 0) + 1,
      )
    }
    if (iv.status === 'scheduled' && !nextInterviewAt.has(iv.candidate_id)) {
      nextInterviewAt.set(iv.candidate_id, iv.scheduled_at)
    }
    const ids = parseJsonArray<number>(iv.interviewer_ids_json)
    const merged = new Set([
      ...(interviewInterviewerIds.get(iv.candidate_id) ?? []),
      ...ids,
    ])
    interviewInterviewerIds.set(iv.candidate_id, Array.from(merged))
  }

  const evals = db
    .prepare(
      `SELECT candidate_id, score_skill, score_communication, score_culture, recommendation, created_at
       FROM evaluations
       ORDER BY created_at DESC`,
    )
    .all() as Array<{
    candidate_id: string
    score_skill: number
    score_communication: number
    score_culture: number
    recommendation: EvaluationRecommendation
  }>

  const evalSum = new Map<string, { sum: number; count: number }>()
  const latestRecommendation = new Map<string, EvaluationRecommendation>()

  for (const ev of evals) {
    const score = computeAvgScore(
      ev.score_skill,
      ev.score_communication,
      ev.score_culture,
    )
    const cur = evalSum.get(ev.candidate_id) ?? { sum: 0, count: 0 }
    cur.sum += score
    cur.count += 1
    evalSum.set(ev.candidate_id, cur)
    if (!latestRecommendation.has(ev.candidate_id)) {
      latestRecommendation.set(ev.candidate_id, ev.recommendation)
    }
  }

  const evaluationCount = new Map<string, number>()
  const avgScore = new Map<string, number>()
  for (const [cid, v] of evalSum.entries()) {
    evaluationCount.set(cid, v.count)
    avgScore.set(cid, Math.round((v.sum / v.count) * 10) / 10)
  }

  return {
    interviewCount,
    nextInterviewAt,
    interviewInterviewerIds,
    evaluationCount,
    avgScore,
    latestRecommendation,
  }
}

function mapCandidateRow(
  row: CandidateRow,
  enrich: CandidateEnrichMaps,
): Candidate {
  return {
    id: row.id,
    applicationCode: row.application_code,
    jobId: row.job_id,
    jobTitle: row.job_title ?? '',
    jobDepartmentName: row.job_department_name ?? '',
    name: row.name,
    phone: row.phone,
    email: row.email,
    expectedSalary: row.expected_salary,
    source: row.source,
    intro: row.intro,
    stage: row.stage,
    rejectReason: row.reject_reason,
    hasResume: Boolean(row.resume_file_id),
    resumeFileId: row.resume_file_id,
    resumeFileName: row.resume_file_name,
    resumeFileSize: row.resume_file_size,
    resumeMimeType: row.resume_mime_type,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    ownerAvatar: row.owner_avatar,
    notes: row.notes,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    interviewCount: enrich.interviewCount.get(row.id) ?? 0,
    nextInterviewAt: enrich.nextInterviewAt.get(row.id) ?? null,
    evaluationCount: enrich.evaluationCount.get(row.id) ?? 0,
    avgScore: enrich.avgScore.get(row.id) ?? null,
    latestRecommendation: enrich.latestRecommendation.get(row.id) ?? null,
  }
}

export function listCandidatesForUser(
  user: AuthUser,
  filters?: {
    jobId?: string
    stage?: CandidateStage | 'all'
    source?: CandidateSource | 'all'
    keyword?: string
  },
): { items: Array<Candidate>; stageCounts: StageCountMap; total: number } {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT c.*, j.title AS job_title, j.department_name AS job_department_name,
              j.owner_id AS job_owner_id, j.interviewer_ids_json AS job_interviewer_ids_json
       FROM candidates c
       JOIN jobs j ON j.id = c.job_id
       ORDER BY c.updated_at DESC`,
    )
    .all() as Array<
    CandidateRow & { job_owner_id: number; job_interviewer_ids_json: string }
  >

  const enrich = loadCandidateEnrichMaps()

  const accessible = rows.filter((r) =>
    canAccessCandidate(user, {
      candidateOwnerId: r.owner_id,
      candidateCreatedBy: r.created_by,
      jobOwnerId: r.job_owner_id,
      jobInterviewerIds: parseJsonArray<number>(r.job_interviewer_ids_json),
      interviewInterviewerIds: enrich.interviewInterviewerIds.get(r.id) ?? [],
    }),
  )

  const stageCounts: StageCountMap = {
    new: 0,
    screening: 0,
    interview_1: 0,
    interview_2: 0,
    offer: 0,
    hired: 0,
    rejected: 0,
  }
  for (const r of accessible) {
    stageCounts[r.stage] = (stageCounts[r.stage] ?? 0) + 1
  }

  const kw = filters?.keyword?.trim().toLowerCase() ?? ''
  const filtered = accessible.filter((r) => {
    if (filters?.jobId && filters.jobId !== 'all' && r.job_id !== filters.jobId) {
      return false
    }
    if (filters?.stage && filters.stage !== 'all' && r.stage !== filters.stage) {
      return false
    }
    if (
      filters?.source &&
      filters.source !== 'all' &&
      r.source !== filters.source
    ) {
      return false
    }
    if (kw) {
      const hay = `${r.name} ${r.application_code} ${r.phone} ${r.email} ${r.job_title ?? ''} ${r.intro} ${r.notes}`.toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })

  const items = filtered.map((r) => mapCandidateRow(r, enrich))
  return { items, stageCounts, total: items.length }
}

export function getCandidateDetail(id: string): {
  candidate: Candidate
  jobOwnerId: number
  jobInterviewerIds: Array<number>
  interviewInterviewerIds: Array<number>
} | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT c.*, j.title AS job_title, j.department_name AS job_department_name,
              j.owner_id AS job_owner_id, j.interviewer_ids_json AS job_interviewer_ids_json
       FROM candidates c
       JOIN jobs j ON j.id = c.job_id
       WHERE c.id = ?`,
    )
    .get(id) as
    | (CandidateRow & {
        job_owner_id: number
        job_interviewer_ids_json: string
      })
    | undefined

  if (!row) return null

  const enrich = loadCandidateEnrichMaps()
  const interviews = (
    db
      .prepare(
        'SELECT * FROM interviews WHERE candidate_id = ? ORDER BY scheduled_at DESC',
      )
      .all(id) as Array<InterviewRow>
  ).map(mapInterviewRow)

  const evaluations = (
    db
      .prepare(
        'SELECT * FROM evaluations WHERE candidate_id = ? ORDER BY created_at DESC',
      )
      .all(id) as Array<EvaluationRow>
  ).map(mapEvaluationRow)

  const candidate: Candidate = {
    ...mapCandidateRow(row, enrich),
    interviews,
    evaluations,
  }

  return {
    candidate,
    jobOwnerId: row.job_owner_id,
    jobInterviewerIds: parseJsonArray<number>(row.job_interviewer_ids_json),
    interviewInterviewerIds: enrich.interviewInterviewerIds.get(id) ?? [],
  }
}

export function getCandidateByResumeFileId(fileId: string): {
  candidate: Candidate
  jobOwnerId: number
  jobInterviewerIds: Array<number>
  interviewInterviewerIds: Array<number>
} | null {
  const db = getDb()
  const row = db
    .prepare('SELECT id FROM candidates WHERE resume_file_id = ?')
    .get(fileId) as { id: string } | undefined
  if (!row) return null
  return getCandidateDetail(row.id)
}

export function createCandidate(input: {
  jobId: string
  name: string
  phone?: string
  email?: string
  expectedSalary?: string
  source?: CandidateSource
  intro?: string
  stage?: CandidateStage
  notes?: string
  resumeFileId?: string | null
  resumeFileName?: string
  resumeFileSize?: number
  resumeMimeType?: string
  ownerId?: number
  ownerName?: string
  ownerAvatar?: string
  createdBy: number
}): Candidate {
  const db = getDb()
  const job = getJobById(input.jobId)
  if (!job) {
    throw new Error('所选职位不存在')
  }

  const id = `cnd_${crypto.randomBytes(8).toString('hex')}`
  const applicationCode = generateApplicationCode()
  const now = new Date().toISOString()

  db.prepare(
    `INSERT INTO candidates (
      id, application_code, job_id, name, phone, email, expected_salary,
      source, intro, stage, reject_reason,
      resume_file_id, resume_file_name, resume_file_size, resume_mime_type,
      owner_id, owner_name, owner_avatar, notes, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    applicationCode,
    job.id,
    input.name.trim(),
    (input.phone || '').trim(),
    (input.email || '').trim(),
    (input.expectedSalary || '').trim(),
    input.source ?? 'portal',
    (input.intro || '').trim(),
    input.stage ?? 'new',
    '',
    input.resumeFileId ?? null,
    input.resumeFileName ?? '',
    input.resumeFileSize ?? 0,
    input.resumeMimeType ?? '',
    input.ownerId ?? job.ownerId,
    input.ownerName ?? job.ownerName,
    input.ownerAvatar ?? job.ownerAvatar,
    (input.notes || '').trim(),
    input.createdBy,
    now,
    now,
  )

  if (input.resumeFileId) {
    db.prepare('UPDATE uploaded_files SET candidate_id = ? WHERE id = ?').run(
      id,
      input.resumeFileId,
    )
  }

  return getCandidateDetail(id)!.candidate
}

export function updateCandidate(
  id: string,
  patch: Partial<{
    name: string
    phone: string
    email: string
    expectedSalary: string
    source: CandidateSource
    intro: string
    stage: CandidateStage
    rejectReason: string
    notes: string
    ownerId: number
    ownerName: string
    ownerAvatar: string
    resumeFileId: string | null
    resumeFileName: string
    resumeFileSize: number
    resumeMimeType: string
  }>,
): Candidate | null {
  const existing = getCandidateDetail(id)?.candidate
  if (!existing) return null

  const db = getDb()
  const now = new Date().toISOString()
  const nextStage = patch.stage ?? existing.stage
  const nextRejectReason =
    nextStage === 'rejected'
      ? (patch.rejectReason ?? existing.rejectReason).trim()
      : patch.rejectReason !== undefined
        ? patch.rejectReason.trim()
        : ''

  db.prepare(
    `UPDATE candidates SET
      name = ?, phone = ?, email = ?, expected_salary = ?, source = ?,
      intro = ?, stage = ?, reject_reason = ?, notes = ?,
      owner_id = ?, owner_name = ?, owner_avatar = ?,
      resume_file_id = ?, resume_file_name = ?, resume_file_size = ?, resume_mime_type = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.name !== undefined ? patch.name.trim() : existing.name,
    patch.phone !== undefined ? patch.phone.trim() : existing.phone,
    patch.email !== undefined ? patch.email.trim() : existing.email,
    patch.expectedSalary !== undefined
      ? patch.expectedSalary.trim()
      : existing.expectedSalary,
    patch.source ?? existing.source,
    patch.intro !== undefined ? patch.intro.trim() : existing.intro,
    nextStage,
    nextRejectReason,
    patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    patch.ownerId ?? existing.ownerId,
    patch.ownerName !== undefined ? patch.ownerName.trim() : existing.ownerName,
    patch.ownerAvatar !== undefined ? patch.ownerAvatar : existing.ownerAvatar,
    patch.resumeFileId !== undefined ? patch.resumeFileId : existing.resumeFileId,
    patch.resumeFileName !== undefined
      ? patch.resumeFileName
      : existing.resumeFileName,
    patch.resumeFileSize !== undefined
      ? patch.resumeFileSize
      : existing.resumeFileSize,
    patch.resumeMimeType !== undefined
      ? patch.resumeMimeType
      : existing.resumeMimeType,
    now,
    id,
  )

  return getCandidateDetail(id)?.candidate ?? null
}

export function deleteCandidate(id: string): boolean {
  const db = getDb()
  const info = db.prepare('DELETE FROM candidates WHERE id = ?').run(id)
  return info.changes > 0
}

export function createInterview(
  input: {
    candidateId: string
    roundName: string
    scheduledAt: string
    locationOrLink?: string
    interviewers: Array<UserLite>
    notes?: string
  },
  actor: AuthUser,
): InterviewRecord {
  const db = getDb()
  const detail = getCandidateDetail(input.candidateId)
  if (!detail) {
    throw new Error('候选人不存在')
  }

  const id = `itv_${crypto.randomBytes(8).toString('hex')}`
  const now = new Date().toISOString()
  const interviewerIds = input.interviewers
    .map((u) => Number(u.userid))
    .filter((n) => Number.isInteger(n) && n > 0)

  db.prepare(
    `INSERT INTO interviews (
      id, candidate_id, job_id, round_name, scheduled_at, location_or_link,
      interviewer_ids_json, interviewers_json, status, notes,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    detail.candidate.id,
    detail.candidate.jobId,
    input.roundName.trim() || '一面',
    input.scheduledAt.trim(),
    (input.locationOrLink || '').trim(),
    JSON.stringify(interviewerIds),
    JSON.stringify(input.interviewers),
    'scheduled',
    (input.notes || '').trim(),
    actor.userid,
    now,
    now,
  )

  // 若候选人还在新投递或初筛阶段，自动推进至一面
  if (
    detail.candidate.stage === 'new' ||
    detail.candidate.stage === 'screening'
  ) {
    db.prepare(
      "UPDATE candidates SET stage = 'interview_1', updated_at = ? WHERE id = ?",
    ).run(now, detail.candidate.id)
  } else {
    db.prepare('UPDATE candidates SET updated_at = ? WHERE id = ?').run(
      now,
      detail.candidate.id,
    )
  }

  const row = db
    .prepare('SELECT * FROM interviews WHERE id = ?')
    .get(id) as InterviewRow
  return mapInterviewRow(row)
}

export function updateInterview(
  id: string,
  patch: Partial<{
    status: InterviewStatus
    scheduledAt: string
    locationOrLink: string
    notes: string
  }>,
): InterviewRecord | null {
  const db = getDb()
  const existing = db
    .prepare('SELECT * FROM interviews WHERE id = ?')
    .get(id) as InterviewRow | undefined
  if (!existing) return null

  const now = new Date().toISOString()
  db.prepare(
    `UPDATE interviews SET
      status = ?, scheduled_at = ?, location_or_link = ?, notes = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.status ?? existing.status,
    patch.scheduledAt !== undefined
      ? patch.scheduledAt.trim()
      : existing.scheduled_at,
    patch.locationOrLink !== undefined
      ? patch.locationOrLink.trim()
      : existing.location_or_link,
    patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    now,
    id,
  )

  const updated = db
    .prepare('SELECT * FROM interviews WHERE id = ?')
    .get(id) as InterviewRow
  return mapInterviewRow(updated)
}

export function createEvaluation(
  input: {
    candidateId: string
    interviewId?: string | null
    scoreSkill: number
    scoreCommunication: number
    scoreCulture: number
    recommendation: EvaluationRecommendation
    comment?: string
  },
  actor: AuthUser,
): EvaluationRecord {
  const db = getDb()
  const detail = getCandidateDetail(input.candidateId)
  if (!detail) {
    throw new Error('候选人不存在')
  }

  const id = `evl_${crypto.randomBytes(8).toString('hex')}`
  const now = new Date().toISOString()

  db.prepare(
    `INSERT INTO evaluations (
      id, interview_id, candidate_id, reviewer_id, reviewer_name, reviewer_avatar,
      score_skill, score_communication, score_culture, recommendation, comment,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.interviewId ?? null,
    detail.candidate.id,
    actor.userid,
    actor.nickname,
    actor.avatar ?? '',
    Math.min(5, Math.max(1, Math.round(input.scoreSkill))),
    Math.min(5, Math.max(1, Math.round(input.scoreCommunication))),
    Math.min(5, Math.max(1, Math.round(input.scoreCulture))),
    input.recommendation,
    (input.comment || '').trim(),
    now,
    now,
  )

  if (input.interviewId) {
    db.prepare(
      "UPDATE interviews SET status = 'completed', updated_at = ? WHERE id = ? AND candidate_id = ?",
    ).run(now, input.interviewId, detail.candidate.id)
  }

  db.prepare('UPDATE candidates SET updated_at = ? WHERE id = ?').run(
    now,
    detail.candidate.id,
  )

  const row = db
    .prepare('SELECT * FROM evaluations WHERE id = ?')
    .get(id) as EvaluationRow
  return mapEvaluationRow(row)
}

export function countPendingNewApplicationsForUser(
  userid: number,
  isAdmin: boolean,
): number {
  const db = getDb()
  if (isAdmin) {
    const row = db
      .prepare("SELECT COUNT(*) AS cnt FROM candidates WHERE stage = 'new'")
      .get() as { cnt: number }
    return row.cnt
  }
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM candidates c
       JOIN jobs j ON j.id = c.job_id
       WHERE c.stage = 'new' AND (c.owner_id = ? OR j.owner_id = ?)`,
    )
    .get(userid, userid) as { cnt: number }
  return row.cnt
}

export function getKnownRecruiterUserIds(): Array<number> {
  const db = getDb()
  const ids = new Set<number>()
  const jobOwners = db.prepare('SELECT DISTINCT owner_id FROM jobs').all() as Array<{
    owner_id: number
  }>
  const candOwners = db
    .prepare('SELECT DISTINCT owner_id FROM candidates')
    .all() as Array<{ owner_id: number }>
  for (const r of jobOwners) if (r.owner_id > 0) ids.add(r.owner_id)
  for (const r of candOwners) if (r.owner_id > 0) ids.add(r.owner_id)
  return Array.from(ids)
}

export function getAnalyticsForUser(
  user: AuthUser,
  now?: Date,
): AnalyticsResponse {
  const db = getDb()
  const jobs = listJobs()
  const { items: candidates } = listCandidatesForUser(user)
  const visibleCandidateIds = new Set(candidates.map((c) => c.id))

  const scheduledRows = db
    .prepare(
      "SELECT candidate_id, scheduled_at FROM interviews WHERE status = 'scheduled'",
    )
    .all() as Array<{ candidate_id: string; scheduled_at: string }>

  const scheduledInterviewTimes = scheduledRows
    .filter((r) => visibleCandidateIds.has(r.candidate_id))
    .map((r) => r.scheduled_at)

  return computeAnalyticsData({
    jobs,
    candidates,
    scheduledInterviewTimes,
    now,
  })
}

/** 构造 CSV（兼容 ?format=csv） */
export function buildCandidatesCsv(candidates: Array<Candidate>): string {
  const headers = [
    '投递编号',
    '姓名',
    '应聘职位',
    '所属部门',
    '当前阶段',
    '投递来源',
    '手机号',
    '邮箱',
    '期望薪资',
    '招聘负责人',
    '面试次数',
    '平均评分',
    '最新结论',
    '投递时间',
  ]
  const escapeCsv = (val: string | number | null | undefined) => {
    const s = String(val ?? '')
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
    return s
  }
  const lines = [headers.map(escapeCsv).join(',')]
  for (const c of candidates) {
    lines.push(
      [
        c.applicationCode,
        c.name,
        c.jobTitle,
        c.jobDepartmentName,
        STAGE_LABELS_ZH[c.stage],
        SOURCE_LABELS_ZH[c.source],
        c.phone,
        c.email,
        c.expectedSalary,
        c.ownerName,
        c.interviewCount,
        c.avgScore ?? '',
        c.latestRecommendation
          ? RECOMMENDATION_LABELS_ZH[c.latestRecommendation]
          : '',
        c.createdAt.slice(0, 16).replace('T', ' '),
      ]
        .map(escapeCsv)
        .join(','),
    )
  }
  return `\uFEFF${lines.join('\r\n')}`
}

/**
 * 使用 SheetJS（xlsx）生成双工作表真 Excel（.xlsx）二进制报表：
 * - 工作表 1：「候选人台账」
 * - 工作表 2：「各职位招聘漏斗汇总」
 */
export async function buildRecruitingXlsx(params: {
  candidates: Array<Candidate>
  analytics: AnalyticsResponse
  jobs: Array<Job>
}): Promise<Buffer> {
  const { candidates, analytics, jobs } = params
  const jobMap = new Map(jobs.map((j) => [j.id, j]))

  const candidateAoa: Array<Array<string | number>> = [
    [
      '投递编号',
      '候选人姓名',
      '应聘职位',
      '所属部门',
      '当前阶段',
      '渠道来源',
      '手机号',
      '邮箱',
      '期望薪资',
      '简历附件',
      '招聘负责人',
      '面试次数',
      '面评均分',
      '最新面评结论',
      '投递时间',
      '备注',
    ],
  ]

  for (const c of candidates) {
    candidateAoa.push([
      c.applicationCode,
      c.name,
      c.jobTitle,
      c.jobDepartmentName || '-',
      STAGE_LABELS_ZH[c.stage],
      SOURCE_LABELS_ZH[c.source],
      c.phone || '-',
      c.email || '-',
      c.expectedSalary || '-',
      c.resumeFileName || '未上传',
      c.ownerName || '-',
      c.interviewCount,
      c.avgScore !== null ? c.avgScore : '-',
      c.latestRecommendation
        ? RECOMMENDATION_LABELS_ZH[c.latestRecommendation]
        : '-',
      c.createdAt.slice(0, 16).replace('T', ' '),
      c.notes || '',
    ])
  }

  const funnelAoa: Array<Array<string | number>> = [
    [
      '职位名称',
      '所属部门',
      '工作地点',
      '雇佣类型',
      '薪资范围',
      '职位状态',
      '招聘人数(HC)',
      '总候选人',
      '新投递',
      '初筛通过',
      '一面',
      '复试',
      'Offer',
      '已入职',
      '已淘汰',
      'HC 达成率',
      'Offer 转化率',
    ],
  ]

  for (const row of analytics.jobProgress) {
    const job = jobMap.get(row.jobId)
    funnelAoa.push([
      row.title,
      row.departmentName || '-',
      row.location || '-',
      job ? EMPLOYMENT_TYPE_LABELS_ZH[job.employmentType] : '全职',
      row.salaryRange || '-',
      JOB_STATUS_LABELS_ZH[row.status],
      row.headcount,
      row.totalCandidates,
      row.newCount,
      row.screeningCount,
      row.interview1Count,
      row.interview2Count,
      row.offerCount,
      row.hiredCount,
      row.rejectedCount,
      `${row.hcCompletionRate}%`,
      `${row.offerConversionRate}%`,
    ])
  }

  const mod = (await import('xlsx')) as unknown as Record<string, unknown>
  const XLSX = (mod.default ?? mod) as typeof import('xlsx')

  const wb = XLSX.utils.book_new()

  const wsCandidates = XLSX.utils.aoa_to_sheet(candidateAoa)
  wsCandidates['!cols'] = autoCols(candidateAoa)
  XLSX.utils.book_append_sheet(wb, wsCandidates, '候选人台账')

  const wsFunnel = XLSX.utils.aoa_to_sheet(funnelAoa)
  wsFunnel['!cols'] = autoCols(funnelAoa)
  XLSX.utils.book_append_sheet(wb, wsFunnel, '各职位招聘漏斗汇总')

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return Buffer.from(out)
}
