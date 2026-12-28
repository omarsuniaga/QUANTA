import React, { useEffect, useId, useRef, useState } from 'react';

const FOCUSABLE = 'button,input,select,textarea,a[href],[tabindex]';

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden],[inert]'));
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
        event.preventDefault(); event.stopPropagation();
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
    const containFocus=(event: FocusEvent)=>{if(!dialog.contains(event.target as Node)) (focusableIn(dialog)[0]??dialog).focus();};
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin',containFocus);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin',containFocus);
      const canRestore=!!opener?.isConnected&&!opener.matches(':disabled')&&!opener.closest('[hidden],[inert]')&&opener!==document.body;
      if(canRestore)opener!.focus({preventScroll:true});
      // The original button may disappear on archive or become disabled on confirmation.
      // A stable, programmatically focusable heading is the next safe reading position.
      if(!canRestore||document.activeElement!==opener){
        document.querySelector<HTMLElement>('[data-quanta-view-heading]')?.focus({preventScroll:true});
      }
    };
  }, [opener]);

  return <div className="qv2-modal-backdrop">
    <div ref={root} className="qv2-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>
  </div>;
}
