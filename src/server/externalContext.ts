import { and, eq, gt } from 'drizzle-orm';
import { db, isDbAvailable } from '../db/index.ts';
import { externalContextSnapshots } from '../db/schema.ts';
import type { ChargingContextJson, WeatherContextJson } from '../db/schema.ts';

function bucketCoord(val: number): number {
  return Math.round(val * 10) / 10;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 3500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLocationWeatherContext(
  latitude: number,
  longitude: number,
  fallbackTempC: number,
): Promise<WeatherContextJson> {
  const latB = bucketCoord(latitude);
  const lonB = bucketCoord(longitude);
  const cacheKey = `weather:${latB}:${lonB}`;

  if (isDbAvailable()) {
    try {
      const cached = await db
        .select()
        .from(externalContextSnapshots)
        .where(
          and(
            eq(externalContextSnapshots.cacheKey, cacheKey),
            gt(externalContextSnapshots.expiresAt, new Date()),
          ),
        )
        .limit(1);

      if (cached.length > 0) {
        return cached[0].payload as unknown as WeatherContextJson;
      }
    } catch (err) {
      console.warn('Weather cache lookup skipped:', err);
    }
  }

  try {
    const endDate = new Date();
    endDate.setDate(endDate.getDate() - 2);
    const startDate = new Date(endDate);
    startDate.setFullYear(startDate.getFullYear() - 1);

    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m`;
    const archiveUrl = `https://archive-api.open-meteo.com/v1/archive?latitude=${latitude}&longitude=${longitude}&start_date=${fmt(startDate)}&end_date=${fmt(endDate)}&daily=temperature_2m_mean,temperature_2m_max&timezone=UTC`;

    const [forecastRes, archiveRes] = await Promise.all([
      fetchWithTimeout(forecastUrl),
      fetchWithTimeout(archiveUrl),
    ]);

    let currentTemp = fallbackTempC;
    if (forecastRes.ok) {
      const fJson = (await forecastRes.json()) as { current?: { temperature_2m?: number } };
      if (typeof fJson.current?.temperature_2m === 'number') {
        currentTemp = Math.round(fJson.current.temperature_2m * 10) / 10;
      }
    }

    let annualMean = fallbackTempC;
    let hotDays = 0;
    if (archiveRes.ok) {
      const aJson = (await archiveRes.json()) as {
        daily?: { temperature_2m_mean?: (number | null)[]; temperature_2m_max?: (number | null)[] };
      };
      const means = (aJson.daily?.temperature_2m_mean ?? []).filter(
        (v): v is number => typeof v === 'number',
      );
      const maxes = (aJson.daily?.temperature_2m_max ?? []).filter(
        (v): v is number => typeof v === 'number',
      );
      if (means.length > 0) {
        annualMean = Math.round((means.reduce((a, b) => a + b, 0) / means.length) * 10) / 10;
      }
      if (maxes.length > 0) {
        hotDays = maxes.filter((t) => t >= 30.0).length;
      }
    }

    const result: WeatherContextJson = {
      source: 'open_meteo',
      current_temp_c: currentTemp,
      annual_mean_temp_c: annualMean,
      annual_days_above_30c: hotDays,
    };

    if (isDbAvailable()) {
      try {
        const expiresAt = new Date(Date.now() + 6 * 60 * 60 * 1000);
        await db
          .insert(externalContextSnapshots)
          .values({
            cacheKey,
            provider: 'open_meteo',
            latBucket: latB,
            lonBucket: lonB,
            radiusKm: 25,
            payload: result as unknown as Record<string, unknown>,
            expiresAt,
          })
          .onConflictDoUpdate({
            target: externalContextSnapshots.cacheKey,
            set: {
              payload: result as unknown as Record<string, unknown>,
              fetchedAt: new Date(),
              expiresAt,
            },
          });
      } catch {
        // Cache persistence is best-effort
      }
    }

    return result;
  } catch (err) {
    console.warn('Open-Meteo unavailable, using fallback ambient temp:', err);
    return {
      source: 'fallback_manual',
      current_temp_c: Math.round(fallbackTempC * 10) / 10,
      annual_mean_temp_c: Math.round(fallbackTempC * 10) / 10,
      annual_days_above_30c: fallbackTempC >= 26 ? 95 : 14,
    };
  }
}

export async function fetchChargingGridContext(
  latitude: number,
  longitude: number,
  radiusKm = 25,
): Promise<ChargingContextJson> {
  const latB = bucketCoord(latitude);
  const lonB = bucketCoord(longitude);
  const cacheKey = `ocm:${latB}:${lonB}:${radiusKm}`;

  if (isDbAvailable()) {
    try {
      const cached = await db
        .select()
        .from(externalContextSnapshots)
        .where(
          and(
            eq(externalContextSnapshots.cacheKey, cacheKey),
            gt(externalContextSnapshots.expiresAt, new Date()),
          ),
        )
        .limit(1);

      if (cached.length > 0) {
        return cached[0].payload as unknown as ChargingContextJson;
      }
    } catch {
      // Proceed to fetch
    }
  }

  const apiKey = process.env['OPEN_CHARGE_MAP_API_KEY']?.trim();
  if (!apiKey) {
    return {
      source: 'ocm_key_not_configured',
      radius_km: radiusKm,
      total_stations: 0,
      dc_fast_chargers_50kw_plus: 0,
      max_power_kw: 0,
      readiness_level: 'Unavailable',
    };
  }

  try {
    const ocmUrl = `https://api.openchargemap.io/v3/poi/?output=json&latitude=${latitude}&longitude=${longitude}&distance=${radiusKm}&distanceunit=KM&maxresults=100&compact=true&verbose=false`;
    const res = await fetchWithTimeout(ocmUrl, {
      headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
    });

    if (!res.ok) {
      throw new Error(`Open Charge Map returned HTTP ${res.status}`);
    }

    const pois = (await res.json()) as Array<{
      Connections?: Array<{ PowerKW?: number | null }>;
    }>;

    let dcfcCount = 0;
    let maxKw = 0;
    for (const poi of pois) {
      const connections = poi.Connections ?? [];
      let hasFast = false;
      for (const conn of connections) {
        const kw = conn.PowerKW ?? 0;
        if (kw >= 50) hasFast = true;
        if (kw > maxKw) maxKw = kw;
      }
      if (hasFast) dcfcCount += 1;
    }

    const readiness: ChargingContextJson['readiness_level'] =
      dcfcCount >= 12 ? 'High' : dcfcCount >= 4 ? 'Moderate' : 'Sparse';

    const result: ChargingContextJson = {
      source: 'open_charge_map',
      radius_km: radiusKm,
      total_stations: pois.length,
      dc_fast_chargers_50kw_plus: dcfcCount,
      max_power_kw: Math.round(maxKw),
      readiness_level: readiness,
    };

    if (isDbAvailable()) {
      try {
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        await db
          .insert(externalContextSnapshots)
          .values({
            cacheKey,
            provider: 'open_charge_map',
            latBucket: latB,
            lonBucket: lonB,
            radiusKm,
            payload: result as unknown as Record<string, unknown>,
            expiresAt,
          })
          .onConflictDoUpdate({
            target: externalContextSnapshots.cacheKey,
            set: {
              payload: result as unknown as Record<string, unknown>,
              fetchedAt: new Date(),
              expiresAt,
            },
          });
      } catch {
        // Cache persistence is best-effort
      }
    }

    return result;
  } catch (err) {
    console.warn('Open Charge Map lookup failed:', err);
    return {
      source: 'open_charge_map_unavailable',
      radius_km: radiusKm,
      total_stations: 0,
      dc_fast_chargers_50kw_plus: 0,
      max_power_kw: 0,
      readiness_level: 'Unavailable',
    };
  }
}
