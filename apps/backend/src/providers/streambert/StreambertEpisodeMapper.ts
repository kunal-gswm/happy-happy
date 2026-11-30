/*
 * Adapted from truelockmc/streambert (v2.7.0) — src/utils/episodeMappings.js
 * Copyright (C) truelockmc
 * Licensed under GNU General Public License v3.0 (GPL-3.0).
 *
 * Modifications for Happy Happy:
 * - Ported to TypeScript for backend TV episode number mapping.
 */

export const EPISODE_GROUP_IDS: Record<number, string> = {
  // Money Heist / La Casa de Papel, Netflix order (13+9+8+8+5+5 eps)
  71446: '5eb730dfca7ec6001f7beb51',
};

export interface EpisodeGroupPayload {
  groups?: Array<{
    order: number;
    episodes?: Array<{
      order: number;
      season_number: number;
      episode_number: number;
    }>;
  }>;
}

export function buildEpisodeGroupMap(
  groupData: EpisodeGroupPayload
): Map<string, { season: number; episode: number }> {
  const map = new Map<string, { season: number; episode: number }>();
  if (!groupData?.groups) return map;

  const sortedGroups = [...groupData.groups].sort((a, b) => a.order - b.order);
  sortedGroups.forEach((group, groupIndex) => {
    const sourceSeason = groupIndex + 1;
    const sortedEpisodes = [...(group.episodes || [])].sort((a, b) => a.order - b.order);
    sortedEpisodes.forEach((ep, epIndex) => {
      map.set(`${ep.season_number}_${ep.episode_number}`, {
        season: sourceSeason,
        episode: epIndex + 1,
      });
    });
  });

  return map;
}

export function applyEpisodeMapping(
  season: number,
  episode: number,
  groupMap?: Map<string, { season: number; episode: number }> | null
): { season: number; episode: number } {
  if (!groupMap) return { season, episode };
  const mapped = groupMap.get(`${season}_${episode}`);
  return mapped ?? { season, episode };
}
