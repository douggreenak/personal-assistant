// Files the Code tab may show: what Claude read or made, as thumbnails in the chat and in a viewer.
import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, relative } from 'node:path';
import { promisify } from 'node:util';
import * as C from './manager.ts';
import type { Ctx } from '../ctx.ts';

const run = promisify(execFile);
const PICTURE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const TEXT = /\.(txt|md|csv|tsv|log|json|html?|xml|xaml|ya?ml|toml|ini|conf|css|py|jsx?|mjs|cjs|tsx?|sh|bat|swift|java|kt|cs|rs|go|c|cpp|h|sql)$/i;
const OTHER = /\.(svg|pdf|mp4|mov|webm|mp3|wav|m4a|docx?|xlsx?|pptx?|zip|apk|dmg)$/i;
const PRIVATE = /credential|secret|password|passwd|token|service-account|id_rsa|id_ed25519/i;   // never previewed, wherever it is
const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', heic: 'image/heic', pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4' };
const inside = (dir: string, file: string) => file === dir || file.startsWith(dir.endsWith('/') ? dir : dir + '/');
const real = (p: string): string => { try { return realpathSync(p); } catch { return ''; } };

/** Claude's scratch folders live in the HOST's /tmp, which the container sees read-only at CODE_HOST_TMP. */
const SCRATCH = /^\/tmp\/claude-[^/]+\/.*\/scratchpad\//;

/** The real file behind `path`, if the Code tab is allowed to show it. */
export function allowedFile(ctx: Ctx, path: string): { file: string; size: number; type: string } {
  if (!path.startsWith('/')) throw new C.CodeError('Not an uploaded file.', 403);
  const host = process.env.CODE_HOST_TMP || '/host-tmp'; const scratch = SCRATCH.test(path) && !path.split('/').includes('..');
  const mapped = scratch && existsSync(host + path.slice(4)) ? host + path.slice(4) : path;
  const file = real(mapped); if (!file) throw new C.CodeError('No such file.', 404);
  const st = statSync(file); if (!st.isFile()) throw new C.CodeError('Not an uploaded file.', 403);
  const picture = PICTURE.test(file);
  if (basename(dirname(file)) !== '.claude-uploads') {   // files the Code tab saved itself can always be read back
    if (scratch) { if (![real(host), real('/tmp')].some((t) => t && relative(t, file).startsWith('claude-'))) throw new C.CodeError('Not an uploaded file.', 403); }
    else {
      const root = [C.rootDir(ctx), ...C.listProjects(ctx).map((p) => p.path)].map(real).find((r) => r && inside(r, file));
      if (!root) throw new C.CodeError('Not an uploaded file.', 403);
      if (!picture && relative(root, file).split('/').some((s) => s.startsWith('.'))) throw new C.CodeError('Not an uploaded file.', 403);
    }
    if (!picture && (!(TEXT.test(file) || OTHER.test(file)) || PRIVATE.test(basename(file)))) throw new C.CodeError('Not an uploaded file.', 403);
  }
  const mine = basename(dirname(file)) === '.claude-uploads';   // whatever could be attached can be fetched back
  if (st.size > (mine ? C.UPLOAD_MAX : (picture ? 20 : 51) * 1024 * 1024)) throw new C.CodeError('Too large.', 413);
  const ext = extname(file).slice(1).toLowerCase();
  return { file, size: st.size, type: TYPES[ext] ?? (TEXT.test(file) ? 'text/plain; charset=utf-8' : 'application/octet-stream') };
}

/** A small stand-in for a file: a PDF page or video frame as PNG, the first lines of a text file, or nothing (it exists; draw an icon). */
export async function thumbnail(ctx: Ctx, path: string, page = 1): Promise<{ data: Buffer; type: string }> {
  const { file, size } = allowedFile(ctx, path);
  const png = async (bin: string, args: string[]) => {
    try { const r = await run(bin, args, { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024, timeout: 20_000 }); if (r.stdout.length) return { data: r.stdout, type: 'image/png' }; } catch { /* unreadable, past the last page, or the tool is missing */ }
    throw new C.CodeError('No preview.', 404);
  };
  if (/\.pdf$/i.test(file)) { const n = String(Math.max(1, Math.min(200, Math.floor(page) || 1))); return png('pdftoppm', ['-f', n, '-l', n, '-singlefile', '-png', '-scale-to', '1400', file]); }
  if (/\.(mp4|mov|webm)$/i.test(file)) return png('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-f', 'image2pipe', '-vcodec', 'png', '-']);
  if (TEXT.test(file)) { const buf = Buffer.alloc(Math.min(size, 700)); const fd = openSync(file, 'r'); try { readSync(fd, buf, 0, buf.length, 0); } finally { closeSync(fd); } return { data: buf, type: 'text/plain; charset=utf-8' }; }
  return { data: Buffer.alloc(0), type: 'application/octet-stream' };
}
