import { createInitialState } from './data'
import { normalizeQuestionMetadata } from './normalizers'
import type { TrackerState } from './types'

const storageKey = 'dsa-tracker-state-v1'

export const loadState = (): TrackerState => {
  if (typeof window === 'undefined') {
    return createInitialState()
  }

  try {
    const stored = window.localStorage.getItem(storageKey)
    if (!stored) {
      return createInitialState()
    }

    const parsed = JSON.parse(stored) as TrackerState
    const fallback = createInitialState()

    const state = {
      ...fallback,
      ...parsed,
      questions: { ...fallback.questions, ...parsed.questions },
      lists: { ...fallback.lists, ...parsed.lists },
      progress: { ...fallback.progress, ...parsed.progress },
      settings: {
        ...fallback.settings,
        ...parsed.settings,
        googleSheets: {
          ...fallback.settings.googleSheets,
          ...parsed.settings?.googleSheets,
        },
        enabledPlatforms: {
          ...fallback.settings.enabledPlatforms,
          ...parsed.settings?.enabledPlatforms,
        },
      },
    }

    return {
      ...state,
      questions: Object.fromEntries(
        Object.entries(state.questions).map(([id, question]) => [id, normalizeQuestionMetadata(question)]),
      ),
    }
  } catch {
    return createInitialState()
  }
}

export const saveState = (state: TrackerState) => {
  window.localStorage.setItem(storageKey, JSON.stringify(state))
}

export const resetState = () => {
  window.localStorage.removeItem(storageKey)
}
