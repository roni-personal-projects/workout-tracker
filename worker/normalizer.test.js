import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHealthPayload, toLocalDate } from './normalizer.js';

const USER_ID = '00000000-0000-0000-0000-000000000001';

test('converts UTC late-evening timestamp to next IST day', () => {
  // 2026-12-23T20:00:00Z = 2026-12-24T01:30:00+05:30
  assert.equal(toLocalDate('2026-12-23T20:00:00Z', 'Asia/Kolkata'), '2026-12-24');
  assert.equal(toLocalDate('2026-12-23T12:00:00Z', 'Asia/Kolkata'), '2026-12-23');
});

test('normalizes hcwebhook.com nutrition & weight payload shape', () => {
  const payload = {
    timestamp: '2026-12-23T12:35:00Z',
    weight: [
      {
        id: 'wt-1',
        time: '2026-12-23T02:30:00Z',
        weight: 62.4,
        unit: 'kilograms',
      },
      {
        id: 'wt-lbs',
        time: '2026-12-22T02:30:00Z',
        weight: 136.7,
        unit: 'lbs',
      },
      {
        id: 'wt-bad',
        time: '2026-12-22T02:30:00Z',
        weight: 5,
        unit: 'kilograms',
      },
    ],
    nutrition: [
      {
        id: 'nut-1',
        start_time: '2026-12-23T07:30:00Z',
        meal_type: 2,
        name: 'Lunch',
        energy: 650.5,
        energy_unit: 'kilocalories',
        protein: 42.2,
        protein_unit: 'grams',
        total_carbohydrate: 75,
        carbohydrates_unit: 'grams',
        total_fat: 18.5,
        fat_unit: 'grams',
      },
      {
        id: 'nut-empty',
        start_time: '2026-12-23T08:00:00Z',
        energy: 0,
      },
    ],
  };

  const res = normalizeHealthPayload(payload, USER_ID, 'Asia/Kolkata');

  assert.equal(res.weightRows.length, 2);
  assert.equal(res.weightRows[0].external_id, 'hc_wt_wt-1');
  assert.equal(res.weightRows[0].weight_kg, 62.4);
  assert.equal(res.weightRows[1].weight_kg, 62.01);

  assert.equal(res.nutritionRows.length, 1);
  assert.equal(res.nutritionRows[0].external_id, 'hc_nut_nut-1');
  assert.equal(res.nutritionRows[0].meal_type, 'lunch');
  assert.equal(res.nutritionRows[0].calories, 650.5);
  assert.equal(res.nutritionRows[0].protein_g, 42.2);
  assert.equal(res.nutritionRows[0].carbs_g, 75);
  assert.equal(res.nutritionRows[0].fat_g, 18.5);
});

test('handles alternate macro field aliases, kJ energy, and missing IDs', () => {
  const payload = {
    timestamp: '2026-12-23T15:00:00Z',
    nutrition: [
      {
        start_time: '2026-12-23T20:00:00Z',
        meal_type: 'DINNER',
        energy: 2092,
        energy_unit: 'kilojoules',
        protein_g: 35,
        carbohydrates_g: 60,
        fat_g: 12,
      },
    ],
    steps: [
      { id: 's1', start_time: '2026-12-23T04:00:00Z', count: 4200 },
      { id: 's1', start_time: '2026-12-23T04:00:00Z', count: 4200 },
      { id: 's2', start_time: '2026-12-23T10:00:00Z', count: 3100 },
    ],
    active_calories: [
      { id: 'a1', start_time: '2026-12-23T10:00:00Z', kcal: 380.4 },
    ],
  };

  const res = normalizeHealthPayload(payload, USER_ID, 'Asia/Kolkata');
  assert.equal(res.nutritionRows.length, 1);
  assert.equal(res.nutritionRows[0].log_date, '2026-12-24');
  assert.equal(res.nutritionRows[0].meal_type, 'dinner');
  assert.equal(res.nutritionRows[0].calories, 500);
  assert.match(res.nutritionRows[0].external_id, /^hc_nut_2026-12-23T20:00:00Z_dinner_500_35$/);

  assert.equal(res.stepsRows.length, 1);
  assert.equal(res.stepsRows[0].steps, 7300);
  assert.equal(res.activeKcalRows.length, 1);
  assert.equal(res.activeKcalRows[0].active_kcal, 380.4);
  assert.equal(res.totalKcalRows.length, 0);
});

test('parses live HC Webhook MyFitnessPal *_grams payload accurately', () => {
  const payload = {
    nutrition: [
      {
        calories: 490.4700012207031,
        end_time: '2026-12-23T22:00:00+05:30',
        metadata: {
          id: 'e38e7dc1-704f-4cf0-a1d3-4c06c1949d15',
          data_origin: 'com.myfitnesspal.android',
          recording_method: 'manual_entry',
        },
        fat_grams: 17.33169937133789,
        meal_type: 'breakfast',
        start_time: '2026-12-23T10:00:00+05:30',
        carbs_grams: 70.55709838867188,
        sugar_grams: 23.23539924621582,
        protein_grams: 22.14189910888672,
        dietary_fiber_grams: 6.5,
      },
    ],
    weight: [
      {
        metadata: { id: 'w-live-1' },
        time: '2026-12-23T07:30:00+05:30',
        weight_kilograms: 63.2,
      },
    ],
  };

  const res = normalizeHealthPayload(payload, USER_ID, 'Asia/Kolkata');
  assert.equal(res.nutritionRows.length, 1);
  const row = res.nutritionRows[0];
  assert.equal(row.external_id, 'hc_nut_e38e7dc1-704f-4cf0-a1d3-4c06c1949d15');
  assert.equal(row.log_date, '2026-12-23');
  assert.equal(row.meal_type, 'breakfast');
  assert.equal(row.name, 'MFP Meal Total');
  assert.equal(row.calories, 490.47);
  assert.equal(row.protein_g, 22.14);
  assert.equal(row.carbs_g, 70.56);
  assert.equal(row.fat_g, 17.33);
  assert.equal(row.fiber_g, 6.5);
  assert.equal(row.sugar_g, 23.24);

  assert.equal(res.weightRows.length, 1);
  assert.equal(res.weightRows[0].weight_kg, 63.2);
});
