/** Navigation gestures intentionally follow the visible mobile tabs, without wrapping. */
export const primaryViews = ['overview', 'income', 'expenses', 'plans'] as const;
export type PrimaryView = typeof primaryViews[number];
export type SwipePoint = { x: number; y: number; at: number };

export function swipeDestination(view: string, start: SwipePoint, end: SwipePoint): PrimaryView | null {
  const index = primaryViews.findIndex(item => item === view);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const duration = end.at - start.at;
  if (index < 0 || duration < 0 || duration > 900 || Math.abs(dx) < 72 ||
      Math.abs(dx) < Math.abs(dy) * 1.5) return null;
  return primaryViews[index + (dx < 0 ? 1 : -1)] ?? null;
}

/** Don't turn gestures in controls, dialogs, or horizontal scrollers into navigation. */
export function canStartSwipe(target: EventTarget | null, root: HTMLElement, x: number, width: number): boolean {
  if (!(target instanceof Element) || x < 25 || x > width - 25 ||
      target.closest('button,a,input,select,textarea,label,[contenteditable="true"],[role="dialog"],.qv2-modal-backdrop,[data-no-swipe]'))
    return false;
  for (let element: Element | null = target; element && element !== root; element = element.parentElement) {
    if (element.scrollWidth > element.clientWidth &&
        ['auto', 'scroll'].includes(getComputedStyle(element).overflowX)) return false;
  }
  return true;
}

export function pageScroller(): HTMLElement {
  return (document.scrollingElement ?? document.documentElement) as HTMLElement;
}
