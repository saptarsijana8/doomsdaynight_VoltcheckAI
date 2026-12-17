import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  batteryEvaluations,
  obdTelemetryUploads,
  rangeSimulations,
  shapDriverAttributions,
  users,
  vehicleReferenceProfiles,
  type ChargingContextJson,
  type DegradationCurvePointJson,
  type WeatherContextJson,
} from './schema.ts';
import type { BatteryEvaluationOutput, RangeSimulationOutput } from '../server/mlEngine.ts';
import type { ParsedObdTelemetry } from '../server/obdParser.ts';

export async function getOrCreateUser(uid: string, email: string, displayName?: string | null) {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email, displayName: displayName ?? null })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, displayName: displayName ?? null },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Failed to synchronize user account.', { cause: error });
  }
}

export async function listPresetProfiles() {
  try {
    return await db
      .select()
      .from(vehicleReferenceProfiles)
      .where(eq(vehicleReferenceProfiles.isActive, true))
      .orderBy(vehicleReferenceProfiles.modelYear, vehicleReferenceProfiles.make);
  } catch (error) {
    console.error('Failed to list preset profiles:', error);
    throw new Error('Failed to load vehicle reference presets.', { cause: error });
  }
}

export async function getPresetProfileById(id: string) {
  try {
    const rows = await db
      .select()
      .from(vehicleReferenceProfiles)
      .where(eq(vehicleReferenceProfiles.id, id))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Failed to fetch vehicle preset:', error);
    throw new Error('Failed to load vehicle preset.', { cause: error });
  }
}

export async function recordObdUpload(
  userId: number | null,
  filename: string,
  fileFormat: 'csv' | 'json',
  fileSizeBytes: number,
  parsed: ParsedObdTelemetry,
) {
  try {
    const [row] = await db
      .insert(obdTelemetryUploads)
      .values({
        userId,
        filename,
        fileFormat,
        fileSizeBytes,
        detectedSourceApp: parsed.detected_source_app,
        totalRowsParsed: parsed.total_rows_parsed,
        anomalousRowsDropped: parsed.anomalous_rows_dropped,
        computedMetrics: parsed.extracted_telemetry,
        validationWarnings: parsed.warnings,
      })
      .returning();
    return row;
  } catch (error) {
    console.error('Failed to persist OBD upload metadata:', error);
    throw new Error('Failed to save OBD-II upload summary.', { cause: error });
  }
}

export interface SaveEvaluationParams {
  userId: number;
  vehicleProfileId?: string | null;
  obdUploadId?: string | null;
  vehicleLabel: string;
  vinLast6?: string | null;
  askingPriceUsd?: number | null;
  locationLabel: string;
  latitude: number;
  longitude: number;
  nominalCapacityKwh: number;
  factoryClaimedRangeKm: number;
  baseWhPerKm: number;
  odometerKm: number;
  ageMonths: number;
  dcFastChargeRatio: number;
  avgAmbientTempC: number;
  avgDepthOfDischarge: number;
  diagnosis: BatteryEvaluationOutput;
  baselineSimulation: RangeSimulationOutput;
  baselineSimInputs: {
    ambient_temp_c: number;
    hvac_active: boolean;
    highway_percentage: number;
    payload_kg: number;
  };
  weatherContext: WeatherContextJson;
  chargingContext: ChargingContextJson;
}

export async function createEvaluationTx(params: SaveEvaluationParams) {
  try {
    return await db.transaction(async (tx) => {
      const [insertedEval] = await tx
        .insert(batteryEvaluations)
        .values({
          userId: params.userId,
          vehicleProfileId: params.vehicleProfileId ?? null,
          obdUploadId: params.obdUploadId ?? null,
          vehicleLabel: params.vehicleLabel,
          vinLast6: params.vinLast6 ?? null,
          askingPriceUsd: params.askingPriceUsd ?? null,
          locationLabel: params.locationLabel,
          latitude: params.latitude,
          longitude: params.longitude,
          nominalCapacityKwh: params.nominalCapacityKwh,
          factoryClaimedRangeKm: params.factoryClaimedRangeKm,
          baseWhPerKm: params.baseWhPerKm,
          odometerKm: params.odometerKm,
          ageMonths: params.ageMonths,
          dcFastChargeRatio: params.dcFastChargeRatio,
          avgAmbientTempC: params.avgAmbientTempC,
          avgDepthOfDischarge: params.avgDepthOfDischarge,
          equivalentFullCycles: params.diagnosis.equivalent_full_cycles,
          predictedSohPercent: params.diagnosis.predicted_soh_percent,
          usableCapacityKwh: params.diagnosis.usable_capacity_kwh,
          rulCyclesRemaining: params.diagnosis.rul_cycles_remaining,
          verdict: params.diagnosis.verdict,
          recommendedBufferUsd: params.diagnosis.recommended_buffer_usd,
          verdictRationale: params.diagnosis.verdict_rationale,
          modelVersion: params.diagnosis.model_version,
          degradationCurve: params.diagnosis.degradation_curve as DegradationCurvePointJson[],
          weatherContext: params.weatherContext,
          chargingContext: params.chargingContext,
          isBookmarked: true,
        })
        .returning();

      if (params.diagnosis.shap_top_drivers.length > 0) {
        await tx.insert(shapDriverAttributions).values(
          params.diagnosis.shap_top_drivers.map((driver, idx) => ({
            evaluationId: insertedEval.id,
            factorKey: driver.factor_key,
            factorLabel: driver.factor,
            evaluatedInputDisplay: driver.evaluated_input,
            relativeImpactPct: driver.impact_pct,
            attributedSohLossPct: driver.attributed_soh_loss_pct,
            directionalEffect: driver.directional_effect,
            sortOrder: idx + 1,
          })),
        );
      }

      await tx.insert(rangeSimulations).values({
        evaluationId: insertedEval.id,
        scenarioName: 'Baseline Local Mix',
        isBaseline: true,
        ambientTempC: params.baselineSimInputs.ambient_temp_c,
        hvacActive: params.baselineSimInputs.hvac_active,
        highwayPercentage: params.baselineSimInputs.highway_percentage,
        payloadKg: params.baselineSimInputs.payload_kg,
        simulatedRangeKm: params.baselineSimulation.simulated_range_km,
        factoryClaimedRangeKm: params.baselineSimulation.factory_claimed_range_km,
        rangeRetentionPercent: params.baselineSimulation.range_retention_percent,
        consumptionWhPerKm: params.baselineSimulation.consumption_wh_per_km,
        temperatureImpactKm: params.baselineSimulation.penalties.temperature_impact_km,
        hvacImpactKm: params.baselineSimulation.penalties.hvac_impact_km,
        speedImpactKm: params.baselineSimulation.penalties.speed_impact_km,
      });

      return insertedEval;
    });
  } catch (error) {
    console.error('Failed to persist evaluation transaction:', error);
    throw new Error('Failed to save battery evaluation.', { cause: error });
  }
}

export async function listEvaluationsForUser(
  userId: number,
  options: { verdict?: string; search?: string; limit: number; offset: number },
) {
  try {
    const conditions = [eq(batteryEvaluations.userId, userId)];
    if (options.verdict && ['Buy', 'Negotiate', 'Avoid'].includes(options.verdict)) {
      conditions.push(eq(batteryEvaluations.verdict, options.verdict));
    }
    if (options.search && options.search.trim().length > 0) {
      const term = `%${options.search.trim()}%`;
      conditions.push(
        or(
          ilike(batteryEvaluations.vehicleLabel, term),
          ilike(batteryEvaluations.locationLabel, term),
        )!,
      );
    }

    const whereClause = and(...conditions);

    const rows = await db
      .select()
      .from(batteryEvaluations)
      .where(whereClause)
      .orderBy(desc(batteryEvaluations.createdAt))
      .limit(options.limit)
      .offset(options.offset);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(batteryEvaluations)
      .where(whereClause);

    const evalIds = rows.map((r) => r.id);
    const driversByEval = new Map<string, string>();
    if (evalIds.length > 0) {
      const driverRows = await db
        .select()
        .from(shapDriverAttributions)
        .where(
          and(
            inArray(shapDriverAttributions.evaluationId, evalIds),
            eq(shapDriverAttributions.sortOrder, 1),
          ),
        );
      for (const d of driverRows) {
        driversByEval.set(d.evaluationId, d.factorLabel);
      }
    }

    return {
      items: rows.map((r) => ({
        id: r.id,
        vehicle_label: r.vehicleLabel,
        location_label: r.locationLabel,
        odometer_km: r.odometerKm,
        age_months: r.ageMonths,
        predicted_soh_percent: r.predictedSohPercent,
        usable_capacity_kwh: r.usableCapacityKwh,
        nominal_capacity_kwh: r.nominalCapacityKwh,
        rul_cycles_remaining: r.rulCyclesRemaining,
        verdict: r.verdict,
        recommended_buffer_usd: r.recommendedBufferUsd,
        asking_price_usd: r.askingPriceUsd,
        primary_driver: driversByEval.get(r.id) ?? 'Cumulative Cycle Count',
        created_at: r.createdAt,
      })),
      total,
    };
  } catch (error) {
    console.error('Failed to list evaluations:', error);
    throw new Error('Failed to load evaluation history.', { cause: error });
  }
}

export async function getEvaluationDetailForUser(evaluationId: string, userId: number) {
  try {
    const [row] = await db
      .select()
      .from(batteryEvaluations)
      .where(and(eq(batteryEvaluations.id, evaluationId), eq(batteryEvaluations.userId, userId)))
      .limit(1);

    if (!row) return null;

    const drivers = await db
      .select()
      .from(shapDriverAttributions)
      .where(eq(shapDriverAttributions.evaluationId, row.id))
      .orderBy(shapDriverAttributions.sortOrder);

    const sims = await db
      .select()
      .from(rangeSimulations)
      .where(eq(rangeSimulations.evaluationId, row.id))
      .orderBy(desc(rangeSimulations.createdAt));

    return { row, drivers, sims };
  } catch (error) {
    console.error('Failed to get evaluation detail:', error);
    throw new Error('Failed to load evaluation details.', { cause: error });
  }
}

export async function deleteEvaluationForUser(evaluationId: string, userId: number): Promise<boolean> {
  try {
    const deleted = await db
      .delete(batteryEvaluations)
      .where(and(eq(batteryEvaluations.id, evaluationId), eq(batteryEvaluations.userId, userId)))
      .returning({ id: batteryEvaluations.id });
    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to delete evaluation:', error);
    throw new Error('Failed to delete evaluation.', { cause: error });
  }
}

export async function getEvaluationsForCompare(ids: string[], userId: number) {
  try {
    const rows = await db
      .select()
      .from(batteryEvaluations)
      .where(and(inArray(batteryEvaluations.id, ids), eq(batteryEvaluations.userId, userId)));

    const driverRows =
      rows.length > 0
        ? await db
            .select()
            .from(shapDriverAttributions)
            .where(inArray(shapDriverAttributions.evaluationId, rows.map((r) => r.id)))
            .orderBy(shapDriverAttributions.sortOrder)
        : [];

    return { rows, driverRows };
  } catch (error) {
    console.error('Failed to compare evaluations:', error);
    throw new Error('Failed to load evaluations for comparison.', { cause: error });
  }
}

export async function saveRangeSimulationSnapshot(
  evaluationId: string,
  userId: number,
  scenarioName: string,
  inputs: { ambient_temp_c: number; hvac_active: boolean; highway_percentage: number; payload_kg: number },
  output: RangeSimulationOutput,
) {
  try {
    const [ownerCheck] = await db
      .select({ id: batteryEvaluations.id })
      .from(batteryEvaluations)
      .where(and(eq(batteryEvaluations.id, evaluationId), eq(batteryEvaluations.userId, userId)))
      .limit(1);

    if (!ownerCheck) {
      return null;
    }

    const [saved] = await db
      .insert(rangeSimulations)
      .values({
        evaluationId,
        scenarioName,
        isBaseline: false,
        ambientTempC: inputs.ambient_temp_c,
        hvacActive: inputs.hvac_active,
        highwayPercentage: inputs.highway_percentage,
        payloadKg: inputs.payload_kg,
        simulatedRangeKm: output.simulated_range_km,
        factoryClaimedRangeKm: output.factory_claimed_range_km,
        rangeRetentionPercent: output.range_retention_percent,
        consumptionWhPerKm: output.consumption_wh_per_km,
        temperatureImpactKm: output.penalties.temperature_impact_km,
        hvacImpactKm: output.penalties.hvac_impact_km,
        speedImpactKm: output.penalties.speed_impact_km,
      })
      .returning();

    return saved;
  } catch (error) {
    console.error('Failed to save range simulation snapshot:', error);
    throw new Error('Failed to save range scenario.', { cause: error });
  }
}

export async function deleteRangeSimulationForUser(
  simulationId: string,
  userId: number,
): Promise<boolean> {
  try {
    const [row] = await db
      .select({ id: rangeSimulations.id })
      .from(rangeSimulations)
      .innerJoin(batteryEvaluations, eq(rangeSimulations.evaluationId, batteryEvaluations.id))
      .where(
        and(
          eq(rangeSimulations.id, simulationId),
          eq(batteryEvaluations.userId, userId),
          eq(rangeSimulations.isBaseline, false),
        ),
      )
      .limit(1);

    if (!row) return false;

    const deleted = await db
      .delete(rangeSimulations)
      .where(eq(rangeSimulations.id, row.id))
      .returning({ id: rangeSimulations.id });

    return deleted.length > 0;
  } catch (error) {
    console.error('Failed to delete range simulation snapshot:', error);
    throw new Error('Failed to delete range scenario.', { cause: error });
  }
}

