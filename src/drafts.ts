// The unsent text (and attached files) of each prompt box, shared by every device you are signed in on.
// One row per box in `kv`. `rev` goes up on every change, so a device can tell whether it has seen the latest.
import type { Ctx } from './ctx.ts';
import { kvGet, kvSet } from './db.ts';
import { HttpError } from './errors.ts';

export interface DraftFile { path: string; name: string; type: string; size: number }
export interface Draft { rev: number; text: string; files: DraftFile[] }

const rowKey = (key: string): string => {
  if (!/^(home|code:[\w-]{1,80}|ext:.{1,200})$/.test(key)) throw new HttpError(400, 'Unknown draft');
  return 'draft:' + key;
};

export function readDraft(ctx: Ctx, key: string): Draft {
  const v = kvGet(ctx.db, rowKey(key));
  return v ? (JSON.parse(v) as Draft) : { rev: 0, text: '', files: [] };
}

/** Last save wins. Saving what is already there changes nothing. */
export function saveDraft(ctx: Ctx, key: string, text: unknown, files: unknown): Draft {
  const row = rowKey(key), old = readDraft(ctx, key);
  const t = String(text ?? '');
  if (t.length > 100_000) throw new HttpError(413, 'That draft is too long to sync');
  const f: DraftFile[] = (Array.isArray(files) ? files : []).slice(0, 10)
    .map((x) => ({ path: String(x?.path ?? ''), name: String(x?.name ?? ''), type: String(x?.type ?? ''), size: Number(x?.size) || 0 }))
    .filter((x) => x.path);
  if (t === old.text && JSON.stringify(f) === JSON.stringify(old.files)) return old;
  const next = { rev: old.rev + 1, text: t, files: f };
  kvSet(ctx.db, row, JSON.stringify(next));
  return next;
}
