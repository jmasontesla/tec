import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { Keyboard, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView, type View } from 'react-native';

import { Spacing } from '@/constants/theme';

/** Breathing room kept between the focused row and the edge of what is visible. */
const MARGIN = Spacing.md;

export interface KeepFocusedVisible {
  /** Put on a View that fills exactly the area the list scrolls in. */
  viewportRef: RefObject<View | null>;
  scrollRef: RefObject<ScrollView | null>;
  /** Pass to the ScrollView (with `scrollEventThrottle={16}`). */
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Pass to the viewport View's `onLayout`: the visible area changes size when the keyboard opens. */
  onViewportLayout: () => void;
  /** Call when a text field gets the cursor, with the View of its row. */
  onFieldFocus: (row: View | null) => void;
  /** Call when a text field loses the cursor, with the View of its row. */
  onFieldBlur: (row: View | null) => void;
}

/**
 * Keeps the row being typed in visible in a long, scrolling form.
 *
 * With 40 rows of text fields, the one the coach taps is often exactly where
 * the keyboard is about to appear. Whenever a field gets the cursor, the
 * keyboard opens, or the visible area changes size, this measures the focused
 * row on screen and scrolls just enough to bring it fully into view. A row
 * that is already visible is left where it is.
 *
 * Every function returned keeps one identity for the life of the screen
 * (hence the useCallbacks): the rows are memoised against them, and a new
 * identity would re-render the whole list on every keystroke.
 */
export function useKeepFocusedVisible(): KeepFocusedVisible {
  const viewportRef = useRef<View | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const focusedRow = useRef<View | null>(null);
  const scrollY = useRef(0);
  /** Top edge of the on-screen keyboard in window coordinates, or null while it is closed. */
  const keyboardTop = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revealSoon = useCallback((delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const row = focusedRow.current;
      const viewport = viewportRef.current;
      const scroll = scrollRef.current;
      if (!row || !viewport || !scroll) return;
      viewport.measureInWindow((_vx, viewportY, _vw, viewportHeight) => {
        row.measureInWindow((_x, rowY, _w, rowHeight) => {
          if (!rowHeight || !viewportHeight) return;
          const top = viewportY + MARGIN;
          let bottom = viewportY + viewportHeight - MARGIN;
          // Belt and braces for layouts where the keyboard covers the list instead of shrinking it.
          if (keyboardTop.current != null) bottom = Math.min(bottom, keyboardTop.current - MARGIN);
          if (rowY + rowHeight > bottom) {
            scroll.scrollTo({ y: scrollY.current + (rowY + rowHeight - bottom), animated: true });
          } else if (rowY < top) {
            scroll.scrollTo({ y: Math.max(0, scrollY.current - (top - rowY)), animated: true });
          }
        });
      });
    }, delay);
  }, []);

  const cancelPending = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    focusedRow.current = null;
  }, []);

  useEffect(() => {
    // The layout settles a moment after the keyboard reports its final position.
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      keyboardTop.current = event.endCoordinates.screenY;
      revealSoon(60);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
    });
    return () => {
      shown.remove();
      hidden.remove();
      cancelPending();
    };
  }, [revealSoon, cancelPending]);

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.current = event.nativeEvent.contentOffset.y;
  }, []);

  const onViewportLayout = useCallback(() => {
    if (focusedRow.current) revealSoon(60);
  }, [revealSoon]);

  const onFieldFocus = useCallback(
    (row: View | null) => {
      focusedRow.current = row;
      // When the keyboard is already open nothing else will trigger a check.
      if (row) revealSoon(120);
    },
    [revealSoon]
  );

  const onFieldBlur = useCallback((row: View | null) => {
    // Without this, dragging the list to dismiss the keyboard would snap back to the last row typed in.
    if (focusedRow.current === row) focusedRow.current = null;
  }, []);

  return { viewportRef, scrollRef, onScroll, onViewportLayout, onFieldFocus, onFieldBlur };
}
