import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildApp } from './server.js';

const execFileAsync = promisify(execFile);

describe('Phase 4: Database Restart Persistence & Security Boundaries', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-persist-'));
  const pgDir = path.join(tmpRoot, 'pglite');
  const libDir = path.join(tmpRoot, 'library');
  await fsp.mkdir(libDir, { recursive: true });

  const sampleMp4 = path.join(libDir, 'Persistence Film (2025).mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-c:a', 'aac',
    sampleMp4,
  ]);

  after(async () => {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  });

  it('Persists library, watchlist, progress, history, and preferences across full server restart', async () => {
    // Boot #1
    const ctx1 = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: pgDir,
      downloadsDir: path.join(tmpRoot, 'downloads'),
      tempProcessingDir: path.join(tmpRoot, 'tmp'),
      imageCacheDir: path.join(tmpRoot, 'imgcache'),
      allowedLibraryRoots: [libDir],
    });

    await ctx1.app.inject({
      method: 'POST',
      url: '/api/library/folders',
      payload: { path: libDir, label: 'Persist Lib', category: 'movie' },
    });
    const files1 = (await ctx1.app.inject({ method: 'GET', url: '/api/library/files' })).json().files;
    assert.equal(files1.length, 1);
    const localId = `local:${files1[0].id}`;

    await ctx1.app.inject({
      method: 'POST',
      url: '/api/watchlist',
      payload: { id: localId, title: 'Persistence Film', category: 'movie' },
    });
    await ctx1.app.inject({
      method: 'POST',
      url: '/api/progress',
      payload: { mediaId: localId, title: 'Persistence Film', positionSeconds: 42, durationSeconds: 120 },
    });
    await ctx1.app.inject({
      method: 'PATCH',
      url: '/api/preferences',
      payload: { preferredPlayer: 'vlc', subtitleFontSize: 24 },
    });

    // Full shutdown
    await ctx1.app.close();
    await ctx1.dbContext.close();

    // Boot #2 against same PGlite directory
    const ctx2 = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: pgDir,
      downloadsDir: path.join(tmpRoot, 'downloads'),
      tempProcessingDir: path.join(tmpRoot, 'tmp'),
      imageCacheDir: path.join(tmpRoot, 'imgcache'),
      allowedLibraryRoots: [libDir],
    });

    const files2 = (await ctx2.app.inject({ method: 'GET', url: '/api/library/files' })).json().files;
    const wl2 = (await ctx2.app.inject({ method: 'GET', url: '/api/watchlist' })).json().items;
    const prog2 = (await ctx2.app.inject({ method: 'GET', url: '/api/progress' })).json().items;
    const hist2 = (await ctx2.app.inject({ method: 'GET', url: '/api/history' })).json().items;
    const prefs2 = (await ctx2.app.inject({ method: 'GET', url: '/api/preferences' })).json().preferences;

    assert.equal(files2.length, 1);
    assert.equal(wl2.length, 1);
    assert.equal(prog2.length, 1);
    assert.equal(prog2[0].positionSeconds, 42);
    assert.ok(hist2.length >= 1);
    assert.equal(prefs2.preferredPlayer, 'vlc');
    assert.equal(prefs2.subtitleFontSize, 24);

    await ctx2.app.close();
    await ctx2.dbContext.close();
  });

  it('Blocks unauthenticated remote requests to privileged diagnostics, cache, and VLC endpoints', async () => {
    const ctx = await buildApp({
      nodeEnv: 'test',
      pgliteDataDir: 'memory://',
      downloadsDir: path.join(tmpRoot, 'downloads'),
      tempProcessingDir: path.join(tmpRoot, 'tmp'),
      imageCacheDir: path.join(tmpRoot, 'imgcache'),
    });

    const remoteAddr = '203.0.113.10';
    const diagRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/diagnostics/search',
      remoteAddress: remoteAddr,
    });
    assert.equal(diagRes.statusCode, 403);

    const cacheRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/cache/invalidate',
      remoteAddress: remoteAddr,
      payload: {},
    });
    assert.equal(cacheRes.statusCode, 403);

    const vlcRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/vlc/launch',
      remoteAddress: remoteAddr,
      payload: { target: 'https://archive.org/download/test/test.mp4' },
    });
    assert.equal(vlcRes.statusCode, 403);

    const healthRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/health',
      remoteAddress: remoteAddr,
    });
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.json().vlc.executablePath, undefined);

    await ctx.app.close();
    await ctx.dbContext.close();

    // Verify desktop CORS blocks arbitrary websites
    const desktopCtx = await buildApp({
      nodeEnv: 'test',
      corsOrigin: 'desktop',
      pgliteDataDir: 'memory://',
      downloadsDir: path.join(tmpRoot, 'downloads'),
      tempProcessingDir: path.join(tmpRoot, 'tmp'),
      imageCacheDir: path.join(tmpRoot, 'imgcache'),
    });
    const evilCors = await desktopCtx.app.inject({
      method: 'GET',
      url: '/api/health',
      headers: { origin: 'https://evil-site.example' },
    });
    assert.equal(evilCors.headers['access-control-allow-origin'], undefined);
    assert.equal(evilCors.statusCode, 500);
    await desktopCtx.app.close();
    await desktopCtx.dbContext.close();
  });
});
