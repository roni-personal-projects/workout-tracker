import { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { getPhysicalMilestone, calculateVolume } from '../../utils/overloadEngine';
import { TrendingUp, Award, Rocket, Shield, Info } from 'lucide-react';

export default function CompoundingTonnage({ session }) {
  const [timeRange, setTimeRange] = useState('90days'); // '30days', '90days', 'all'
  const [chartData, setChartData] = useState([]);
  const [lifetimeTonnage, setLifetimeTonnage] = useState(0);
  const [monthlyTonnage, setMonthlyTonnage] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchTonnageData();
  }, [session, timeRange]);

  const fetchTonnageData = async () => {
    setLoading(true);
    try {
      // 1. Fetch all user sessions
      const { data: userSessions } = await supabase
        .from('sessions')
        .select('id, session_date')
        .eq('user_id', session.user.id)
        .order('session_date', { ascending: true });

      if (!userSessions || userSessions.length === 0) {
        setLoading(false);
        return;
      }

      const sessionDateMap = {};
      userSessions.forEach(s => sessionDateMap[s.id] = s.session_date);
      const sessionIds = userSessions.map(s => s.id);

      // 2. Fetch all sets for user's sessions
      const { data: sets } = await supabase
        .from('session_sets')
        .select('session_id, weight, reps')
        .in('session_id', sessionIds);

      if (!sets) {
        setLoading(false);
        return;
      }

      // Calculate lifetime tonnage
      const totalLifetime = calculateVolume(sets);
      setLifetimeTonnage(totalLifetime);

      // Calculate last 30 days tonnage
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      const thirtyDaysIso = thirtyDaysAgo.toISOString().split('T')[0];

      const monthlySets = sets.filter(s => {
        const d = sessionDateMap[s.session_id];
        return d && d >= thirtyDaysIso;
      });
      const totalMonthly = calculateVolume(monthlySets);
      setMonthlyTonnage(totalMonthly);

      // Build daily cumulative chart data according to timeRange
      const now = new Date();
      let cutoffDate = new Date();
      if (timeRange === '30days') {
        cutoffDate.setDate(now.getDate() - 30);
      } else if (timeRange === '90days') {
        cutoffDate.setDate(now.getDate() - 90);
      } else {
        cutoffDate = new Date('2020-01-01');
      }
      const cutoffIso = cutoffDate.toISOString().split('T')[0];

      // Aggregate volume per day
      const dailyVolumeMap = {};
      sets.forEach(s => {
        const date = sessionDateMap[s.session_id];
        if (!date || date < cutoffIso) return;
        const vol = (parseFloat(s.weight) || 0) * (parseInt(s.reps) || 0);
        dailyVolumeMap[date] = (dailyVolumeMap[date] || 0) + vol;
      });

      // Sort dates and build cumulative compounding curve
      const sortedDates = Object.keys(dailyVolumeMap).sort();
      let runningTotal = 0;
      const points = sortedDates.map(date => {
        runningTotal += dailyVolumeMap[date];
        const [y, m, d] = date.split('-');
        const dateObj = new Date(y, m - 1, d);
        const label = dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        return {
          date,
          label,
          dailyVolume: Math.round(dailyVolumeMap[date]),
          cumulativeVolume: Math.round(runningTotal)
        };
      });

      setChartData(points);
    } catch (err) {
      console.error('Error fetching tonnage data:', err);
    } finally {
      setLoading(false);
    }
  };

  const unit = localStorage.getItem('ironlog_unit') || 'kg';
  const monthlyMilestone = getPhysicalMilestone(monthlyTonnage);
  const lifetimeMilestone = getPhysicalMilestone(lifetimeTonnage);

  const CustomTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      return (
        <div className="bg-[var(--bg-surface)] border border-[var(--bg-border)] rounded-xl p-3 shadow-2xl font-mono">
          <p className="text-[10px] text-[var(--text-tertiary)] uppercase m-0">{data.date}</p>
          <p className="text-sm font-bold text-[var(--accent-primary)] mt-1 m-0">
            Cumulative: {data.cumulativeVolume.toLocaleString()} {unit}
          </p>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5 m-0">
            Session Volume: +{data.dailyVolume.toLocaleString()} {unit}
          </p>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="iron-card p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-[var(--bg-border)] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--accent-primary)] font-bold">
              The Slight Edge Engine
            </span>
            <span className="bg-[var(--accent-primary)] text-white text-[9px] font-bold uppercase px-1.5 py-0.5 rounded">
              Compounding Volume
            </span>
          </div>
          <h3 className="text-xl font-bold uppercase tracking-wider text-white m-0 mt-0.5">
            Compounding Tonnage & Physical Milestones
          </h3>
        </div>

        {/* Time Selector */}
        <div className="bg-[var(--bg-elevated)] p-1 rounded-lg border border-[var(--bg-border)] flex text-xs font-mono">
          {['30days', '90days', 'all'].map((range) => (
            <button
              key={range}
              onClick={() => setTimeRange(range)}
              className={`px-3 py-1 rounded uppercase tracking-wider transition-all ${
                timeRange === range
                  ? 'bg-[var(--accent-primary)] text-white font-bold'
                  : 'text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              {range === '30days' ? '30D' : range === '90days' ? '90D' : 'All-Time'}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Cards Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Monthly Tonnage Card */}
        <div className="bg-[var(--bg-elevated)] border border-[var(--bg-border)] rounded-2xl p-5 space-y-3 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)]">
                This Month Moved (30D)
              </div>
              <div className="text-3xl font-black font-mono text-white mt-1">
                {monthlyTonnage.toLocaleString()} <span className="text-sm font-normal text-[var(--text-tertiary)]">{unit}</span>
              </div>
            </div>
            <div className="text-3xl p-2 bg-[var(--bg-surface)] rounded-xl border border-[var(--bg-border)]">
              {monthlyMilestone.currentMilestone.icon}
            </div>
          </div>

          {/* Visceral Physical Milestone Anchor */}
          <div className="bg-[var(--bg-surface)] border border-[var(--bg-border)] rounded-xl p-3 text-xs leading-relaxed">
            <span className="text-[var(--warning)] font-bold font-mono">Physical Milestone Anchor: </span>
            <span className="text-[var(--text-primary)] font-medium">
              This month you moved <strong className="text-white">{monthlyTonnage.toLocaleString()} {unit}</strong> — {monthlyMilestone.comparisonText}.
            </span>
          </div>
        </div>

        {/* Lifetime Tonnage & Next Unlock */}
        <div className="bg-[var(--bg-elevated)] border border-[var(--bg-border)] rounded-2xl p-5 space-y-3 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)]">
                Lifetime Steel Hoisted
              </div>
              <div className="text-3xl font-black font-mono text-[var(--warning)] mt-1">
                {lifetimeTonnage.toLocaleString()} <span className="text-sm font-normal text-[var(--text-tertiary)]">{unit}</span>
              </div>
            </div>
            <div className="text-3xl p-2 bg-[var(--bg-surface)] rounded-xl border border-[var(--bg-border)]">
              {lifetimeMilestone.currentMilestone.icon}
            </div>
          </div>

          {/* Milestone Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex justify-between items-center text-[11px] font-mono">
              <span className="text-[var(--text-secondary)]">
                Next: <strong className="text-white">{lifetimeMilestone.nextMilestone.name}</strong> ({lifetimeMilestone.nextMilestone.weightKg.toLocaleString()} {unit})
              </span>
              <span className="text-[var(--accent-primary)] font-bold">
                {lifetimeMilestone.progressPercentage}%
              </span>
            </div>
            <div className="w-full bg-[var(--bg-surface)] h-2 rounded-full overflow-hidden border border-[var(--bg-border)]">
              <div
                className="bg-gradient-to-r from-[var(--warning)] to-[var(--accent-primary)] h-full rounded-full transition-all duration-700"
                style={{ width: `${lifetimeMilestone.progressPercentage}%` }}
              ></div>
            </div>
            <div className="text-[10px] font-mono text-[var(--text-tertiary)] text-right">
              {lifetimeMilestone.remainingToNextKg.toLocaleString()} {unit} remaining
            </div>
          </div>
        </div>
      </div>

      {/* Compounding Curve Chart */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-mono uppercase tracking-wider text-[var(--text-secondary)] font-bold">
            Cumulative Overload Growth Curve
          </span>
          <span className="text-[10px] font-mono text-[var(--text-tertiary)]">
            Volume = Σ (Sets × Reps × Weight)
          </span>
        </div>

        {loading ? (
          <div className="h-56 flex items-center justify-center font-mono text-sm text-[var(--text-secondary)] animate-pulse">
            Calculating compounding tonnage trajectory...
          </div>
        ) : chartData.length === 0 ? (
          <div className="h-56 flex items-center justify-center font-mono text-sm text-[var(--text-secondary)]">
            No tonnage recorded in this window yet. Log working sets to visualize compounding volume.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="tonnageGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--accent-primary)" stopOpacity={0.6}/>
                    <stop offset="95%" stopColor="var(--accent-primary)" stopOpacity={0.0}/>
                  </linearGradient>
                </defs>
                <XAxis 
                  dataKey="label" 
                  stroke="var(--text-tertiary)" 
                  fontSize={10} 
                  tickLine={false}
                  fontFamily="IBM Plex Mono"
                />
                <YAxis 
                  stroke="var(--text-tertiary)" 
                  fontSize={10} 
                  tickLine={false}
                  fontFamily="IBM Plex Mono"
                  tickFormatter={val => `${(val / 1000).toFixed(0)}k`}
                />
                <Tooltip content={<CustomTooltip />} />
                <Area 
                  type="monotone" 
                  dataKey="cumulativeVolume" 
                  stroke="var(--accent-primary)" 
                  strokeWidth={2.5}
                  fillOpacity={1} 
                  fill="url(#tonnageGradient)" 
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
