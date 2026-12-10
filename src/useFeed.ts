import { useEffect, useState } from 'react'
import type { FeedIndex } from './feed'

/** localStorage flag that turns on the synthetic feed in dev builds. */
export const FEED_FIXTURE_FLAG = 'dsa-tracker:feed-fixture'

/**
 * The parsed interview feed, or `undefined` while there is none. Today nothing is loaded in production, so the
 * app behaves exactly as before; the loader (conditional manifest request, shard cache) plugs in here later.
 * In dev builds the synthetic fixture can be switched on with `localStorage['dsa-tracker:feed-fixture'] = '1'`.
 */
export function useFeed(): FeedIndex | undefined {
  const [feed, setFeed] = useState<FeedIndex | undefined>()
  useEffect(() => {
    if (!import.meta.env.DEV) return
    let cancelled = false
    try {
      if (localStorage.getItem(FEED_FIXTURE_FLAG) !== '1') return
    } catch {
      return
    }
    void Promise.all([import('./feed'), import('./feedFixture')]).then(([feedModule, fixture]) => {
      if (!cancelled) setFeed(feedModule.buildFeedIndex(feedModule.parseFeedShard(fixture.feedFixtureShard)))
    })
    return () => {
      cancelled = true
    }
  }, [])
  return feed
}
