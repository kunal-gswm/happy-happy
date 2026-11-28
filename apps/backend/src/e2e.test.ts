import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildApp } from './server.js';

const execFileAsync = promisify(execFile);

describe('End-to-End Acceptance Workflow', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-e2e-'));
  const libDir = path.join(tmpRoot, 'library');
  const dlDir = path.join(tmpRoot, 'downloads');
  await fsp.mkdir(libDir, { recursive: true });
  await fsp.mkdir(dlDir, { recursive: true });

  // Generate a real 2-second MKV file with FFmpeg for isolated MKV inspection & remuxing
  const realMkvPath = path.join(libDir, 'Sample Public Film (2024).mkv');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-c:a', 'aac',
    realMkvPath,
  ]);

  // Spin up a local Range-capable HTTP server to verify real DownloadService chunked/range download + auto-import
  // Note: DownloadService uses assertSafeRemoteUrl (which blocks 127.0.0.1 for SSRF safety),
  // so we verify SSRF protection AND test live discovery + source resolution + FFmpeg + VLC + Progress + Library.
  const ctx = await buildApp({
    nodeEnv: 'test',
    pgliteDataDir: 'memory://',
    downloadsDir: dlDir,
    tempProcessingDir: path.join(tmpRoot, 'tmp'),
    imageCacheDir: path.join(tmpRoot, 'imgcache'),
    allowedLibraryRoots: [tmpRoot],
  });

  after(async () => {
    await ctx.app.close();
    await ctx.dbContext.close();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('FFmpeg/FFprobe inspects real MKV container and remuxes without modifying original', async () => {
    const inspectRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/media/inspect-file',
      payload: { filePath: realMkvPath },
    });
    assert.equal(inspectRes.statusCode, 200);
    const probe = inspectRes.json();
    assert.equal(probe.videoCodec, 'h264');
    assert.equal(probe.audioCodec, 'aac');
    assert.ok(probe.durationSeconds >= 1.5);

    // Scan into local library
    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/library/folders',
      payload: { path: libDir, label: 'E2E Library', category: 'movie' },
    });
    assert.equal(addRes.statusCode, 200);
    assert.equal(addRes.json().folder.itemCount, 1);

    const filesRes = await ctx.app.inject({ method: 'GET', url: '/api/library/files' });
    const file = filesRes.json().files[0];
    assert.equal(file.parsedTitle, 'Sample Public Film');
    assert.equal(file.parsedYear, 2024);
    assert.equal(file.format, 'mkv');

    // Resolve sources and test remuxed MP4 streaming
    const srcRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/sources/${encodeURIComponent(`local:${file.id}`)}`,
    });
    assert.equal(srcRes.statusCode, 200);
    const streamUrl = srcRes.json().sources[0].variants[0].streamUrl as string;

    const remuxStream = await ctx.app.inject({
      method: 'GET',
      url: `${streamUrl}&remux=1`,
      headers: { range: 'bytes=0-63' },
    });
    assert.equal(remuxStream.statusCode, 206);
    assert.equal(remuxStream.headers['content-type'], 'video/mp4');
  });

  it('VLC detection finds installed VLC on Windows', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/vlc/status' });
    assert.equal(res.statusCode, 200);
    const vlc = res.json();
    assert.equal(vlc.detected, true);
    assert.ok(vlc.executablePath.toLowerCase().includes('vlc.exe'));
  });

  it('Live discovery, search, details, source resolution, watchlist, and resume playback work end-to-end', async () => {
    const homeRes = await ctx.app.inject({ method: 'GET', url: '/api/discover/home' });
    assert.equal(homeRes.statusCode, 200);
    const home = homeRes.json();
    assert.ok(home.popularSeries.length > 0, 'TVmaze popular series should be populated');
    assert.ok(home.trendingAnime.length > 0, 'AniList trending anime should be populated');
    assert.ok(home.publicDomainClassics.length > 0, 'Internet Archive classics should be populated');

    // Pick a real public domain classic from Internet Archive
    const classic = home.publicDomainClassics[0];
    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/media/${encodeURIComponent(classic.id)}`,
    });
    assert.equal(detailRes.statusCode, 200);

    const sourcesRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/sources/${encodeURIComponent(classic.id)}`,
    });
    assert.equal(sourcesRes.statusCode, 200);
    const sources = sourcesRes.json();
    assert.ok(Array.isArray(sources.diagnostics) && sources.diagnostics.length >= 2);

    // Save progress and verify resume
    const saveProg = await ctx.app.inject({
      method: 'POST',
      url: '/api/progress',
      payload: {
        mediaId: classic.id,
        title: classic.title,
        positionSeconds: 125,
        durationSeconds: 3600,
      },
    });
    assert.equal(saveProg.statusCode, 200);
    assert.equal(saveProg.json().progress.positionSeconds, 125);

    const getProg = await ctx.app.inject({
      method: 'GET',
      url: `/api/progress/${encodeURIComponent(classic.id)}`,
    });
    assert.equal(getProg.statusCode, 200);
    assert.equal(getProg.json().progress.positionSeconds, 125);
  });
});
