// Pictures you keep on the Usage page (screenshots of usage on other devices).
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { sniffImage } from '../images.ts';
import { CodeError } from './manager.ts';
import type { Ctx } from '../ctx.ts';

export const PICTURE_MAX = 25 * 1024 * 1024;
const NAME = /^(\d+)-[\w-]+\.(png|jpg|gif|webp)$/;
// (a folder called .claude-uploads is what /code/file serves without further checks: these are files the Code tab saved itself)
const folder = (ctx: Ctx) => resolve(ctx.cfg.dataDir, 'usage-pictures', '.claude-uploads');

export interface UsagePicture { id: string; path: string; name: string; size: number; at: number }
const entry = (dir: string, id: string): UsagePicture => ({ id, path: join(dir, id), name: id.replace(/^\d+-/, ''), size: statSync(join(dir, id)).size, at: Number(NAME.exec(id)![1]) });

/** Newest first. */
export function listPictures(ctx: Ctx): UsagePicture[] {
  const dir = folder(ctx); let ids: string[]; try { ids = readdirSync(dir); } catch { return []; }
  return ids.filter((id) => NAME.test(id)).map((id) => entry(dir, id)).sort((a, b) => b.at - a.at);
}
export function addPicture(ctx: Ctx, data: Buffer, nameIn: string): UsagePicture {
  const type = sniffImage(data); if (!type) throw new CodeError('That is not a PNG, JPEG, GIF or WebP picture.');
  const stem = nameIn.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '_').slice(0, 80) || 'picture';
  const dir = folder(ctx); mkdirSync(dir, { recursive: true });
  let at = Date.now(); const ext = type === 'image/jpeg' ? 'jpg' : type.slice(6); let id = `${at}-${stem}.${ext}`;
  for (;;) { try { writeFileSync(join(dir, id), data, { flag: 'wx' }); break; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; id = `${++at}-${stem}.${ext}`; } }
  return entry(dir, id);
}
export function removePicture(ctx: Ctx, id: string): void {
  if (!NAME.test(id)) throw new CodeError('No such picture.', 404);
  rmSync(join(folder(ctx), id), { force: true });
}
