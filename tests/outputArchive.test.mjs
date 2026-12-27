import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
    archiveUrl,
    contentTypeForExt,
    findArchived,
    isArchivableUrl,
    remapOutputsInPayload,
} from '../src/lib/outputArchive.js';

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const urlOf = (server, file = '/out.png') => `http://127.0.0.1:${server.address().port}${file}`;

async function tempArchiveDir(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aistudio-archive-'));
    process.env.AISTUDIO_ARCHIVE_DIR = dir;
    t.after(() => { delete process.env.AISTUDIO_ARCHIVE_DIR; });
    return dir;
}

test('archiveUrl downloads a file and rewrites it to a stable archive URL', async (t) => {
    const dir = await tempArchiveDir(t);
    const bytes = Buffer.from('fake-png-bytes');
    let downloads = 0;
    const server = await listen((req, res) => {
        req.resume();
        req.on('end', () => {
            downloads += 1;
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end(bytes);
        });
    });
    t.after(() => server.close());

    const entry = await archiveUrl(urlOf(server, '/generations/abc.png'), { requestContext: { requestId: 'req-1' } });
    assert.ok(entry, 'entry created');
    assert.equal(entry.content_type, 'image/png');
    assert.equal(entry.bytes, bytes.length);
    assert.equal(entry.request_id, 'req-1');
    const stored = await fs.readFile(path.join(dir, entry.id));
    assert.deepEqual(stored, bytes);

    const found = await findArchived(entry.id);
    assert.equal(found.sha256, entry.sha256);

    // Second call for the same URL hits the index, not the network.
    const again = await archiveUrl(urlOf(server, '/generations/abc.png'));
    assert.equal(again.id, entry.id);
    assert.equal(downloads, 1, 'no second download');
});

test('remapOutputsInPayload rewrites outputs, url and output.url', async (t) => {
    await tempArchiveDir(t);
    const server = await listen((req, res) => {
        req.resume();
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'video/mp4' });
            res.end('video-bytes');
        });
    });
    t.after(() => server.close());

    const remote = urlOf(server, '/run-1/video.mp4');
    const payload = {
        status: 'COMPLETED',
        outputs: [remote, '/api/archive/already-local.mp4'],
        url: remote,
        output: { url: remote },
    };
    const remapped = await remapOutputsInPayload(payload);

    assert.match(payload.outputs[0], /^\/api\/archive\//);
    assert.match(payload.url, /^\/api\/archive\//);
    assert.match(payload.output.url, /^\/api\/archive\//);
    assert.equal(payload.outputs[1], '/api/archive/already-local.mp4', 'archive URLs stay untouched');
    assert.equal(remapped.urls[remote], payload.outputs[0]);
    assert.ok(remapped.outputs.includes(remote));

    const entry = await findArchived(payload.outputs[0].split('/').pop());
    assert.equal(entry.bytes, 11);
    assert.equal(entry.content_type, 'video/mp4');
});

test('api metadata URLs (request_url etc.) are left untouched', async (t) => {
    await tempArchiveDir(t);
    const server = await listen((req, res) => {
        req.resume();
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'image/png' });
            res.end('png');
        });
    });
    t.after(() => server.close());

    const payload = {
        status: 'COMPLETED',
        request_url: `https://api.muapi.ai/api/v1/predictions/abc123/result`,
        outputs: [urlOf(server, '/out.png')],
    };
    const remapped = await remapOutputsInPayload(payload);
    assert.match(payload.outputs[0], /^\/api\/archive\//);
    assert.equal(payload.request_url, 'https://api.muapi.ai/api/v1/predictions/abc123/result', 'metadata URL untouched');
    assert.ok(remapped.outputs.includes(urlOf(server, '/out.png')));
    assert.ok(!remapped.outputs.some((u) => u.includes('/result')), 'no API endpoint archived');
});

test('an oversized file keeps the original URL and nothing is stored', async (t) => {
    await tempArchiveDir(t);
    process.env.AISTUDIO_ARCHIVE_MAX_BYTES = '4';
    t.after(() => { delete process.env.AISTUDIO_ARCHIVE_MAX_BYTES; });

    const server = await listen((req, res) => {
        req.resume();
        req.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '100' });
            res.write('0123456789');
            res.end();
        });
    });
    t.after(() => server.close());

    const remote = urlOf(server, '/big.png');
    const payload = { status: 'COMPLETED', outputs: [remote] };
    await remapOutputsInPayload(payload);
    assert.equal(payload.outputs[0], remote, 'original URL preserved on failure');
});

test('non-http and archive URLs are never re-archived', () => {
    assert.equal(isArchivableUrl('/api/archive/abc.png'), false);
    assert.equal(isArchivableUrl('data:image/png;base64,x'), false);
    assert.equal(isArchivableUrl('https://cdn.muapi.ai/out.jpg'), true);
    assert.equal(contentTypeForExt('mp4'), 'video/mp4');
    assert.equal(contentTypeForExt('png'), 'image/png');
    assert.equal(contentTypeForExt('unknown'), 'application/octet-stream');
});
