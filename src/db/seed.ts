import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { db } from './index.ts';
import { vehicleReferenceProfiles, type PresetArchetypeJson } from './schema.ts';

interface SeedPreset {
  slug: string;
  make: string;
  model: string;
  trimName: string;
  modelYear: number;
  batteryChemistry: string;
  nominalCapacityKwh: number;
  usableNewCapacityKwh: number;
  factoryClaimedRangeKm: number;
  baseWhPerKm: number;
  replacementCostUsd: number;
  defaultPresets: PresetArchetypeJson[];
}

export const DEFAULT_EV_PRESETS: SeedPreset[] = [
  {
    slug: 'nissan-leaf-plus-2020',
    make: 'Nissan',
    model: 'LEAF',
    trimName: 'SL Plus (Passive Air-Cooled)',
    modelYear: 2020,
    batteryChemistry: 'NMC',
    nominalCapacityKwh: 62,
    usableNewCapacityKwh: 59,
    factoryClaimedRangeKm: 363,
    baseWhPerKm: 170.8,
    replacementCostUsd: 11500,
    defaultPresets: [
      {
        label: 'Suburban Commuter',
        archetype: 'mixed_use',
        age_months: 48,
        odometer_km: 58000,
        avg_ambient_temp_c: 21,
        dc_fast_charge_ratio: 0.28,
        avg_depth_of_discharge: 0.65,
      },
      {
        label: 'Heavy CHAdeMO · Warm Climate',
        archetype: 'heavy_dcfc_heat',
        age_months: 62,
        odometer_km: 105000,
        avg_ambient_temp_c: 30.5,
        dc_fast_charge_ratio: 0.64,
        avg_depth_of_discharge: 0.82,
      },
    ],
  },
  {
    slug: 'chevy-bolt-ev-2021',
    make: 'Chevrolet',
    model: 'Bolt EV',
    trimName: 'Premier 66 kWh',
    modelYear: 2021,
    batteryChemistry: 'NMC',
    nominalCapacityKwh: 66,
    usableNewCapacityKwh: 64,
    factoryClaimedRangeKm: 417,
    baseWhPerKm: 158.3,
    replacementCostUsd: 12500,
    defaultPresets: [
      {
        label: 'Gentle City Commute',
        archetype: 'gentle_ac',
        age_months: 38,
        odometer_km: 39000,
        avg_ambient_temp_c: 17.5,
        dc_fast_charge_ratio: 0.1,
        avg_depth_of_discharge: 0.52,
      },
    ],
  },
  {
    slug: 'tesla-model-3-lr-2021',
    make: 'Tesla',
    model: 'Model 3',
    trimName: 'Long Range AWD',
    modelYear: 2021,
    batteryChemistry: 'NCA',
    nominalCapacityKwh: 75,
    usableNewCapacityKwh: 72.5,
    factoryClaimedRangeKm: 480,
    baseWhPerKm: 156.3,
    replacementCostUsd: 14500,
    defaultPresets: [
      {
        label: 'Gentle AC · Moderate Climate',
        archetype: 'gentle_ac',
        age_months: 36,
        odometer_km: 42000,
        avg_ambient_temp_c: 19.5,
        dc_fast_charge_ratio: 0.12,
        avg_depth_of_discharge: 0.45,
      },
      {
        label: 'Mixed Commute · Standard',
        archetype: 'mixed_use',
        age_months: 42,
        odometer_km: 68000,
        avg_ambient_temp_c: 24.5,
        dc_fast_charge_ratio: 0.45,
        avg_depth_of_discharge: 0.75,
      },
      {
        label: 'Heavy Supercharging · Phoenix Heat',
        archetype: 'heavy_dcfc_heat',
        age_months: 54,
        odometer_km: 128000,
        avg_ambient_temp_c: 29.5,
        dc_fast_charge_ratio: 0.68,
        avg_depth_of_discharge: 0.85,
      },
    ],
  },
  {
    slug: 'ford-mach-e-ext-2022',
    make: 'Ford',
    model: 'Mustang Mach-E',
    trimName: 'Premium Extended Range',
    modelYear: 2022,
    batteryChemistry: 'NMC',
    nominalCapacityKwh: 91,
    usableNewCapacityKwh: 88,
    factoryClaimedRangeKm: 490,
    baseWhPerKm: 185.7,
    replacementCostUsd: 16500,
    defaultPresets: [
      {
        label: 'Fleet Highway Mixed',
        archetype: 'mixed_use',
        age_months: 34,
        odometer_km: 74000,
        avg_ambient_temp_c: 22,
        dc_fast_charge_ratio: 0.42,
        avg_depth_of_discharge: 0.72,
      },
    ],
  },
  {
    slug: 'hyundai-ioniq-5-rwd-2022',
    make: 'Hyundai',
    model: 'IONIQ 5',
    trimName: 'Long Range RWD',
    modelYear: 2022,
    batteryChemistry: 'NMC',
    nominalCapacityKwh: 77.4,
    usableNewCapacityKwh: 74,
    factoryClaimedRangeKm: 488,
    baseWhPerKm: 158.6,
    replacementCostUsd: 15800,
    defaultPresets: [
      {
        label: 'Home L2 Charged · Mild',
        archetype: 'gentle_ac',
        age_months: 24,
        odometer_km: 28000,
        avg_ambient_temp_c: 18,
        dc_fast_charge_ratio: 0.15,
        avg_depth_of_discharge: 0.5,
      },
      {
        label: 'Road-Trip Mixed · 800V DC',
        archetype: 'mixed_use',
        age_months: 36,
        odometer_km: 64000,
        avg_ambient_temp_c: 23,
        dc_fast_charge_ratio: 0.48,
        avg_depth_of_discharge: 0.7,
      },
    ],
  },
];

export async function ensurePresetProfilesSeeded(): Promise<void> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(vehicleReferenceProfiles);

  if (count > 0) return;

  await db
    .insert(vehicleReferenceProfiles)
    .values(DEFAULT_EV_PRESETS)
    .onConflictDoNothing({ target: vehicleReferenceProfiles.slug });

  console.log(`Seeded ${DEFAULT_EV_PRESETS.length} default EV reference profiles.`);
}

// Allow running directly via `npm run db:seed`
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('seed.ts');

if (isDirectRun) {
  ensurePresetProfilesSeeded()
    .then(() => {
      console.log('Database preset seed complete.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Database seed failed:', err);
      process.exit(1);
    });
}
