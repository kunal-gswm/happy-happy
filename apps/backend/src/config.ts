import dotenv from 'dotenv';
import path from 'node:path';
import { getBrandConfig } from '@happy-happy/shared';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export interface AppConfig {
  appName: string;
  nodeEnv: string;
  port: number;
  host: string;
  corsOrigin: string;
  jwtSecret: string;
  signedUrlSecret: string;
  databaseUrl: string;
  pgliteDataDir: string;
  tmdbApiKey: string;
  tmdbLanguage: string;
  downloadsDir: string;
  tempProcessingDir: string;
  imageCacheDir: string;
  allowedLibraryRoots: string[];
  jellyfinUrl: string;
  jellyfinApiKey: string;
  plexUrl: string;
  plexToken: string;
  vlcPath: string;
}

export function loadConfig(): AppConfig {
  const brand = getBrandConfig(process.env);
  const rootData = path.resolve(process.cwd(), 'data');

  return {
    appName: brand.name,
    nodeEnv: process.env.NODE_ENV || 'development',
    port: parseInt(process.env.PORT || '4000', 10),
    host: process.env.HOST || '0.0.0.0',
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    jwtSecret: process.env.JWT_SECRET || 'dev-only-happy-happy-jwt-secret-change-in-prod-32chars',
    signedUrlSecret: process.env.SIGNED_URL_SECRET || 'dev-only-happy-happy-signed-url-secret',
    databaseUrl: process.env.DATABASE_URL || '',
    pgliteDataDir: process.env.PGLITE_DATA_DIR || path.join(rootData, 'pglite'),
    tmdbApiKey: process.env.TMDB_API_KEY || '',
    tmdbLanguage: process.env.TMDB_LANGUAGE || 'en-US',
    downloadsDir: path.resolve(process.env.DOWNLOADS_DIR || path.join(rootData, 'downloads')),
    tempProcessingDir: path.resolve(process.env.TEMP_PROCESSING_DIR || path.join(rootData, 'tmp')),
    imageCacheDir: path.resolve(process.env.IMAGE_CACHE_DIR || path.join(rootData, 'image-cache')),
    allowedLibraryRoots: (process.env.ALLOWED_LIBRARY_ROOTS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((p) => path.resolve(p)),
    jellyfinUrl: process.env.JELLYFIN_URL || '',
    jellyfinApiKey: process.env.JELLYFIN_API_KEY || '',
    plexUrl: process.env.PLEX_URL || '',
    plexToken: process.env.PLEX_TOKEN || '',
    vlcPath: process.env.VLC_PATH || '',
  };
}
