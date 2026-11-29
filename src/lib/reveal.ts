/*
 * Show number: an admin's phone never holds players' full numbers (the server sends the last 4 digits). To call a
 * checked-in player the admin asks for that one number; the server checks, logs who asked (HQ sees it on the Team page)
 * and answers. Kept in memory for this page only, so the same number isn't asked for (and logged) twice in a row.
 */
import { useCallback, useEffect, useState } from 'react';

const known = new Map<string, string>();
const key = (storeId: string, playerId: string) => `${storeId}/${playerId}`;

export async function revealPhone(storeId: string, playerId: string): Promise<string> {
  const have = known.get(key(storeId, playerId));
  if (have) return have;
  let res: Response;
  try {
    res = await fetch('/api/store/phone', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storeId, playerId }) });
  } catch {
    throw new Error('No signal — the number comes from the server. Try again when you’re online.');
  }
  const body = (await res.json().catch(() => null)) as { phone?: string; error?: string } | null;
  if (!res.ok || !body?.phone) throw new Error(body?.error ?? 'Couldn’t get the number — try again.');
  known.set(key(storeId, playerId), body.phone);
  return body.phone;
}

/** The number once revealed on this page (or undefined), and a way to ask for it. */
export function useRevealed(storeId: string, playerId: string | undefined) {
  const [, bump] = useState(0);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  useEffect(() => setState({ busy: false, error: null }), [storeId, playerId]); // another player: no old error
  const phone = playerId ? known.get(key(storeId, playerId)) : undefined;
  const reveal = useCallback(async () => {
    if (!playerId) return;
    setState({ busy: true, error: null });
    try {
      await revealPhone(storeId, playerId);
      setState({ busy: false, error: null });
    } catch (e) {
      setState({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
    bump((n) => n + 1);
  }, [storeId, playerId]);
  return { phone, reveal, ...state };
}
