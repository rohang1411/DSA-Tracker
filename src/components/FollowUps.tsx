import { useState } from 'react'
import clsx from 'clsx'
import { Check, ExternalLink } from 'lucide-react'
import { companyLabel, followUpsFor, reportContext, type FeedIndex, type FeedVariation } from '../feed'
import type { Progress } from '../types'

type Props = {
  feed: FeedIndex | undefined
  questionId: string
  title: string
  progress: Progress
  onToggle: (questionId: string, variationId: string) => void
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const Sources = ({ variation }: { variation: FeedVariation }) => (
  <ul className="followup-sources">
    {variation.reports.map((report) => (
      <li key={report.url}>
        <a href={report.url} target="_blank" rel="noreferrer noopener">
          {report.domain || 'source'}
          <ExternalLink size={11} />
        </a>
        <span>{reportContext(report)}</span>
      </li>
    ))}
  </ul>
)

/**
 * "Asked in interviews" section of the details drawer. Renders nothing at all when the feed has nothing for this
 * question: no heading, no placeholder.
 */
export function FollowUps({ feed, questionId, title, progress, onToggle }: Props) {
  const [company, setCompany] = useState('')
  const [showUnconfirmed, setShowUnconfirmed] = useState(false)
  // A chosen company may not exist for the next question; fall back to everyone instead of an empty section.
  const unfiltered = followUpsFor(feed, questionId, { showUnconfirmed })
  if (!unfiltered) return null
  const known = unfiltered.companies.some((item) => item.company === company)
  const view = (known && company ? followUpsFor(feed, questionId, { company, showUnconfirmed }) : null) ?? unfiltered
  const activeCompany = view === unfiltered ? '' : company

  return (
    <div className="details-section followups" data-testid="followups">
      <h3>Asked in interviews</h3>
      <p className="followups-summary">
        {plural(view.reports, 'report')}
        {view.sources > 0 && <> from {plural(view.sources, 'source')}</>}
        {view.companies.length > 0 && ` · ${view.companies.slice(0, 3).map((item) => `${companyLabel(item.company)} ${item.reports}`).join(' · ')}`}
      </p>

      {unfiltered.companies.length > 1 && (
        <div className="topic-list" role="group" aria-label="Filter follow-ups by company">
          {[{ company: '', reports: 0 }, ...unfiltered.companies].map((item) => (
            <button
              type="button"
              key={item.company || 'all'}
              className={clsx('chip', item.company === activeCompany && 'is-on')}
              aria-pressed={item.company === activeCompany}
              onClick={() => setCompany(item.company)}
            >
              {item.company ? companyLabel(item.company) : 'All'}
            </button>
          ))}
        </div>
      )}

      {view.followUps.length > 0 && (
        <ul className="followup-list stagger" aria-label={`Follow-ups reported for ${title}`}>
          {view.followUps.map((variation) => {
            const practised = Boolean(progress.followUps?.[variation.id]?.done)
            return (
              <li key={variation.id} className={clsx('followup', practised && 'practised')}>
                <button
                  type="button"
                  className={clsx('done-toggle', practised && 'checked')}
                  aria-label={`${practised ? 'Unmark' : 'Mark'} follow-up as practised: ${variation.statement}`}
                  aria-pressed={practised}
                  onClick={() => onToggle(questionId, variation.id)}
                >
                  <Check size={14} strokeWidth={3} />
                </button>
                <div className="followup-body">
                  <p>{variation.statement}</p>
                  {(variation.deltaTags.length > 0 || variation.deltaText) && (
                    <div className="followup-delta">
                      {variation.deltaTags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}
                      {variation.deltaText && <span className="muted">{variation.deltaText}</span>}
                    </div>
                  )}
                  <Sources variation={variation} />
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {view.unconfirmed > 0 && (
        <p className="followups-note">
          {plural(view.unconfirmed, 'follow-up')} not confirmed yet.{' '}
          <button type="button" className="chip" onClick={() => setShowUnconfirmed(true)}>Show</button>
        </p>
      )}
      {showUnconfirmed && unfiltered.followUps.length > 0 && (
        <p className="followups-note">
          These follow-ups are unconfirmed.{' '}
          <button type="button" className="chip" onClick={() => setShowUnconfirmed(false)}>Hide</button>
        </p>
      )}

      {view.rewordings.length > 0 && (
        <details className="followup-rewordings">
          <summary>Also worded as ({view.rewordings.length})</summary>
          {view.rewordings.map((variation) => (
            <div key={variation.id} className="followup-body">
              <p>{variation.statement}</p>
              <Sources variation={variation} />
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
