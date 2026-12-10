import type { ReactNode } from 'react'
import type { CompanySummary } from '../tracker'
import { AnimatedNumber } from './AnimatedNumber'
import { formatDate } from '../ui'
import type { Progress, Question, TrackerState } from '../types'

export type RecentSolved = { question: Question; progress: Progress }
export type Stats = { total: number; done: number; attempts: number; confident: number; redo: number }

type Props = {
  state: TrackerState
  stats: Stats
  recent: RecentSolved[]
  companies: CompanySummary[]
  navigate: (path: string) => void
}

type Slice = { label: string; value: number; color: string }

function Breakdown({ title, total, slices, big }: { title: string; total: number; slices: Slice[]; big?: ReactNode }) {
  return (
    <section className="panel dash-card" aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
        <span className="muted"><AnimatedNumber value={total} /> questions</span>
      </div>
      {big && (
        <div className="big-number">
          <strong>{big}</strong>
        </div>
      )}
      <div className="stack-bar" role="img" aria-label={slices.map((slice) => `${slice.label} ${slice.value}`).join(', ')}>
        {slices
          .filter((slice) => slice.value > 0)
          .map((slice) => (
            <span key={slice.label} style={{ flex: slice.value, background: slice.color }} />
          ))}
      </div>
      <div className="legend">
        {slices.map((slice) => (
          <span className="legend-row" key={slice.label}>
            <i style={{ background: slice.color }} />
            {slice.label}
            <strong><AnimatedNumber value={slice.value} /></strong>
          </span>
        ))}
      </div>
    </section>
  )
}

export function Dashboard({ state, stats, recent, companies, navigate }: Props) {
  const remaining = Math.max(stats.total - stats.done, 0)
  const percent = stats.total ? Math.round((stats.done / stats.total) * 100) : 0
  const difficulty = Object.values(state.questions).reduce(
    (counts, question) => ({ ...counts, [question.difficulty]: counts[question.difficulty] + 1 }),
    { Easy: 0, Medium: 0, Hard: 0, Unknown: 0 } as Record<Question['difficulty'], number>,
  )
  const lists = Math.max(Object.keys(state.lists).length - 2, 0)

  const cards = [
    { label: 'Solved', value: (<><AnimatedNumber value={stats.done} />/<AnimatedNumber value={stats.total} /></>) },
    { label: 'Total solves', value: <AnimatedNumber value={stats.attempts} /> },
    { label: 'High confidence', value: <AnimatedNumber value={stats.confident} /> },
    { label: 'To redo', value: <AnimatedNumber value={stats.redo} /> },
    { label: 'Lists', value: <AnimatedNumber value={lists} /> },
  ]

  return (
    <>
      <section className="stats stagger" aria-label="Totals">
        {cards.map((card) => (
          <div className="stat" key={card.label}>
            <span>{card.label}</span>
            <strong>{card.value}</strong>
          </div>
        ))}
      </section>

      <div className="dash-split">
        <Breakdown
          title="Completion"
          total={stats.total}
          big={<AnimatedNumber value={percent} format={(n) => `${n}%`} />}
          slices={[
            { label: 'Done', value: stats.done, color: 'var(--success)' },
            { label: 'Remaining', value: remaining, color: 'var(--border-strong)' },
          ]}
        />
        <Breakdown
          title="Difficulty mix"
          total={stats.total}
          slices={[
            { label: 'Easy', value: difficulty.Easy, color: 'var(--easy)' },
            { label: 'Medium', value: difficulty.Medium, color: 'var(--medium)' },
            { label: 'Hard', value: difficulty.Hard, color: 'var(--hard)' },
            { label: 'Unknown', value: difficulty.Unknown, color: 'var(--unknown)' },
          ]}
        />
      </div>

      <div className="dash-split">
        <section className="panel" aria-label="Companies">
          <div className="section-head">
            <h2>Companies</h2>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => navigate('/companies')}>
              All companies
            </button>
          </div>
          <div className="simple-list stagger">
            {companies.slice(0, 6).map((company) => (
              <button type="button" className="simple-row" key={company.slug} onClick={() => navigate(`/company/${company.slug}`)}>
                <strong>{company.name}</strong>
                <small>
                  {company.listIds.length} list{company.listIds.length === 1 ? '' : 's'} · {company.done}/{company.questionIds.length} done
                </small>
              </button>
            ))}
            {companies.length === 0 && <p className="empty-copy" style={{ padding: '4px 22px 18px' }}>Import a company-wise repo to see companies here.</p>}
          </div>
        </section>

        <section className="panel" aria-label="Recently solved">
          <div className="section-head">
            <h2>Recently solved</h2>
            {recent.length > 0 && <span className="muted">{recent.length}</span>}
          </div>
          <div className="simple-list stagger">
            {recent.map((item) => (
              <div className="simple-row" key={`${item.question.id}-${item.progress.lastDoneAt}`}>
                <strong>{item.question.title}</strong>
                <small>{formatDate(item.progress.lastDoneAt)}</small>
              </div>
            ))}
            {recent.length === 0 && <p className="empty-copy" style={{ padding: '4px 22px 18px' }}>Nothing solved yet. Tick a question below to start.</p>}
          </div>
        </section>
      </div>
    </>
  )
}
