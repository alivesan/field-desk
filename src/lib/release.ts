/*
 * Releasing the bracket. A new bracket (bracket.build / bracket.load) is held: players, the venue screen and
 * the desk's match calls don't get it until the desk has taken the group photo (the standee in the middle,
 * the players on both sides) and pressed Release — from the campaign's bracket time (12:30 unless set), or
 * earlier on purpose. HQ can release without a photo when the desk can't take one. Pure, Node-loadable.
 */
import type { MatchDay, TournamentEvent } from './types.ts';

/** A bracket exists and players may see it. A bracket from before holds existed has no flag, so it counts as out. */
export const bracketOut = (day: Pick<MatchDay, 'matches' | 'bracketHeld'>) => day.matches.length > 0 && !day.bracketHeld;

/** Built, but waiting for the group photo and Release. */
export const bracketWaiting = (day: Pick<MatchDay, 'matches' | 'bracketHeld'>) => day.matches.length > 0 && !!day.bracketHeld;

export const hasGroupPhoto = (day: Pick<MatchDay, 'groupPhotos'>) => (day.groupPhotos?.length ?? 0) > 0;

/** "HH:MM" India time when the bracket is meant to go out: the campaign's Toornament check time, else 12:30. */
export const bracketTime = (event: Pick<TournamentEvent, 'toornamentAuto'> | undefined) => event?.toornamentAuto?.from || '12:30';

/** "HH:MM" in India for a moment. */
export function indiaTime(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
}

/** Pressing Release now is early (before the bracket time) — the desk is asked first. */
export const releaseIsEarly = (event: Pick<TournamentEvent, 'toornamentAuto'> | undefined, at: Date) => indiaTime(at) < bracketTime(event);

/** Release the bracket (an edit to a draft day). */
export function releaseBracket(d: MatchDay, at: string, by: string) {
  delete d.bracketHeld;
  d.releasedAt = at;
  d.releasedBy = by;
}
