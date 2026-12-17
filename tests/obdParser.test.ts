import assert from 'node:assert/strict';
import test from 'node:test';
import { parseObdLogContent } from '../src/server/obdParser.ts';

test('CSV parser extracts telemetry and drops sensor spikes', () => {
  const csv = [
    'odometer_km,total_kwh_charged,dc_charge_kwh,ac_charge_kwh,ambient_temp_c,soc_percent,nominal_capacity_kwh',
    '68000,12000,5000,7000,24,80,75',
    '68010,12020,5000,7020,26,60,75',
    '68020,12040,5000,7040,999,50,75',
  ].join('\n');
  const parsed = parseObdLogContent('scan.csv', csv);
  assert.equal(parsed.total_rows_parsed, 2);
  assert.equal(parsed.anomalous_rows_dropped, 1);
  assert.equal(parsed.extracted_telemetry.odometer_km, 68010);
  assert.equal(parsed.extracted_telemetry.nominal_capacity_kwh, 75);
  assert.equal(parsed.extracted_telemetry.dc_fast_charge_ratio, 0.42);
  assert.equal(parsed.extracted_telemetry.avg_ambient_temp_c, 25);
  assert.equal(parsed.extracted_telemetry.equivalent_full_cycles, 160.3);
});

test('JSON parser detects source app and keeps negative temperatures', () => {
  const json = JSON.stringify({
    records: [
      {
        odometer_km: 42000,
        cumulative_kwh: 8000,
        dc_charge_kwh: 2000,
        ac_charge_kwh: 6000,
        ambient_temp_c: -8,
        soc_percent: 70,
        nominal_capacity_kwh: 62,
      },
      {
        odometer_km: 42100,
        cumulative_kwh: 8010,
        dc_charge_kwh: 2000,
        ac_charge_kwh: 6010,
        ambient_temp_c: -6,
        soc_percent: 40,
        nominal_capacity_kwh: 62,
      },
    ],
  });
  const parsed = parseObdLogContent('leaf.json', json);
  assert.equal(parsed.detected_source_app, 'Scan My Tesla');
  assert.equal(parsed.total_rows_parsed, 2);
  assert.equal(parsed.extracted_telemetry.avg_ambient_temp_c, -7);
  assert.equal(parsed.extracted_telemetry.dc_fast_charge_ratio, 0.25);
  assert.equal(parsed.extracted_telemetry.equivalent_full_cycles, 129.2);
});

test('parser rejects an empty CSV and a file with only bad rows', () => {
  assert.throws(() => parseObdLogContent('empty.csv', 'odometer_km,soc_percent\n'));
  assert.throws(() =>
    parseObdLogContent('bad.csv', 'odometer_km,soc_percent\n100,150\n200,-3\n'),
  );
});
