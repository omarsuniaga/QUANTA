import React from 'react';
import { CategoryIcon } from './category-visual';
import { money } from './model';
import type { MonthCommitment } from './cash-calendar';

/** Commitments whose window already ended. QUANTA cannot tell if they were paid, so it asks. */
export default function PendingCommitments({ items, onCheck }: { items: MonthCommitment[]; onCheck: (key: string) => void }) {
  if (!items.length) return null;
  return <div className="qv2-list" role="group" aria-label="Compromisos por comprobar">
    {items.map(({ r, key, start, end }) => <div className="qv2-row" key={key}>
      <CategoryIcon category={r.name} kind={r.direction} />
      <div className="qv2-row-info">
        <strong>{r.name}</strong>
        <span>Previsto {start}{end !== start ? ' a ' + end : ''}</span>
        <small className="qv2-badge pending">{r.direction === 'income' ? 'Cobro por comprobar' : 'Pago por comprobar'}</small>
      </div>
      <div className="qv2-evidence-right">
        <strong>{r.amount_minor === null ? 'Por confirmar' : money(r.amount_minor, r.currency)}</strong>
        <button className="qv2-small" aria-label={'Marcar ' + r.name + ' como comprobado'} onClick={() => onCheck(key)}>Ya lo comprobé</button>
      </div>
    </div>)}
    <p className="qv2-note">Su fecha ya pasó. Marcarlo solo lo quita de esta lista en este dispositivo; no registra un pago ni un cobro.</p>
  </div>;
}
