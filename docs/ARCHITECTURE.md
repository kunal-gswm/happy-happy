# HAPPY HAPPY — System Architecture

## Overview

HAPPY HAPPY is a universal media streaming and library management platform built as a TypeScript monorepo with two client applications (Desktop & Web) sharing one modular Fastify backend and normalized PostgreSQL schema.

## Monorepo Structure

- `packages/shared`: Canonical domain types, configurable branding (`HAPPY HAPPY`), media filename parser, poster priority resolver, and fuzzy search utilities.
- `packages/db`: Drizzle ORM PostgreSQL schema (18 normalized tables with indexes), idempotent DDL migrations, and connection manager (supporting PostgreSQL via `pg` and embedded PostgreSQL via `@electric-sql/pglite` for zero-config local/desktop runs).
- `apps/backend`: Modular Fastify + TypeScript + OpenAPI (`/docs`) backend:
  - `AuthenticationService` (scrypt + JWT)
  - `MetadataService` (TMDB, TVmaze, AniList, Internet Archive)
  - `ImageService` (SSRF-safe image proxy & local cache)
  - `SearchService` (multi-provider + local library + fuzzy matching + filters)
  - `ProviderRegistry` & `SourceResolver` (Local, Internet Archive, Jellyfin, diagnostics)
  - `FFmpegService` (isolated MKV probing, remuxing, subtitle extraction)
  - `VLCIntegrationService` (cross-platform VLC detection & safe spawning)
  - `LibraryService` (recursive folder scanner & filename/FFprobe matching)
  - `DownloadService` (HTTP Range download queue, pause/resume/cancel, atomic rename, auto library import)
  - `HistoryService` & `UserPreferencesService`
- `apps/web`: Responsive React + Vite + Tailwind CSS + Framer Motion + `hls.js` web application.
- `apps/desktop`: Electron desktop shell embedding the backend and bundling the web UI, with native folder/VLC dialogs, notifications, and `electron-builder` packaging for Ubuntu (AppImage, DEB), Windows (NSIS), and macOS (DMG).
