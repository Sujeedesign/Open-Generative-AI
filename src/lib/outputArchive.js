// Server-side output archive. Every generated file that flows back through the
// host's Muapi proxy is downloaded once into a persistent data directory and
// rewritten to a stable /api/archive/... URL. Muapi keeps result files for only
// 30 days, and the BYOK studios keep history in the browser's localStorage, so
// without this archive generated media silently disappears.
//
// Config:
//   AISTUDIO_ARCHIVE_DIR       data directory (default /data/archive)
//   AISTUDIO_ARCHIVE_MAX_BYTES per-file download cap (default 314572800 = 300 MB)
//
// The archive is best-effort: any failure keeps the original (expiring) Muapi
// URL in the response so a download hiccup never breaks a generation.

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import fs from 'node:fs/promises';
import path from 'node:path';

const CONTENT_TYPES = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
};

const EXT_TO_CONTENT_TYPE = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    avif: 'image/avif',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
};

const HTTP_URL_RE = /^https?:\/\//i;
const ARCHIVE_HOST_RE = /\/api\/archive\//i;
const MAX_REDIRECTS = 4;

export function archiveDir() {
    return process.env.AISTUDIO_ARCHIVE_DIR || '/data/archive';
}

function maxBytes() {
    const parsed = Number(process.env.AISTUDIO_ARCHIVE_MAX_BYTES);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 314572800;
}

function safeBaseName(url, index) {
    try {
        const base = path.basename(new URL(url).pathname);
        const stem = base.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80);
        return stem || 'output';
    } catch {
        return `output-${index}`;
    }
}

function extFrom(url, contentType, index) {
    const type = CONTENT_TYPES[String(contentType || '').toLowerCase().split(';')[0].trim()];
    if (type) return type;
    const fromUrl = (url.split('?')[0].match(/\.([a-z0-9]{1,5})$/i) || [])[1]?.toLowerCase();
    if (fromUrl && EXT_TO_CONTENT_TYPE[fromUrl]) return fromUrl === 'jpeg' ? 'jpg' : fromUrl;
    return safeBaseName(url, index) === 'output' ? 'bin' : 'bin';
}

export function contentTypeForExt(ext) {
    return EXT_TO_CONTENT_TYPE[String(ext || '').toLowerCase()] || 'application/octet-stream';
}

export function isArchivableUrl(value) {
    return typeof value === 'string' && HTTP_URL_RE.test(value) && !ARCHIVE_HOST_RE.test(value);
}

async function readIndex() {
    try {
        return JSON.parse(await fs.readFile(path.join(archiveDir(), 'index.json'), 'utf8'));
    } catch {
        return [];
    }
}

async function writeIndex(entries) {
    const dir = archiveDir();
    await fs.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `index.json.tmp-${Date.now()}`);
    await fs.writeFile(tmp, JSON.stringify(entries, null, 2));
    await fs.rename(tmp, path.join(dir, 'index.json'));
}

async function downloadToFile(sourceUrl, destination) {
    const cap = maxBytes();
    let current = sourceUrl;
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
        const response = await fetch(current, { redirect: 'manual' });
        if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get('location')) {
            current = new URL(response.headers.get('location'), current).toString();
            continue;
        }
        if (!response.ok) throw new Error(`download failed: ${response.status} ${response.statusText}`);

        const declared = Number(response.headers.get('content-length') || 0);
        if (declared > cap) throw new Error(`file too large: ${declared} bytes > ${cap}`);

        await new Promise((resolve, reject) => {
            let bytes = 0;
            const body = Readable.fromWeb(response.body);
            body.pipe(createWriteStream(destination));
            body.on('data', (chunk) => {
                bytes += chunk.length;
                if (bytes > cap) {
                    body.destroy();
                    reject(new Error(`file too large: > ${cap} bytes`));
                }
            });
            body.on('error', reject);
            body.on('end', resolve);
        });
        return { contentType: response.headers.get('content-type') || '' };
    }
    throw new Error('too many redirects');
}

export async function archiveUrl(sourceUrl, { requestContext } = {}) {
    if (!isArchivableUrl(sourceUrl)) return null;
    const dir = archiveDir();
    const entries = await readIndex();
    const existing = entries.find((e) => e.source_url === sourceUrl);
    if (existing) return existing;

    const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    const tmp = path.join(dir, `${id}.tmp`);
    try {
        await fs.mkdir(dir, { recursive: true });
        const { contentType } = await downloadToFile(sourceUrl, tmp);
        const ext = extFrom(sourceUrl, contentType, 0);
        const name = `${id}.${ext}`;
        const finalPath = path.join(dir, name);
        await fs.rename(tmp, finalPath);

        const bytes = (await fs.stat(finalPath)).size;
        const sha256 = await new Promise((resolve, reject) => {
            const hash = createHash('sha256');
            createReadStream(finalPath).on('data', (chunk) => hash.update(chunk))
                .on('error', reject).on('end', () => resolve(hash.digest('hex')));
        });
        const entry = {
            id: name,
            source_url: sourceUrl,
            sha256,
            bytes,
            content_type: contentTypeForExt(ext),
            request_id: requestContext?.requestId || null,
            archived_at: new Date().toISOString(),
        };
        await writeIndex([...entries, entry]);
        return entry;
    } catch (error) {
        await fs.rm(tmp, { force: true });
        console.error(`[archive] failed to archive ${sourceUrl}: ${error.message}`);
        return null;
    }
}

// Rewrites every output URL found in a Muapi result payload to its archived
// copy. Understands the shapes the studios consume: `outputs` arrays, `url`,
// `output.url` and `images` arrays. API metadata links (request/webhook URLs
// on api.muapi.ai) are deliberately left untouched — they are endpoints, not
// downloadable media.
export async function remapOutputsInPayload(payload, context = {}) {
    const remapped = { outputs: [], urls: {} };
    const seen = new Set();
    let archivedCount = 0;
    const visit = async (value) => {
        if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i += 1) {
                const item = value[i];
                if (isArchivableUrl(item) && !seen.has(item)) {
                    seen.add(item);
                    remapped.outputs.push(item);
                    const entry = await archiveUrl(item, context);
                    if (entry) {
                        archivedCount += 1;
                        value[i] = `/api/archive/${entry.id}`;
                        remapped.urls[item] = value[i];
                    }
                } else if (item && typeof item === 'object') {
                    await visit(item);
                }
            }
        } else if (value && typeof value === 'object') {
            for (const key of Object.keys(value)) {
                const item = value[key];
                if (/request|webhook|callback|api_url/i.test(key)) continue;
                if (isArchivableUrl(item) && !seen.has(item)) {
                    seen.add(item);
                    remapped.outputs.push(item);
                    const entry = await archiveUrl(item, context);
                    if (entry) {
                        archivedCount += 1;
                        value[key] = `/api/archive/${entry.id}`;
                        remapped.urls[item] = value[key];
                    }
                } else if (seen.has(item) && remapped.urls[item]) {
                    value[key] = remapped.urls[item];
                } else if (item && typeof item === 'object') {
                    await visit(item);
                }
            }
        }
    };
    await visit(payload);
    if (archivedCount) {
        console.log(`[archive] ${context.requestId || 'request'}: ${archivedCount} output(s) archived`);
    }
    return remapped;
}

export async function findArchived(id) {
    const entries = await readIndex();
    return entries.find((e) => e.id === id) || null;
}
