import { NextResponse } from 'next/server';
import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import {
    archiveDir,
    archiveUrl,
    contentTypeForExt,
    findArchived,
} from '../../../../src/lib/outputArchive';

// GET /api/archive/{id}.{ext} — serves a generated file from the persistent
// archive. Only ids listed in index.json are served, so nothing else inside the
// data directory is reachable.
export async function GET(request, { params }) {
    const slug = await params;
    const id = (slug.id || []).join('/');
    if (!id || id.includes('..') || id.includes('/')) {
        return NextResponse.json({ error: 'Identifiant invalide' }, { status: 400 });
    }

    const entry = await findArchived(id);
    if (!entry) {
        return NextResponse.json({ error: 'Fichier non trouve dans l archive' }, { status: 404 });
    }

    const filePath = path.join(archiveDir(), entry.id);
    try {
        statSync(filePath);
    } catch {
        return NextResponse.json({ error: 'Fichier manquant sur le disque' }, { status: 404 });
    }

    const stream = Readable.toWeb(createReadStream(filePath));
    return new Response(stream, {
        status: 200,
        headers: {
            'Content-Type': entry.content_type || contentTypeForExt(path.extname(entry.id)),
            'Content-Length': String(entry.bytes),
            'Cache-Control': 'public, max-age=31536000, immutable',
        },
    });
}

// POST /api/archive { url } — archives one URL by hand (used for media that
// predates the automatic archiving, or for re-saving a link before it expires).
export async function POST(request) {
    let body;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ error: 'Corps JSON invalide' }, { status: 400 });
    }

    if (!body?.url) {
        return NextResponse.json({ error: 'Champ url manquant' }, { status: 400 });
    }

    const entry = await archiveUrl(body.url, { requestContext: { requestId: body.request_id || null } });
    if (!entry) {
        return NextResponse.json({ error: 'Archivage impossible pour cette URL' }, { status: 422 });
    }

    return NextResponse.json({
        archived: `/api/archive/${entry.id}`,
        bytes: entry.bytes,
        content_type: entry.content_type,
        source_url: entry.source_url,
    });
}
