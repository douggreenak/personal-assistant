import type { Ctx } from '../ctx.ts';
import { kvGet, kvSet } from '../db.ts';
import { gjson, type TokenSource } from './auth.ts';

/**
 * Google Contacts → names. Texts arrive from the Mac as bare phone numbers; this keeps a local copy of the owner's contacts
 * (People API, read-only) so a number or address is shown as "Sam Carter (+1 907 555 0123)" instead of just the number.
 * Matching is by the last 10 digits of a phone number (so +1 / spaces / dashes do not matter) or by lower-cased e-mail.
 */
const PEOPLE = 'https://people.googleapis.com/v1';
export const CONTACT_SCOPES = ['https://www.googleapis.com/auth/contacts.readonly', 'https://www.googleapis.com/auth/contacts.other.readonly'];

/** The lookup key for a phone number or e-mail address, or null when the text is neither. */
export function contactKey(raw: string): string | null {
  const t = String(raw ?? '').trim(); if (!t) return null;
  if (/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(t)) return 'e:' + t.toLowerCase();
  if (/^\+?[\d\s().-]{7,25}$/.test(t)) { const d = t.replace(/\D/g, ''); if (d.length >= 7) return 'p:' + (d.length > 10 ? d.slice(-10) : d); }
  return null;
}
/** True for a bare phone number or e-mail address (something worth turning into a name). */
export const looksLikeHandle = (s: string): boolean => contactKey(s) !== null;

export function lookupName(ctx: Ctx, raw: string): string | null {
  const k = contactKey(raw); if (!k) return null;
  const r = ctx.db.prepare('SELECT name FROM contacts WHERE key = ?').get(k) as { name: string } | undefined;
  return r?.name ?? null;
}
/** "Name (raw)" when the handle is a known contact; otherwise the text unchanged (also unchanged if it already has a name). */
export function labelFor(ctx: Ctx, raw: string): string {
  const name = lookupName(ctx, raw); return name ? `${name} (${raw.trim()})` : raw;
}
export function searchContacts(ctx: Ctx, query: string, limit = 10): { name: string; handles: string[] }[] {
  const q = query.trim().toLowerCase(); const digits = q.replace(/\D/g, '');
  const rows = ctx.db.prepare('SELECT key, name, raw FROM contacts ORDER BY name').all() as { key: string; name: string; raw: string }[];
  const by = new Map<string, string[]>();
  for (const r of rows) if (r.name.toLowerCase().includes(q) || (q.includes('@') && r.key === 'e:' + q) || (digits.length >= 4 && r.key.startsWith('p:') && r.key.includes(digits))) by.set(r.name, [...(by.get(r.name) ?? []), r.raw]);
  return [...by].slice(0, limit).map(([name, handles]) => ({ name, handles }));
}

interface Person { names?: { displayName?: string }[]; nicknames?: { value?: string }[]; phoneNumbers?: { value?: string }[]; emailAddresses?: { value?: string }[] }
async function fetchAll(user: TokenSource, url: string, field: 'connections' | 'otherContacts', fetchImpl: typeof fetch): Promise<Person[]> {
  const out: Person[] = [];
  for (let page: string | undefined, i = 0; i < 50; i++) {
    const r = await gjson<{ nextPageToken?: string } & Partial<Record<typeof field, Person[]>>>(user, CONTACT_SCOPES, `${url}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, {}, fetchImpl);
    out.push(...(r[field] ?? [])); page = r.nextPageToken; if (!page) break;
  }
  return out;
}

export interface ContactSync { contacts: number; handles: number; relabeled: number }
/** Replaces the local copy with the owner's current contacts, then relabels stored messages whose sender is still a bare number. */
export async function syncContacts(ctx: Ctx, user: TokenSource, fetchImpl: typeof fetch = fetch): Promise<ContactSync> {
  let people: Person[];
  try { people = await fetchAll(user, `${PEOPLE}/people/me/connections?personFields=names,nicknames,phoneNumbers,emailAddresses&pageSize=1000`, 'connections', fetchImpl); }
  catch (e) {
    const status = (e as { status?: number }).status; const msg = (e as Error).message;
    if (status === 403 && /SERVICE_DISABLED|has not been used|is disabled/.test(msg)) {   // the permission is fine; the People API itself is switched off in the Google Cloud project
      const project = /project[= ](\d{6,})/.exec(msg)?.[1];
      kvSet(ctx.db, 'contacts.status', 'api-disabled');
      throw new Error(`The Google People API is switched off in your Google Cloud project${project ? ` (${project})` : ''}: enable it at https://console.developers.google.com/apis/api/people.googleapis.com/overview${project ? `?project=${project}` : ''}, then wait a minute.`);
    }
    kvSet(ctx.db, 'contacts.status', status === 403 || status === 401 ? 'needs-reconnect' : 'error: ' + msg.slice(0, 120));
    throw status === 403 || status === 401 ? new Error('Google Contacts is not allowed yet: reconnect your Google account on the Connect page to grant contacts access.') : e;
  }
  const others = await fetchAll(user, `${PEOPLE}/otherContacts?readMask=names,phoneNumbers,emailAddresses&pageSize=1000`, 'otherContacts', fetchImpl).catch(() => [] as Person[]);   // people you have only corresponded with; optional
  const rows = new Map<string, { name: string; raw: string }>();
  const add = (p: Person, rank: number) => {
    const name = (p.names?.[0]?.displayName || p.nicknames?.[0]?.value || '').trim(); if (!name) return;
    for (const h of [...(p.phoneNumbers ?? []), ...(p.emailAddresses ?? [])]) { const raw = String(h.value ?? '').trim(); const k = contactKey(raw); if (k && (rank === 0 || !rows.has(k))) rows.set(k, { name: name.slice(0, 120), raw }); }
  };
  for (const p of others) add(p, 1); for (const p of people) add(p, 0);   // saved contacts win over "other contacts"
  ctx.db.exec('BEGIN');
  try {
    ctx.db.exec('DELETE FROM contacts'); const ins = ctx.db.prepare('INSERT INTO contacts (key, name, raw) VALUES (?,?,?)');
    for (const [k, v] of rows) ins.run(k, v.name, v.raw);
    ctx.db.exec('COMMIT');
  } catch (e) { ctx.db.exec('ROLLBACK'); throw e; }
  const relabeled = relabelMessages(ctx);
  kvSet(ctx.db, 'contacts.status', 'ok'); kvSet(ctx.db, 'contacts.synced', ctx.now().toISOString()); kvSet(ctx.db, 'contacts.count', String(people.filter((p) => p.names?.length).length));
  return { contacts: people.length, handles: rows.size, relabeled };
}

/** Stored messages whose sender / other side is a bare number or address that is now a known contact get the name too (search is updated with them). */
export function relabelMessages(ctx: Ctx): number {
  const rows = ctx.db.prepare("SELECT id, sender, counterpart, subject FROM messages WHERE sender != 'me' AND sender != '' OR counterpart != ''").all() as { id: number; sender: string; counterpart: string; subject: string }[];
  const upd = ctx.db.prepare('UPDATE messages SET sender = ?, counterpart = ?, subject = ? WHERE id = ?'); const idx = ctx.db.prepare("UPDATE search SET title = ? WHERE kind = 'message' AND ref = ?");
  let n = 0; ctx.db.exec('BEGIN');
  try {
    for (const r of rows) {
      const sender = r.sender !== 'me' && looksLikeHandle(r.sender) ? labelFor(ctx, r.sender) : r.sender;
      const counterpart = looksLikeHandle(r.counterpart) ? labelFor(ctx, r.counterpart) : r.counterpart;
      const m = /^to (\S+)$/.exec(r.subject); const subject = m && looksLikeHandle(m[1]) ? `to ${labelFor(ctx, m[1])}` : r.subject;
      if (sender === r.sender && counterpart === r.counterpart && subject === r.subject) continue;
      upd.run(sender, counterpart, subject, r.id); idx.run(`${sender} ${subject}`.trim(), String(r.id)); n++;
    }
    ctx.db.exec('COMMIT');
  } catch (e) { ctx.db.exec('ROLLBACK'); throw e; }
  return n;
}

export const contactsStatus = (ctx: Ctx): { status: string; synced: string | undefined; count: number } => ({ status: kvGet(ctx.db, 'contacts.status') ?? 'never', synced: kvGet(ctx.db, 'contacts.synced'), count: Number(kvGet(ctx.db, 'contacts.count') ?? 0) });
