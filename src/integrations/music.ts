// Muziek: the Sonos speakers in Home Assistant and their Sonos favourites (Spotify playlists, radio stations),
// which HA exposes as the speaker's source_list. Starting a favourite = media_player.select_source.
// HA_MUSIC_PLAYERS (comma list, optional "=label") picks the speakers; without it every media_player with
// device_class "speaker" and a source list.

import type { HaState } from "./home-assistant.ts";

export type Speaker = {
  id: string; name: string; state: string; available: boolean; playing: boolean;
  volume: number | null; title: string | null; artist: string | null; source: string | null;
  favorites: { name: string; radio: boolean }[];
};

export type MusicAction = "play" | "pause" | "next" | "previous" | "volume" | "favorite";
export const MUSIC_ACTIONS: MusicAction[] = ["play", "pause", "next", "previous", "volume", "favorite"];

/** The wall is a kids' wall: the volume buttons never go above this. */
export const MAX_VOLUME = 0.6;

const RADIO = /radio|\bfm\b|\d{2,3}[.,]\d\b|vrt|mnm|stubru|studio brussel|nostalgie|qmusic|joe\b/i;

export function speakers(states: HaState[], players: { id: string; label: string | null }[] = []): Speaker[] {
  const byId = new Map(states.map((s) => [s.entity_id, s]));
  const chosen = players.length
    ? players.flatMap(({ id, label }) => (byId.has(id) ? [{ s: byId.get(id)!, label }] : []))
    : states.filter((s) => s.entity_id.startsWith("media_player.") && s.attributes.device_class === "speaker" && (s.attributes.source_list ?? []).length)
        .map((s) => ({ s, label: null as string | null }));
  return chosen.map(({ s, label }) => {
    const a = s.attributes;
    const available = !["unavailable", "unknown"].includes(s.state) && !a.restored;
    return {
      id: s.entity_id, name: label ?? a.friendly_name ?? s.entity_id, state: s.state, available, playing: s.state === "playing",
      volume: typeof a.volume_level === "number" ? a.volume_level : null,
      title: a.media_title ?? null, artist: a.media_artist ?? a.media_album_name ?? null, source: a.source ?? null,
      favorites: (a.source_list ?? []).map((name: string) => ({ name, radio: RADIO.test(name) })),
    };
  });
}

/** Maps a wall action to one HA service call; throws on anything the wall may not do. */
export function musicService(sp: Speaker, action: string, value: unknown): { service: string; data: Record<string, unknown> } {
  const entity_id = sp.id;
  switch (action) {
    case "play": return { service: "media_play", data: { entity_id } };
    case "pause": return { service: "media_pause", data: { entity_id } };
    case "next": return { service: "media_next_track", data: { entity_id } };
    case "previous": return { service: "media_previous_track", data: { entity_id } };
    case "volume": {
      const v = Number(value);
      if (!Number.isFinite(v)) throw new Error("bad volume");
      return { service: "volume_set", data: { entity_id, volume_level: Math.round(Math.min(MAX_VOLUME, Math.max(0, v)) * 100) / 100 } };
    }
    case "favorite": {
      if (!sp.favorites.some((f) => f.name === value)) throw new Error("not a favourite of this speaker");
      return { service: "select_source", data: { entity_id, source: value } };
    }
    default: throw new Error("unknown action");
  }
}

export function demoMusic(): Speaker[] {
  return [{
    id: "media_player.woonkamer", name: "Woonkamer", state: "paused", available: true, playing: false, volume: 0.25,
    title: "Dansen op de tafel", artist: "Kinderliedjes", source: "Kinderliedjes",
    favorites: [
      { name: "Kinderliedjes", radio: false }, { name: "Kerstmuziek", radio: false }, { name: "Rustig slapen", radio: false },
      { name: "VRT MNM 88.3", radio: true }, { name: "VRT Studio Brussel 100.9", radio: true },
    ],
  }];
}
