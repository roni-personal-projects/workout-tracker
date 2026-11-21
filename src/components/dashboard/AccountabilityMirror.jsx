import { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { AlertTriangle, CheckCircle2, Flame, ShieldAlert, Clock, ArrowRight, Zap, Target } from 'lucide-react';
import { GOGGINS_PRIMERS } from '../../utils/overloadEngine';

const MAJOR_MUSCLE_GROUPS = [
  { key: 'Chest', name: 'Chest / Push', patterns: ['Chest', 'Pecs'] },
  { key: 'Back', name: 'Back / Pull', patterns: ['Back', 'Lats', 'Traps', 'Rhomboids'] },
  { key: 'Quads', name: 'Quads / Anterior Chain', patterns: ['Legs', 'Quads'] },
  { key: 'Hamstrings', name: 'Hamstrings / Posterior Chain', patterns: ['Hamstrings', 'Glutes', 'Calves', 'Posterior Chain'] },
  { key: 'Shoulders', name: 'Shoulders / Delts', patterns: ['Shoulders', 'Delts'] },
  { key: 'Arms', name: 'Arms (Biceps & Triceps)', patterns: ['Arms', 'Biceps', 'Triceps'] },
  { key: 'Core', name: 'Core / Abs', patterns: ['Core', 'Abs', 'Obliques'] }
];

export default function AccountabilityMirror({ session }) {
  const [loading, setLoading] = useState(true);
  const [auditStats, setAuditStats] = useState({
    plannedSets: 0,
    executedSets: 0,
    executionRate: 100,
    activeSessionsCount: 0
  });
  const [muscleStatuses, setMuscleStatuses] = useState([]);
  const [neglectAlerts, setNeglectAlerts] = useState([]);
  const [frictionBreakdown, setFrictionBreakdown] = useState({});

  useEffect(() => {
    fetchAccountabilityData();
  }, [session]);

  const fetchAccountabilityData = async () => {
    setLoading(true);
    try {
      // 1. Fetch user's scheduled weekly routine (planned sets)
      const { data: scheduleDays } = await supabase
        .from('workout_days')
        .select('id, day_of_week, workout_name, category')
        .eq('user_id', session.user.id);

      let weeklyPlannedSets = 0;
      if (scheduleDays && scheduleDays.length > 0) {
        const dayIds = scheduleDays.map(d => d.id);
        const { data: dayExercises } = await supabase
          .from('workout_day_exercises')
          .select('target_sets')
          .in('workout_day_id', dayIds);

        if (dayExercises) {
          weeklyPlannedSets = dayExercises.reduce((acc, de) => acc + (de.target_sets || 3), 0);
        }
      }

      // Default baseline if user has not filled out full schedule: ~16 sets per week
      const baselineWeeklySets = weeklyPlannedSets > 0 ? weeklyPlannedSets : 18;
      // Over the last 30 days (~4.3 weeks)
      const planned30Days = Math.round(baselineWeeklySets * 4.3);

      // 2. Fetch all sessions in the last 30 days
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const thirtyDaysIso = thirtyDaysAgo.toISOString().split('T')[0];

      const { data: sessions30d } = await supabase
        .from('sessions')
        .select('*')
        .eq('user_id', session.user.id)
        .gte('session_date', thirtyDaysIso)
        .order('session_date', { ascending: false });

      // Gather friction reasons
      const frictions = {};
      sessions30d?.forEach(s => {
        if (s.friction_reason) {
          frictions[s.friction_reason] = (frictions[s.friction_reason] || 0) + 1;
        } else if (s.notes?.includes('Friction:')) {
          const match = s.notes.match(/Friction:\s*([^\n]+)/);
          if (match) {
            const reason = match[1].trim();
            frictions[reason] = (frictions[reason] || 0) + 1;
          }
        }
      });
      setFrictionBreakdown(frictions);

      // 3. Fetch executed sets in the last 30 days
      let executedCount = 0;
      if (sessions30d && sessions30d.length > 0) {
        const sIds = sessions30d.map(s => s.id);
        const { data: sets30d } = await supabase
          .from('session_sets')
          .select('id')
          .in('session_id', sIds);
        executedCount = sets30d?.length || 0;
      }

      const rawRate = planned30Days > 0 ? Math.min(100, Math.round((executedCount / planned30Days) * 100)) : 100;

      setAuditStats({
        plannedSets: planned30Days,
        executedSets: executedCount,
        executionRate: rawRate,
        activeSessionsCount: sessions30d?.length || 0
      });

      // 4. Calculate Muscle Neglect Radar across all historical sessions
      const { data: allUserSessions } = await supabase
        .from('sessions')
        .select('id, session_date')
        .eq('user_id', session.user.id)
        .order('session_date', { ascending: false });

      if (allUserSessions && allUserSessions.length > 0) {
        const allSessionIds = allUserSessions.map(s => s.id);
        const dateMap = {};
        allUserSessions.forEach(s => dateMap[s.id] = s.session_date);

        const { data: allSets } = await supabase
          .from('session_sets')
          .select('exercise_id, exercise_name, session_id, exercises(muscle_group)')
          .in('session_id', allSessionIds)
          .order('created_at', { ascending: false });

        const now = new Date();
        const muscleLastTrained = {};

        allSets?.forEach(s => {
          const group = s.exercises?.muscle_group || s.exercise_name || '';
          const setDateStr = dateMap[s.session_id];
          if (!setDateStr) return;
          const setDate = new Date(setDateStr);

          MAJOR_MUSCLE_GROUPS.forEach(mg => {
            const matches = mg.patterns.some(p => 
              group.toLowerCase().includes(p.toLowerCase()) || 
              s.exercise_name.toLowerCase().includes(p.toLowerCase())
            );
            if (matches) {
              if (!muscleLastTrained[mg.key] || setDate > muscleLastTrained[mg.key]) {
                muscleLastTrained[mg.key] = setDate;
              }
            }
          });
        });

        const statuses = [];
        const alerts = [];

        MAJOR_MUSCLE_GROUPS.forEach(mg => {
          const lastDate = muscleLastTrained[mg.key];
          let daysAgo = 999;
          if (lastDate) {
            const diffTime = Math.abs(now - lastDate);
            daysAgo = Math.floor(diffTime / (1000 * 60 * 60 * 24));
          }

          let state = 'active'; // <4 days
          if (daysAgo >= 7) {
            state = 'neglected';
            alerts.push(`You haven't trained ${mg.name} in ${daysAgo === 999 ? '14+' : daysAgo} days.`);
          } else if (daysAgo >= 4) {
            state = 'ready';
          }

          statuses.push({
            name: mg.name,
            daysAgo: daysAgo === 999 ? '14+' : daysAgo,
            state,
            lastDate: lastDate ? lastDate.toISOString().split('T')[0] : 'None recorded'
          });
        });

        setMuscleStatuses(statuses);
        setNeglectAlerts(alerts);
      }
    } catch (err) {
      console.error('Accountability fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  const getGogginsVerdict = (rate) => {
    if (rate >= 90) {
      return {
        title: 'UNCOMPROMISING EXECUTION',
        color: 'text-[var(--success)]',
        bg: 'border-[var(--success)]/40 bg-[var(--success)]/10',
        text: 'Savage discipline. You executed on schedule without leaving reps on the table. Stay hungry.'
      };
    } else if (rate >= 75) {
      return {
        title: 'LEAKS IN THE TANK',
        color: 'text-[var(--warning)]',
        bg: 'border-[var(--warning)]/40 bg-[var(--warning)]/10',
        text: 'Solid effort, but you skipped working volume. Excuses enter through small cracks. Close the gaps.'
      };
    } else {
      return {
        title: 'TIME TO FACE THE MIRROR',
        color: 'text-[var(--accent-primary)]',
        bg: 'border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10',
        text: 'You left over 25% of your planned working volume untouched. Silence the inner voice that chooses comfort.'
      };
    }
  };

  const verdict = getGogginsVerdict(auditStats.executionRate);

  return (
    <div className="iron-card p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-[var(--bg-border)] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--accent-primary)] font-bold">
              Can't Hurt Me // Accountability Mirror
            </span>
            <span className="bg-[var(--accent-primary)] text-white text-[9px] font-bold uppercase px-1.5 py-0.5 rounded">
              Raw Audit
            </span>
          </div>
          <h3 className="text-xl font-bold uppercase tracking-wider text-white m-0 mt-0.5">
            The Accountability Mirror & Muscle Neglect Radar
          </h3>
        </div>
        <div className="text-[11px] font-mono text-[var(--text-tertiary)] uppercase">
          Past 30 Days Audit
        </div>
      </div>

      {/* Planned vs Executed Audit */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Metric Card */}
        <div className="bg-[var(--bg-elevated)] border border-[var(--bg-border)] rounded-2xl p-5 space-y-2">
          <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)]">
            Execution Metric (Planned vs Executed)
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-black font-mono text-white">
              {auditStats.executedSets}
            </span>
            <span className="text-sm font-mono text-[var(--text-tertiary)]">
              / {auditStats.plannedSets} Planned Sets
            </span>
          </div>
          
          <div className="space-y-1 pt-2">
            <div className="flex justify-between text-xs font-mono">
              <span className="text-[var(--text-secondary)]">Execution Rate</span>
              <span className={`font-bold ${verdict.color}`}>{auditStats.executionRate}%</span>
            </div>
            <div className="w-full bg-[var(--bg-surface)] h-2 rounded-full overflow-hidden border border-[var(--bg-border)]">
              <div
                className={`h-full rounded-full transition-all duration-700 ${
                  auditStats.executionRate >= 90 ? 'bg-[var(--success)]' : auditStats.executionRate >= 75 ? 'bg-[var(--warning)]' : 'bg-[var(--accent-primary)]'
                }`}
                style={{ width: `${auditStats.executionRate}%` }}
              ></div>
            </div>
          </div>
        </div>

        {/* Goggins Raw Diagnosis */}
        <div className={`md:col-span-2 border rounded-2xl p-5 flex flex-col justify-between ${verdict.bg}`}>
          <div>
            <div className="flex items-center gap-2">
              <Flame size={16} className={verdict.color} />
              <span className={`text-xs font-mono font-bold tracking-widest uppercase ${verdict.color}`}>
                Mirror Diagnosis: {verdict.title}
              </span>
            </div>
            <p className="text-sm text-[var(--text-primary)] mt-2 m-0 leading-relaxed font-medium">
              "{verdict.text}"
            </p>
          </div>

          <div className="flex items-center gap-4 mt-4 pt-3 border-t border-[var(--bg-border)] text-[11px] font-mono text-[var(--text-secondary)]">
            <span>Sessions Logged: <strong className="text-white">{auditStats.activeSessionsCount}</strong></span>
            <span>Target Execution: <strong className="text-white">&ge; 90%</strong></span>
          </div>
        </div>
      </div>

      {/* Muscle Neglect Radar */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Target size={16} className="text-[var(--warning)]" />
            <span className="text-xs font-mono uppercase tracking-wider font-bold text-white">
              Muscle Neglect Radar (Movement Pattern Audit)
            </span>
          </div>
          <span className="text-[10px] font-mono text-[var(--text-tertiary)] uppercase">
            Threshold: &gt; 7 Days = Neglected
          </span>
        </div>

        {/* Neglect Alerts if any */}
        {neglectAlerts.length > 0 && (
          <div className="bg-[var(--accent-dim)] border border-[var(--accent-primary)] p-3 rounded-xl space-y-1.5 shadow-sm">
            {neglectAlerts.map((alert, i) => (
              <div key={i} className="flex items-center gap-2 text-xs font-mono text-[var(--text-primary)]">
                <AlertTriangle size={15} className="text-[var(--accent-primary)] shrink-0 animate-pulse" />
                <span>
                  <strong className="text-[var(--accent-primary)] uppercase">Accountability Alert:</strong> {alert}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Muscle Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {muscleStatuses.map((m) => {
            const isNeglected = m.state === 'neglected';
            const isReady = m.state === 'ready';

            return (
              <div
                key={m.name}
                className={`p-3 rounded-xl border text-center transition-all ${
                  isNeglected
                    ? 'border-[var(--accent-primary)]/80 bg-[var(--accent-dim)] shadow-[0_0_12px_rgba(229,62,62,0.2)]'
                    : isReady
                    ? 'border-[var(--warning)]/40 bg-[var(--warning)]/5'
                    : 'border-[var(--bg-border)] bg-[var(--bg-elevated)]'
                }`}
              >
                <div className="text-[10px] font-mono uppercase truncate text-[var(--text-secondary)] font-bold mb-1">
                  {m.name.split('/')[0]}
                </div>
                <div className={`font-mono text-xl font-black ${
                  isNeglected ? 'text-[var(--accent-primary)] animate-pulse' : isReady ? 'text-[var(--warning)]' : 'text-[var(--success)]'
                }`}>
                  {m.daysAgo}d
                </div>
                <div className="text-[9px] font-mono uppercase mt-1">
                  {isNeglected ? (
                    <span className="text-[var(--accent-primary)] font-bold">Neglected</span>
                  ) : isReady ? (
                    <span className="text-[var(--warning)]">Ready</span>
                  ) : (
                    <span className="text-[var(--success)]">Active</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Friction Diagnostics Breakdown */}
      {Object.keys(frictionBreakdown).length > 0 && (
        <div className="bg-[var(--bg-elevated)] border border-[var(--bg-border)] rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono uppercase tracking-wider font-bold text-[var(--warning)]">
              Friction Diagnostics (Why Sessions Stalled)
            </span>
            <span className="text-[10px] font-mono text-[var(--text-tertiary)]">
              Self-Reported Roadblocks
            </span>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {Object.entries(frictionBreakdown).map(([reason, count]) => (
              <div 
                key={reason}
                className="bg-[var(--bg-surface)] border border-[var(--bg-border)] px-3 py-1.5 rounded-lg text-xs font-mono flex items-center gap-2"
              >
                <span className="text-[var(--text-primary)]">{reason}:</span>
                <span className="bg-[var(--warning)]/20 text-[var(--warning)] font-bold px-1.5 py-0.2 rounded text-[10px]">
                  {count} {count === 1 ? 'time' : 'times'}
                </span>
              </div>
            ))}
          </div>

          <p className="text-[11px] font-mono text-[var(--text-secondary)] m-0 pt-1">
            💡 <strong>Atomic Habits Protocol:</strong> When friction spikes, never cancel the day. Deploy the <strong>2-Minute Emergency Micro-Workout</strong> to keep your identity unbroken.
          </p>
        </div>
      )}
    </div>
  );
}
