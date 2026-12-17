export interface ParsedObdTelemetry {
  detected_source_app: string;
  total_rows_parsed: number;
  anomalous_rows_dropped: number;
  extracted_telemetry: {
    nominal_capacity_kwh: number;
    odometer_km: number;
    age_months: number;
    dc_fast_charge_ratio: number;
    avg_ambient_temp_c: number;
    avg_depth_of_discharge: number;
    equivalent_full_cycles: number;
    thermal_stress_hours_over_30c: number;
  };
  warnings: string[];
}

// Neutralise spreadsheet-formula injection (=, +, -, @) but keep genuine numbers
// such as "-10" or "+5" intact so negative temperatures survive parsing.
function sanitizeField(val: string): string {
  const trimmed = val.trim();
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) return trimmed;
  return trimmed.replace(/^[=+\-@\t\r]+/, '').trim();
}

// RFC-4180-style line splitter: honours quoted fields containing commas and "" escapes.
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function findColumnValue(row: Record<string, string>, aliases: string[]): number | null {
  const normalizedEntries = Object.entries(row).map(([key, val]) => ({
    norm: key.toLowerCase().replace(/[^a-z0-9_]/g, ''),
    val,
  }));

  for (const alias of aliases) {
    const exact = normalizedEntries.find((e) => e.norm === alias);
    if (exact) {
      const parsed = Number.parseFloat(exact.val);
      if (Number.isFinite(parsed)) return parsed;
    }
    const partial = normalizedEntries.find((e) => e.norm.includes(alias));
    if (partial) {
      const parsed = Number.parseFloat(partial.val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

export function parseObdLogContent(filename: string, rawText: string): ParsedObdTelemetry {
  const lowerName = filename.toLowerCase();
  const warnings: string[] = [];
  let rows: Record<string, string>[] = [];

  if (lowerName.endsWith('.json')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error('Invalid JSON structure in uploaded OBD-II file.');
    }

    const arrayData = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).records)
        ? ((parsed as Record<string, unknown>).records as unknown[])
        : parsed && typeof parsed === 'object'
          ? [parsed]
          : [];

    if (arrayData.length === 0) {
      throw new Error('Uploaded JSON contains no recognizable telemetry records.');
    }

    rows = arrayData
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const stringRow: Record<string, string> = {};
        for (const [k, v] of Object.entries(item)) {
          stringRow[sanitizeField(k)] = sanitizeField(String(v ?? ''));
        }
        return stringRow;
      });
  } else {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      throw new Error('CSV log must contain a header row and at least one telemetry row.');
    }

    const headers = splitCsvLine(lines[0]).map((h) => sanitizeField(h));
    for (let i = 1; i < lines.length; i += 1) {
      const cols = splitCsvLine(lines[i]).map((c) => sanitizeField(c));
      if (cols.length === 0) continue;
      const rowObj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        rowObj[h] = cols[idx] ?? '';
      });
      rows.push(rowObj);
    }
  }

  let detectedSourceApp = 'Generic OBD-II';
  const joinedHeaders = rows[0] ? Object.keys(rows[0]).join(' ').toLowerCase() : '';
  if (joinedHeaders.includes('bms') || joinedHeaders.includes('dc_charge_kwh')) {
    detectedSourceApp = 'Scan My Tesla';
  } else if (joinedHeaders.includes('gids') || joinedHeaders.includes('hx')) {
    detectedSourceApp = 'LeafSpy Pro';
  } else if (joinedHeaders.includes('hv_battery') || joinedHeaders.includes('torque')) {
    detectedSourceApp = 'Car Scanner / Torque Pro';
  }

  let validRows = 0;
  let anomalousRowsDropped = 0;

  let maxOdometer = 0;
  let maxNominalKwh = 0;
  let maxAgeMonths = 0;
  let sumTemp = 0;
  let tempCount = 0;
  let hotRowsCount = 0;
  let sumSoc = 0;
  let socCount = 0;
  let minSoc = 100;
  let maxSoc = 0;
  let maxDcKwh = 0;
  let maxAcKwh = 0;
  let maxTotalKwh = 0;
  let directDcRatioSum = 0;
  let directDcRatioCount = 0;

  for (const row of rows) {
    const temp = findColumnValue(row, ['ambient_temp', 'pack_temp', 'battery_temp', 'temp_c']);
    const soc = findColumnValue(row, ['soc_percent', 'display_soc', 'bms_soc', 'soc']);
    const odo = findColumnValue(row, ['odometer_km', 'odometer', 'total_distance']);
    const nominal = findColumnValue(row, ['nominal_capacity', 'nominal_kwh', 'pack_kwh']);
    const age = findColumnValue(row, ['age_months', 'pack_age_months']);
    const dcKwh = findColumnValue(row, ['dc_charge_kwh', 'dc_energy_kwh', 'fast_charge_kwh']);
    const acKwh = findColumnValue(row, ['ac_charge_kwh', 'ac_energy_kwh', 'slow_charge_kwh']);
    const totalKwh = findColumnValue(row, ['cumulative_kwh', 'total_kwh_charged', 'total_energy']);
    const dcRatio = findColumnValue(row, ['dc_fast_charge_ratio', 'dcfc_ratio']);

    // Filter physically impossible sensor spikes
    if (
      (temp !== null && (temp < -45 || temp > 70)) ||
      (soc !== null && (soc < 0 || soc > 100)) ||
      (odo !== null && odo < 0)
    ) {
      anomalousRowsDropped += 1;
      continue;
    }

    validRows += 1;
    if (odo !== null && odo > maxOdometer) maxOdometer = odo;
    if (nominal !== null && nominal > maxNominalKwh) maxNominalKwh = nominal;
    if (age !== null && age > maxAgeMonths) maxAgeMonths = age;

    if (temp !== null) {
      sumTemp += temp;
      tempCount += 1;
      if (temp > 30) hotRowsCount += 1;
    }
    if (soc !== null) {
      sumSoc += soc;
      socCount += 1;
      if (soc < minSoc) minSoc = soc;
      if (soc > maxSoc) maxSoc = soc;
    }
    if (dcKwh !== null && dcKwh > maxDcKwh) maxDcKwh = dcKwh;
    if (acKwh !== null && acKwh > maxAcKwh) maxAcKwh = acKwh;
    if (totalKwh !== null && totalKwh > maxTotalKwh) maxTotalKwh = totalKwh;
    if (dcRatio !== null && dcRatio >= 0 && dcRatio <= 1) {
      directDcRatioSum += dcRatio;
      directDcRatioCount += 1;
    }
  }

  if (validRows === 0) {
    throw new Error('All rows in the uploaded OBD-II file failed physical range checks.');
  }

  if (anomalousRowsDropped > 0) {
    warnings.push(
      `Filtered ${anomalousRowsDropped} anomalous row(s) with out-of-range temperature or SoC sensor spikes.`,
    );
  }

  const nominalCapacityKwh = maxNominalKwh > 15 ? Math.round(maxNominalKwh * 10) / 10 : 75.0;
  const odometerKm = maxOdometer > 0 ? Math.round(maxOdometer) : 68000;
  const ageMonths = maxAgeMonths > 0 ? Math.round(maxAgeMonths) : Math.max(12, Math.round(odometerKm / 1600));

  let dcFastChargeRatio = 0.35;
  if (maxDcKwh > 0 && (maxAcKwh > 0 || maxTotalKwh > 0)) {
    const denom = maxTotalKwh > maxDcKwh ? maxTotalKwh : maxDcKwh + maxAcKwh;
    dcFastChargeRatio = Math.min(1, Math.max(0, Math.round((maxDcKwh / denom) * 100) / 100));
  } else if (directDcRatioCount > 0) {
    dcFastChargeRatio = Math.round((directDcRatioSum / directDcRatioCount) * 100) / 100;
  }

  const avgAmbientTempC =
    tempCount > 0 ? Math.round((sumTemp / tempCount) * 10) / 10 : 22.0;

  const avgDepthOfDischarge =
    socCount > 1 && maxSoc > minSoc
      ? Math.min(0.95, Math.max(0.25, Math.round(((maxSoc - minSoc) / 100) * 100) / 100))
      : socCount > 0
        ? Math.min(0.9, Math.max(0.3, Math.round((1 - sumSoc / socCount / 100 + 0.35) * 100) / 100))
        : 0.68;

  const totalEnergyThroughput =
    maxTotalKwh > 0
      ? maxTotalKwh
      : maxDcKwh + maxAcKwh > 0
        ? maxDcKwh + maxAcKwh
        : odometerKm * 0.165;

  const equivalentFullCycles = Math.round((totalEnergyThroughput / nominalCapacityKwh) * 10) / 10;
  const thermalStressHoursOver30c = Math.round((hotRowsCount / Math.max(validRows, 1)) * ageMonths * 45);

  return {
    detected_source_app: detectedSourceApp,
    total_rows_parsed: validRows,
    anomalous_rows_dropped: anomalousRowsDropped,
    extracted_telemetry: {
      nominal_capacity_kwh: nominalCapacityKwh,
      odometer_km: odometerKm,
      age_months: ageMonths,
      dc_fast_charge_ratio: dcFastChargeRatio,
      avg_ambient_temp_c: avgAmbientTempC,
      avg_depth_of_discharge: avgDepthOfDischarge,
      equivalent_full_cycles: equivalentFullCycles,
      thermal_stress_hours_over_30c: thermalStressHoursOver30c,
    },
    warnings,
  };
}
