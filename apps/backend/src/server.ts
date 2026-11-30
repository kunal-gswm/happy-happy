import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { z } from 'zod';
import { createDatabase, type DbContext } from '@happy-happy/db';
import { getBrandConfig, type ContentCategory, type SearchFilters } from '@happy-happy/shared';
import { loadConfig, type AppConfig } from './config.js';
import { isPathWithinRoots } from './security/pathGuard.js';
import { verifyMediaToken } from './security/signedUrl.js';
import { assertSafeRemoteUrl } from './security/ssrfGuard.js';
import { AuthenticationService } from './services/AuthenticationService.js';
import { DownloadService } from './services/DownloadService.js';
import { FFmpegService } from './services/FFmpegService.js';
import { HistoryService } from './services/HistoryService.js';
import { ImageService } from './services/ImageService.js';
import { LibraryService } from './services/LibraryService.js';
import { MetadataService } from './services/MetadataService.js';
import { buildSourceQueryFromDetail, ProviderRegistry } from './services/ProviderRegistry.js';
import { AddonRegistry } from './providers/addons/AddonRegistry.js';
import { IptvProvider } from './providers/iptv/IptvProvider.js';
import { StreamingHealthService } from './providers/streaming/StreamingHealthService.js';
import { StreamingPlaybackService } from './providers/streaming/StreamingPlaybackService.js';
import { StreamingProviderRegistry } from './providers/streaming/StreamingProviderRegistry.js';
import { StreamingSessionManager } from './providers/streaming/StreamingSessionManager.js';
import { StreamingSourceResolver } from './providers/streaming/StreamingSourceResolver.js';
import { StreamingSubtitleService } from './providers/streaming/StreamingSubtitleService.js';
import { StreambertSubtitleService } from './providers/streambert/StreambertSubtitleService.js';
import {
  StreambertTemplateAdapter,
  type StreambertSourceTemplate,
} from './providers/streambert/StreambertSourceProvider.js';
import { mediaProviders } from '@happy-happy/db';
import { eq } from 'drizzle-orm';
import { SearchService } from './services/SearchService.js';
import { SourceResolver } from './services/SourceResolver.js';
import { SubtitleService } from './services/SubtitleService.js';
import { UserPreferencesService } from './services/UserPreferencesService.js';
import { VLCIntegrationService } from './services/VLCIntegrationService.js';

export interface AppServerContext {
  app: FastifyInstance;
  dbContext: DbContext;
  config: AppConfig;
  services: {
    auth: AuthenticationService;
    preferences: UserPreferencesService;
    history: HistoryService;
    metadata: MetadataService;
    image: ImageService;
    search: SearchService;
    providerRegistry: ProviderRegistry;
    addonRegistry: AddonRegistry;
    iptv: IptvProvider;
    streamingRegistry: StreamingProviderRegistry;
    streamingResolver: StreamingSourceResolver;
    streamingSessions: StreamingSessionManager;
    streamingPlayback: StreamingPlaybackService;
    streamingHealth: StreamingHealthService;
    sourceResolver: SourceResolver;
    subtitle: SubtitleService;
    ffmpeg: FFmpegService;
    vlc: VLCIntegrationService;
    library: LibraryService;
    download: DownloadService;
  };
}

export async function buildApp(overrides: Partial<AppConfig> = {}): Promise<AppServerContext> {
  const config = { ...loadConfig(), ...overrides };
  const dbContext = await createDatabase({
    databaseUrl: config.databaseUrl,
    pgliteDataDir: config.pgliteDataDir,
  });

  const app = Fastify({
    logger: config.nodeEnv !== 'test',
  });

  await app.register(cors, {
    origin:
      config.corsOrigin === '*'
        ? true
        : config.corsOrigin === 'desktop'
          ? (origin, cb) => {
              // Allow file:// (origin === 'null' or undefined) and local Vite dev server only
              if (!origin || origin === 'null' || origin === 'http://localhost:5173') {
                cb(null, true);
              } else {
                cb(new Error('CORS blocked for untrusted origin'), false);
              }
            }
          : [config.corsOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true,
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  await app.register(jwt, {
    secret: config.jwtSecret,
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: `${config.appName} API`,
        description: 'Universal Media Streaming and Library Management Platform API',
        version: '1.0.0',
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  const auth = new AuthenticationService(dbContext.db);
  const preferences = new UserPreferencesService(dbContext.db);
  const history = new HistoryService(dbContext.db);
  const metadata = new MetadataService(config);
  const image = new ImageService(config.imageCacheDir);
  await image.init();
  const search = new SearchService(dbContext.db, metadata);
  const providerRegistry = new ProviderRegistry(dbContext.db, config);
  await providerRegistry.syncWithDatabase();
  const addonRegistry = new AddonRegistry(dbContext.db, providerRegistry);
  await addonRegistry.init();
  const iptv = new IptvProvider(dbContext.db);
  const sourceResolver = new SourceResolver(providerRegistry);
  addonRegistry.setOnInvalidate(() => sourceResolver.invalidate());
  const subtitle = new SubtitleService();
  const streamingHealth = new StreamingHealthService();
  const streamingRegistry = new StreamingProviderRegistry(providerRegistry);
  await streamingRegistry.initAll();
  const streamingResolver = new StreamingSourceResolver(streamingRegistry, streamingHealth);
  const streamingSubtitle = new StreamingSubtitleService(subtitle);
  const streamingSessions = new StreamingSessionManager();
  const streamingPlayback = new StreamingPlaybackService(streamingSessions, streamingSubtitle);
  const streambertSubtitles = new StreambertSubtitleService();

  // Restore persisted Streambert source templates into ProviderRegistry
  const savedStreambertRows = await dbContext.db
    .select()
    .from(mediaProviders)
    .where(eq(mediaProviders.type, 'streambert'));
  for (const row of savedStreambertRows) {
    const cfg = row.configJson as unknown as StreambertSourceTemplate | undefined;
    if (cfg && cfg.movieUrlTemplate && cfg.tvUrlTemplate) {
      providerRegistry.register(
        new StreambertTemplateAdapter({
          ...cfg,
          id: row.id,
          name: row.name,
          enabled: row.enabled,
        })
      );
    }
  }
  const ffmpeg = new FFmpegService(config.tempProcessingDir);
  await ffmpeg.init();
  const vlc = new VLCIntegrationService(config.vlcPath);
  const library = new LibraryService(dbContext.db, config, ffmpeg, metadata);
  const download = new DownloadService(dbContext.db, config, library);
  await download.init();

  const defaultUser = await auth.ensureDefaultLocalUser();

  function isLoopbackIp(ip?: string): boolean {
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  }

  function hasValidAuthOrLoopback(req: { ip?: string; headers: { authorization?: string } }): boolean {
    if (isLoopbackIp(req.ip)) return true;
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return false;
    try {
      app.jwt.verify(authHeader.slice(7));
      return true;
    } catch {
      return false;
    }
  }

  async function resolveUserId(authHeader?: string): Promise<string> {
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const payload = app.jwt.verify<{ sub: string }>(authHeader.slice(7));
        if (payload?.sub) return payload.sub;
      } catch {
        // Fall back to default local user if token invalid in local mode
      }
    }
    return defaultUser.id;
  }

  // -------------------- Health & Branding --------------------
  app.get('/api/health', async (req) => {
    const vlcStatus = await vlc.detect();
    const authorized = hasValidAuthOrLoopback(req);
    return {
      status: 'ok',
      appName: config.appName,
      dbMode: dbContext.mode,
      tmdbConfigured: metadata.hasTmdbKey(),
      ffmpeg: await ffmpeg.checkAvailability(),
      vlc: authorized
        ? vlcStatus
        : { detected: vlcStatus.detected, platform: vlcStatus.platform },
    };
  });

  app.get('/api/branding', async () => getBrandConfig(process.env));

  // -------------------- Authentication --------------------
  app.post('/api/auth/register', async (req, reply) => {
    const schema = z.object({
      email: z.string().email(),
      username: z.string().min(2).max(40),
      password: z.string().min(6).max(128),
    });
    const body = schema.parse(req.body);
    try {
      const user = await auth.register(body.email, body.username, body.password);
      const token = app.jwt.sign({ sub: user.id, email: user.email, username: user.username });
      return { user, token };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Registration failed' });
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const schema = z.object({
      identifier: z.string().min(1),
      password: z.string().min(1),
    });
    const body = schema.parse(req.body);
    try {
      const user = await auth.login(body.identifier, body.password);
      const token = app.jwt.sign({ sub: user.id, email: user.email, username: user.username });
      return { user, token };
    } catch {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }
  });

  app.get('/api/auth/me', async (req) => {
    const userId = await resolveUserId(req.headers.authorization);
    const user = await auth.getUserById(userId);
    return { user };
  });

  // -------------------- Discovery & Metadata --------------------
  app.get('/api/discover/home', async () => {
    return metadata.getHomeFeeds();
  });

  app.get('/api/search', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const filters: SearchFilters = {
      query: q.q || q.query || '',
      category: (q.category as ContentCategory | 'all') || 'all',
      genre: q.genre,
      yearFrom: q.yearFrom ? Number(q.yearFrom) : undefined,
      yearTo: q.yearTo ? Number(q.yearTo) : undefined,
      language: q.language,
      resolution: q.resolution as SearchFilters['resolution'],
      format: q.format as SearchFilters['format'],
      audioCodec: q.audioCodec as SearchFilters['audioCodec'],
      sortBy: (q.sortBy as SearchFilters['sortBy']) || 'popularity',
      page: q.page ? Number(q.page) : 1,
      limit: q.limit ? Number(q.limit) : 24,
    };
    const result = await search.search(filters, req.id);
    if (filters.query) {
      req.log.info(
        {
          searchTelemetry: {
            requestId: result.telemetry.requestId,
            query: result.telemetry.query,
            cacheStatus: result.telemetry.cacheStatus,
            totalDurationMs: result.telemetry.totalDurationMs,
            resultCount: result.telemetry.resultCount,
            dedupedCount: result.telemetry.dedupedCount,
            failures: result.telemetry.providerFailures,
          },
        },
        'search completed'
      );
    }
    return result;
  });

  app.get('/api/diagnostics/search', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized diagnostics access' });
    }
    return { metrics: search.getRecentMetrics() };
  });

  app.post('/api/cache/invalidate', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized cache invalidation' });
    }
    const body = (req.body as { prefix?: string } | undefined) || {};
    const cleared = metadata.invalidateCache(body.prefix);
    return { cleared };
  });

  app.get('/api/media/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const decodedId = decodeURIComponent(id);
    const userId = await resolveUserId(req.headers.authorization);

    if (decodedId.startsWith('local:')) {
      const file = await library.getFileById(decodedId.slice('local:'.length));
      if (!file) return reply.code(404).send({ error: 'Local media file not found' });
      const inWatchlist = await history.isInWatchlist(userId, decodedId);
      return {
        id: decodedId,
        title: file.parsedTitle,
        category: (file.category as ContentCategory) || 'movie',
        releaseYear: file.parsedYear ?? undefined,
        runtimeMinutes: file.durationSeconds ? Math.round(file.durationSeconds / 60) : undefined,
        genres: ['Local Library'],
        externalIds: {},
        artwork: {
          posterOriginal: file.posterUrl ?? undefined,
          posterW500: file.posterUrl ?? undefined,
        },
        providerOrigin: 'local',
        hasPlayableSource: true,
        maxResolution: file.resolution ?? undefined,
        inWatchlist,
        productionCompanies: [],
        cast: [],
        crew: [],
        directors: [],
        similar: [],
      };
    }

    const detail = await metadata.getDetail(decodedId);
    if (!detail) return reply.code(404).send({ error: 'Media not found' });
    const inWatchlist = await history.isInWatchlist(userId, decodedId);
    return { ...detail, inWatchlist };
  });

  // -------------------- Source Resolution & Providers --------------------
  app.get('/api/providers', async () => {
    return { providers: providerRegistry.listProviders() };
  });

  app.patch('/api/providers/:id', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized provider modification' });
    }
    const { id } = req.params as { id: string };
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    await providerRegistry.setProviderEnabled(decodeURIComponent(id), enabled);
    return { ok: true };
  });

  // -------------------- Streaming Addons (Stremio/Streambert-compatible) --------------------
  app.get('/api/addons', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized' });
    }
    return { addons: addonRegistry.listAddons() };
  });

  app.post('/api/addons', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized' });
    }
    const body = z
      .object({
        manifestUrl: z.string().url(),
        trustedLocal: z.boolean().optional(),
        authHeaders: z.record(z.string()).optional(),
      })
      .parse(req.body);
    try {
      const addon = await addonRegistry.addAddon(body);
      return { addon };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid addon' });
    }
  });

  app.patch('/api/addons/:id', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized' });
    }
    const { id } = req.params as { id: string };
    const body = z
      .object({
        enabled: z.boolean().optional(),
        priority: z.number().int().min(1).max(200).optional(),
      })
      .parse(req.body);
    const decoded = decodeURIComponent(id);
    if (body.enabled !== undefined) await addonRegistry.setEnabled(decoded, body.enabled);
    if (body.priority !== undefined) await addonRegistry.updatePriority(decoded, body.priority);
    return { ok: true };
  });

  app.post('/api/addons/:id/refresh', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized' });
    }
    const { id } = req.params as { id: string };
    try {
      const addon = await addonRegistry.refreshManifest(decodeURIComponent(id));
      return { addon };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Refresh failed' });
    }
  });

  app.post('/api/addons/:id/test', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized' });
    }
    const { id } = req.params as { id: string };
    return addonRegistry.testConnectivity(decodeURIComponent(id));
  });

  app.delete('/api/addons/:id', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized' });
    }
    const { id } = req.params as { id: string };
    await addonRegistry.removeAddon(decodeURIComponent(id));
    return { ok: true };
  });

  app.get('/api/sources/:mediaId', async (req, reply) => {
    const { mediaId } = req.params as { mediaId: string };
    const { season, episode } = req.query as { season?: string; episode?: string };
    const decodedId = decodeURIComponent(mediaId);

    const reqUserId = (req as { user?: { sub?: string } }).user?.sub;
    if (decodedId.startsWith('local:')) {
      const file = await library.getFileById(decodedId.slice('local:'.length));
      if (!file) return reply.code(404).send({ error: 'Local file not found' });
      return sourceResolver.resolve({
        mediaId: decodedId,
        title: file.parsedTitle,
        year: file.parsedYear ?? undefined,
        seasonNumber: file.seasonNumber ?? undefined,
        episodeNumber: file.episodeNumber ?? undefined,
        userId: reqUserId,
      });
    }

    const detail = await metadata.getDetail(decodedId);
    if (!detail) return reply.code(404).send({ error: 'Media not found' });

    const query = buildSourceQueryFromDetail(
      detail,
      season ? Number(season) : undefined,
      episode ? Number(episode) : undefined
    );
    return sourceResolver.resolve({ ...query, userId: reqUserId });
  });

  // -------------------- Image Cache Proxy --------------------
  app.get('/api/images/proxy', async (req, reply) => {
    const { url } = req.query as { url?: string };
    if (!url) return reply.code(400).send({ error: 'Missing url parameter' });
    try {
      const { buffer, contentType } = await image.getCachedImage(url);
      reply.header('Content-Type', contentType);
      reply.header('Cache-Control', 'public, max-age=86400');
      return reply.send(buffer);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Image proxy failed' });
    }
  });

  // -------------------- Subtitles --------------------
  app.get('/api/subtitles/proxy', async (req, reply) => {
    const { url } = req.query as { url?: string };
    if (!url) return reply.code(400).send({ error: 'Missing url' });
    try {
      let allowTrustedLocal = false;
      try {
        const targetOrigin = new URL(url).origin;
        const addons = await addonRegistry.listAddons();
        allowTrustedLocal = addons.some((a) => {
          if (!a.enabled || !a.trustedLocal) return false;
          try {
            return new URL(a.baseUrl).origin === targetOrigin;
          } catch {
            return false;
          }
        });
        if (!allowTrustedLocal) {
          const sbRows = await dbContext.db
            .select()
            .from(mediaProviders)
            .where(eq(mediaProviders.type, 'streambert'));
          allowTrustedLocal = sbRows.some((r) => {
            if (!r.enabled) return false;
            const cfg = r.configJson as { trustedLocal?: boolean; movieUrlTemplate?: string } | null;
            if (!cfg?.trustedLocal || !cfg.movieUrlTemplate) return false;
            try {
              return new URL(cfg.movieUrlTemplate.replace(/\{[^}]+\}/g, '1')).origin === targetOrigin;
            } catch {
              return false;
            }
          });
        }
      } catch {
        allowTrustedLocal = false;
      }
      const vtt = await subtitle.fetchAndNormalizeToVtt(url, allowTrustedLocal);
      reply.header('Content-Type', 'text/vtt; charset=utf-8');
      return reply.send(vtt);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Subtitle fetch failed' });
    }
  });

  // -------------------- Playback & Local Streaming --------------------
  app.get('/api/playback/local/:fileId', async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    const { token, remux } = req.query as { token?: string; remux?: string };

    if (!token) return reply.code(401).send({ error: 'Missing signed token' });
    const verified = verifyMediaToken(token, config.signedUrlSecret);
    if (!verified || verified.fileId !== fileId) {
      return reply.code(403).send({ error: 'Invalid or expired media token' });
    }

    const file = await library.getFileById(fileId);
    if (!file) return reply.code(404).send({ error: 'File not found' });

    let targetPath = file.filePath;
    if (remux === '1' && file.format === 'mkv') {
      targetPath = await ffmpeg.remuxToMp4(file.filePath);
    }

    const stat = await fsp.stat(targetPath);
    const totalSize = stat.size;
    const ext = path.extname(targetPath).toLowerCase();
    const mime =
      ext === '.mp4'
        ? 'video/mp4'
        : ext === '.webm'
          ? 'video/webm'
          : ext === '.mkv'
            ? 'video/x-matroska'
            : 'application/octet-stream';

    const range = req.headers.range;
    if (range) {
      const match = range.match(/^bytes=(\d*)-(\d*)$/);
      if (!match) {
        reply.code(416);
        reply.header('Content-Range', `bytes */${totalSize}`);
        return reply.send({ error: 'Malformed Range header' });
      }

      const [, startStr, endStr] = match;
      let start: number;
      let end: number;

      if (startStr === '' && endStr !== '') {
        // Suffix byte-range: bytes=-500
        const suffix = parseInt(endStr, 10);
        start = Math.max(0, totalSize - suffix);
        end = totalSize - 1;
      } else if (startStr !== '') {
        start = parseInt(startStr, 10);
        end = endStr !== '' ? parseInt(endStr, 10) : totalSize - 1;
      } else {
        reply.code(416);
        reply.header('Content-Range', `bytes */${totalSize}`);
        return reply.send({ error: 'Invalid Range header' });
      }

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        start >= totalSize ||
        end >= totalSize ||
        start > end
      ) {
        reply.code(416);
        reply.header('Content-Range', `bytes */${totalSize}`);
        return reply.send({ error: 'Range Not Satisfiable' });
      }

      const chunkSize = end - start + 1;
      reply.code(206);
      reply.header('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      reply.header('Accept-Ranges', 'bytes');
      reply.header('Content-Length', chunkSize);
      reply.header('Content-Type', mime);
      return reply.send(fs.createReadStream(targetPath, { start, end }));
    }

    reply.header('Accept-Ranges', 'bytes');
    reply.header('Content-Length', totalSize);
    reply.header('Content-Type', mime);
    return reply.send(fs.createReadStream(targetPath));
  });

  // -------------------- VLC Integration --------------------
  app.get('/api/vlc/status', async (req) => {
    const userId = await resolveUserId(req.headers.authorization);
    const prefs = await preferences.getPreferences(userId);
    return vlc.detect(prefs.vlcExecutablePath);
  });

  app.post('/api/vlc/launch', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized VLC launch' });
    }
    const body = z
      .object({
        target: z.string().min(1),
        startSeconds: z.number().optional(),
        title: z.string().optional(),
      })
      .parse(req.body);
    const userId = await resolveUserId(req.headers.authorization);
    const prefs = await preferences.getPreferences(userId);
    const folders = await library.listFolders();
    const allowedRoots = [
      ...config.allowedLibraryRoots,
      config.downloadsDir,
      ...folders.map((f) => f.path),
    ];

    try {
      const isHttp = body.target.startsWith('http://') || body.target.startsWith('https://');
      if (isHttp) {
        const parsed = new URL(body.target);
        const isSelfStream =
          (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
          parsed.pathname.startsWith('/api/playback/local/');
        if (!isSelfStream) {
          await assertSafeRemoteUrl(body.target);
        }
      } else if (!isPathWithinRoots(body.target, allowedRoots)) {
        return reply.code(403).send({ error: 'File path is outside authorized library folders' });
      }

      return await vlc.launch(body.target, {
        startSeconds: body.startSeconds,
        title: body.title,
        manualPath: prefs.vlcExecutablePath,
      });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'VLC launch failed' });
    }
  });

  // -------------------- FFmpeg / MKV Inspection --------------------
  app.post('/api/media/inspect-file', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized file inspection' });
    }
    const { filePath } = z.object({ filePath: z.string().min(1) }).parse(req.body);
    const folders = await library.listFolders();
    const allowedRoots = [
      ...config.allowedLibraryRoots,
      config.downloadsDir,
      ...folders.map((f) => f.path),
    ];
    if (!isPathWithinRoots(filePath, allowedRoots)) {
      return reply.code(403).send({ error: 'File path is outside authorized library folders' });
    }
    try {
      return await ffmpeg.probeFile(filePath);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'FFprobe failed' });
    }
  });

  // -------------------- Local Media Library --------------------
  app.get('/api/library/folders', async () => {
    const [folders, stats] = await Promise.all([library.listFolders(), library.getDiskStats()]);
    return { folders, stats };
  });

  app.post('/api/library/folders', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized library modification' });
    }
    const body = z
      .object({
        path: z.string().min(1),
        label: z.string().optional(),
        category: z.string().optional(),
      })
      .parse(req.body);
    const userId = await resolveUserId(req.headers.authorization);
    try {
      const folder = await library.addFolder(
        body.path,
        body.label,
        (body.category as ContentCategory) || 'movie',
        userId
      );
      return { folder };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Failed to add folder' });
    }
  });

  app.post('/api/library/folders/:id/scan', async (req) => {
    const { id } = req.params as { id: string };
    const result = await library.scanFolder(id);
    sourceResolver.invalidate();
    return result;
  });

  app.delete('/api/library/folders/:id', async (req, reply) => {
    if (!hasValidAuthOrLoopback(req)) {
      return reply.code(403).send({ error: 'Unauthorized library modification' });
    }
    const { id } = req.params as { id: string };
    await library.removeFolder(id);
    sourceResolver.invalidate();
    return { ok: true };
  });

  app.get('/api/library/files', async () => {
    return { files: await library.listFiles() };
  });

  // -------------------- Download Manager --------------------
  app.get('/api/downloads', async () => {
    return { downloads: await download.listDownloads() };
  });

  app.post('/api/downloads', async (req, reply) => {
    const body = z
      .object({
        mediaId: z.string().min(1),
        title: z.string().min(1),
        posterUrl: z.string().optional(),
        quality: z.string().default('original'),
        format: z.string().default('mp4'),
        sourceUrl: z.string().url(),
      })
      .parse(req.body);
    const userId = await resolveUserId(req.headers.authorization);
    try {
      const job = await download.enqueueDownload({
        userId,
        mediaId: body.mediaId,
        title: body.title,
        posterUrl: body.posterUrl,
        quality: body.quality as any,
        format: body.format as any,
        sourceUrl: body.sourceUrl,
      });
      return { download: job };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Download failed' });
    }
  });

  app.post('/api/downloads/:id/pause', async (req) => {
    const { id } = req.params as { id: string };
    await download.pauseDownload(id);
    return { ok: true };
  });

  app.post('/api/downloads/:id/resume', async (req) => {
    const { id } = req.params as { id: string };
    await download.resumeDownload(id);
    return { ok: true };
  });

  app.post('/api/downloads/:id/cancel', async (req) => {
    const { id } = req.params as { id: string };
    await download.cancelDownload(id);
    return { ok: true };
  });

  // -------------------- Watchlist, Progress, History, Preferences --------------------
  app.get('/api/watchlist', async (req) => {
    const userId = await resolveUserId(req.headers.authorization);
    return { items: await history.getWatchlist(userId) };
  });

  app.post('/api/watchlist', async (req) => {
    const body = z
      .object({
        id: z.string(),
        title: z.string(),
        category: z.string().default('movie'),
        posterUrl: z.string().optional(),
        releaseYear: z.number().optional(),
        rating: z.number().optional(),
      })
      .parse(req.body);
    const userId = await resolveUserId(req.headers.authorization);
    await history.addToWatchlist(userId, {
      id: body.id,
      title: body.title,
      category: body.category as ContentCategory,
      releaseYear: body.releaseYear,
      rating: body.rating,
      genres: [],
      externalIds: {},
      artwork: { posterOriginal: body.posterUrl, posterW500: body.posterUrl },
      providerOrigin: 'tmdb',
    });
    return { ok: true };
  });

  app.delete('/api/watchlist/:mediaId', async (req) => {
    const { mediaId } = req.params as { mediaId: string };
    const userId = await resolveUserId(req.headers.authorization);
    await history.removeFromWatchlist(userId, decodeURIComponent(mediaId));
    return { ok: true };
  });

  app.get('/api/progress', async (req) => {
    const userId = await resolveUserId(req.headers.authorization);
    return { items: await history.getContinueWatching(userId) };
  });

  app.get('/api/progress/:mediaId', async (req) => {
    const { mediaId } = req.params as { mediaId: string };
    const { episodeId } = req.query as { episodeId?: string };
    const userId = await resolveUserId(req.headers.authorization);
    return { progress: await history.getProgressForMedia(userId, decodeURIComponent(mediaId), episodeId) };
  });

  app.post('/api/progress', async (req) => {
    const body = z
      .object({
        mediaId: z.string(),
        episodeId: z.string().optional(),
        title: z.string(),
        posterUrl: z.string().optional(),
        backdropUrl: z.string().optional(),
        positionSeconds: z.number().min(0),
        durationSeconds: z.number().min(0),
      })
      .parse(req.body);
    const userId = await resolveUserId(req.headers.authorization);
    const item = await history.saveProgress(userId, body);
    return { progress: item };
  });

  app.get('/api/history', async (req) => {
    const userId = await resolveUserId(req.headers.authorization);
    return { items: await history.getWatchHistory(userId) };
  });

  app.get('/api/preferences', async (req) => {
    const userId = await resolveUserId(req.headers.authorization);
    return { preferences: await preferences.getPreferences(userId) };
  });

  app.patch('/api/preferences', async (req) => {
    const userId = await resolveUserId(req.headers.authorization);
    const updated = await preferences.updatePreferences(userId, req.body as Record<string, unknown>);
    if (updated.maxConcurrentDownloads) {
      download.setMaxConcurrent(updated.maxConcurrentDownloads);
    }
    return { preferences: updated };
  });

  // -------------------- IPTV & EPG --------------------
  app.get('/api/iptv/playlists', async () => {
    return { playlists: await iptv.playlistService.listPlaylists() };
  });

  app.post('/api/iptv/playlists', async (req, reply) => {
    const body = z
      .object({
        name: z.string().optional(),
        sourceType: z.enum(['url', 'file']).default('url'),
        sourceValue: z.string().min(1),
        epgUrl: z.string().optional(),
        trustedLocal: z.boolean().optional(),
        authHeaders: z.record(z.string()).optional(),
      })
      .parse(req.body);
    try {
      const playlist = await iptv.playlistService.addPlaylist(body);
      return { playlist };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Failed to add playlist' });
    }
  });

  app.post('/api/iptv/playlists/:id/refresh', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const playlist = await iptv.playlistService.refreshPlaylist(decodeURIComponent(id));
      return { playlist };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Failed to refresh playlist' });
    }
  });

  app.patch('/api/iptv/playlists/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = z.object({ enabled: z.boolean() }).parse(req.body);
    await iptv.playlistService.setEnabled(decodeURIComponent(id), body.enabled);
    return { ok: true };
  });

  app.delete('/api/iptv/playlists/:id', async (req) => {
    const { id } = req.params as { id: string };
    await iptv.playlistService.removePlaylist(decodeURIComponent(id));
    return { ok: true };
  });

  app.get('/api/iptv/epg', async () => {
    return { sources: await iptv.epgService.listSources() };
  });

  app.post('/api/iptv/epg', async (req, reply) => {
    const body = z
      .object({
        name: z.string().optional(),
        sourceType: z.enum(['url', 'file']).default('url'),
        sourceValue: z.string().min(1),
        trustedLocal: z.boolean().optional(),
      })
      .parse(req.body);
    try {
      const source = await iptv.epgService.addSource(body);
      return { source };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Failed to add EPG source' });
    }
  });

  app.post('/api/iptv/epg/:id/refresh', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const source = await iptv.epgService.refreshSource(decodeURIComponent(id));
      return { source };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Failed to refresh EPG source' });
    }
  });

  app.patch('/api/iptv/epg/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = z.object({ enabled: z.boolean() }).parse(req.body);
    await iptv.epgService.setEnabled(decodeURIComponent(id), body.enabled);
    return { ok: true };
  });

  app.delete('/api/iptv/epg/:id', async (req) => {
    const { id } = req.params as { id: string };
    await iptv.epgService.removeSource(decodeURIComponent(id));
    return { ok: true };
  });

  app.get('/api/iptv/groups', async () => {
    return { groups: await iptv.channelService.listGroups() };
  });

  app.get('/api/iptv/channels', async (req) => {
    const q = req.query as {
      group?: string;
      search?: string;
      favoritesOnly?: string;
      recentOnly?: string;
      playlistId?: string;
      page?: string;
      limit?: string;
    };
    return iptv.channelService.listChannels({
      group: q.group,
      search: q.search,
      favoritesOnly: q.favoritesOnly === 'true',
      recentOnly: q.recentOnly === 'true',
      playlistId: q.playlistId,
      page: q.page ? Number(q.page) : 1,
      limit: q.limit ? Number(q.limit) : 100,
    });
  });

  app.get('/api/iptv/channels/:id/epg', async (req, reply) => {
    const { id } = req.params as { id: string };
    const channel = await iptv.channelService.getChannelById(decodeURIComponent(id));
    if (!channel) return reply.code(404).send({ error: 'Channel not found' });
    const schedule = await iptv.epgService.getChannelSchedule(channel);
    return { channel, schedule };
  });

  app.post('/api/iptv/channels/:id/favorite', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await iptv.channelService.toggleFavorite(decodeURIComponent(id));
    } catch (err) {
      return reply.code(404).send({ error: err instanceof Error ? err.message : 'Channel not found' });
    }
  });

  app.post('/api/iptv/channels/:id/play', async (req, reply) => {
    const { id } = req.params as { id: string };
    const decoded = decodeURIComponent(id);
    try {
      const channel = await iptv.channelService.getChannelById(decoded);
      if (!channel) return reply.code(404).send({ error: 'Channel not found' });
      const source = await iptv.channelService.buildPlayableSource(decoded);
      await iptv.channelService.markWatched(decoded);
      return { channel, source };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Channel stream unavailable' });
    }
  });

  app.get('/api/iptv/stream-proxy', async (req, reply) => {
    const { channelId, url } = req.query as { channelId?: string; url?: string };
    if (!channelId || !url) return reply.code(400).send({ error: 'Missing channelId or url' });

    const proxyCtx = await iptv.channelService.getChannelProxyContext(channelId);
    if (!proxyCtx) return reply.code(404).send({ error: 'Channel or enabled playlist not found' });

    try {
      let currentUrl = await iptv.validator.validateUrl(url, proxyCtx.trustedLocal);
      let upstream: Response | null = null;

      for (let hop = 0; hop <= 3; hop++) {
        const res = await fetch(currentUrl.toString(), {
          headers: {
            'User-Agent': 'HappyHappy-IPTV/1.0',
            ...(proxyCtx.authHeaders || {}),
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(12000),
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          if (!loc || hop === 3) {
            return reply.code(502).send({ error: 'Invalid or excessive upstream redirects' });
          }
          currentUrl = await iptv.validator.validateUrl(
            new URL(loc, currentUrl).toString(),
            proxyCtx.trustedLocal
          );
          continue;
        }
        upstream = res;
        break;
      }

      if (!upstream || !upstream.ok) {
        return reply.code(upstream?.status || 502).send({ error: `Upstream HTTP ${upstream?.status || 502}` });
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const isPlaylist =
        currentUrl.pathname.toLowerCase().endsWith('.m3u8') ||
        contentType.toLowerCase().includes('mpegurl');

      if (isPlaylist) {
        const text = await upstream.text();
        const rewritten = text
          .split(/\r?\n/)
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                try {
                  const abs = new URL(uri, currentUrl).toString();
                  return `URI="/api/iptv/stream-proxy?channelId=${encodeURIComponent(
                    channelId
                  )}&url=${encodeURIComponent(abs)}"`;
                } catch {
                  return `URI="${uri}"`;
                }
              });
            }
            try {
              const abs = new URL(trimmed, currentUrl).toString();
              return `/api/iptv/stream-proxy?channelId=${encodeURIComponent(
                channelId
              )}&url=${encodeURIComponent(abs)}`;
            } catch {
              return line;
            }
          })
          .join('\n');
        reply.header('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        reply.header('Cache-Control', 'no-store');
        return reply.send(rewritten);
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      reply.header('Content-Type', contentType);
      reply.header('Cache-Control', 'no-store');
      return reply.send(buf);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Stream proxy failed' });
    }
  });

  // -------------------- Streaming Engine Sessions & Health --------------------
  app.get('/api/streaming/providers', async () => {
    return { providers: streamingRegistry.listSettings() };
  });

  app.patch('/api/streaming/providers/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        enabled: z.boolean().optional(),
        timeoutMs: z.number().int().min(500).max(30000).optional(),
        maxRetries: z.number().int().min(0).max(3).optional(),
      })
      .parse(req.body);
    await streamingRegistry.updateProvider(decodeURIComponent(id), body);
    sourceResolver.invalidate();
    return { ok: true };
  });

  app.get('/api/streaming/health', async () => {
    const providers = await streamingHealth.checkAll(streamingRegistry.getAllProviders());
    return { providers, activeSessions: streamingSessions.getActiveCount() };
  });

  app.post('/api/streaming/sessions', async (req, reply) => {
    const body = z
      .object({
        mediaId: z.string().min(1),
        episodeId: z.string().optional(),
        title: z.string().min(1),
        providerId: z.string().min(1),
        providerName: z.string().min(1),
        variantId: z.string().min(1),
        format: z.enum(['mp4', 'mkv', 'webm', 'hls', 'dash', 'other']),
        resolution: z.enum(['2160p', '1440p', '1080p', '720p', '576p', '480p', 'original']),
        streamUrl: z.string().min(1),
        subtitles: z
          .array(
            z.object({
              id: z.string(),
              language: z.string(),
              label: z.string(),
              format: z.enum(['srt', 'vtt', 'ass']),
              url: z.string(),
            })
          )
          .optional(),
        modeOverride: z.enum(['native', 'embed']).optional(),
        identityStatus: z.enum(['VERIFIED_MATCH', 'POSSIBLE_MATCH', 'REJECTED']).optional(),
      })
      .parse(req.body);

    if (body.identityStatus && body.identityStatus !== 'VERIFIED_MATCH') {
      return reply
        .code(400)
        .send({ error: `Cannot start playback session for ${body.identityStatus} candidate` });
    }

    try {
      const addons = await addonRegistry.listAddons();
      const matchedAddon = addons.find((a) => a.id === body.providerId);
      let trustedLocal = Boolean(matchedAddon?.enabled && matchedAddon?.trustedLocal);
      let playbackHeaders: Record<string, string> | undefined;

      if (body.providerId.startsWith('streambert:')) {
        const sbRows = await dbContext.db
          .select()
          .from(mediaProviders)
          .where(eq(mediaProviders.id, body.providerId));
        const cfg = sbRows[0]?.configJson as
          | { trustedLocal?: boolean; playbackHeaders?: Record<string, string> }
          | undefined;
        if (sbRows[0]?.enabled && cfg?.trustedLocal) {
          trustedLocal = true;
        }
        if (cfg?.playbackHeaders) {
          playbackHeaders = cfg.playbackHeaders;
        }
      }

      const session = await streamingPlayback.createPlaybackSession({
        ...body,
        trustedLocal,
        playbackHeaders,
      });
      return { session };
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : 'Failed to create playback session' });
    }
  });

  app.delete('/api/streaming/sessions/:id', async (req) => {
    const { id } = req.params as { id: string };
    const ended = streamingSessions.endSession(decodeURIComponent(id));
    return { ok: ended };
  });

  app.get('/api/streaming/sessions/:id/stream', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { url } = req.query as { url?: string };
    try {
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const proxied = await streamingPlayback.proxySessionStream(
        decodeURIComponent(id),
        url,
        rangeHeader
      );
      reply.code(proxied.status);
      reply.header('Content-Type', proxied.contentType);
      for (const [k, v] of Object.entries(proxied.headers)) {
        reply.header(k, v);
      }
      return reply.send(proxied.body);
    } catch (err) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : 'Session stream failed' });
    }
  });

  // -------------------- Streambert Adapted Subtitles & Source Templates --------------------
  app.get('/api/streambert/subtitles', async (req) => {
    const q = req.query as {
      tmdbId?: string;
      imdbId?: string;
      mediaType?: 'movie' | 'tv';
      season?: string;
      episode?: string;
      language?: string;
    };
    return streambertSubtitles.searchSubtitles({
      tmdbId: q.tmdbId,
      imdbId: q.imdbId,
      mediaType: q.mediaType === 'tv' ? 'tv' : 'movie',
      season: q.season ? Number(q.season) : undefined,
      episode: q.episode ? Number(q.episode) : undefined,
      language: q.language,
    });
  });

  app.get('/api/streambert/sources', async () => {
    const rows = await dbContext.db
      .select()
      .from(mediaProviders)
      .where(eq(mediaProviders.type, 'streambert'));
    return {
      sources: rows.map((r) => {
        const cfg = { ...(r.configJson as Record<string, unknown>) };
        const hasPlaybackHeaders = Boolean(
          cfg.playbackHeaders && Object.keys(cfg.playbackHeaders as Record<string, string>).length > 0
        );
        delete cfg.playbackHeaders;
        return {
          ...cfg,
          id: r.id,
          name: r.name,
          enabled: r.enabled,
          hasPlaybackHeaders,
        };
      }),
    };
  });

  app.post('/api/streambert/sources', async (req) => {
    const body = z
      .object({
        name: z.string().min(1),
        idType: z.enum(['imdb', 'tmdb', 'kinopoisk', 'anilist']).default('imdb'),
        movieOnly: z.boolean().optional(),
        movieUrlTemplate: z.string().min(1),
        tvUrlTemplate: z.string().default(''),
        trustedLocal: z.boolean().optional(),
        langParam: z.string().optional(),
        defaultLang: z.string().optional(),
        extraParams: z.record(z.string()).optional(),
        playbackHeaders: z.record(z.string()).optional(),
      })
      .parse(req.body);

    const id = `streambert:${crypto.createHash('sha1').update(`${body.name}:${body.movieUrlTemplate}`).digest('hex').slice(0, 10)}`;
    const tpl: StreambertSourceTemplate = {
      id,
      name: body.name.trim(),
      enabled: true,
      trustedLocal: Boolean(body.trustedLocal),
      idType: body.idType,
      movieOnly: Boolean(body.movieOnly),
      movieUrlTemplate: body.movieUrlTemplate.trim(),
      tvUrlTemplate: body.tvUrlTemplate.trim(),
      langParam: body.langParam,
      defaultLang: body.defaultLang,
      extraParams: body.extraParams,
      playbackHeaders: body.playbackHeaders,
    };

    await dbContext.db
      .insert(mediaProviders)
      .values({
        id,
        name: tpl.name,
        type: 'streambert',
        enabled: true,
        priority: 78,
        baseUrl: tpl.movieUrlTemplate,
        configJson: tpl as unknown as Record<string, unknown>,
      })
      .onConflictDoUpdate({
        target: mediaProviders.id,
        set: {
          name: tpl.name,
          enabled: true,
          baseUrl: tpl.movieUrlTemplate,
          configJson: tpl as unknown as Record<string, unknown>,
        },
      });

    providerRegistry.register(new StreambertTemplateAdapter(tpl));
    sourceResolver.invalidate();
    const { playbackHeaders: _hidden, ...publicTpl } = tpl;
    return {
      source: {
        ...publicTpl,
        hasPlaybackHeaders: Boolean(tpl.playbackHeaders && Object.keys(tpl.playbackHeaders).length > 0),
      },
    };
  });

  app.patch('/api/streambert/sources/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const decoded = decodeURIComponent(id);
    const body = z.object({ enabled: z.boolean() }).parse(req.body);

    const rows = await dbContext.db
      .select()
      .from(mediaProviders)
      .where(eq(mediaProviders.id, decoded));
    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Streambert source not found' });
    }
    const cfg = { ...(rows[0]!.configJson as Record<string, unknown>), enabled: body.enabled };
    await dbContext.db
      .update(mediaProviders)
      .set({ enabled: body.enabled, configJson: cfg })
      .where(eq(mediaProviders.id, decoded));
    await providerRegistry.setProviderEnabled(decoded, body.enabled);
    sourceResolver.invalidate();
    return { ok: true, id: decoded, enabled: body.enabled };
  });

  app.delete('/api/streambert/sources/:id', async (req) => {
    const { id } = req.params as { id: string };
    const decoded = decodeURIComponent(id);
    providerRegistry.unregister?.(decoded);
    await dbContext.db.delete(mediaProviders).where(eq(mediaProviders.id, decoded));
    sourceResolver.invalidate();
    return { ok: true };
  });

  return {
    app,
    dbContext,
    config,
    services: {
      auth,
      preferences,
      history,
      metadata,
      image,
      search,
      providerRegistry,
      addonRegistry,
      iptv,
      streamingRegistry,
      streamingResolver,
      streamingSessions,
      streamingPlayback,
      streamingHealth,
      sourceResolver,
      subtitle,
      ffmpeg,
      vlc,
      library,
      download,
    },
  };
}
