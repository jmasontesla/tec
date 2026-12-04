import { useReducer, type Dispatch } from 'react';

import type { RosterParseResult } from '@/domain/rosterParser';
import type { PlayerDraft } from '@/domain/types';

import {
  indexTeam,
  initReview,
  reviewReducer,
  reviewStatuses,
  summarizeReview,
  type ReviewAction,
  type ReviewState,
  type ReviewSummary,
  type RowStatus,
} from './reviewModel';

export interface ReviewRows {
  state: ReviewState;
  /** Stable for the life of the review, so rows can be memoised against it. */
  dispatch: Dispatch<ReviewAction>;
  /** `statuses[i]` describes `state.rows[i]`. */
  statuses: RowStatus[];
  summary: ReviewSummary;
}

/**
 * Holds the rows of a roster review and everything derived from them.
 *
 * @param found  what the reader produced - only used to start the review
 * @param onTeam the players already on the team (kept live, so the "already on
 *               the team" marks stay right if the roster changes meanwhile)
 */
export function useReviewRows(found: RosterParseResult, onTeam: readonly PlayerDraft[]): ReviewRows {
  const [state, dispatch] = useReducer(reviewReducer, found, initReview);
  const statuses = reviewStatuses(state.rows, indexTeam(onTeam), state.offerRemoveNumbers);
  return { state, dispatch, statuses, summary: summarizeReview(state.rows, statuses) };
}
