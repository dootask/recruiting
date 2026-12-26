import { useEffect, useState } from 'react'
import { Paperclip, Upload, X } from 'lucide-react'
import { AppSelect } from '@/components/ui/AppSelect'
import { createCandidateApi } from '@/lib/api'
import { useBackLayer } from '@/lib/back-intercept'
import { formatFileSize } from '@/lib/domain'
import { showToast } from '@/lib/dootask'
import { useLocale } from '@/lib/i18n'
import { useAnimatedPresence } from '@/lib/use-animated-presence'
import type {
  Candidate,
  CandidateSource,
  CandidateStage,
  Job,
} from '@/lib/types'

interface CandidateFormModalProps {
  open: boolean
  jobs: Array<Job>
  defaultJobId?: string
  onClose: () => void
  onCreated: (candidate: Candidate) => void
}

export function CandidateFormModal({
  open,
  jobs,
  defaultJobId,
  onClose,
  onCreated,
}: CandidateFormModalProps) {
  const { t } = useLocale()
  const { rendered, state } = useAnimatedPresence(open, 180)
  useBackLayer(open, onClose)

  const [jobId, setJobId] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [expectedSalary, setExpectedSalary] = useState('')
  const [source, setSource] = useState<CandidateSource>('direct')
  const [stage, setStage] = useState<CandidateStage>('new')
  const [intro, setIntro] = useState('')
  const [notes, setNotes] = useState('')
  const [resumeFile, setResumeFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    const firstOpen = jobs.find((j) => j.status === 'open') ?? jobs[0]
    setJobId(
      defaultJobId && defaultJobId !== 'all'
        ? defaultJobId
        : (firstOpen?.id ?? ''),
    )
    setName('')
    setPhone('')
    setEmail('')
    setExpectedSalary('')
    setSource('direct')
    setStage('new')
    setIntro('')
    setNotes('')
    setResumeFile(null)
  }, [open, jobs, defaultJobId])

  if (!rendered) return null

  const jobOptions = jobs.map((j) => ({
    value: j.id,
    label: `${j.title}${j.departmentName ? ` · ${j.departmentName}` : ''}`,
  }))

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null
    if (!f) {
      setResumeFile(null)
      return
    }
    const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
    if (!['pdf', 'doc', 'docx'].includes(ext)) {
      void showToast('error', t('resumePolicyHint'))
      e.target.value = ''
      return
    }
    if (f.size > 10 * 1024 * 1024) {
      void showToast('error', '简历文件不能超过 10MB')
      e.target.value = ''
      return
    }
    setResumeFile(f)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!jobId) {
      await showToast('warning', '请先选择应聘职位')
      return
    }
    if (!name.trim()) {
      await showToast('warning', '请填写候选人姓名')
      return
    }

    setSaving(true)
    try {
      const fd = new FormData()
      fd.append('jobId', jobId)
      fd.append('name', name.trim())
      fd.append('phone', phone.trim())
      fd.append('email', email.trim())
      fd.append('expectedSalary', expectedSalary.trim())
      fd.append('source', source)
      fd.append('stage', stage)
      fd.append('intro', intro.trim())
      fd.append('notes', notes.trim())
      if (resumeFile) fd.append('resume', resumeFile)

      const res = await createCandidateApi(fd)
      await showToast(
        'success',
        `已录入候选人 ${res.candidate.name}（${res.candidate.applicationCode}）`,
      )
      onCreated(res.candidate)
      onClose()
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setSaving(false)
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
        <div className="flex items-center justify-between border-b border-[var(--separator)] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[var(--text)]">
            {t('addCandidate')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-2)] rc-hover-fill"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col overflow-hidden"
        >
          <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[var(--text-2)]">
                应聘职位 *
              </label>
              <AppSelect
                value={jobId}
                onValueChange={setJobId}
                options={jobOptions}
                placeholder="请选择职位"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-2)]">
                  候选人姓名 *
                </label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="如：林晨"
                  className="rc-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-2)]">
                  期望薪资
                </label>
                <input
                  value={expectedSalary}
                  onChange={(e) => setExpectedSalary(e.target.value)}
                  placeholder="如：35K"
                  className="rc-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-2)]">
                  手机号
                </label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="138-0000-0000"
                  className="rc-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-2)]">
                  邮箱
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="candidate@example.com"
                  className="rc-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-2)]">
                  渠道来源
                </label>
                <AppSelect
                  value={source}
                  onValueChange={(v) => setSource(v as CandidateSource)}
                  options={[
                    { value: 'direct', label: t('source_direct') },
                    { value: 'referral', label: t('source_referral') },
                    { value: 'portal', label: t('source_portal') },
                    { value: 'agency', label: t('source_agency') },
                    { value: 'campus', label: t('source_campus') },
                  ]}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--text-2)]">
                  初始阶段
                </label>
                <AppSelect
                  value={stage}
                  onValueChange={(v) => setStage(v as CandidateStage)}
                  options={[
                    { value: 'new', label: t('stage_new') },
                    { value: 'screening', label: t('stage_screening') },
                    { value: 'interview_1', label: t('stage_interview_1') },
                    { value: 'interview_2', label: t('stage_interview_2') },
                    { value: 'offer', label: t('stage_offer') },
                  ]}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[var(--text-2)]">
                简历附件（可选）
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--separator)] bg-[var(--block-2)] px-3.5 py-2.5 text-xs transition hover:border-[var(--brand)]">
                <div className="flex min-w-0 items-center gap-2">
                  {resumeFile ? (
                    <Paperclip className="h-4 w-4 shrink-0 text-[var(--primary-text)]" />
                  ) : (
                    <Upload className="h-4 w-4 shrink-0 text-[var(--text-3)]" />
                  )}
                  <span className="truncate text-[var(--text)]">
                    {resumeFile
                      ? `${resumeFile.name} (${formatFileSize(resumeFile.size)})`
                      : t('resumePolicyHint')}
                  </span>
                </div>
                <input
                  type="file"
                  accept=".pdf,.doc,.docx"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <span className="shrink-0 rounded-md bg-[var(--fill-button)] px-2 py-1 text-[11px] font-medium text-[var(--text)]">
                  选择文件
                </span>
              </label>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[var(--text-2)]">
                个人简介 / 核心背景
              </label>
              <textarea
                rows={3}
                value={intro}
                onChange={(e) => setIntro(e.target.value)}
                placeholder="工作年限、擅长领域或推荐理由..."
                className="rc-textarea"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[var(--text-2)]">
                HR 内部备注
              </label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="如：到岗时间、沟通记录..."
                className="rc-input"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[var(--separator)] px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-10 md:h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-[var(--fill-button)] px-4 text-sm md:text-[13px] font-medium text-[var(--text)] transition rc-hover-fill"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 md:h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-[var(--brand)] px-4 text-sm md:text-[13px] font-medium text-white transition rc-hover-primary disabled:opacity-60"
            >
              {saving ? t('saving') : t('save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
