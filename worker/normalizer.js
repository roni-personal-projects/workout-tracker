const MEAL_TYPE_MAP = {
  0: 'unknown',
  1: 'breakfast',
  2: 'lunch',
  3: 'dinner',
  4: 'snack',
  breakfast: 'breakfast',
  lunch: 'lunch',
  dinner: 'dinner',
  snack: 'snack',
  snacks: 'snack',
  unknown: 'unknown',
};

const LB_TO_KG = 0.45359237;

export function toLocalDate(timestamp, timeZone = 'Asia/Kolkata') {
  const date = timestamp ? new Date(timestamp) : new Date();
  if (Number.isNaN(date.getTime())) return null;
  // en-CA formats strictly as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function normalizeEnergyKcal(rec) {
  let raw =
    toFiniteNumber(rec.total_calories_kcal) ??
    toFiniteNumber(rec.total_calories?.kcal) ??
    toFiniteNumber(rec.calories_kcal) ??
    toFiniteNumber(rec.kcal) ??
    toFiniteNumber(rec.energy_kilocalories) ??
    toFiniteNumber(rec.energy?.inKilocalories) ??
    toFiniteNumber(rec.energy) ??
    toFiniteNumber(rec.calories);

  if (raw === null) return 0;

  const unit = String(rec.energy_unit || rec.unit || '').toLowerCase();
  if (unit === 'joules' || unit === 'j') raw = raw / 4184;
  else if (unit === 'kilojoules' || unit === 'kj') raw = raw / 4.184;
  else if (unit === 'calories' && raw > 10000) raw = raw / 1000;

  return Math.max(0, round2(raw));
}

function normalizeGrams(val, unitRaw) {
  let n = toFiniteNumber(val);
  if (n === null) return 0;
  const unit = String(unitRaw || '').toLowerCase();
  if (unit === 'milligrams' || unit === 'mg') n = n / 1000;
  else if (unit === 'kilograms' || unit === 'kg') n = n * 1000;
  return Math.max(0, round2(n));
}

function normalizeMealType(raw) {
  if (raw === null || raw === undefined) return 'unknown';
  const key = String(raw).trim().toLowerCase();
  return MEAL_TYPE_MAP[key] || 'unknown';
}

function normalizeWeightKg(rec) {
  let raw =
    toFiniteNumber(rec.weight_kg) ??
    toFiniteNumber(rec.weight_kilograms) ??
    toFiniteNumber(rec.kilograms) ??
    toFiniteNumber(rec.kg) ??
    toFiniteNumber(rec.weight?.inKilograms) ??
    toFiniteNumber(rec.weight?.kilograms) ??
    toFiniteNumber(rec.weight?.kg) ??
    toFiniteNumber(rec.weight);

  if (raw === null) return null;

  const unit = String(rec.unit || rec.weight_unit || '').toLowerCase();
  if (unit === 'lb' || unit === 'lbs' || unit === 'pound' || unit === 'pounds') {
    raw = raw * LB_TO_KG;
  } else if (unit === 'g' || unit === 'grams') {
    raw = raw / 1000;
  }

  const rounded = round2(raw);
  if (rounded <= 20 || rounded >= 300) return null;
  return rounded;
}

export function normalizeNutritionRecords(records, userId, timeZone = 'Asia/Kolkata', fallbackTimestamp = null) {
  if (!Array.isArray(records)) return [];
  const byExternalId = new Map();

  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    const recordedAt = rec.start_time || rec.time || rec.end_time || fallbackTimestamp;
    const logDate = toLocalDate(recordedAt, timeZone);
    if (!logDate) continue;

    const mealType = normalizeMealType(rec.meal_type ?? rec.mealType);
    const calories = normalizeEnergyKcal(rec);
    const protein_g = normalizeGrams(
      rec.protein_grams ?? rec.protein_g ?? rec.protein?.grams ?? rec.protein?.inGrams ?? rec.protein,
      rec.protein_unit
    );
    const carbs_g = normalizeGrams(
      rec.carbs_grams ??
        rec.carbohydrates_grams ??
        rec.total_carbohydrate_grams ??
        rec.carbohydrates_g ??
        rec.total_carbohydrate ??
        rec.total_carbohydrates ??
        rec.total_carbohydrate_g ??
        rec.carbohydrates?.grams ??
        rec.total_carbohydrate?.inGrams ??
        rec.carbs_g ??
        rec.carbs,
      rec.carbohydrates_unit || rec.total_carbohydrate_unit || rec.carbs_unit
    );
    const fat_g = normalizeGrams(
      rec.fat_grams ??
        rec.total_fat_grams ??
        rec.fat_g ??
        rec.total_fat ??
        rec.total_fat_g ??
        rec.fat?.grams ??
        rec.total_fat?.inGrams ??
        rec.fat,
      rec.fat_unit || rec.total_fat_unit
    );
    const fiber_g = normalizeGrams(
      rec.dietary_fiber_grams ??
        rec.fiber_grams ??
        rec.dietary_fiber_g ??
        rec.dietary_fiber?.inGrams ??
        rec.dietary_fiber ??
        rec.fiber_g ??
        rec.fiber,
      rec.dietary_fiber_unit || rec.fiber_unit
    );
    const sugar_g = normalizeGrams(
      rec.sugar_grams ?? rec.sugar_g ?? rec.sugar?.grams ?? rec.sugar?.inGrams ?? rec.sugar,
      rec.sugar_unit
    );

    // Skip empty zero-macro records
    if (calories === 0 && protein_g === 0 && carbs_g === 0 && fat_g === 0) continue;

    const rawId = rec.id || rec.metadata?.id;
    const externalId = rawId
      ? `hc_nut_${rawId}`
      : `hc_nut_${recordedAt || logDate}_${mealType}_${Math.round(calories)}_${Math.round(protein_g)}`;

    const isMfpOrigin = String(rec.metadata?.data_origin || '').includes('myfitnesspal');
    const resolvedName =
      rec.name || rec.meal_name || rec.food_display_name || (isMfpOrigin ? 'MFP Meal Total' : 'HC Meal Total');

    byExternalId.set(externalId, {
      user_id: userId,
      log_date: logDate,
      external_id: externalId,
      meal_type: mealType,
      name: resolvedName,
      calories,
      protein_g,
      carbs_g,
      fat_g,
      fiber_g,
      sugar_g,
      recorded_at: recordedAt ? new Date(recordedAt).toISOString() : null,
      source: 'health_connect',
      raw_payload: rec,
    });
  }

  return Array.from(byExternalId.values());
}

export function normalizeWeightRecords(records, userId, timeZone = 'Asia/Kolkata', fallbackTimestamp = null) {
  if (!Array.isArray(records)) return [];
  const byExternalId = new Map();

  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    const weight_kg = normalizeWeightKg(rec);
    if (weight_kg === null) continue;

    const recordedAt = rec.time || rec.start_time || rec.end_time || fallbackTimestamp;
    const logDate = toLocalDate(recordedAt, timeZone);
    if (!logDate) continue;

    const rawId = rec.id || rec.metadata?.id;
    const externalId = rawId ? `hc_wt_${rawId}` : `hc_wt_${recordedAt || logDate}`;

    byExternalId.set(externalId, {
      user_id: userId,
      log_date: logDate,
      external_id: externalId,
      weight_kg,
      recorded_at: recordedAt ? new Date(recordedAt).toISOString() : null,
      source: 'health_connect',
    });
  }

  return Array.from(byExternalId.values());
}

function aggregateByDate(records, valueExtractor, timeZone, fallbackTimestamp) {
  if (!Array.isArray(records) || records.length === 0) return new Map();
  const seenIds = new Set();
  const totals = new Map();

  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    const rawId = rec.id || rec.metadata?.id;
    if (rawId) {
      if (seenIds.has(rawId)) continue;
      seenIds.add(rawId);
    }
    const ts = rec.start_time || rec.time || rec.end_time || fallbackTimestamp;
    const logDate = toLocalDate(ts, timeZone);
    if (!logDate) continue;

    const value = valueExtractor(rec);
    if (value === null || value <= 0) continue;
    totals.set(logDate, (totals.get(logDate) || 0) + value);
  }

  return totals;
}

export function normalizeHealthPayload(payload, userId, timeZone = 'Asia/Kolkata') {
  if (!payload || typeof payload !== 'object') {
    return {
      nutritionRows: [],
      weightRows: [],
      stepsRows: [],
      activeKcalRows: [],
      totalKcalRows: [],
    };
  }

  const fallbackTs = payload.timestamp || null;
  const nowIso = new Date().toISOString();

  const nutritionRows = normalizeNutritionRecords(payload.nutrition, userId, timeZone, fallbackTs);
  const weightRows = normalizeWeightRecords(payload.weight, userId, timeZone, fallbackTs);

  const stepsMap = aggregateByDate(
    payload.steps,
    (r) => toFiniteNumber(r.count ?? r.steps),
    timeZone,
    fallbackTs
  );
  const activeMap = aggregateByDate(
    payload.active_calories_burned ?? payload.active_calories,
    (r) => normalizeEnergyKcal(r),
    timeZone,
    fallbackTs
  );
  const totalMap = aggregateByDate(
    payload.total_calories_burned ?? payload.total_calories,
    (r) => normalizeEnergyKcal(r),
    timeZone,
    fallbackTs
  );

  const stepsRows = Array.from(stepsMap.entries()).map(([log_date, steps]) => ({
    user_id: userId,
    log_date,
    steps: Math.round(steps),
    updated_at: nowIso,
  }));

  const activeKcalRows = Array.from(activeMap.entries()).map(([log_date, active_kcal]) => ({
    user_id: userId,
    log_date,
    active_kcal: round2(active_kcal),
    updated_at: nowIso,
  }));

  const totalKcalRows = Array.from(totalMap.entries()).map(([log_date, total_kcal]) => ({
    user_id: userId,
    log_date,
    total_kcal: round2(total_kcal),
    updated_at: nowIso,
  }));

  return { nutritionRows, weightRows, stepsRows, activeKcalRows, totalKcalRows };
}
