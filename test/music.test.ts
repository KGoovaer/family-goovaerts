import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_VOLUME, musicService, speakers } from "../src/integrations/music.ts";
import type { HaState } from "../src/integrations/home-assistant.ts";

const st = (entity_id: string, state: string, attributes: Record<string, any> = {}): HaState => ({ entity_id, state, attributes });
const STATES = [
  st("media_player.sonos_move", "paused", { device_class: "speaker", friendly_name: "Sonos", volume_level: 0.3, source: "Dancing Shoes",
    source_list: ["Dancing Shoes", "VRT MNM 88.3 (Top-40-Pop muziek)", "Nostalgie Vlaanderen 104.5 (Classic Hits)"] }),
  st("media_player.lg_tv", "off", { device_class: "tv", source_list: ["HDMI 1"] }),
  st("media_player.spotifyplus_koen", "idle", { friendly_name: "SpotifyPlus" }),
  st("media_player.sonos_gone", "unavailable", { device_class: "speaker", restored: true, source_list: ["Kids"] }),
];

test("speakers: Sonos-like players with favourites, no TVs or Spotify accounts; radio stations recognised", () => {
  const sp = speakers(STATES);
  assert.deepEqual(sp.map((s) => [s.id, s.available]), [["media_player.sonos_move", true], ["media_player.sonos_gone", false]]);
  assert.deepEqual(sp[0].favorites.map((f) => f.radio), [false, true, true]);
  assert.equal(sp[0].volume, 0.3);
});

test("HA_MUSIC_PLAYERS picks and labels the speakers", () => {
  const sp = speakers(STATES, [{ id: "media_player.sonos_move", label: "Keuken" }, { id: "media_player.nope", label: null }]);
  assert.deepEqual(sp.map((s) => s.name), ["Keuken"]);
});

test("musicService: favourites only from the list, volume capped for the kids' wall, unknown actions refused", () => {
  const [sp] = speakers(STATES);
  assert.deepEqual(musicService(sp, "favorite", "Dancing Shoes"), { service: "select_source", data: { entity_id: sp.id, source: "Dancing Shoes" } });
  assert.throws(() => musicService(sp, "favorite", "Something else"));
  assert.equal(musicService(sp, "volume", 1).data.volume_level, MAX_VOLUME);
  assert.equal(musicService(sp, "volume", -1).data.volume_level, 0);
  assert.throws(() => musicService(sp, "volume", "loud"));
  assert.throws(() => musicService(sp, "turn_off", null));
  assert.equal(musicService(sp, "pause", null).service, "media_pause");
});
