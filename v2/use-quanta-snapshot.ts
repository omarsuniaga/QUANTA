import {useCallback, useEffect, useRef, useState} from 'react';
import {AccessDeniedError, SessionRenewalError, EMPTY_SNAPSHOT, type Snapshot} from './model';
import {loadSnapshot, type QuantaClient} from './repository';

/** Keep the latest authorized snapshot in memory only; ignore superseded requests. */
export function useQuantaSnapshot(client: QuantaClient, onAccessLost: () => void) {
  const [data, setData] = useState<Snapshot>(EMPTY_SNAPSHOT);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [sessionError, setSessionError] = useState(false);
  const [updated, setUpdated] = useState('');
  const latestData = useRef(data);
  const onLost = useRef(onAccessLost);
  onLost.current = onAccessLost;
  const loadId = useRef(0);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    const id = ++loadId.current;
    const currentRequest = () => mounted.current && id === loadId.current;
    setLoading(true);
    // Preserve the previous error and export lock until a successful response.
    try {
      const result = await loadSnapshot(client, latestData.current);
      if (!currentRequest()) return;
      if (latestData.current.ownerId && latestData.current.ownerId !== result.ownerId) onLost.current();
      latestData.current = result;
      setData(result);
      setError('');
      setSessionError(false);
      if(!result.unavailable?.length)setStale(false);
      setUpdated(new Date().toLocaleTimeString('es-DO', {
        hour: '2-digit', minute: '2-digit', timeZone: 'America/Santo_Domingo'
      }));
    } catch (e) {
      if (!currentRequest()) return;
      setSessionError(e instanceof SessionRenewalError);
      if (e instanceof AccessDeniedError) {
        latestData.current = EMPTY_SNAPSHOT;
        setData(EMPTY_SNAPSHOT);
        setUpdated('');
        setStale(false);
        onLost.current();
      } else {
        setStale(!!latestData.current.ownerId);
      }
      setError(e instanceof Error ? e.message : 'No se pudo conectar a QUANTA.');
    } finally {
      if (currentRequest()) setLoading(false);
    }
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; loadId.current++; };
  }, [refresh]);

  return {data, error, loading, stale, sessionError, updated, refresh, mounted};
}
