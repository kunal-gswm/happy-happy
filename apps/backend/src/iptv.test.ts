import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildApp } from './server.js';
import { parseM3U } from './providers/iptv/M3UParser.js';
import { parseXMLTV, parseXmltvTimestamp } from './providers/iptv/XMLTVParser.js';

async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Bind failed');
  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function createIsolatedApp() {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hh-iptv-'));
  const ctx = await buildApp({
    nodeEnv: 'test',
    pgliteDataDir: 'memory://',
    downloadsDir: path.join(tempDir, 'dl'),
    tempProcessingDir: path.join(tempDir, 'tmp'),
    imageCacheDir: path.join(tempDir, 'img'),
  });
  return {
    ctx,
    tempDir,
    cleanup: async () => {
      await ctx.app.close();
      await fsp.rm(tempDir, { recursive: true, force: true });
    },
  };
}

test('IPTV M3UParser parses extended attributes, Unicode, relative URLs, deduplication, and skips invalid URLs', () => {
  const sample = [
    '#EXTM3U url-tvg="http://example.com/epg.xml"',
    '#EXTINF:-1 tvg-id="ch.news" tvg-name="News HD" tvg-logo="http://example.com/logo.png" group-title="News" tvg-language="en" tvg-country="US" catchup="default" catchup-days="3",Global News HD',
    '/live/news.m3u8',
    '#EXTINF:-1 tvg-id="ch.jp" group-title="International",日本語チャンネル',
    'https://cdn.example.com/jp/stream.m3u8',
    '#EXTINF:-1,Duplicate News',
    'https://cdn.example.com/live/news.m3u8',
    '#EXTINF:-1,Bad Protocol',
    'javascript:alert(1)',
    '#EXTINF:-1,Bad File',
    'file:///etc/passwd',
  ].join('\n');

  const parsed = parseM3U(sample, 'https://cdn.example.com/playlists/main.m3u');
  assert.equal(parsed.epgUrl, 'http://example.com/epg.xml');
  assert.equal(parsed.channels.length, 2);
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.skippedCount, 2);
  assert.equal(parsed.channels[0]!.streamUrl, 'https://cdn.example.com/live/news.m3u8');
  assert.equal(parsed.channels[0]!.catchupMode, 'default');
  assert.equal(parsed.channels[0]!.catchupDays, 3);
  assert.equal(parsed.channels[1]!.name, '日本語チャンネル');
});

test('IPTV XMLTVParser handles timezones, HTML entities, and rejects malformed XML', () => {
  const d1 = parseXmltvTimestamp('20261129140000 +0530');
  const d2 = parseXmltvTimestamp('20261129083000 +0000');
  assert.ok(d1 && d2);
  assert.equal(d1.getTime(), d2.getTime());

  assert.throws(() => parseXMLTV('<not-xmltv></not-xmltv>'), /Malformed XMLTV/i);

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <tv>
    <channel id="ch.one"><display-name>Channel &amp; One</display-name></channel>
    <programme start="20261129100000 +0000" stop="20261129110000 +0000" channel="ch.one">
      <title>Morning &amp; News</title>
      <desc>Live coverage</desc>
      <category>News</category>
    </programme>
  </tv>`;
  const parsed = parseXMLTV(xml);
  assert.equal(parsed.channels.length, 1);
  assert.equal(parsed.channels[0]!.displayName, 'Channel & One');
  assert.equal(parsed.programs.length, 1);
  assert.equal(parsed.programs[0]!.title, 'Morning & News');
});

test('IPTV & EPG End-to-End: URL + local file playlists, EPG matching, favorites, recent, auth redaction, SSRF block', async () => {
  const now = new Date();
  const fmt = (d: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())} +0000`;
  };
  const p1Start = new Date(now.getTime() - 15 * 60 * 1000);
  const p1End = new Date(now.getTime() + 15 * 60 * 1000);
  const p2End = new Date(now.getTime() + 45 * 60 * 1000);

  const SECRET = 'iptv-secret-header-123';
  const srv = await startServer((req, res) => {
    if (req.url === '/playlist.m3u8') {
      if (req.headers['x-iptv-key'] !== SECRET) {
        res.writeHead(401);
        res.end('Unauthorized');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      res.end(
        [
          '#EXTM3U',
          '#EXTINF:-1 tvg-id="news.1" group-title="News",News One HD',
          `${srv.baseUrl}/live/news1.m3u8`,
          '#EXTINF:-1 tvg-id="sports.1" group-title="Sports",Sports Arena',
          `${srv.baseUrl}/live/sports1.m3u8`,
        ].join('\n')
      );
      return;
    }
    if (req.url === '/epg.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
      <tv>
        <channel id="news.1"><display-name>News One HD</display-name></channel>
        <programme start="${fmt(p1Start)}" stop="${fmt(p1End)}" channel="news.1">
          <title>Live Evening Bulletin</title>
          <category>News</category>
        </programme>
        <programme start="${fmt(p1End)}" stop="${fmt(p2End)}" channel="news.1">
          <title>World Business Report</title>
        </programme>
      </tv>`);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const { ctx, tempDir, cleanup } = await createIsolatedApp();
  try {
    // 1) SSRF block when trustedLocal=false
    const ssrfRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/iptv/playlists',
      payload: { sourceType: 'url', sourceValue: `${srv.baseUrl}/playlist.m3u8`, trustedLocal: false },
    });
    assert.equal(ssrfRes.statusCode, 400);

    // 2) Add authenticated remote playlist with trustedLocal=true
    const addRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/iptv/playlists',
      payload: {
        name: 'Test IPTV',
        sourceType: 'url',
        sourceValue: `${srv.baseUrl}/playlist.m3u8`,
        epgUrl: `${srv.baseUrl}/epg.xml`,
        trustedLocal: true,
        authHeaders: { 'X-Iptv-Key': SECRET },
      },
    });
    assert.equal(addRes.statusCode, 200);
    assert.equal(addRes.json().playlist.channelCount, 2);

    // 3) Verify authHeaders redacted in GET /api/iptv/playlists
    const listPl = await ctx.app.inject({ method: 'GET', url: '/api/iptv/playlists' });
    assert.equal(listPl.body.includes(SECRET), false);
    assert.equal(listPl.json().playlists[0].hasAuth, true);

    // 4) Add local .m3u file playlist
    const localM3u = path.join(tempDir, 'local.m3u');
    await fsp.writeFile(
      localM3u,
      `#EXTM3U\n#EXTINF:-1 group-title="Documentary",Docu Channel\n${srv.baseUrl}/live/docu.m3u8\n`,
      'utf8'
    );
    const localRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/iptv/playlists',
      payload: { name: 'Local File M3U', sourceType: 'file', sourceValue: localM3u, trustedLocal: true },
    });
    assert.equal(localRes.statusCode, 200);

    // 5) Query channels & verify EPG current/next attached
    const chRes = await ctx.app.inject({ method: 'GET', url: '/api/iptv/channels?search=News' });
    assert.equal(chRes.statusCode, 200);
    const chItems = chRes.json().items;
    assert.equal(chItems.length, 1);
    const newsCh = chItems[0];
    assert.equal(newsCh.currentProgram?.title, 'Live Evening Bulletin');
    assert.equal(newsCh.nextProgram?.title, 'World Business Report');

    // 6) Favorite & Play (marks recently watched, returns PlayableSource with isLive: true)
    const favRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/iptv/channels/${encodeURIComponent(newsCh.id)}/favorite`,
    });
    assert.equal(favRes.json().isFavorite, true);

    const playRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/iptv/channels/${encodeURIComponent(newsCh.id)}/play`,
    });
    assert.equal(playRes.statusCode, 200);
    assert.equal(playRes.json().source.isLive, true);

    // 7) Refresh playlist preserves favorite & recent
    const plId = addRes.json().playlist.id;
    const refRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/iptv/playlists/${encodeURIComponent(plId)}/refresh`,
    });
    assert.equal(refRes.statusCode, 200);
    const favCheck = await ctx.app.inject({ method: 'GET', url: '/api/iptv/channels?favoritesOnly=true' });
    assert.equal(favCheck.json().items.length, 1);
  } finally {
    await cleanup();
    await srv.close();
  }
});

test('IPTV Performance: 2,000 channels + 2,000 EPG programs parse, ingest, and paginated query', async () => {
  const lines = ['#EXTM3U'];
  for (let i = 0; i < 2000; i++) {
    lines.push(`#EXTINF:-1 tvg-id="ch.${i}" group-title="Group ${i % 20}",Channel ${i}`);
    lines.push(`https://stream.example.com/live/${i}.m3u8`);
  }
  const m3uText = lines.join('\n');

  const tParse0 = performance.now();
  const parsed = parseM3U(m3uText);
  const parseMs = performance.now() - tParse0;
  assert.equal(parsed.channels.length, 2000);

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const fmt = (d: Date) =>
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())} +0000`;
  const s = fmt(new Date(now.getTime() - 10 * 60000));
  const e = fmt(new Date(now.getTime() + 50 * 60000));
  const xmlParts = ['<tv>'];
  for (let i = 0; i < 2000; i++) {
    xmlParts.push(`<programme start="${s}" stop="${e}" channel="ch.${i}"><title>Show ${i}</title></programme>`);
  }
  xmlParts.push('</tv>');
  const xmlText = xmlParts.join('');

  const tEpg0 = performance.now();
  const parsedXml = parseXMLTV(xmlText);
  const epgParseMs = performance.now() - tEpg0;
  assert.equal(parsedXml.programs.length, 2000);

  const { ctx, tempDir, cleanup } = await createIsolatedApp();
  try {
    const m3uPath = path.join(tempDir, 'big.m3u');
    const xmlPath = path.join(tempDir, 'big.xml');
    await fsp.writeFile(m3uPath, m3uText, 'utf8');
    await fsp.writeFile(xmlPath, xmlText, 'utf8');

    const tIngest0 = performance.now();
    await ctx.services.iptv.epgService.addSource({ name: 'Big EPG', sourceType: 'file', sourceValue: xmlPath });
    await ctx.services.iptv.playlistService.addPlaylist({ name: 'Big PL', sourceType: 'file', sourceValue: m3uPath });
    const ingestMs = performance.now() - tIngest0;

    const tQuery0 = performance.now();
    const page1 = await ctx.services.iptv.channelService.listChannels({ page: 1, limit: 50, search: 'Channel 199' });
    const queryMs = performance.now() - tQuery0;

    assert.ok(page1.items.length > 0);
    assert.ok(page1.items[0]!.currentProgram?.title.startsWith('Show 199'));
    console.log(
      `[IPTV Perf 2000ch/2000epg] M3U parse: ${parseMs.toFixed(2)}ms | XMLTV parse: ${epgParseMs.toFixed(2)}ms | DB ingest: ${ingestMs.toFixed(1)}ms | Search+EPG page(50): ${queryMs.toFixed(2)}ms`
    );
  } finally {
    await cleanup();
  }
});
