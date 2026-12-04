import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { useDb } from '@/db/provider';
import type { ID } from '@/domain/types';

import { GameSessionController, type GameSessionState } from './GameSessionController';

export interface GameSession extends GameSessionState {
  /** Call its methods to act on the game: toggle, countPlay, undo, setPeriod, setStatus, adjust, finish ... */
  controller: GameSessionController;
}

/**
 * Connects a screen to one game. The returned state changes the instant an
 * action is taken; saving happens in the background, in order.
 */
export function useGameSession(gameId: ID): GameSession {
  const db = useDb();
  const controller = useMemo(() => new GameSessionController(db, gameId), [db, gameId]);

  useEffect(() => {
    controller.start();
    return () => controller.dispose();
  }, [controller]);

  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  return { ...state, controller };
}
