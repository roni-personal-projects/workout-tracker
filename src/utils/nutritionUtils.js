import { getLocalDateString } from './dateUtils';

export const DEFAULT_BULK_GOALS = {
  target_weight_kg: 70,
  target_date: '2027-12-31',
  daily_calories_target: 2800,
  daily_protein_target_g: 130,
  daily_carbs_target_g: 350,
  daily_fat_target_g: 80,
  timezone: 'Asia/Kolkata',
};

export function getCutoffDateIso(rangeKey) {
  const now = new Date();
  if (rangeKey === 'all') return '2020-01-01';
  const days = rangeKey === '14days' ? 14 : rangeKey === '90days' ? 90 : 30;
  now.setDate(now.getDate() - (days - 1));
  return getLocalDateString(now);
}

/**
 * Collapses multiple same-day weigh-ins into daily average, computes 7-day rolling avg,
 * and derives weekly gain rate vs required rate to hit target_weight_kg by target_date.
 */
export function buildWeightSeries(weightLogs, targetWeightKg, targetDateIso) {
  const byDate = new Map();
  for (const row of weightLogs || []) {
    const val = Number(row.weight_kg);
    if (!Number.isFinite(val) || val <= 0) continue;
    const list = byDate.get(row.log_date) || [];
    list.push(val);
    byDate.set(row.log_date, list);
  }

  const dates = Array.from(byDate.keys()).sort();
  const points = dates.map((date) => {
    const vals = byDate.get(date);
    const weight = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100;
    const [y, m, d] = date.split('-').map(Number);
    const label = new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return { date, label, weight, timestamp: new Date(y, m - 1, d).getTime() };
  });

  // 7-day rolling average by calendar window (not just last 7 entries)
  const WINDOW_MS = 6 * 86400000;
  for (let i = 0; i < points.length; i++) {
    const cutoff = points[i].timestamp - WINDOW_MS;
    const windowPts = points.filter((p) => p.timestamp >= cutoff && p.timestamp <= points[i].timestamp);
    const avg = windowPts.reduce((sum, p) => sum + p.weight, 0) / windowPts.length;
    points[i].avg7d = Math.round(avg * 100) / 100;
  }

  const latestPoint = points.length > 0 ? points[points.length - 1] : null;
  const currentAvg7d = latestPoint ? latestPoint.avg7d : null;
  const remainingKg =
    currentAvg7d !== null ? Math.round((Number(targetWeightKg) - currentAvg7d) * 100) / 100 : null;

  // Actual weekly pace from earliest point inside last 28 days (or earliest available)
  let actualPaceKgWk = null;
  if (latestPoint && points.length >= 2) {
    const fourWeeksAgo = latestPoint.timestamp - 28 * 86400000;
    const baseline = points.find((p) => p.timestamp >= fourWeeksAgo) || points[0];
    const spanWeeks = (latestPoint.timestamp - baseline.timestamp) / (7 * 86400000);
    if (spanWeeks >= 0.5) {
      actualPaceKgWk = Math.round(((latestPoint.avg7d - baseline.avg7d) / spanWeeks) * 100) / 100;
    }
  }

  // Required pace to hit target_weight_kg by target_date
  let requiredPaceKgWk = null;
  if (remainingKg !== null && targetDateIso) {
    const todayMs = new Date(`${getLocalDateString(new Date())}T00:00:00`).getTime();
    const targetMs = new Date(`${targetDateIso}T00:00:00`).getTime();
    const weeksLeft = (targetMs - todayMs) / (7 * 86400000);
    if (weeksLeft > 0) {
      requiredPaceKgWk = Math.round((remainingKg / weeksLeft) * 100) / 100;
    }
  }

  let paceStatus = 'LOG WEIGHT';
  if (remainingKg !== null && remainingKg <= 0) {
    paceStatus = 'GOAL HIT';
  } else if (actualPaceKgWk !== null && requiredPaceKgWk !== null) {
    if (actualPaceKgWk >= requiredPaceKgWk * 0.85 && actualPaceKgWk <= Math.max(requiredPaceKgWk * 1.6, 0.5)) {
      paceStatus = 'ON PACE';
    } else if (actualPaceKgWk > Math.max(requiredPaceKgWk * 1.6, 0.5)) {
      paceStatus = 'FAST';
    } else {
      paceStatus = 'SLOW';
    }
  }

  return {
    points,
    latestPoint,
    currentAvg7d,
    remainingKg,
    actualPaceKgWk,
    requiredPaceKgWk,
    paceStatus,
  };
}

/**
 * Combines daily nutrition totals, IronLog training dates, and optional Health Connect activity.
 */
export function buildDailyFuelSeries(nutritionLogs, sessions, activityLogs, goals, cutoffIso) {
  const workoutDates = new Map();
  for (const s of sessions || []) {
    if (!s.session_date) continue;
    workoutDates.set(s.session_date, s.workout_name || 'Workout');
  }

  const activityByDate = new Map();
  for (const a of activityLogs || []) {
    activityByDate.set(a.log_date, a);
  }

  const byDate = new Map();
  for (const row of nutritionLogs || []) {
    if (cutoffIso && row.log_date < cutoffIso) continue;
    const prev = byDate.get(row.log_date) || {
      date: row.log_date,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      meals: 0,
    };
    prev.calories += Number(row.calories) || 0;
    prev.protein += Number(row.protein_g) || 0;
    prev.carbs += Number(row.carbs_g) || 0;
    prev.fat += Number(row.fat_g) || 0;
    prev.meals += 1;
    byDate.set(row.log_date, prev);
  }

  const dates = Array.from(byDate.keys()).sort();
  const points = dates.map((date) => {
    const d = byDate.get(date);
    const [y, m, day] = date.split('-').map(Number);
    const label = new Date(y, m - 1, day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const isTrainingDay = workoutDates.has(date);
    const act = activityByDate.get(date);
    const activeKcal = Number(act?.active_kcal) || 0;
    const totalBurn = Number(act?.total_kcal) || 0;
    const calories = Math.round(d.calories);
    return {
      date,
      label,
      calories,
      protein: Math.round(d.protein * 10) / 10,
      carbs: Math.round(d.carbs * 10) / 10,
      fat: Math.round(d.fat * 10) / 10,
      meals: d.meals,
      isTrainingDay,
      workoutName: workoutDates.get(date) || null,
      activeKcal: Math.round(activeKcal),
      totalBurn: Math.round(totalBurn),
      netKcal: totalBurn > 0 ? Math.round(calories - totalBurn) : null,
      steps: Number(act?.steps) || 0,
      trainingCalories: isTrainingDay ? calories : 0,
      restCalories: !isTrainingDay ? calories : 0,
    };
  });

  const trainingDays = points.filter((p) => p.isTrainingDay);
  const restDays = points.filter((p) => !p.isTrainingDay);
  const proteinTarget = Number(goals?.daily_protein_target_g) || DEFAULT_BULK_GOALS.daily_protein_target_g;

  const avg = (arr, key) =>
    arr.length === 0 ? null : Math.round(arr.reduce((sum, item) => sum + item[key], 0) / arr.length);

  const proteinHits = points.filter((p) => p.protein >= proteinTarget * 0.9).length;
  const proteinHitRate = points.length > 0 ? Math.round((proteinHits / points.length) * 100) : null;

  return {
    points,
    avgTrainingKcal: avg(trainingDays, 'calories'),
    avgTrainingProtein: avg(trainingDays, 'protein'),
    trainingDayCount: trainingDays.length,
    avgRestKcal: avg(restDays, 'calories'),
    avgRestProtein: avg(restDays, 'protein'),
    restDayCount: restDays.length,
    proteinHitRate,
    proteinHits,
    loggedDays: points.length,
  };
}
