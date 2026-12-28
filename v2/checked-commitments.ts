const storageKey = (user: string) => 'quanta-checked-commitments:' + user;

/** Only commitment ids and dates are stored, never names or amounts. */
export function readChecked(user: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(user)) ?? '[]');
    return Array.isArray(value) ? value.filter(x => typeof x === 'string'&&/^[^:]+:\d{4}-\d{2}-\d{2}$/.test(x)) : [];
  } catch { return []; }
}
export function saveChecked(user: string, keys: string[]) {
  try { localStorage.setItem(storageKey(user), JSON.stringify(keys.slice(-200))); } catch { /* storage may be disabled */ }
}
