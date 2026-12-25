import { Star } from 'lucide-react'
import { openUserCardSafe } from '@/lib/dootask'
import { type MessageKey, useLocale } from '@/lib/i18n'
import type {
  CandidateSource,
  CandidateStage,
  EmploymentType,
  EvaluationRecommendation,
  JobStatus,
} from '@/lib/types'

export function StageBadge({
  stage,
  compact = false,
}: {
  stage: CandidateStage
  compact?: boolean
}) {
  const { t } = useLocale()
  const styleMap: Record<CandidateStage, string> = {
    new: 'bg-[var(--info-soft)] text-[var(--info-text)]',
    screening: 'bg-[var(--purple-soft)] text-[var(--purple-text)]',
    interview_1: 'bg-[var(--warning-soft)] text-[var(--warning-text)]',
    interview_2: 'bg-[var(--warning-soft)] text-[var(--warning-text)]',
    offer: 'bg-[var(--primary-soft)] text-[var(--primary-text)]',
    hired: 'bg-[var(--primary-soft)] text-[var(--primary-text)]',
    rejected: 'bg-[var(--danger-soft)] text-[var(--danger-text)]',
  }
  const key = `stage_${stage}` as MessageKey
  return (
    <span
      className={`inline-flex items-center rounded-md font-medium whitespace-nowrap ${
        compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-xs'
      } ${styleMap[stage]}`}
    >
      {t(key)}
    </span>
  )
}

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const { t } = useLocale()
  const styleMap: Record<JobStatus, string> = {
    open: 'bg-[var(--primary-soft)] text-[var(--primary-text)]',
    paused: 'bg-[var(--warning-soft)] text-[var(--warning-text)]',
    closed: 'bg-[var(--fill)] text-[var(--text-3)]',
  }
  const key = `jobStatus_${status}` as MessageKey
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${styleMap[status]}`}
    >
      {t(key)}
    </span>
  )
}

export function EmploymentTypeBadge({ type }: { type: EmploymentType }) {
  const { t } = useLocale()
  const key = `emp_${type}` as MessageKey
  return (
    <span className="inline-flex items-center rounded-md bg-[var(--fill)] px-2 py-0.5 text-xs font-medium text-[var(--text-2)] whitespace-nowrap">
      {t(key)}
    </span>
  )
}

export function SourceBadge({ source }: { source: CandidateSource }) {
  const { t } = useLocale()
  const key = `source_${source}` as MessageKey
  return (
    <span className="inline-flex items-center rounded-md bg-[var(--fill)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-2)] whitespace-nowrap">
      {t(key)}
    </span>
  )
}

export function RecommendationBadge({
  recommendation,
}: {
  recommendation: EvaluationRecommendation
}) {
  const { t } = useLocale()
  const styleMap: Record<EvaluationRecommendation, string> = {
    strong_yes: 'bg-[var(--primary-soft)] text-[var(--primary-text)]',
    recommend: 'bg-[var(--info-soft)] text-[var(--info-text)]',
    undecided: 'bg-[var(--warning-soft)] text-[var(--warning-text)]',
    no: 'bg-[var(--danger-soft)] text-[var(--danger-text)]',
  }
  const key = `rec_${recommendation}` as MessageKey
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${styleMap[recommendation]}`}
    >
      {t(key)}
    </span>
  )
}

export function UserChip({
  userid,
  name,
  avatar,
  size = 'sm',
}: {
  userid?: number
  name: string
  avatar?: string
  size?: 'xs' | 'sm'
}) {
  const initial = (name || '?').trim().slice(0, 1).toUpperCase()
  const clickable = Boolean(userid && userid > 0)
  return (
    <button
      type="button"
      disabled={!clickable}
      onClick={(e) => {
        e.stopPropagation()
        if (userid && userid > 0) void openUserCardSafe(userid)
      }}
      className={`inline-flex items-center gap-1.5 rounded-full bg-[var(--fill-subtle)] pr-2 pl-0.5 py-0.5 text-[var(--text-2)] transition ${
        clickable ? 'rc-hover-fill hover:text-[var(--text)]' : 'cursor-default'
      } ${size === 'xs' ? 'text-[11px]' : 'text-xs'}`}
    >
      {avatar ? (
        <img
          src={avatar}
          alt={name}
          className={`${size === 'xs' ? 'h-4 w-4' : 'h-5 w-5'} rounded-full object-cover shrink-0`}
        />
      ) : (
        <span
          className={`${
            size === 'xs' ? 'h-4 w-4 text-[10px]' : 'h-5 w-5 text-[11px]'
          } inline-flex items-center justify-center rounded-full bg-[var(--primary-soft)] font-semibold text-[var(--primary-text)] shrink-0`}
        >
          {initial}
        </span>
      )}
      <span className="truncate max-w-[110px]">{name || '-'}</span>
    </button>
  )
}

export function StarRating({
  value,
  onChange,
  size = 'sm',
}: {
  value: number
  onChange?: (next: number) => void
  size?: 'xs' | 'sm' | 'md'
}) {
  const iconCls =
    size === 'xs' ? 'h-3 w-3' : size === 'md' ? 'h-5 w-5' : 'h-4 w-4'
  return (
    <div className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = n <= Math.round(value)
        if (!onChange) {
          return (
            <Star
              key={n}
              className={`${iconCls} ${
                filled
                  ? 'fill-[var(--warning)] text-[var(--warning)]'
                  : 'text-[var(--text-4)]'
              }`}
            />
          )
        }
        return (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            className="p-0.5 transition hover:scale-110"
            aria-label={`${n} stars`}
          >
            <Star
              className={`${iconCls} ${
                filled
                  ? 'fill-[var(--warning)] text-[var(--warning)]'
                  : 'text-[var(--text-4)]'
              }`}
            />
          </button>
        )
      })}
    </div>
  )
}
