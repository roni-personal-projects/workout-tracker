import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../../supabaseClient';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import {
  Flame,
  Scale,
  Target,
  Plus,
  Trash2,
  X,
  Dumbbell,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { getLocalDateString } from '../../utils/dateUtils';
import {
  DEFAULT_BULK_GOALS,
  getCutoffDateIso,
  buildWeightSeries,
  buildDailyFuelSeries,
} from '../../utils/nutritionUtils';

const MEAL_BADGE_STYLES = {
  breakfast: 'bg-yellow-500/15 text-[var(--warning)] border-yellow-500/30',
  lunch: 'bg-blue-500/15 text-[var(--info)] border-blue-500/30',
  dinner: 'bg-[var(--accent-dim)] text-[var(--accent-primary)] border-red-500/30',
  snack: 'bg-green-500/15 text-[var(--success)] border-green-500/30',
  unknown: 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--bg-border)]',
};

const PACE_BADGE_STYLES = {
  'ON PACE': 'bg-green-500/15 text-[var(--success)] border-green-500/40',
  'GOAL HIT': 'bg-green-500/20 text-[var(--success)] border-green-500/50',
  SLOW: 'bg-yellow-500/15 text-[var(--warning)] border-yellow-500/40',
  FAST: 'bg-[var(--accent-dim)] text-[var(--accent-primary)] border-red-500/40',
  'LOG WEIGHT': 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--bg-border)]',
};

const SOURCE_LABELS = {
  health_connect: 'MFP / HC',
  telegram_voice: 'TG Voice',
  telegram_photo: 'TG Photo',
  telegram_text: 'TG Text',
  telegram_template: 'Template',
  manual: 'Manual',
};

function isMissingTableError(error) {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /relation .* does not exist|could not find the table/i.test(error.message || '')
  );
}

async function fetchNutritionBundle(userId) {
  const [goalsRes, nutRes, wtRes, actRes, sessRes, tplRes] = await Promise.all([
    supabase.from('bulk_goals').select('*').eq('user_id', userId).maybeSingle(),
    supabase
      .from('nutrition_logs')
      .select('id, log_date, meal_type, name, calories, protein_g, carbs_g, fat_g, recorded_at, source, created_at')
      .eq('user_id', userId)
      .order('log_date', { ascending: false })
      .order('recorded_at', { ascending: false })
      .limit(500),
    supabase
      .from('bodyweight_logs')
      .select('id, log_date, weight_kg, recorded_at, source, created_at')
      .eq('user_id', userId)
      .order('log_date', { ascending: false })
      .limit(365),
    supabase
      .from('daily_activity_logs')
      .select('log_date, steps, active_kcal, total_kcal, updated_at')
      .eq('user_id', userId)
      .order('log_date', { ascending: false })
      .limit(365),
    supabase
      .from('sessions')
      .select('id, session_date, workout_name')
      .eq('user_id', userId)
      .order('session_date', { ascending: false })
      .limit(365),
    supabase
      .from('meal_templates')
      .select('id, name, aliases, meal_type, calories, protein_g, carbs_g, fat_g')
      .eq('user_id', userId)
      .order('name', { ascending: true }),
  ]);

  const firstMissing = [goalsRes.error, nutRes.error, wtRes.error, actRes.error].find(isMissingTableError);
  if (firstMissing) return { migrationMissing: true };

  const firstErr = [goalsRes.error, nutRes.error, wtRes.error, actRes.error, sessRes.error].find(Boolean);
  if (firstErr) return { error: firstErr.message || 'Failed to load nutrition data.' };

  return {
    goals: goalsRes.data ? { ...DEFAULT_BULK_GOALS, ...goalsRes.data } : DEFAULT_BULK_GOALS,
    nutritionLogs: nutRes.data || [],
    weightLogs: wtRes.data || [],
    activityLogs: actRes.data || [],
    sessions: sessRes.data || [],
    mealTemplates: tplRes.error ? [] : tplRes.data || [],
  };
}

function ProgressBar({ value, target, colorVar = '--accent-primary' }) {
  const pct = target > 0 ? Math.min(100, Math.round((value / target) * 100)) : 0;
  return (
    <div className="w-full bg-[var(--bg-base)] h-2 rounded-full overflow-hidden border border-[var(--bg-border)]">
      <div
        className="h-full rounded-full transition-all duration-500"
        style={{ width: `${pct}%`, backgroundColor: `var(${colorVar})` }}
      />
    </div>
  );
}

function WeightTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--bg-border)] rounded p-3 shadow-2xl font-mono text-xs space-y-1">
      <p className="text-[var(--text-secondary)] uppercase m-0">{d.date}</p>
      <p className="text-white font-bold m-0">Scale: {d.weight} kg</p>
      <p className="text-[var(--accent-primary)] font-bold m-0">7D Avg: {d.avg7d} kg</p>
    </div>
  );
}

function FuelTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--bg-border)] rounded p-3 shadow-2xl font-mono text-xs space-y-1">
      <div className="flex items-center justify-between gap-4">
        <span className="text-[var(--text-secondary)] uppercase">{d.date}</span>
        {d.isTrainingDay && (
          <span className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--accent-dim)] text-[var(--accent-primary)] font-bold">
            LIFT DAY
          </span>
        )}
      </div>
      {d.workoutName && <p className="text-[10px] text-[var(--text-secondary)] m-0">{d.workoutName}</p>}
      <p className="text-white font-bold m-0">Intake: {d.calories.toLocaleString()} kcal</p>
      <p className="text-[var(--info)] m-0">
        P: {d.protein}g · C: {d.carbs}g · F: {d.fat}g
      </p>
      {d.activeKcal > 0 && <p className="text-[var(--warning)] m-0">Active burn: {d.activeKcal} kcal</p>}
      {d.netKcal !== null && (
        <p className="text-[var(--text-secondary)] m-0">
          Net: {d.netKcal > 0 ? `+${d.netKcal}` : d.netKcal} kcal
        </p>
      )}
    </div>
  );
}

export default function NutritionScreen({ session }) {
  const [timeRange, setTimeRange] = useState('30days');
  const [loading, setLoading] = useState(true);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [goals, setGoals] = useState(DEFAULT_BULK_GOALS);
  const [nutritionLogs, setNutritionLogs] = useState([]);
  const [weightLogs, setWeightLogs] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [mealTemplates, setMealTemplates] = useState([]);

  const [ledgerTab, setLedgerTab] = useState('meals');
  const [showLogModal, setShowLogModal] = useState(false);
  const [logMode, setLogMode] = useState('weight');
  const [showGoalsModal, setShowGoalsModal] = useState(false);
  const [saving, setSaving] = useState(false);

  const todayIso = getLocalDateString(new Date());

  const [weightForm, setWeightForm] = useState({ log_date: todayIso, weight_kg: '' });
  const [mealForm, setMealForm] = useState({
    log_date: todayIso,
    meal_type: 'lunch',
    name: '',
    calories: '',
    protein_g: '',
    carbs_g: '',
    fat_g: '',
  });
  const [goalsForm, setGoalsForm] = useState(DEFAULT_BULK_GOALS);

  const applyBundle = useCallback((bundle) => {
    if (bundle.migrationMissing) {
      setMigrationMissing(true);
      return;
    }
    if (bundle.error) {
      setErrorMsg(bundle.error);
      return;
    }
    setGoals(bundle.goals);
    setGoalsForm(bundle.goals);
    setNutritionLogs(bundle.nutritionLogs);
    setWeightLogs(bundle.weightLogs);
    setActivityLogs(bundle.activityLogs);
    setSessions(bundle.sessions);
    setMealTemplates(bundle.mealTemplates || []);
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    setMigrationMissing(false);
    try {
      applyBundle(await fetchNutritionBundle(session.user.id));
    } catch (err) {
      setErrorMsg(err.message || 'Unexpected error loading data.');
    } finally {
      setLoading(false);
    }
  }, [session.user.id, applyBundle]);

  useEffect(() => {
    let active = true;
    fetchNutritionBundle(session.user.id)
      .then((bundle) => {
        if (active) applyBundle(bundle);
      })
      .catch((err) => {
        if (active) setErrorMsg(err.message || 'Unexpected error loading data.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session.user.id, applyBundle]);

  const cutoffIso = useMemo(() => getCutoffDateIso(timeRange), [timeRange]);

  const weightAnalytics = useMemo(() => {
    const filtered = weightLogs.filter((w) => w.log_date >= cutoffIso);
    return buildWeightSeries(filtered, goals.target_weight_kg, goals.target_date);
  }, [weightLogs, cutoffIso, goals.target_weight_kg, goals.target_date]);

  const fuelAnalytics = useMemo(
    () => buildDailyFuelSeries(nutritionLogs, sessions, activityLogs, goals, cutoffIso),
    [nutritionLogs, sessions, activityLogs, goals, cutoffIso]
  );

  const todaySummary = useMemo(() => {
    const todayMeals = nutritionLogs.filter((m) => m.log_date === todayIso);
    const calories = Math.round(todayMeals.reduce((s, m) => s + (Number(m.calories) || 0), 0));
    const protein = Math.round(todayMeals.reduce((s, m) => s + (Number(m.protein_g) || 0), 0));
    const carbs = Math.round(todayMeals.reduce((s, m) => s + (Number(m.carbs_g) || 0), 0));
    const fat = Math.round(todayMeals.reduce((s, m) => s + (Number(m.fat_g) || 0), 0));
    const act = activityLogs.find((a) => a.log_date === todayIso);
    return {
      calories,
      protein,
      carbs,
      fat,
      mealCount: todayMeals.length,
      steps: Number(act?.steps) || 0,
      activeKcal: Math.round(Number(act?.active_kcal) || 0),
      totalKcal: Math.round(Number(act?.total_kcal) || 0),
    };
  }, [nutritionLogs, activityLogs, todayIso]);

  const lastSyncIso = useMemo(() => {
    const timestamps = [
      ...nutritionLogs.filter((r) => r.source === 'health_connect').map((r) => r.created_at),
      ...weightLogs.filter((r) => r.source === 'health_connect').map((r) => r.created_at),
      ...activityLogs.map((r) => r.updated_at),
    ]
      .filter(Boolean)
      .sort()
      .reverse();
    return timestamps[0] || null;
  }, [nutritionLogs, weightLogs, activityLogs]);

  const handleSaveWeight = async (e) => {
    e.preventDefault();
    const val = Number(weightForm.weight_kg);
    if (!Number.isFinite(val) || val <= 20 || val >= 300) {
      setErrorMsg('Enter a valid bodyweight between 20 and 300 kg.');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    const { error } = await supabase.from('bodyweight_logs').upsert(
      {
        user_id: session.user.id,
        log_date: weightForm.log_date,
        external_id: `manual_wt_${weightForm.log_date}`,
        weight_kg: Math.round(val * 100) / 100,
        recorded_at: new Date(`${weightForm.log_date}T08:00:00`).toISOString(),
        source: 'manual',
      },
      { onConflict: 'user_id,external_id' }
    );
    setSaving(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setWeightForm({ log_date: todayIso, weight_kg: '' });
    setShowLogModal(false);
    fetchData();
  };

  const handleSaveMeal = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    const { error } = await supabase.from('nutrition_logs').insert({
      user_id: session.user.id,
      log_date: mealForm.log_date,
      external_id: `manual_nut_${Date.now()}`,
      meal_type: mealForm.meal_type,
      name: mealForm.name.trim() || mealForm.meal_type,
      calories: Number(mealForm.calories) || 0,
      protein_g: Number(mealForm.protein_g) || 0,
      carbs_g: Number(mealForm.carbs_g) || 0,
      fat_g: Number(mealForm.fat_g) || 0,
      recorded_at: new Date().toISOString(),
      source: 'manual',
    });
    setSaving(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setMealForm({
      log_date: todayIso,
      meal_type: 'lunch',
      name: '',
      calories: '',
      protein_g: '',
      carbs_g: '',
      fat_g: '',
    });
    setShowLogModal(false);
    fetchData();
  };

  const handleSaveGoals = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    const payload = {
      user_id: session.user.id,
      target_weight_kg: Number(goalsForm.target_weight_kg) || 70,
      target_date: goalsForm.target_date || '2027-12-31',
      daily_calories_target: Number(goalsForm.daily_calories_target) || 2800,
      daily_protein_target_g: Number(goalsForm.daily_protein_target_g) || 130,
      daily_carbs_target_g: Number(goalsForm.daily_carbs_target_g) || 350,
      daily_fat_target_g: Number(goalsForm.daily_fat_target_g) || 80,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from('bulk_goals').upsert(payload, { onConflict: 'user_id' });
    setSaving(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    setGoals(payload);
    setShowGoalsModal(false);
  };

  const handleDeleteEntry = async (table, id) => {
    const { error } = await supabase.from(table).delete().eq('id', id).eq('user_id', session.user.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    fetchData();
  };

  const isEmpty = nutritionLogs.length === 0 && weightLogs.length === 0;

  return (
    <div className="max-w-6xl mx-auto pb-12 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end border-b border-[var(--bg-border)] pb-4 gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--accent-primary)] font-bold">
              MFP → Health Connect Bridge
            </span>
          </div>
          <h2 className="text-3xl m-0 font-bold uppercase tracking-tight">Nutrition & Bulk</h2>
          <p className="text-[var(--text-secondary)] font-mono text-xs mt-1 uppercase tracking-widest">
            Target: {goals.target_weight_kg} kg by {goals.target_date} · Lift-Day Fuel Correlation
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-[var(--bg-surface)] p-1 rounded border border-[var(--bg-border)] flex text-xs font-mono">
            {[
              { id: '14days', label: '14D' },
              { id: '30days', label: '30D' },
              { id: '90days', label: '90D' },
              { id: 'all', label: 'ALL' },
            ].map((r) => (
              <button
                key={r.id}
                onClick={() => setTimeRange(r.id)}
                className={`px-2.5 py-1 rounded uppercase tracking-wider transition-colors ${
                  timeRange === r.id
                    ? 'bg-[var(--accent-primary)] text-white font-bold'
                    : 'text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => setShowGoalsModal(true)}
            className="iron-button-ghost flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider"
            title="Edit bulk targets"
          >
            <Target size={14} /> Targets
          </button>

          <button
            onClick={() => fetchData()}
            className="iron-button-ghost p-2"
            title="Refresh synced data"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>

          <button
            onClick={() => setShowLogModal(true)}
            className="iron-button-primary flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider"
          >
            <Plus size={14} /> Quick Log
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="iron-card border-l-4 border-l-[var(--accent-primary)] flex items-center justify-between gap-3 py-3 px-4">
          <p className="font-mono text-xs text-[var(--accent-primary)] m-0">{errorMsg}</p>
          <button onClick={() => setErrorMsg('')} className="text-[var(--text-secondary)] hover:text-white">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Migration Needed Banner */}
      {migrationMissing ? (
        <div className="iron-card border-l-4 border-l-[var(--warning)] space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="text-[var(--warning)] shrink-0 mt-0.5" size={20} />
            <div>
              <h3 className="text-xl m-0 text-white">One-Time Database Setup Required</h3>
              <p className="text-xs font-mono text-[var(--text-secondary)] mt-1">
                Run <span className="text-white">supabase_nutrition_migration.sql</span> in your Supabase SQL Editor to create the{' '}
                <span className="text-white">nutrition_logs</span>, <span className="text-white">bodyweight_logs</span>,{' '}
                <span className="text-white">daily_activity_logs</span>, and <span className="text-white">bulk_goals</span> tables.
              </p>
            </div>
          </div>
          <ol className="text-xs font-mono text-[var(--text-secondary)] space-y-1.5 pl-5 list-decimal">
            <li>Open Supabase Dashboard → SQL Editor and run <code className="text-white">supabase_nutrition_migration.sql</code>.</li>
            <li>Deploy <code className="text-white">worker/</code> to Cloudflare Workers and set the 4 secrets (see <code className="text-white">worker/README.md</code>).</li>
            <li>Connect MyFitnessPal → Health Connect → HC Webhook pointing to <code className="text-white">/ingest/health</code>.</li>
          </ol>
          <button onClick={fetchData} className="iron-button-primary text-xs font-mono uppercase tracking-wider">
            Check Again
          </button>
        </div>
      ) : loading ? (
        <div className="iron-card h-64 flex items-center justify-center font-mono text-sm text-[var(--text-secondary)] animate-pulse">
          Loading nutrition & bulk telemetry...
        </div>
      ) : (
        <>
          {/* KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Bodyweight & Pace */}
            <div className="iron-card p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Scale size={12} /> 7D Avg Weight
                </span>
                <span
                  className={`text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded border ${
                    PACE_BADGE_STYLES[weightAnalytics.paceStatus]
                  }`}
                >
                  {weightAnalytics.paceStatus}
                </span>
              </div>
              <div className="text-3xl font-black font-mono text-white">
                {weightAnalytics.currentAvg7d !== null ? weightAnalytics.currentAvg7d.toFixed(1) : '--'}
                <span className="text-sm font-normal text-[var(--text-tertiary)] ml-1">kg</span>
              </div>
              <div className="text-[10px] font-mono text-[var(--text-secondary)] space-y-0.5">
                <div>
                  {weightAnalytics.remainingKg !== null
                    ? weightAnalytics.remainingKg > 0
                      ? `${weightAnalytics.remainingKg.toFixed(1)} kg to ${goals.target_weight_kg} kg`
                      : `Target ${goals.target_weight_kg} kg achieved`
                    : `Target: ${goals.target_weight_kg} kg by ${goals.target_date}`}
                </div>
                {weightAnalytics.actualPaceKgWk !== null && (
                  <div className="text-[var(--text-tertiary)]">
                    Pace: {weightAnalytics.actualPaceKgWk > 0 ? '+' : ''}
                    {weightAnalytics.actualPaceKgWk} kg/wk
                    {weightAnalytics.requiredPaceKgWk !== null &&
                      ` (need +${weightAnalytics.requiredPaceKgWk})`}
                  </div>
                )}
              </div>
            </div>

            {/* Today's Calories */}
            <div className="iron-card p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Flame size={12} /> Today Calories
                </span>
                <span className="text-[10px] font-mono text-[var(--text-tertiary)]">
                  {todaySummary.mealCount} meals
                </span>
              </div>
              <div className="text-3xl font-black font-mono text-white">
                {todaySummary.calories.toLocaleString()}
                <span className="text-sm font-normal text-[var(--text-tertiary)] ml-1">
                  / {goals.daily_calories_target}
                </span>
              </div>
              <ProgressBar
                value={todaySummary.calories}
                target={goals.daily_calories_target}
                colorVar={todaySummary.calories >= goals.daily_calories_target * 0.9 ? '--success' : '--accent-primary'}
              />
              <div className="text-[10px] font-mono text-[var(--text-tertiary)]">
                {todaySummary.totalKcal > 0
                  ? `Net: ${todaySummary.calories - todaySummary.totalKcal >= 0 ? '+' : ''}${
                      todaySummary.calories - todaySummary.totalKcal
                    } kcal (${todaySummary.activeKcal} active)`
                  : `${Math.max(0, goals.daily_calories_target - todaySummary.calories)} kcal remaining`}
              </div>
            </div>

            {/* Today's Protein */}
            <div className="iron-card p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)]">
                  Today Protein
                </span>
                <span className="text-[10px] font-mono text-[var(--info)]">
                  {fuelAnalytics.proteinHitRate !== null ? `${fuelAnalytics.proteinHitRate}% hit` : '--'}
                </span>
              </div>
              <div className="text-3xl font-black font-mono text-[var(--info)]">
                {todaySummary.protein}
                <span className="text-sm font-normal text-[var(--text-tertiary)] ml-1">
                  / {goals.daily_protein_target_g}g
                </span>
              </div>
              <ProgressBar
                value={todaySummary.protein}
                target={goals.daily_protein_target_g}
                colorVar="--info"
              />
              <div className="text-[10px] font-mono text-[var(--text-tertiary)]">
                {Math.max(0, goals.daily_protein_target_g - todaySummary.protein)}g left today
              </div>
            </div>

            {/* Carbs & Fat */}
            <div className="iron-card p-5 space-y-2.5">
              <span className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)] block">
                Carbs & Fat Today
              </span>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <div className="text-xl font-black font-mono text-[var(--warning)]">{todaySummary.carbs}g</div>
                  <div className="text-[10px] font-mono text-[var(--text-tertiary)] mb-1">
                    / {goals.daily_carbs_target_g}g C
                  </div>
                  <ProgressBar value={todaySummary.carbs} target={goals.daily_carbs_target_g} colorVar="--warning" />
                </div>
                <div>
                  <div className="text-xl font-black font-mono text-[var(--success)]">{todaySummary.fat}g</div>
                  <div className="text-[10px] font-mono text-[var(--text-tertiary)] mb-1">
                    / {goals.daily_fat_target_g}g F
                  </div>
                  <ProgressBar value={todaySummary.fat} target={goals.daily_fat_target_g} colorVar="--success" />
                </div>
              </div>
              <div className="text-[10px] font-mono text-[var(--text-tertiary)]">
                {todaySummary.steps > 0 ? `Steps synced: ${todaySummary.steps.toLocaleString()}` : 'Macro split live'}
              </div>
            </div>
          </div>

          {/* Empty State Setup Guide */}
          {isEmpty && (
            <div className="iron-card border-l-4 border-l-[var(--info)] flex flex-col md:flex-row justify-between gap-6">
              <div className="space-y-2">
                <h3 className="text-xl m-0 text-white">Connect MyFitnessPal in 3 Steps</h3>
                <ol className="text-xs font-mono text-[var(--text-secondary)] space-y-1 pl-5 list-decimal m-0">
                  <li>
                    MyFitnessPal → <span className="text-white">Apps & Devices</span> → connect{' '}
                    <span className="text-white">Health Connect</span> (allow Nutrition + Weight).
                  </li>
                  <li>
                    Deploy <span className="text-white">worker/</span> on Cloudflare Workers (free tier) using{' '}
                    <span className="text-white">worker/README.md</span>.
                  </li>
                  <li>
                    Install <span className="text-white">HC Webhook</span> on Android and point it to{' '}
                    <span className="text-white">/ingest/health</span> with your Bearer secret.
                  </li>
                </ol>
              </div>
              <div className="flex items-center shrink-0">
                <button
                  onClick={() => setShowLogModal(true)}
                  className="iron-button-ghost text-xs font-mono uppercase tracking-wider"
                >
                  Log First Weigh-In / Meal
                </button>
              </div>
            </div>
          )}

          {/* Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Bodyweight vs Target */}
            <div className="iron-card space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold uppercase tracking-wider m-0">Bodyweight vs {goals.target_weight_kg} kg</h3>
                  <p className="text-[10px] font-mono text-[var(--text-tertiary)] m-0 mt-0.5">
                    7D rolling avg filters daily water-weight noise
                  </p>
                </div>
                <span className="text-[10px] font-mono text-[var(--accent-primary)]">
                  Target: {goals.target_weight_kg} kg
                </span>
              </div>
              {weightAnalytics.points.length === 0 ? (
                <div className="h-[260px] flex items-center justify-center font-mono text-xs text-[var(--text-secondary)]">
                  No weigh-ins in this window yet.
                </div>
              ) : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={weightAnalytics.points} margin={{ top: 10, right: 12, left: 0, bottom: 10 }}>
                      <XAxis dataKey="label" stroke="var(--text-secondary)" fontSize={10} tickLine={false} axisLine={false} />
                      <YAxis
                        stroke="var(--text-secondary)"
                        fontSize={10}
                        tickLine={false}
                        axisLine={false}
                        width={42}
                        domain={[
                          (min) => Math.floor(Math.min(min, goals.target_weight_kg) - 2),
                          (max) => Math.ceil(Math.max(max, goals.target_weight_kg) + 1),
                        ]}
                      />
                      <Tooltip content={<WeightTooltip />} />
                      <ReferenceLine
                        y={Number(goals.target_weight_kg)}
                        stroke="var(--success)"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                      />
                      <Line
                        type="monotone"
                        dataKey="weight"
                        stroke="var(--text-tertiary)"
                        strokeWidth={1}
                        dot={{ r: 3, fill: 'var(--text-secondary)', strokeWidth: 0 }}
                        name="Daily"
                      />
                      <Line
                        type="monotone"
                        dataKey="avg7d"
                        stroke="var(--accent-primary)"
                        strokeWidth={3}
                        dot={false}
                        name="7D Avg"
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Calories vs Lift Days */}
            <div className="iron-card space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold uppercase tracking-wider m-0">Calories vs Lift Days</h3>
                  <p className="text-[10px] font-mono text-[var(--text-tertiary)] m-0 mt-0.5">
                    Red = IronLog training day · Gray = rest day
                  </p>
                </div>
                <span className="text-[10px] font-mono text-[var(--success)]">
                  Target: {goals.daily_calories_target} kcal
                </span>
              </div>
              {fuelAnalytics.points.length === 0 ? (
                <div className="h-[260px] flex items-center justify-center font-mono text-xs text-[var(--text-secondary)]">
                  No nutrition records in this window yet.
                </div>
              ) : (
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={fuelAnalytics.points} margin={{ top: 10, right: 12, left: 0, bottom: 10 }}>
                      <XAxis dataKey="label" stroke="var(--text-secondary)" fontSize={10} tickLine={false} axisLine={false} />
                      <YAxis
                        stroke="var(--text-secondary)"
                        fontSize={10}
                        tickLine={false}
                        axisLine={false}
                        width={42}
                        tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v)}
                      />
                      <Tooltip content={<FuelTooltip />} />
                      <ReferenceLine
                        y={Number(goals.daily_calories_target)}
                        stroke="var(--success)"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                      />
                      <Bar dataKey="trainingCalories" stackId="kcal" fill="var(--accent-primary)" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="restCalories" stackId="kcal" fill="var(--text-tertiary)" radius={[3, 3, 0, 0]} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* IronLog Correlation Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="iron-card p-4 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono uppercase text-[var(--text-secondary)] m-0 flex items-center gap-1.5">
                  <Dumbbell size={12} className="text-[var(--accent-primary)]" /> Training Days Avg
                </p>
                <p className="text-xl font-bold font-mono text-white m-0 mt-1">
                  {fuelAnalytics.avgTrainingKcal !== null ? `${fuelAnalytics.avgTrainingKcal.toLocaleString()} kcal` : '--'}
                </p>
                <p className="text-[10px] font-mono text-[var(--info)] m-0">
                  {fuelAnalytics.avgTrainingProtein !== null ? `${fuelAnalytics.avgTrainingProtein}g protein` : 'No data'}{' '}
                  ({fuelAnalytics.trainingDayCount}d)
                </p>
              </div>
            </div>

            <div className="iron-card p-4 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono uppercase text-[var(--text-secondary)] m-0">Rest Days Avg</p>
                <p className="text-xl font-bold font-mono text-white m-0 mt-1">
                  {fuelAnalytics.avgRestKcal !== null ? `${fuelAnalytics.avgRestKcal.toLocaleString()} kcal` : '--'}
                </p>
                <p className="text-[10px] font-mono text-[var(--info)] m-0">
                  {fuelAnalytics.avgRestProtein !== null ? `${fuelAnalytics.avgRestProtein}g protein` : 'No data'}{' '}
                  ({fuelAnalytics.restDayCount}d)
                </p>
              </div>
            </div>

            <div className="iron-card p-4 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono uppercase text-[var(--text-secondary)] m-0 flex items-center gap-1.5">
                  <CheckCircle2 size={12} className="text-[var(--success)]" /> Sync & Protein Consistency
                </p>
                <p className="text-xl font-bold font-mono text-white m-0 mt-1">
                  {fuelAnalytics.proteinHitRate !== null
                    ? `${fuelAnalytics.proteinHits}/${fuelAnalytics.loggedDays} days`
                    : '--'}
                </p>
                <p className="text-[10px] font-mono text-[var(--text-tertiary)] m-0">
                  {lastSyncIso
                    ? `Last HC sync: ${new Date(lastSyncIso).toLocaleString()}`
                    : 'No Health Connect sync yet'}
                </p>
              </div>
            </div>
          </div>

          {/* Ledger */}
          <div className="iron-card space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--bg-border)] pb-3">
              <div className="flex gap-2">
                <button
                  onClick={() => setLedgerTab('meals')}
                  className={`px-3 py-1 rounded text-xs font-mono uppercase font-bold ${
                    ledgerTab === 'meals'
                      ? 'bg-[var(--accent-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  Meals ({nutritionLogs.length})
                </button>
                <button
                  onClick={() => setLedgerTab('weights')}
                  className={`px-3 py-1 rounded text-xs font-mono uppercase font-bold ${
                    ledgerTab === 'weights'
                      ? 'bg-[var(--accent-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  Weigh-Ins ({weightLogs.length})
                </button>
                <button
                  onClick={() => setLedgerTab('templates')}
                  className={`px-3 py-1 rounded text-xs font-mono uppercase font-bold ${
                    ledgerTab === 'templates'
                      ? 'bg-[var(--accent-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  Templates ({mealTemplates.length})
                </button>
              </div>
            </div>

            {ledgerTab === 'meals' ? (
              nutritionLogs.length === 0 ? (
                <p className="font-mono text-xs text-[var(--text-secondary)] m-0">No meals logged yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead>
                      <tr className="text-[10px] uppercase text-[var(--text-tertiary)] border-b border-[var(--bg-border)]">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Meal</th>
                        <th className="py-2 pr-3 text-right">Kcal</th>
                        <th className="py-2 pr-3 text-right">P / C / F</th>
                        <th className="py-2 pr-3">Source</th>
                        <th className="py-2 text-right"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {nutritionLogs.slice(0, 30).map((m) => (
                        <tr key={m.id} className="border-b border-neutral-800 hover:bg-[var(--bg-elevated)]">
                          <td className="py-2.5 pr-3 text-[var(--text-secondary)] whitespace-nowrap">{m.log_date}</td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`text-[9px] uppercase px-1.5 py-0.5 rounded border mr-2 ${
                                MEAL_BADGE_STYLES[m.meal_type] || MEAL_BADGE_STYLES.unknown
                              }`}
                            >
                              {m.meal_type}
                            </span>
                            <span className="text-white">
                              {m.name || (m.source === 'health_connect' ? 'MFP Meal Total' : 'Meal')}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-bold text-white">{Math.round(m.calories)}</td>
                          <td className="py-2.5 pr-3 text-right text-[var(--text-secondary)] whitespace-nowrap">
                            <span className="text-[var(--info)]">{Math.round(m.protein_g)}</span> /{' '}
                            <span className="text-[var(--warning)]">{Math.round(m.carbs_g)}</span> /{' '}
                            <span className="text-[var(--success)]">{Math.round(m.fat_g)}</span>
                          </td>
                          <td className="py-2.5 pr-3 text-[10px] uppercase text-[var(--text-tertiary)] whitespace-nowrap">
                            {SOURCE_LABELS[m.source] || 'Manual'}
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              onClick={() => handleDeleteEntry('nutrition_logs', m.id)}
                              className="text-[var(--text-tertiary)] hover:text-[var(--accent-primary)] p-1"
                              title="Delete entry"
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : ledgerTab === 'templates' ? (
              mealTemplates.length === 0 ? (
                <p className="font-mono text-xs text-[var(--text-secondary)] m-0">
                  No saved templates yet. In Telegram, send &quot;save recipe HP smoothie: 650 kcal, 45g P, 70g C, 18g F&quot; or a screenshot of your MFP recipe with caption &quot;save as HP smoothie&quot;.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead>
                      <tr className="text-[10px] uppercase text-[var(--text-tertiary)] border-b border-[var(--bg-border)]">
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3 text-right">Kcal</th>
                        <th className="py-2 pr-3 text-right">P / C / F</th>
                        <th className="py-2 text-right"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {mealTemplates.map((t) => (
                        <tr key={t.id} className="border-b border-neutral-800 hover:bg-[var(--bg-elevated)]">
                          <td className="py-2.5 pr-3">
                            <span
                              className={`text-[9px] uppercase px-1.5 py-0.5 rounded border mr-2 ${
                                MEAL_BADGE_STYLES[t.meal_type] || MEAL_BADGE_STYLES.unknown
                              }`}
                            >
                              {t.meal_type}
                            </span>
                            <span className="text-white font-bold">{t.name}</span>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-bold text-white">{Math.round(t.calories)}</td>
                          <td className="py-2.5 pr-3 text-right text-[var(--text-secondary)] whitespace-nowrap">
                            <span className="text-[var(--info)]">{Math.round(t.protein_g)}</span> /{' '}
                            <span className="text-[var(--warning)]">{Math.round(t.carbs_g)}</span> /{' '}
                            <span className="text-[var(--success)]">{Math.round(t.fat_g)}</span>
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              onClick={() => handleDeleteEntry('meal_templates', t.id)}
                              className="text-[var(--text-tertiary)] hover:text-[var(--accent-primary)] p-1"
                              title="Delete template"
                            >
                              <Trash2 size={13} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : weightLogs.length === 0 ? (
              <p className="font-mono text-xs text-[var(--text-secondary)] m-0">No weigh-ins logged yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead>
                    <tr className="text-[10px] uppercase text-[var(--text-tertiary)] border-b border-[var(--bg-border)]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3 text-right">Weight (kg)</th>
                      <th className="py-2 pr-3">Source</th>
                      <th className="py-2 text-right"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {weightLogs.slice(0, 30).map((w) => (
                      <tr key={w.id} className="border-b border-neutral-800 hover:bg-[var(--bg-elevated)]">
                        <td className="py-2.5 pr-3 text-[var(--text-secondary)]">{w.log_date}</td>
                        <td className="py-2.5 pr-3 text-right font-bold text-white">{Number(w.weight_kg).toFixed(2)}</td>
                        <td className="py-2.5 pr-3 text-[10px] uppercase text-[var(--text-tertiary)]">
                          {SOURCE_LABELS[w.source] || 'Manual'}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            onClick={() => handleDeleteEntry('bodyweight_logs', w.id)}
                            className="text-[var(--text-tertiary)] hover:text-[var(--accent-primary)] p-1"
                            title="Delete entry"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Quick Log Modal */}
      {showLogModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="iron-card w-full max-w-md space-y-5">
            <div className="flex items-center justify-between border-b border-[var(--bg-border)] pb-3">
              <h3 className="text-xl m-0">Quick Log</h3>
              <button onClick={() => setShowLogModal(false)} className="text-[var(--text-secondary)] hover:text-white">
                <X size={18} />
              </button>
            </div>

            <div className="flex bg-[var(--bg-elevated)] p-1 rounded border border-[var(--bg-border)] text-xs font-mono">
              <button
                onClick={() => setLogMode('weight')}
                className={`flex-1 py-2 rounded uppercase font-bold ${
                  logMode === 'weight' ? 'bg-[var(--accent-primary)] text-white' : 'text-[var(--text-secondary)]'
                }`}
              >
                Weigh-In
              </button>
              <button
                onClick={() => setLogMode('meal')}
                className={`flex-1 py-2 rounded uppercase font-bold ${
                  logMode === 'meal' ? 'bg-[var(--accent-primary)] text-white' : 'text-[var(--text-secondary)]'
                }`}
              >
                Meal
              </button>
            </div>

            {logMode === 'weight' ? (
              <form onSubmit={handleSaveWeight} className="space-y-4 font-mono text-xs">
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={weightForm.log_date}
                    onChange={(e) => setWeightForm({ ...weightForm, log_date: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Weight (kg)</label>
                  <input
                    type="number"
                    step="0.05"
                    required
                    placeholder="e.g. 62.4"
                    value={weightForm.weight_kg}
                    onChange={(e) => setWeightForm({ ...weightForm, weight_kg: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <button disabled={saving} type="submit" className="w-full iron-button-primary uppercase tracking-wider">
                  {saving ? 'Saving...' : 'Save Weigh-In'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleSaveMeal} className="space-y-3 font-mono text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Date</label>
                    <input
                      type="date"
                      required
                      value={mealForm.log_date}
                      onChange={(e) => setMealForm({ ...mealForm, log_date: e.target.value })}
                      className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Meal Type</label>
                    <select
                      value={mealForm.meal_type}
                      onChange={(e) => setMealForm({ ...mealForm, meal_type: e.target.value })}
                      className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                    >
                      <option value="breakfast">Breakfast</option>
                      <option value="lunch">Lunch</option>
                      <option value="dinner">Dinner</option>
                      <option value="snack">Snack</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Label (optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. Paneer + 3 roti"
                    value={mealForm.name}
                    onChange={(e) => setMealForm({ ...mealForm, name: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Calories (kcal)</label>
                    <input
                      type="number"
                      required
                      min="0"
                      value={mealForm.calories}
                      onChange={(e) => setMealForm({ ...mealForm, calories: e.target.value })}
                      className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Protein (g)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={mealForm.protein_g}
                      onChange={(e) => setMealForm({ ...mealForm, protein_g: e.target.value })}
                      className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Carbs (g)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={mealForm.carbs_g}
                      onChange={(e) => setMealForm({ ...mealForm, carbs_g: e.target.value })}
                      className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Fat (g)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      value={mealForm.fat_g}
                      onChange={(e) => setMealForm({ ...mealForm, fat_g: e.target.value })}
                      className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                    />
                  </div>
                </div>
                <button disabled={saving} type="submit" className="w-full iron-button-primary uppercase tracking-wider">
                  {saving ? 'Saving...' : 'Save Meal'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Targets Modal */}
      {showGoalsModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="iron-card w-full max-w-md space-y-5">
            <div className="flex items-center justify-between border-b border-[var(--bg-border)] pb-3">
              <h3 className="text-xl m-0">Bulk & Macro Targets</h3>
              <button onClick={() => setShowGoalsModal(false)} className="text-[var(--text-secondary)] hover:text-white">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveGoals} className="space-y-3 font-mono text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Target Weight (kg)</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={goalsForm.target_weight_kg}
                    onChange={(e) => setGoalsForm({ ...goalsForm, target_weight_kg: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Deadline</label>
                  <input
                    type="date"
                    required
                    value={goalsForm.target_date}
                    onChange={(e) => setGoalsForm({ ...goalsForm, target_date: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Calories / day</label>
                  <input
                    type="number"
                    required
                    value={goalsForm.daily_calories_target}
                    onChange={(e) => setGoalsForm({ ...goalsForm, daily_calories_target: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Protein (g)</label>
                  <input
                    type="number"
                    required
                    value={goalsForm.daily_protein_target_g}
                    onChange={(e) => setGoalsForm({ ...goalsForm, daily_protein_target_g: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Carbs (g)</label>
                  <input
                    type="number"
                    required
                    value={goalsForm.daily_carbs_target_g}
                    onChange={(e) => setGoalsForm({ ...goalsForm, daily_carbs_target_g: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">Fat (g)</label>
                  <input
                    type="number"
                    required
                    value={goalsForm.daily_fat_target_g}
                    onChange={(e) => setGoalsForm({ ...goalsForm, daily_fat_target_g: e.target.value })}
                    className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-3 py-2 text-white"
                  />
                </div>
              </div>
              <button disabled={saving} type="submit" className="w-full iron-button-primary uppercase tracking-wider">
                {saving ? 'Saving...' : 'Save Targets'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
