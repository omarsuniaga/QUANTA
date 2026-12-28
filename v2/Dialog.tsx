import React, { useEffect, useId, useRef, useState } from 'react';

const FOCUSABLE = 'button,input,select,textarea,a[href],[tabindex]';

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled'));
}

type Props = { title: string; onClose: () => void; busy?: boolean; children: React.ReactNode };

/** Modal that keeps keyboard focus inside, closes with Escape and gives focus back to its opener. */
export default function Dialog({ title, onClose, busy = false, children }: Props) {
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  // Read during the first render: autoFocus moves the focus before effects run.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const latest = useRef({ onClose, busy });
  latest.current = { onClose, busy };

  useEffect(() => {
    const dialog = root.current;
    if (!dialog) return;
    if (!dialog.contains(document.activeElement)) dialog.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (!latest.current.busy) latest.current.onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusableIn(dialog!);
      if (!items.length) { event.preventDefault(); dialog!.focus(); return; }
      const first = items[0], last = items[items.length - 1], active = document.activeElement;
      const outside = !dialog!.contains(active) || active === dialog;
      if (event.shiftKey && (outside || active === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (outside || active === last)) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);

  return <div className="qv2-modal-backdrop">
    <div ref={root} className="qv2-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>
  </div>;
}
