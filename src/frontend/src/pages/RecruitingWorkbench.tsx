import { useCallback, useEffect, useState } from 'react'
import { Briefcase, FileSpreadsheet, Plus } from 'lucide-react'
import { AnalyticsView } from '@/components/AnalyticsView'
import { CandidateDetailDrawer } from '@/components/CandidateDetailDrawer'
import { CandidateFormModal } from '@/components/CandidateFormModal'
import { CandidatesView } from '@/components/CandidatesView'
import { JobFormModal } from '@/components/JobFormModal'
import { JobsView } from '@/components/JobsView'
import {
  ShareEmbedModal,
  type ShareEmbedTarget,
} from '@/components/ShareEmbedModal'
import {
  createExportShortLinkApi,
  fetchAnalytics,
  fetchCandidates,
  fetchDepartments,
  fetchJobs,
  fetchMe,
} from '@/lib/api'
import { downloadDooTaskFile, showToast, useDooTask } from '@/lib/dootask'
import { buildRecruitingXlsxBase64 } from '@/lib/export'
import { useLocale } from '@/lib/i18n'
import type {
  AnalyticsResponse,
  Candidate,
  CandidateSource,
  CandidateStage,
  DepartmentLite,
  Job,
  MeResponse,
  StageCountMap,
} from '@/lib/types'

type ActiveTab = 'candidates' | 'jobs' | 'analytics'

const EMPTY_STAGE_COUNTS: StageCountMap = {
  new: 0,
  screening: 0,
  interview_1: 0,
  interview_2: 0,
  offer: 0,
  hired: 0,
  rejected: 0,
}

export function RecruitingWorkbench() {
  const { t } = useLocale()
  const { status: hostStatus } = useDooTask()

  const [tab, setTab] = useState<ActiveTab>('candidates')
  const [me, setMe] = useState<MeResponse | null>(null)
  const [departments, setDepartments] = useState<Array<DepartmentLite>>([])
  const [jobs, setJobs] = useState<Array<Job>>([])
  const [candidates, setCandidates] = useState<Array<Candidate>>([])
  const [stageCounts, setStageCounts] =
    useState<StageCountMap>(EMPTY_STAGE_COUNTS)
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null)

  const [loadingJobs, setLoadingJobs] = useState(true)
  const [loadingCandidates, setLoadingCandidates] = useState(true)
  const [loadingAnalytics, setLoadingAnalytics] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  // 候选人筛选状态
  const [jobFilter, setJobFilter] = useState('all')
  const [stageFilter, setStageFilter] = useState<CandidateStage | 'all'>('all')
  const [sourceFilter, setSourceFilter] = useState<CandidateSource | 'all'>(
    'all',
  )
  const [keyword, setKeyword] = useState('')

  // 抽屉与弹窗
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(
    null,
  )
  const [candidateModalOpen, setCandidateModalOpen] = useState(false)
  const [jobModalOpen, setJobModalOpen] = useState(false)
  const [editingJob, setEditingJob] = useState<Job | null>(null)
  const [shareTarget, setShareTarget] = useState<ShareEmbedTarget | null>(null)

  // 消费机器人深链参数 (?candidateId=...&tab=...) 后立即用 replaceState 清除，保留 theme / lang
  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const deepCandidateId = url.searchParams.get('candidateId')
    const deepTab = url.searchParams.get('tab')
    let changed = false
    if (deepCandidateId) {
      setTab('candidates')
      setSelectedCandidateId(deepCandidateId)
      url.searchParams.delete('candidateId')
      changed = true
    }
    if (
      deepTab === 'candidates' ||
      deepTab === 'jobs' ||
      deepTab === 'analytics'
    ) {
      setTab(deepTab)
      url.searchParams.delete('tab')
      changed = true
    }
    if (changed) {
      window.history.replaceState({}, '', url.pathname + url.search + url.hash)
    }
  }, [])

  // 加载身份与组织部门
  useEffect(() => {
    if (hostStatus === 'loading') return
    let cancelled = false
    void fetchMe()
      .then((res) => {
        if (!cancelled) setMe(res)
      })
      .catch(() => {})
    void fetchDepartments()
      .then((res) => {
        if (!cancelled) setDepartments(res.items ?? [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [hostStatus, refreshKey])

  // 加载职位列表
  const loadJobs = useCallback(async () => {
    setLoadingJobs(true)
    try {
      const res = await fetchJobs()
      setJobs(res.items ?? [])
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setLoadingJobs(false)
    }
  }, [])

  // 加载候选人列表
  const loadCandidates = useCallback(async () => {
    setLoadingCandidates(true)
    try {
      const res = await fetchCandidates({
        jobId: jobFilter,
        stage: stageFilter,
        source: sourceFilter,
        keyword,
      })
      setCandidates(res.items ?? [])
      setStageCounts(res.stageCounts ?? EMPTY_STAGE_COUNTS)
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setLoadingCandidates(false)
    }
  }, [jobFilter, stageFilter, sourceFilter, keyword])

  // 加载招聘分析
  const loadAnalytics = useCallback(async () => {
    setLoadingAnalytics(true)
    try {
      const res = await fetchAnalytics()
      setAnalytics(res)
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setLoadingAnalytics(false)
    }
  }, [])

  useEffect(() => {
    if (hostStatus === 'loading') return
    void loadJobs()
  }, [hostStatus, loadJobs, refreshKey])

  useEffect(() => {
    if (hostStatus === 'loading') return
    void loadCandidates()
  }, [hostStatus, loadCandidates, refreshKey])

  useEffect(() => {
    if (hostStatus === 'loading' || tab !== 'analytics') return
    void loadAnalytics()
  }, [hostStatus, tab, loadAnalytics, refreshKey])

  const triggerRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1)
  }, [])

  const handleExportExcel = async () => {
    setExporting(true)
    try {
      const [allCandRes, allJobsRes, freshAnalytics] = await Promise.all([
        fetchCandidates(),
        fetchJobs(),
        fetchAnalytics(),
      ])
      const allCandidates = allCandRes.items ?? []
      const allJobs = allJobsRes.items ?? []
      const dateStr = new Date().toISOString().slice(0, 10)
      const filename = `recruiting-report-${dateStr}.xlsx`
      const contentBase64 = buildRecruitingXlsxBase64({
        candidates: allCandidates,
        analytics: freshAnalytics,
        jobs: allJobs,
      })
      const res = await createExportShortLinkApi({
        filename,
        contentBase64,
        count: allCandidates.length,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })
      await downloadDooTaskFile(res.url, res.filename)
      await showToast('success', `已导出 ${allCandidates.length} 位候选人招聘漏斗报表`)
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setExporting(false)
    }
  }

  const tabs: Array<{ id: ActiveTab; label: string }> = [
    { id: 'candidates', label: t('tabCandidates') },
    { id: 'jobs', label: t('tabJobs') },
    { id: 'analytics', label: t('tabAnalytics') },
  ]

  const pendingNewBadge = stageCounts.new || me?.pendingNewCount || 0

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--canvas)]">
      {/* 通透无边框顶栏：左侧 28x28 主题绿图标 + 标题 + 桌面端分段 Tab，右侧主 CTA */}
      <header
        className="flex shrink-0 items-center gap-3 bg-transparent"
        style={{
          paddingTop: 'var(--capsule-top, 12px)',
          paddingBottom: '10px',
          paddingLeft: '16px',
          paddingRight: 'var(--capsule-inset, 16px)',
          minHeight:
            'calc(var(--capsule-top, 12px) + var(--capsule-height, 30px) + 10px)',
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Briefcase className="h-4 w-4" />
            </span>
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
              {t('appTitle')}
            </h1>
          </div>

          {/* 桌面端统一分段胶囊轨 */}
          <nav className="hidden items-center gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5 md:inline-flex">
            {tabs.map((item) => {
              const active = tab === item.id
              const badgeCount =
                item.id === 'candidates' ? pendingNewBadge : 0
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex h-[28px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[13px] transition-all duration-150 ${
                    active
                      ? 'bg-[var(--segment)] font-semibold text-foreground shadow-xs'
                      : 'font-medium text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{item.label}</span>
                  {badgeCount > 0 && (
                    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--primary-soft)] px-1 text-[11px] font-semibold leading-none tabular-nums text-[var(--primary-text)]">
                      {badgeCount}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </div>

        {/* 右侧主 CTA：胶囊形主题绿按钮 */}
        {tab === 'jobs' ? (
          <button
            type="button"
            onClick={() => {
              setEditingJob(null)
              setJobModalOpen(true)
            }}
            className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition rc-hover-primary md:h-8"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('createJob')}</span>
            <span className="sm:hidden">{t('createJobShort')}</span>
          </button>
        ) : tab === 'analytics' ? (
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportExcel}
            className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition rc-hover-primary disabled:opacity-60 md:h-8"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('exportExcel')}</span>
            <span className="sm:hidden">{t('exportExcelShort')}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCandidateModalOpen(true)}
            className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition rc-hover-primary md:h-8"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t('addCandidate')}</span>
            <span className="sm:hidden">{t('addCandidateShort')}</span>
          </button>
        )}
      </header>

      {/* 移动端 <768px 一级 Tab 横排分段胶囊轨（外层透明无边框） */}
      <div className="bg-transparent px-4 pb-1.5 md:hidden">
        <div className="flex items-center gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5">
          {tabs.map((item) => {
            const active = tab === item.id
            const badgeCount = item.id === 'candidates' ? pendingNewBadge : 0
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex h-[28px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-[13px] transition-all duration-150 ${
                  active
                    ? 'bg-[var(--segment)] font-semibold text-foreground shadow-xs'
                    : 'font-medium text-muted-foreground'
                }`}
              >
                <span className="truncate">{item.label}</span>
                {badgeCount > 0 && (
                  <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--primary-soft)] px-1 text-[11px] font-semibold leading-none tabular-nums text-[var(--primary-text)]">
                    {badgeCount}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 一级视图切换区 */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden pt-4">
        {tab === 'candidates' && (
          <CandidatesView
            candidates={candidates}
            stageCounts={stageCounts}
            jobs={jobs}
            loading={loadingCandidates}
            jobFilter={jobFilter}
            stageFilter={stageFilter}
            sourceFilter={sourceFilter}
            keyword={keyword}
            onJobFilterChange={setJobFilter}
            onStageFilterChange={setStageFilter}
            onSourceFilterChange={setSourceFilter}
            onKeywordChange={setKeyword}
            onResetFilters={() => {
              setJobFilter('all')
              setStageFilter('all')
              setSourceFilter('all')
              setKeyword('')
            }}
            onSelectCandidate={setSelectedCandidateId}
            onRefresh={triggerRefresh}
          />
        )}

        {tab === 'jobs' && (
          <JobsView
            jobs={jobs}
            loading={loadingJobs}
            onEditJob={(job) => {
              setEditingJob(job)
              setJobModalOpen(true)
            }}
            onShareTarget={setShareTarget}
            onViewJobCandidates={(jid) => {
              setJobFilter(jid)
              setTab('candidates')
            }}
            onRefresh={triggerRefresh}
          />
        )}

        {tab === 'analytics' && (
          <AnalyticsView
            analytics={analytics}
            loading={loadingAnalytics}
            exporting={exporting}
            onExportExcel={handleExportExcel}
          />
        )}
      </main>

      {/* 抽屉与弹窗 */}
      <CandidateDetailDrawer
        candidateId={selectedCandidateId}
        currentUser={me?.user}
        onClose={() => setSelectedCandidateId(null)}
        onChanged={triggerRefresh}
      />

      <CandidateFormModal
        open={candidateModalOpen}
        jobs={jobs}
        defaultJobId={jobFilter}
        onClose={() => setCandidateModalOpen(false)}
        onCreated={(c) => {
          triggerRefresh()
          setSelectedCandidateId(c.id)
        }}
      />

      <JobFormModal
        open={jobModalOpen}
        editingJob={editingJob}
        departments={departments}
        currentUser={me?.user}
        onClose={() => setJobModalOpen(false)}
        onSaved={triggerRefresh}
      />

      <ShareEmbedModal
        target={shareTarget}
        onClose={() => setShareTarget(null)}
      />
    </div>
  )
}
