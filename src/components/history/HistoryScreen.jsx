import { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { Calendar as CalendarIcon, ChevronRight, ChevronLeft, ChevronDown, ChevronUp, Edit2, Search, Filter, Plus, Trash2, Dumbbell, Zap, Flame, Award } from 'lucide-react';
import SessionLogger from '../logger/SessionLogger';

export default function HistoryScreen({ session }) {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingSessionId, setEditingSessionId] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('list'); // 'list' or 'calendar'
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [expandedSessionIds, setExpandedSessionIds] = useState(new Set());

  useEffect(() => {
    fetchHistory();
  }, [session]);

  const fetchHistory = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('sessions')
        .select(`
          *,
          session_sets (
            id,
            exercise_id,
            exercise_name,
            set_number,
            reps,
            weight,
            weight_unit,
            rpe
          ),
          cardio_logs (
            id,
            cardio_type,
            duration_mins,
            distance_km,
            avg_hr,
            notes
          )
        `)
        .eq('user_id', session.user.id)
        .order('session_date', { ascending: false });

      if (!error && data) {
        setSessions(data);
      } else {
        console.warn('Nested query failed, using two-step fallback:', error?.message);
        // Robust fallback: Fetch sessions first, then fetch sets
        const { data: baseSessions } = await supabase
          .from('sessions')
          .select('*')
          .eq('user_id', session.user.id)
          .order('session_date', { ascending: false });

        if (baseSessions && baseSessions.length > 0) {
          const sessionIds = baseSessions.map(s => s.id);
          const { data: allSets } = await supabase
            .from('session_sets')
            .select('id, session_id, exercise_id, exercise_name, set_number, reps, weight, weight_unit, rpe')
            .in('session_id', sessionIds)
            .order('created_at', { ascending: true });

          const { data: allCardio } = await supabase
            .from('cardio_logs')
            .select('*')
            .in('session_id', sessionIds);

          const combined = baseSessions.map(s => ({
            ...s,
            session_sets: allSets?.filter(st => st.session_id === s.id) || [],
            cardio_logs: allCardio?.filter(c => c.session_id === s.id) || []
          }));

          setSessions(combined);
        } else {
          setSessions([]);
        }
      }
    } catch (err) {
      console.error('Fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickDelete = async () => {
    if (!confirmDeleteId) return;
    
    setIsDeleting(true);
    try {
      const { error } = await supabase.from('sessions').delete().eq('id', confirmDeleteId);
      if (error) {
        alert(`Delete failed: ${error.message}`);
      } else {
        setSessions(prev => prev.filter(s => s.id !== confirmDeleteId));
        setConfirmDeleteId(null);
      }
    } catch (err) {
      alert('An unexpected error occurred.');
    } finally {
      setIsDeleting(false);
    }
  };

  const toggleExpand = (sessionId, e) => {
    if (e) e.stopPropagation();
    setExpandedSessionIds(prev => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  };

  // Helper to process session sets into grouped exercises
  const getProcessedSessionData = (sessionItem) => {
    const rawSets = sessionItem.session_sets || [];
    const exerciseMap = new Map();
    let totalVolume = 0;

    rawSets.forEach(set => {
      const name = set.exercise_name || 'Exercise';
      if (!exerciseMap.has(name)) {
        exerciseMap.set(name, {
          name,
          sets: [],
          topSet: null
        });
      }

      const ex = exerciseMap.get(name);
      ex.sets.push(set);

      const w = parseFloat(set.weight) || 0;
      const r = parseInt(set.reps) || 0;
      const vol = w * r;
      totalVolume += vol;

      // Track top set by weight*reps or reps
      if (!ex.topSet || vol > ((parseFloat(ex.topSet.weight) || 0) * (parseInt(ex.topSet.reps) || 0)) || r > (parseInt(ex.topSet.reps) || 0)) {
        ex.topSet = set;
      }
    });

    const exercises = Array.from(exerciseMap.values()).map(ex => {
      let topSetText = '';
      if (ex.topSet) {
        if (ex.topSet.weight && ex.topSet.reps) {
          topSetText = `${ex.topSet.weight}kg × ${ex.topSet.reps}`;
        } else if (ex.topSet.reps) {
          topSetText = `${ex.topSet.reps} reps`;
        }
        if (ex.topSet.rpe) {
          topSetText += ` @ RPE ${ex.topSet.rpe}`;
        }
      }
      return {
        ...ex,
        setsCount: ex.sets.length,
        topSetText
      };
    });

    return {
      exercises,
      distinctCount: exercises.length,
      totalSetsCount: rawSets.length,
      totalVolume: Math.round(totalVolume),
      cardioCount: sessionItem.cardio_logs?.length || 0
    };
  };

  const term = searchTerm.toLowerCase();
  const filteredSessions = sessions.filter(s => {
    const matchesName = s.workout_name?.toLowerCase().includes(term);
    const matchesDate = s.session_date.includes(term);
    const matchesExercise = s.session_sets?.some(set => set.exercise_name?.toLowerCase().includes(term));
    return matchesName || matchesDate || matchesExercise;
  });

  // Calendar Logic
  const getDaysInMonth = (date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    return { firstDay, days };
  };

  const { firstDay, days } = getDaysInMonth(currentMonth);
  const calendarDays = [];
  for (let i = 0; i < firstDay; i++) calendarDays.push(null);
  for (let i = 1; i <= days; i++) calendarDays.push(i);

  const prevMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1));
  const nextMonth = () => setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1));

  const sessionsByDate = sessions.reduce((acc, s) => {
    acc[s.session_date] = acc[s.session_date] || [];
    acc[s.session_date].push(s);
    return acc;
  }, {});

  const unit = localStorage.getItem('ironlog_unit') || 'kg';

  if (editingSessionId) {
    return (
      <SessionLogger 
        session={session}
        existingSessionId={editingSessionId === 'new' ? null : editingSessionId}
        onClose={() => {
          setEditingSessionId(null);
          fetchHistory();
        }}
      />
    );
  }

  return (
    <div className="max-w-4xl mx-auto p-4 pb-24">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 border-b border-[var(--bg-border)] pb-6 px-4 md:px-0 gap-4">
        <div>
          <h2 className="text-3xl m-0 tracking-tight font-bold uppercase">Workout History</h2>
          <p className="text-[var(--text-secondary)] m-0 font-mono text-xs uppercase tracking-widest mt-1">
            Review sessions, performed exercises & working volume
          </p>
        </div>
        
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          {/* View Toggle */}
          <div className="bg-[var(--bg-elevated)] p-1 rounded-xl border border-[var(--bg-border)] flex">
            <button 
              onClick={() => setViewMode('list')}
              className={`px-4 py-1.5 rounded-lg text-xs font-mono uppercase tracking-widest transition-all ${viewMode === 'list' ? 'bg-[var(--accent-primary)] text-white shadow-lg' : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'}`}
            >
              List
            </button>
            <button 
              onClick={() => setViewMode('calendar')}
              className={`px-4 py-1.5 rounded-lg text-xs font-mono uppercase tracking-widest transition-all ${viewMode === 'calendar' ? 'bg-[var(--accent-primary)] text-white shadow-lg' : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'}`}
            >
              Calendar
            </button>
          </div>

          <div className="relative flex-1 md:flex-initial">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" size={16} />
            <input 
              type="text" 
              placeholder="Search exercise, workout..." 
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="bg-[var(--bg-surface)] border border-[var(--bg-border)] rounded-full py-2 pl-10 pr-4 text-sm focus:outline-none focus:border-[var(--accent-primary)] w-full md:w-60 transition-all font-mono placeholder:text-xs"
            />
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200" onClick={() => setConfirmDeleteId(null)}>
          <div className="bg-[var(--bg-surface)] w-full max-w-xs rounded-3xl border border-[var(--bg-border)] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200" onClick={e => e.stopPropagation()}>
            <div className="p-8 text-center">
              <div className="w-16 h-16 bg-[var(--error)]/10 text-[var(--error)] rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-bold uppercase tracking-tight mb-2">Delete Workout?</h3>
              <p className="text-[var(--text-secondary)] text-sm mb-8">This action cannot be undone. All sets and records will be removed.</p>
              
              <div className="flex flex-col gap-3">
                <button 
                  onClick={handleQuickDelete}
                  disabled={isDeleting}
                  className="w-full py-4 bg-[var(--error)] text-white rounded-2xl font-bold uppercase tracking-widest text-xs hover:bg-red-600 transition-colors shadow-lg shadow-red-900/20 active:scale-95 disabled:opacity-50"
                >
                  {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                </button>
                <button 
                  onClick={() => setConfirmDeleteId(null)}
                  className="w-full py-3 text-[var(--text-secondary)] font-mono uppercase text-[10px] tracking-widest hover:text-[var(--text-primary)] transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center items-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[var(--accent-primary)]"></div>
        </div>
      ) : viewMode === 'calendar' ? (
        <div className="px-4 md:px-0">
          <div className="iron-card p-6">
            <div className="flex justify-between items-center mb-8">
              <h3 className="m-0 text-xl font-bold uppercase tracking-widest flex items-center gap-3">
                {currentMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </h3>
              <div className="flex gap-2">
                <button onClick={prevMonth} className="p-2 hover:bg-[var(--bg-elevated)] rounded-lg transition-colors border border-[var(--bg-border)]"><ChevronLeft size={20} /></button>
                <button onClick={nextMonth} className="p-2 hover:bg-[var(--bg-elevated)] rounded-lg transition-colors border border-[var(--bg-border)]"><ChevronRight size={20} /></button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 md:gap-4">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                <div key={d} className="text-center text-[10px] font-mono uppercase text-[var(--text-tertiary)] mb-4">{d}</div>
              ))}
              {calendarDays.map((day, idx) => {
                if (!day) return <div key={`empty-${idx}`} className="h-16 md:h-24"></div>;
                
                const dateStr = `${currentMonth.getFullYear()}-${String(currentMonth.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const daySessions = sessionsByDate[dateStr] || [];
                const isToday = new Date().toISOString().split('T')[0] === dateStr;

                return (
                  <div 
                    key={day} 
                    onClick={() => {
                      if (daySessions.length > 0) {
                        setEditingSessionId(daySessions[0].id);
                      }
                    }}
                    className={`h-16 md:h-24 border border-[var(--bg-border)] rounded-xl p-2 relative cursor-pointer transition-all hover:border-[var(--accent-primary)] hover:bg-[var(--bg-base)] group ${isToday ? 'bg-[var(--accent-dim)]/20 border-[var(--accent-primary)]' : 'bg-[var(--bg-surface)]'}`}
                  >
                    <span className={`text-[10px] font-mono ${isToday ? 'text-[var(--accent-primary)] font-bold' : 'text-[var(--text-tertiary)]'}`}>
                      {day}
                    </span>
                    
                    <div className="mt-1 space-y-1">
                      {daySessions.map(s => {
                        const processed = getProcessedSessionData(s);
                        return (
                          <div 
                            key={s.id}
                            className="flex items-center justify-between text-[8px] md:text-[10px] font-mono uppercase truncate px-1 rounded bg-[var(--accent-primary)] text-white py-0.5 shadow-sm group/tag"
                            title={`${s.workout_name || 'Workout'} (${processed.distinctCount} exercises, ${processed.totalSetsCount} sets)`}
                          >
                            <span className="truncate flex-1">
                              {s.is_micro_session ? '⚡ ' : ''}{s.workout_name || 'Workout'}
                            </span>
                            <button 
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteId(s.id);
                              }}
                              className="ml-1 opacity-0 group-hover/tag:opacity-100 hover:text-red-200 transition-opacity"
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        );
                      })}
                      {daySessions.length === 0 && (
                        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <Plus size={16} className="text-[var(--text-tertiary)]" />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          
          <div className="mt-6 flex flex-wrap gap-4 justify-center">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase text-[var(--text-secondary)]">
              <div className="w-3 h-3 bg-[var(--accent-primary)] rounded"></div> Worked Out
            </div>
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase text-[var(--text-secondary)]">
              <div className="w-3 h-3 border border-[var(--accent-primary)] rounded bg-[var(--accent-dim)]/20"></div> Today
            </div>
          </div>
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="text-center py-20 bg-[var(--bg-surface)] rounded-2xl border border-dashed border-[var(--bg-border)] mx-4 md:mx-0">
          <CalendarIcon className="mx-auto text-[var(--text-tertiary)] mb-4 opacity-20" size={64} />
          <p className="text-[var(--text-secondary)] font-mono uppercase tracking-widest text-sm">No sessions found.</p>
          <button 
            onClick={() => setEditingSessionId('new')}
            className="mt-4 iron-button-primary py-2 px-6 uppercase text-xs tracking-widest"
          >
            Log First Session
          </button>
        </div>
      ) : (
        <div className="space-y-4 px-4 md:px-0">
          {filteredSessions.map(s => {
            const processed = getProcessedSessionData(s);
            const isExpanded = expandedSessionIds.has(s.id);
            const hasCardio = processed.cardioCount > 0;

            return (
              <div 
                key={s.id}
                className="iron-card p-5 hover:border-[var(--accent-primary)]/40 transition-all border-l-4 group space-y-4 shadow-lg"
                style={{ borderLeftColor: hasCardio ? 'var(--chart-3)' : s.is_micro_session ? 'var(--warning)' : 'var(--chart-2)' }}
              >
                {/* Session Header Card */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div 
                    className="flex items-start gap-4 cursor-pointer flex-1"
                    onClick={() => toggleExpand(s.id)}
                  >
                    <div className="bg-[var(--bg-base)] p-3.5 rounded-xl border border-[var(--bg-border)] text-[var(--accent-primary)] shadow-inner shrink-0 mt-0.5">
                      {s.is_micro_session ? <Zap size={22} className="text-[var(--warning)]" /> : <CalendarIcon size={22} />}
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="m-0 text-lg uppercase tracking-wider font-bold text-white">
                          {new Date(s.session_date).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
                        </h3>
                        <span className="text-[10px] font-mono text-[var(--accent-primary)] bg-[var(--accent-dim)] px-2 py-0.5 rounded border border-[var(--accent-primary)]/20 uppercase tracking-widest font-bold">
                          {s.workout_name || 'Workout'}
                        </span>
                        {(s.is_micro_session || s.workout_name?.includes('⚡')) && (
                          <span className="text-[10px] font-mono text-[var(--warning)] bg-[var(--warning)]/15 px-2 py-0.5 rounded border border-[var(--warning)]/30 uppercase tracking-wider font-bold flex items-center gap-1">
                            ⚡ Micro Session
                          </span>
                        )}
                        {s.friction_reason && (
                          <span className="text-[10px] font-mono text-[var(--text-tertiary)] bg-[var(--bg-elevated)] px-2 py-0.5 rounded border border-[var(--bg-border)] uppercase tracking-wider">
                            Friction: {s.friction_reason}
                          </span>
                        )}
                      </div>

                      {/* Stats Overview */}
                      <div className="flex flex-wrap gap-x-5 gap-y-1 mt-1.5 text-[11px] font-mono uppercase text-[var(--text-secondary)]">
                        <span className="flex items-center gap-1">
                          <CalendarIcon size={12} className="opacity-50" />
                          {new Date(s.session_date).toLocaleDateString(undefined, { weekday: 'long' })}
                        </span>
                        <span className="flex items-center gap-1">
                          <Dumbbell size={12} className="opacity-50" />
                          <strong className="text-white">{processed.distinctCount}</strong> Exercises
                        </span>
                        <span>
                          <strong className="text-white">{processed.totalSetsCount}</strong> Sets
                        </span>
                        {processed.totalVolume > 0 && (
                          <span>
                            Volume: <strong className="text-[var(--warning)]">{processed.totalVolume.toLocaleString()} {unit}</strong>
                          </span>
                        )}
                        {hasCardio && (
                          <span>
                            Cardio: <strong className="text-[var(--info)]">{processed.cardioCount}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions: View Details + Edit + Delete */}
                  <div className="flex items-center justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-[var(--bg-border)]/50">
                    <button
                      type="button"
                      onClick={(e) => toggleExpand(s.id, e)}
                      className="px-2.5 py-1.5 rounded-lg border border-[var(--bg-border)] hover:border-[var(--accent-primary)] text-[var(--text-secondary)] hover:text-white font-mono text-xs uppercase flex items-center gap-1 transition-all"
                      title={isExpanded ? 'Collapse Exercise Sets' : 'Expand Exercise Sets'}
                    >
                      <span>{isExpanded ? 'Hide Sets' : 'View Sets'}</span>
                      {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    <button 
                      onClick={() => setEditingSessionId(s.id)}
                      className="p-2 text-[var(--text-secondary)] hover:text-[var(--info)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors border border-transparent hover:border-[var(--bg-border)]"
                      title="Edit Session in Logger"
                    >
                      <Edit2 size={16} />
                    </button>

                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(s.id);
                      }}
                      className="p-2 text-[var(--text-secondary)] hover:text-[var(--error)] hover:bg-[var(--error)]/10 rounded-lg transition-colors"
                      title="Delete Session"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>

                {/* Performed Exercises Summary Chips */}
                {processed.exercises.length > 0 ? (
                  <div className="pt-2 border-t border-[var(--bg-border)]/50">
                    <div className="text-[10px] font-mono uppercase text-[var(--text-tertiary)] mb-1.5 font-bold tracking-wider">
                      Performed Exercises ({processed.distinctCount})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {processed.exercises.map((ex, exIdx) => (
                        <div
                          key={exIdx}
                          className="bg-[var(--bg-base)] border border-[var(--bg-border)] px-2.5 py-1 rounded-lg text-xs font-mono text-[var(--text-primary)] flex items-center gap-2 shadow-sm"
                        >
                          <span className="font-bold text-white">{ex.name}</span>
                          <span className="text-[10px] text-[var(--accent-primary)] bg-[var(--accent-dim)] px-1.5 py-0.2 rounded font-bold">
                            {ex.setsCount} {ex.setsCount === 1 ? 'set' : 'sets'}
                          </span>
                          {ex.topSetText && (
                            <span className="text-[10px] text-[var(--text-secondary)] hidden sm:inline">
                              • {ex.topSetText}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="pt-1 text-[11px] font-mono text-[var(--text-tertiary)] italic">
                    No individual exercises logged for this session.
                  </div>
                )}

                {/* Expandable Full Sets Breakdown Details */}
                {isExpanded && (
                  <div className="bg-[var(--bg-base)] border border-[var(--bg-border)] rounded-xl p-4 mt-3 space-y-4 animate-in fade-in zoom-in-98 duration-200">
                    <div className="flex items-center justify-between border-b border-[var(--bg-border)] pb-2">
                      <span className="text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-bold">
                        Detailed Working Sets Breakdown
                      </span>
                      <button
                        onClick={() => setEditingSessionId(s.id)}
                        className="text-[10px] font-mono uppercase text-[var(--info)] hover:underline flex items-center gap-1"
                      >
                        <Edit2 size={12} /> Edit in Logger
                      </button>
                    </div>

                    {processed.exercises.map((ex, exIdx) => (
                      <div key={exIdx} className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-sm text-white">{ex.name}</span>
                          <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                            {ex.setsCount} {ex.setsCount === 1 ? 'Working Set' : 'Working Sets'}
                          </span>
                        </div>

                        {/* Sets Table */}
                        <div className="grid grid-cols-12 gap-1 text-[10px] font-mono text-[var(--text-tertiary)] uppercase border-b border-[var(--bg-border)]/50 pb-1 px-1">
                          <div className="col-span-2">Set</div>
                          <div className="col-span-4">Weight / Load</div>
                          <div className="col-span-3">Reps / Time</div>
                          <div className="col-span-3 text-right">RPE</div>
                        </div>

                        {ex.sets.map((set, setIdx) => (
                          <div 
                            key={set.id || setIdx}
                            className="grid grid-cols-12 gap-1 text-xs font-mono py-1 px-1 rounded hover:bg-[var(--bg-elevated)] transition-colors items-center"
                          >
                            <div className="col-span-2 text-[var(--text-secondary)] font-bold">
                              Set {set.set_number || setIdx + 1}
                            </div>
                            <div className="col-span-4 text-white font-bold">
                              {set.weight !== null && set.weight !== undefined && set.weight !== ''
                                ? `${set.weight} ${set.weight_unit || unit}`
                                : 'Bodyweight (BW)'}
                            </div>
                            <div className="col-span-3 text-[var(--warning)] font-bold">
                              {set.reps ? `${set.reps} reps` : '-'}
                            </div>
                            <div className="col-span-3 text-right text-[var(--text-secondary)]">
                              {set.rpe ? `RPE ${set.rpe}` : '-'}
                            </div>
                            {set.pr_notes && (
                              <div className="col-span-12 text-[10px] italic text-[var(--text-tertiary)] pl-2 border-l border-[var(--accent-primary)]/50 mt-0.5">
                                "{set.pr_notes}"
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}

                    {/* Cardio Breakdown if available */}
                    {s.cardio_logs && s.cardio_logs.length > 0 && (
                      <div className="pt-3 border-t border-[var(--bg-border)] space-y-1.5">
                        <span className="font-bold text-xs font-mono uppercase text-[var(--chart-3)]">
                          Cardio Logs
                        </span>
                        {s.cardio_logs.map((c, cIdx) => (
                          <div key={c.id || cIdx} className="bg-[var(--bg-elevated)] p-2 rounded text-xs font-mono flex items-center justify-between">
                            <span className="font-bold text-white">{c.cardio_type}</span>
                            <span className="text-[var(--text-secondary)]">
                              {c.duration_mins} mins {c.distance_km ? `• ${c.distance_km} km` : ''} {c.avg_hr ? `• ${c.avg_hr} bpm` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Session Notes if available */}
                    {s.notes && (
                      <div className="pt-2 border-t border-[var(--bg-border)] text-xs text-[var(--text-secondary)] font-mono">
                        <span className="text-[var(--text-tertiary)] uppercase font-bold">Notes: </span>
                        {s.notes}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Quick Add Button for Historical Logging */}
      <div className="fixed bottom-24 right-6 md:bottom-10 md:right-10 z-40 flex flex-col items-end gap-3">
        <button 
          onClick={() => setEditingSessionId('new')}
          className="w-16 h-16 bg-[var(--accent-primary)] text-white rounded-2xl shadow-2xl flex items-center justify-center hover:scale-110 transition-all active:scale-95 group relative overflow-hidden"
          title="Log Past Session"
        >
          <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300"></div>
          <Plus size={32} className="relative z-10" />
        </button>
      </div>
    </div>
  );
}
