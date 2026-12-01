// Weather: Home Assistant's weather entity when HA is configured, otherwise Open-Meteo (no key) for
// WEATHER_LAT/WEATHER_LON. Conditions are normalised to HA's condition names so the UI has one icon set.

import type { HomeAssistant } from "./home-assistant.ts";
import { addDays, dateOf, today, TZ } from "../dates.ts";

export type Weather = {
  source: "home-assistant" | "open-meteo" | "demo";
  now: { temp: number | null; condition: string };
  days: { date: string; condition: string; max: number | null; min: number | null; rain: number | null }[];
};

/** WMO weather codes (Open-Meteo) → HA conditions. */
export function wmoToCondition(code: number, isDay = true): string {
  if (code === 0) return isDay ? "sunny" : "clear-night";
  if (code <= 2) return "partlycloudy";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return code === 65 || code === 82 ? "pouring" : "rainy";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snowy";
  if (code >= 95) return "lightning-rainy";
  return "cloudy";
}

export async function openMeteo(lat: string, lon: string): Promise<Weather> {
  const q = new URLSearchParams({
    latitude: lat, longitude: lon, timezone: TZ, forecast_days: "5",
    current: "temperature_2m,weather_code,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Open-Meteo: HTTP ${res.status}`);
  const b = (await res.json()) as {
    current: { temperature_2m: number; weather_code: number; is_day: number };
    daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: number[] };
  };
  return {
    source: "open-meteo",
    now: { temp: b.current.temperature_2m, condition: wmoToCondition(b.current.weather_code, b.current.is_day === 1) },
    days: b.daily.time.map((date, i) => ({
      date, condition: wmoToCondition(b.daily.weather_code[i]), max: b.daily.temperature_2m_max[i], min: b.daily.temperature_2m_min[i], rain: b.daily.precipitation_probability_max[i],
    })),
  };
}

export async function haWeather(ha: HomeAssistant, entity: string): Promise<Weather> {
  const state = await ha.state(entity);
  const forecast = await ha.forecast(entity);
  return {
    source: "home-assistant",
    now: { temp: typeof state.attributes.temperature === "number" ? state.attributes.temperature : null, condition: state.state },
    days: forecast.slice(0, 5).map((f) => ({
      date: dateOf(new Date(f.datetime)), condition: f.condition, max: f.temperature ?? null, min: f.templow ?? null, rain: f.precipitation_probability ?? null,
    })),
  };
}

export function demoWeather(): Weather {
  const t = today();
  const conds = ["partlycloudy", "rainy", "cloudy", "sunny", "partlycloudy"];
  return {
    source: "demo",
    now: { temp: 7, condition: "partlycloudy" },
    days: conds.map((condition, i) => ({ date: addDays(t, i), condition, max: 8 + i, min: 2 + (i % 3), rain: [20, 80, 40, 5, 10][i] })),
  };
}
