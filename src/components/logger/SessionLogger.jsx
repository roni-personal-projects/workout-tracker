import { useState, useEffect, useRef } from 'react';
import { supabase } from '../../supabaseClient';
import { ChevronLeft, Plus, Save, Trash2, Search, X, Calendar, ChevronRight, ChevronUp, ChevronDown, GripVertical, Zap, Flame, Trophy, Sparkles, Copy, Check } from 'lucide-react';
import SetRow from './SetRow';
import CardioBlock from './CardioBlock';
import ExerciseSelector from './ExerciseSelector';
import CookieJarModal from './CookieJarModal';
import { evaluateDoubleProgression, getGhostSet } from '../../utils/overloadEngine';

export default function SessionLogger({ session, workoutName, existingSessionId, initialExercises, initialDate, onClose }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sessionId, setSessionId] = useState(existingSessionId);
  const [sessionDate, setSessionDate] = useState(initialDate || new Date().toISOString().split('T')[0]);
  const [notes, setNotes] = useState('');
  const [customWorkoutName, setCustomWorkoutName] = useState(workoutName || '');
  const [isMicroSession, setIsMicroSession] = useState(false);
  
  // Array of exercise objects containing their sets
  const [sessionExercises, setSessionExercises] = useState([]);
  const [cardioLogs, setCardioLogs] = useState([]);
  
  const [showExerciseModal, setShowExerciseModal] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  
  // Historical data for PR detection: { exercise_id: { maxWeightReps: number } }
  const [prData, setPrData] = useState({});
  // Historical data for previous session sets: { exercise_id: [ sets ] }
  const [previousSetsMap, setPreviousSetsMap] = useState({});

  // Cookie Jar Modal State
  const [cookieJarOpen, setCookieJarOpen] = useState(false);
  const [cookieJarExercise, setCookieJarExercise] = useState({ id: null, name: '' });

  // Drag-and-drop reorder state
  const [dragState, setDragState] = useState(null); // { from, over } | null
  const scrollContainerRef = useRef(null);

  useEffect(() => {
    loadSessionData();
  }, []);

  // When date changes on a NEW session, load the template for that day
  useEffect(() => {
    if (!existingSessionId) {
      loadTemplateForDate();
    }
  }, [sessionDate]);

  // When exercises change, fetch previous sets history for ghost sets & progression
  useEffect(() => {
    if (sessionExercises.length > 0) {
      fetchPreviousSessionHistory();
    }
  }, [sessionExercises.length, sessionDate]);

  const fetchPreviousSessionHistory = async () => {
    const exIds = sessionExercises.map(e => e.exercise_id).filter(Boolean);
    if (exIds.length === 0) return;

    try {
      // Find sessions before sessionDate for this user
      const { data: priorSessions } = await supabase
        .from('sessions')
        .select('id, session_date')
        .eq('user_id', session.user.id)
        .lt('session_date', sessionDate)
        .order('session_date', { ascending: false })
        .limit(20);

      if (!priorSessions || priorSessions.length === 0) return;

      const priorSessionIds = priorSessions.map(s => s.id);
      const sessionDateMap = {};
      priorSessions.forEach(s => sessionDateMap[s.id] = s.session_date);

      const { data: priorSets } = await supabase
        .from('session_sets')
        .select('*')
        .in('session_id', priorSessionIds)
        .in('exercise_id', exIds)
        .order('created_at', { ascending: true });

      if (priorSets && priorSets.length > 0) {
        // Group by exercise_id -> find the most recent session containing that exercise
        const historyMap = {};
        
        exIds.forEach(id => {
          const setsForEx = priorSets.filter(s => s.exercise_id === id);
          if (setsForEx.length === 0) return;

          // Find the most recent session_id among these sets
          const mostRecentSessionId = setsForEx.reduce((latestId, currentSet) => {
            if (!latestId) return currentSet.session_id;
            const dateA = sessionDateMap[latestId] || '';
            const dateB = sessionDateMap[currentSet.session_id] || '';
            return dateB > dateA ? currentSet.session_id : latestId;
          }, null);

          if (mostRecentSessionId) {
            historyMap[id] = setsForEx.filter(s => s.session_id === mostRecentSessionId);
          }
        });

        setPreviousSetsMap(historyMap);
      }
    } catch (err) {
      console.error('Error fetching prior sets for ghost values:', err);
    }
  };

  const loadTemplateForDate = async () => {
    const dayOfWeek = new Date(sessionDate).getDay();
    
    // Fetch template for this day
    const { data: dayData } = await supabase
      .from('workout_days')
      .select('id, workout_name')
      .eq('user_id', session.user.id)
      .eq('day_of_week', dayOfWeek)
      .maybeSingle();

    if (dayData) {
      setCustomWorkoutName(dayData.workout_name || '');
      const { data: exData } = await supabase
        .from('workout_day_exercises')
        .select('*, exercises(*)')
        .eq('workout_day_id', dayData.id)
        .order('order_index');

      if (exData) {
        const templateExs = exData.map(de => ({
          exercise_id: de.exercises.id,
          exercise_name: de.exercises.name,
          muscle_group: de.exercises.muscle_group,
          exercise_type: de.exercises.exercise_type,
          tracking_type: de.exercises.tracking_type || 'Weight & Reps',
          target_min_reps: de.target_min_reps || de.exercises?.min_reps || 8,
          target_max_reps: de.target_max_reps || de.exercises?.max_reps || 12,
          sets: Array.from({ length: de.target_sets || 3 }).map((_, i) => ({
            ...createEmptySet(i + 1),
            weight: de.target_weight || ''
          }))
        }));
        setSessionExercises(templateExs);
      }
    } else {
      setCustomWorkoutName('');
      setSessionExercises([]);
    }
  };

  const loadSessionData = async () => {
    setLoading(true);
    
    // Load PR data for this user
    const { data: allSets } = await supabase
      .from('session_sets')
      .select('exercise_id, weight, reps, exercises(tracking_type)')
      .not('exercise_id', 'is', null);
      
    const prMap = {};
    if (allSets) {
      allSets.forEach(s => {
        const trackingType = s.exercises?.tracking_type || 'Weight & Reps';
        let score = 0;
        
        if (trackingType === 'Weight & Reps') {
          if (!s.weight || !s.reps) return;
          score = s.weight * s.reps;
        } else {
          // Reps Only or Timed
          if (!s.reps) return;
          score = Number(s.reps);
        }

        if (!prMap[s.exercise_id] || score > prMap[s.exercise_id]) {
          prMap[s.exercise_id] = score;
        }
      });
    }
    setPrData(prMap);

    if (existingSessionId) {
      // Load existing session
      const { data: sessionInfo } = await supabase.from('sessions').select('*').eq('id', existingSessionId).single();
      if (sessionInfo) {
        setNotes(sessionInfo.notes || '');
        setSessionDate(sessionInfo.session_date);
        setCustomWorkoutName(sessionInfo.workout_name || '');
        setIsMicroSession(sessionInfo.is_micro_session || sessionInfo.workout_name?.includes('⚡') || false);
      }

      const { data: sets } = await supabase
        .from('session_sets')
        .select('*, exercises(tracking_type)')
        .eq('session_id', existingSessionId)
        .order('created_at');
      const { data: cardio } = await supabase.from('cardio_logs').select('*').eq('session_id', existingSessionId).order('created_at');

      if (sets) {
        // Group sets by exercise_id
        const exercisesMap = new Map();
        sets.forEach(set => {
          const key = set.exercise_id || set.exercise_name;
          if (!exercisesMap.has(key)) {
            exercisesMap.set(key, {
              exercise_id: set.exercise_id,
              exercise_name: set.exercise_name,
              tracking_type: set.exercises?.tracking_type || 'Weight & Reps',
              target_min_reps: set.exercises?.min_reps || 8,
              target_max_reps: set.exercises?.max_reps || 12,
              sets: []
            });
          }
          exercisesMap.get(key).sets.push({
            id: set.id,
            set_number: set.set_number,
            reps: set.reps,
            weight: set.weight,
            rpe: set.rpe
          });
        });
        setSessionExercises(Array.from(exercisesMap.values()));
      }
      
      if (cardio) {
        setCardioLogs(cardio);
      }
    } else if (initialExercises && initialExercises.length > 0) {
      // Pre-fill from template provided by parent (e.g. TodayScreen)
      const templateExs = initialExercises.map(ex => ({
        exercise_id: ex.id,
        exercise_name: ex.name,
        muscle_group: ex.muscle_group,
        exercise_type: ex.exercise_type,
        tracking_type: ex.tracking_type || 'Weight & Reps',
        target_min_reps: ex.target_min_reps || ex.min_reps || 8,
        target_max_reps: ex.target_max_reps || ex.max_reps || 12,
        sets: Array.from({ length: ex.target_sets || 3 }).map((_, i) => ({
          ...createEmptySet(i + 1),
          weight: ex.target_weight || ''
        }))
      }));
      setSessionExercises(templateExs);
    } else if (!existingSessionId) {
      await loadTemplateForDate();
    }
    
    setLoading(false);
  };

  const addExercise = (exercise) => {
    setSessionExercises([...sessionExercises, {
      exercise_id: exercise.id,
      exercise_name: exercise.name,
      muscle_group: exercise.muscle_group,
      exercise_type: exercise.exercise_type,
      tracking_type: exercise.tracking_type || 'Weight & Reps',
      target_min_reps: exercise.min_reps || 8,
      target_max_reps: exercise.max_reps || 12,
      sets: [createEmptySet(1)]
    }]);
    setShowExerciseModal(false);
  };

  const removeExercise = (index) => {
    const newExs = [...sessionExercises];
    newExs.splice(index, 1);
    setSessionExercises(newExs);
  };

  const reorderExercises = (from, to) => {
    setSessionExercises(prev => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const moveExercise = (index, direction) => {
    reorderExercises(index, index + direction);
  };

  const handleDragStart = (e, index) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragState({ from: index, over: index });
  };

  const handleDragMove = (e) => {
    if (!dragState) return;
    if (e.clientY < 90) scrollContainerRef.current?.scrollBy(0, -14);
    else if (e.clientY > window.innerHeight - 90) scrollContainerRef.current?.scrollBy(0, 14);
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-reorder-idx]');
    if (!el) return;
    const over = Number(el.dataset.reorderIdx);
    if (!Number.isNaN(over) && over !== dragState.over) {
      setDragState(prev => (prev ? { ...prev, over } : null));
    }
  };

  const handleDragEnd = () => {
    if (dragState && dragState.from !== dragState.over) {
      reorderExercises(dragState.from, dragState.over);
    }
    setDragState(null);
  };

  const createEmptySet = (setNumber) => ({
    id: `temp-${Date.now()}-${Math.random()}`,
    set_number: setNumber,
    reps: '',
    weight: '',
    rpe: ''
  });

  const addSet = (exerciseIndex) => {
    const newExs = [...sessionExercises];
    const ex = newExs[exerciseIndex];
    const lastSet = ex.sets[ex.sets.length - 1];
    
    ex.sets.push({
      ...createEmptySet(ex.sets.length + 1),
      weight: lastSet ? lastSet.weight : '', // copy previous weight
      reps: lastSet ? lastSet.reps : '',     // copy previous reps
    });
    setSessionExercises(newExs);
  };

  const removeSet = (exerciseIndex, setIndex) => {
    const newExs = [...sessionExercises];
    newExs[exerciseIndex].sets.splice(setIndex, 1);
    newExs[exerciseIndex].sets.forEach((s, idx) => s.set_number = idx + 1);
    setSessionExercises(newExs);
  };

  const updateSet = (exerciseIndex, setIndex, field, value) => {
    const newExs = [...sessionExercises];
    newExs[exerciseIndex].sets[setIndex][field] = value;
    setSessionExercises(newExs);
  };

  // 1-Tap "Match Prev Set"
  const matchPrevSet = (exerciseIndex, setIndex) => {
    const ex = sessionExercises[exerciseIndex];
    const prevSets = previousSetsMap[ex.exercise_id];
    const ghost = getGhostSet(prevSets, setIndex + 1);
    if (!ghost) return;

    const newExs = [...sessionExercises];
    if (ghost.weight !== '') newExs[exerciseIndex].sets[setIndex].weight = ghost.weight;
    if (ghost.reps !== '') newExs[exerciseIndex].sets[setIndex].reps = ghost.reps;
    if (ghost.rpe !== '') newExs[exerciseIndex].sets[setIndex].rpe = ghost.rpe;
    setSessionExercises(newExs);
  };

  // 1-Tap "Match All Previous Sets" for an exercise
  const matchAllPrevSetsForExercise = (exerciseIndex) => {
    const ex = sessionExercises[exerciseIndex];
    const prevSets = previousSetsMap[ex.exercise_id];
    if (!prevSets || prevSets.length === 0) return;

    const newExs = [...sessionExercises];
    newExs[exerciseIndex].sets = prevSets.map((ps, idx) => ({
      id: `temp-${Date.now()}-${idx}`,
      set_number: idx + 1,
      weight: ps.weight !== null && ps.weight !== undefined ? String(ps.weight) : '',
      reps: ps.reps !== null && ps.reps !== undefined ? String(ps.reps) : '',
      rpe: ps.rpe !== null && ps.rpe !== undefined ? String(ps.rpe) : ''
    }));
    setSessionExercises(newExs);
  };

  // Apply Double Progression Recommendation (+2.5 kg & min reps)
  const applyDoubleProgression = (exerciseIndex, recommendation) => {
    if (!recommendation) return;
    const newExs = [...sessionExercises];
    const ex = newExs[exerciseIndex];

    ex.sets = ex.sets.map(s => ({
      ...s,
      weight: String(recommendation.suggestedWeight),
      reps: String(recommendation.suggestedReps),
      rpe: ''
    }));
    setSessionExercises(newExs);
  };

  const addCardio = () => {
    setCardioLogs([...cardioLogs, {
      id: `temp-cardio-${Date.now()}`,
      cardio_type: 'Run',
      duration_mins: '',
      distance_km: '',
      avg_hr: '',
      notes: ''
    }]);
  };

  const removeCardio = (index) => {
    const newCardio = [...cardioLogs];
    newCardio.splice(index, 1);
    setCardioLogs(newCardio);
  };

  const updateCardio = (index, field, value) => {
    const newCardio = [...cardioLogs];
    newCardio[index][field] = value;
    setCardioLogs(newCardio);
  };

  const handleDeleteSession = async () => {
    if (!window.confirm('Are you sure you want to delete this entire session? This cannot be undone.')) return;
    
    setSaving(true);
    try {
      const { error } = await supabase.from('sessions').delete().eq('id', sessionId);
      if (error) {
        alert(`Error deleting session: ${error.message || 'Unknown error'}`);
      } else {
        onClose();
      }
    } catch (err) {
      alert('An unexpected error occurred during deletion.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSession = async () => {
    setSaving(true);
    
    try {
      let currentSessionId = sessionId;
      const sessionPayload = {
        user_id: session.user.id,
        session_date: sessionDate,
        workout_name: customWorkoutName,
        notes: notes
      };
      
      if (!currentSessionId) {
        const { data, error } = await supabase
          .from('sessions')
          .insert([sessionPayload])
          .select()
          .single();
        
        if (error) throw error;
        currentSessionId = data.id;
        setSessionId(currentSessionId);
      } else {
        // Update session
        const { error: upErr } = await supabase
          .from('sessions')
          .update(sessionPayload)
          .eq('id', currentSessionId);
        
        if (upErr) throw upErr;
      }
      
      // Delete old sets and cardio to prevent duplicates
      await supabase.from('session_sets').delete().eq('session_id', currentSessionId);
      await supabase.from('cardio_logs').delete().eq('session_id', currentSessionId);
      
      // shortcut: stagger created_at by 1ms to preserve exercise/set order without a session_sets.order_index migration.
      const baseTime = Date.now();
      const setsToInsert = [];
      sessionExercises.forEach(ex => {
        ex.sets.forEach(s => {
          setsToInsert.push({
            session_id: currentSessionId,
            exercise_id: ex.exercise_id,
            exercise_name: ex.exercise_name,
            set_number: s.set_number,
            reps: s.reps ? parseInt(s.reps) : null,
            weight: s.weight ? parseFloat(s.weight) : null,
            rpe: s.rpe ? parseInt(s.rpe) : null,
            created_at: new Date(baseTime + setsToInsert.length).toISOString()
          });
        });
      });
      
      if (setsToInsert.length > 0) {
        const { error } = await supabase.from('session_sets').insert(setsToInsert);
        if (error) throw new Error(`Sets Insert Error: ${error.message || JSON.stringify(error)}`);
      }

      const cardioToInsert = cardioLogs.map(c => ({
        session_id: currentSessionId,
        user_id: session.user.id,
        cardio_type: c.cardio_type,
        duration_mins: parseFloat(c.duration_mins) || 0,
        distance_km: c.distance_km ? parseFloat(c.distance_km) : null,
        avg_hr: c.avg_hr ? parseInt(c.avg_hr) : null,
        notes: c.notes || ''
      }));

      if (cardioToInsert.length > 0) {
        const { error } = await supabase.from('cardio_logs').insert(cardioToInsert);
        if (error) throw new Error(`Cardio Insert Error: ${error.message || JSON.stringify(error)}`);
      }

      setTimeout(() => {
        onClose();
      }, 500);
      
    } catch (err) {
      console.error(err);
      alert(err.message || 'Error saving session');
    } finally {
      setSaving(false);
    }
  };

  const openCookieJarFor = (exerciseId, exerciseName) => {
    setCookieJarExercise({ id: exerciseId, name: exerciseName });
    setCookieJarOpen(true);
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-full">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[var(--accent-primary)]"></div>
      </div>
    );
  }

  return (
    <div ref={scrollContainerRef} className="fixed inset-0 z-50 bg-[var(--bg-base)] overflow-y-auto">
      {/* Sticky Top Header */}
      <div className="sticky top-0 z-20 bg-[var(--bg-surface)] border-b border-[var(--bg-border)] px-4 py-3 flex justify-between items-center shadow-lg">
        <button 
          onClick={onClose} 
          className="text-[var(--text-secondary)] hover:text-white flex items-center gap-1 font-mono uppercase text-xs tracking-wider"
        >
          <ChevronLeft size={16} /> Back
        </button>

        <div className="flex flex-col items-center flex-1 text-center px-2">
          <input 
            type="text"
            value={customWorkoutName}
            onChange={(e) => setCustomWorkoutName(e.target.value)}
            placeholder="Session Log"
            className="bg-transparent border-b border-transparent hover:border-[var(--bg-border)]/50 focus:border-[var(--accent-primary)] focus:outline-none text-center font-bold uppercase tracking-widest text-sm text-[var(--text-primary)] w-full max-w-[250px] transition-all py-0.5"
          />
          <div className="relative mt-1">
            <button 
              onClick={() => setShowDatePicker(true)}
              className="bg-[var(--bg-elevated)] border border-[var(--bg-border)] rounded-full px-4 py-0.5 text-[10px] font-mono text-[var(--accent-primary)] uppercase flex items-center gap-2 hover:border-[var(--accent-primary)] transition-all shadow-sm active:scale-95"
            >
              <Calendar size={12} />
              {new Date(sessionDate).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
            </button>

            {showDatePicker && (
              <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200" onClick={() => setShowDatePicker(false)}>
                <div className="bg-[var(--bg-surface)] w-full max-w-sm rounded-3xl border border-[var(--bg-border)] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200" onClick={(e) => e.stopPropagation()}>
                  <div className="p-6">
                    <div className="flex justify-between items-center mb-6">
                      <h3 className="m-0 text-lg font-bold uppercase tracking-widest">Select Date</h3>
                      <button onClick={() => setShowDatePicker(false)} className="p-2 hover:bg-[var(--bg-elevated)] rounded-full transition-colors">
                        <X size={20} />
                      </button>
                    </div>
                    
                    <div className="flex justify-between items-center mb-4">
                      <button 
                        onClick={() => {
                          const d = new Date(sessionDate);
                          d.setMonth(d.getMonth() - 1);
                          setSessionDate(d.toISOString().split('T')[0]);
                        }}
                        className="p-2 hover:bg-[var(--bg-elevated)] rounded-lg"
                      >
                        <ChevronLeft size={20} />
                      </button>
                      <div className="font-mono uppercase text-sm font-bold">
                        {new Date(sessionDate).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                      </div>
                      <button 
                        onClick={() => {
                          const d = new Date(sessionDate);
                          d.setMonth(d.getMonth() + 1);
                          setSessionDate(d.toISOString().split('T')[0]);
                        }}
                        className="p-2 hover:bg-[var(--bg-elevated)] rounded-lg"
                      >
                        <ChevronRight size={20} />
                      </button>
                    </div>

                    <div className="grid grid-cols-7 gap-1">
                      {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => (
                        <div key={d} className="text-center text-[10px] font-mono text-[var(--text-tertiary)] py-2">{d}</div>
                      ))}
                      {(() => {
                        const d = new Date(sessionDate);
                        const firstDay = new Date(d.getFullYear(), d.getMonth(), 1).getDay();
                        const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
                        const cells = [];
                        for (let i = 0; i < firstDay; i++) cells.push(<div key={`pad-${i}`} />);
                        for (let i = 1; i <= daysInMonth; i++) {
                          const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
                          const isSelected = sessionDate === dateStr;
                          const isToday = new Date().toISOString().split('T')[0] === dateStr;
                          cells.push(
                            <button
                              key={i}
                              onClick={() => {
                                setSessionDate(dateStr);
                                setShowDatePicker(false);
                              }}
                              className={`h-10 w-10 rounded-xl flex items-center justify-center text-xs font-mono transition-all ${
                                isSelected ? 'bg-[var(--accent-primary)] text-white scale-110 shadow-lg' : 
                                isToday ? 'border border-[var(--accent-primary)] text-[var(--accent-primary)]' : 
                                'hover:bg-[var(--bg-elevated)]'
                              }`}
                            >
                              {i}
                            </button>
                          );
                        }
                        return cells;
                      })()}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Action Header Buttons: Cookie Jar + Save */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openCookieJarFor(null, '')}
            className="px-2.5 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--accent-primary)]/40 hover:border-[var(--accent-primary)] text-[var(--accent-primary)] font-mono text-xs uppercase font-bold flex items-center gap-1.5 transition-all shadow-sm active:scale-95"
            title="Open David Goggins Cookie Jar & Glory Vault"
          >
            <Flame size={15} className="animate-pulse" />
            <span className="hidden sm:inline">Cookie Jar</span>
          </button>

          <button 
            onClick={handleSaveSession} 
            disabled={saving}
            className="iron-button-primary py-1.5 px-3.5 flex items-center gap-1 text-sm font-bold shadow-md"
          >
            <Save size={16} /> {saving ? '...' : 'Save'}
          </button>
        </div>
      </div>

      <div className="max-w-3xl mx-auto p-4 pb-24 space-y-6">
        
        {/* Exercises */}
        <div className="space-y-6">
          {sessionExercises.map((ex, exIndex) => {
            const prevSets = previousSetsMap[ex.exercise_id] || [];
            const evalResult = evaluateDoubleProgression(ex, prevSets, {
              min: ex.target_min_reps,
              max: ex.target_max_reps
            });

            const isDragging = dragState?.from === exIndex;
            const isDropTarget = dragState?.over === exIndex && dragState.from !== exIndex;
            const dropClass = isDropTarget
              ? dragState.from < exIndex
                ? 'shadow-[inset_0_-3px_0_var(--accent-primary)]'
                : 'shadow-[inset_0_3px_0_var(--accent-primary)]'
              : '';

            return (
              <div 
                key={ex.exercise_id + exIndex}
                data-reorder-idx={exIndex}
                className={`iron-card border-l-4 border-l-[var(--chart-2)] p-0 overflow-hidden shadow-lg transition-opacity ${isDragging ? 'opacity-50 ring-1 ring-[var(--accent-primary)]' : ''} ${dropClass}`}
              >
                {/* Exercise Header */}
                <div className="bg-[var(--bg-elevated)] p-3.5 border-b border-[var(--bg-border)] space-y-2">
                  <div className="flex justify-between items-start gap-2">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <button
                        type="button"
                        onPointerDown={(e) => handleDragStart(e, exIndex)}
                        onPointerMove={handleDragMove}
                        onPointerUp={handleDragEnd}
                        onPointerCancel={() => setDragState(null)}
                        aria-label={`Drag to reorder ${ex.exercise_name}`}
                        title="Drag to reorder"
                        className="mt-0.5 p-0.5 text-[var(--text-tertiary)] hover:text-white cursor-grab active:cursor-grabbing touch-none select-none shrink-0"
                      >
                        <GripVertical size={18} />
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold tracking-wide text-base m-0 text-white">
                            {ex.exercise_name}
                          </h3>
                          <span className="text-[10px] font-mono text-[var(--text-tertiary)] bg-[var(--bg-surface)] px-2 py-0.5 rounded border border-[var(--bg-border)]">
                            {ex.target_min_reps || 8}–{ex.target_max_reps || 12} reps
                          </span>
                        </div>
                        
                        {(ex.muscle_group || ex.exercise_type) && (
                          <div className="flex gap-2 mt-1">
                            {ex.muscle_group && <span className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">{ex.muscle_group}</span>}
                            {ex.exercise_type && <span className="text-[10px] font-mono uppercase text-[var(--accent-primary)]">{ex.exercise_type}</span>}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {/* Reorder exercise */}
                      <button
                        type="button"
                        onClick={() => moveExercise(exIndex, -1)}
                        disabled={exIndex === 0}
                        aria-label={`Move ${ex.exercise_name} up`}
                        title="Move up"
                        className="p-1 text-[var(--text-secondary)] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-colors"
                      >
                        <ChevronUp size={18} />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveExercise(exIndex, 1)}
                        disabled={exIndex === sessionExercises.length - 1}
                        aria-label={`Move ${ex.exercise_name} down`}
                        title="Move down"
                        className="p-1 text-[var(--text-secondary)] hover:text-white disabled:opacity-25 disabled:pointer-events-none transition-colors"
                      >
                        <ChevronDown size={18} />
                      </button>

                      {/* Cookie Jar for this specific movement */}
                      <button
                        type="button"
                        onClick={() => openCookieJarFor(ex.exercise_id, ex.exercise_name)}
                        className="p-1.5 text-[var(--accent-primary)] hover:bg-[var(--accent-dim)] rounded transition-colors"
                        title="View PR Breakthroughs & Cookie Jar for this lift"
                      >
                        <Flame size={16} />
                      </button>

                      {/* 1-Tap Match All Previous Sets */}
                      {prevSets.length > 0 && (
                        <button
                          type="button"
                          onClick={() => matchAllPrevSetsForExercise(exIndex)}
                          className="px-2 py-1 bg-[var(--bg-surface)] border border-[var(--bg-border)] hover:border-[var(--warning)] text-[var(--text-secondary)] hover:text-[var(--warning)] rounded text-[10px] font-mono uppercase flex items-center gap-1 transition-colors"
                          title="Copy all sets from previous week"
                        >
                          <Zap size={11} className="text-[var(--warning)]" />
                          <span className="hidden sm:inline">Match All Prev</span>
                        </button>
                      )}

                      <button 
                        onClick={() => removeExercise(exIndex)} 
                        className="text-[var(--text-secondary)] hover:text-[var(--accent-primary)] p-1.5"
                        title="Remove Exercise"
                      >
                        <X size={18} />
                      </button>
                    </div>
                  </div>

                  {/* Micro-Target Bar */}
                  <div className="bg-[var(--bg-surface)] px-3 py-1.5 rounded-lg border border-[var(--bg-border)]/70 flex items-center justify-between text-xs font-mono">
                    <span className="text-[var(--text-secondary)] text-[11px] truncate">
                      {evalResult.microTargetText}
                    </span>
                  </div>

                  {/* Double Progression Unlocked Glowing Banner */}
                  {evalResult.unlocked && evalResult.recommendation && (
                    <div className="bg-gradient-to-r from-[var(--success)]/20 via-[var(--warning)]/20 to-[var(--accent-dim)] border-2 border-[var(--success)] p-3 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 shadow-[0_0_15px_rgba(72,187,120,0.25)] animate-pulse">
                      <div className="flex items-center gap-2">
                        <Trophy size={18} className="text-[var(--success)] shrink-0" />
                        <div>
                          <div className="text-xs font-mono font-bold uppercase text-[var(--success)] tracking-wider">
                            Double Progression Unlocked!
                          </div>
                          <div className="text-[11px] text-[var(--text-primary)]">
                            All sets conquered at top rep range with RPE ≤ 8. Add +{evalResult.recommendation.increment} kg today.
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => applyDoubleProgression(exIndex, evalResult.recommendation)}
                        className="px-3 py-1.5 bg-[var(--success)] hover:bg-[#38a169] text-black font-black uppercase font-mono text-[11px] rounded-lg tracking-wider flex items-center gap-1 shrink-0 shadow transition-all active:scale-95"
                      >
                        Apply +{evalResult.recommendation.increment} kg 🎯
                      </button>
                    </div>
                  )}
                </div>
                
                {/* Sets Grid */}
                <div className="p-2 sm:p-4">
                  <div className="grid grid-cols-12 gap-1.5 sm:gap-2 text-[10px] font-mono uppercase text-[var(--text-secondary)] mb-2 px-1 text-center">
                    <div className="col-span-1 sm:col-span-1 text-center">Set</div>
                    {ex.tracking_type === 'Timed' ? (
                      <div className="col-span-5 sm:col-span-6">Seconds (Secs)</div>
                    ) : ex.tracking_type === 'Reps Only' ? (
                      <>
                        <div className="col-span-2 sm:col-span-3">BW</div>
                        <div className="col-span-3 sm:col-span-3">Reps</div>
                      </>
                    ) : (
                      <>
                        <div className="col-span-3 sm:col-span-3">{localStorage.getItem('ironlog_unit') || 'kg'}</div>
                        <div className="col-span-2 sm:col-span-3">Reps</div>
                      </>
                    )}
                    <div className="col-span-2 sm:col-span-2">RPE (1-10)</div>
                    <div className="col-span-4 sm:col-span-3 text-right pr-2">Quick Action</div>
                  </div>
                  
                  {ex.sets.map((set, setIndex) => {
                    const ghost = getGhostSet(prevSets, setIndex + 1);

                    return (
                      <SetRow 
                        key={set.id}
                        set={set}
                        ghostSet={ghost}
                        trackingType={ex.tracking_type}
                        isNewPR={(() => {
                          const best = prData[ex.exercise_id];
                          if (!best) return false;
                          const trackingType = ex.tracking_type || 'Weight & Reps';
                          let currentScore = 0;
                          if (trackingType === 'Weight & Reps') {
                            currentScore = (parseFloat(set.weight) || 0) * (parseInt(set.reps) || 0);
                          } else {
                            currentScore = parseInt(set.reps) || 0;
                          }
                          return currentScore > best;
                        })()}
                        onChange={(field, value) => updateSet(exIndex, setIndex, field, value)}
                        onRemove={() => removeSet(exIndex, setIndex)}
                        onMatchPrev={() => matchPrevSet(exIndex, setIndex)}
                      />
                    );
                  })}
                  
                  <button 
                    onClick={() => addSet(exIndex)}
                    className="w-full mt-3 py-2 border border-dashed border-[var(--bg-border)] text-[var(--text-secondary)] rounded font-mono text-xs uppercase hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] transition-colors"
                  >
                    + Add Set
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <button 
          onClick={() => setShowExerciseModal(true)}
          className="w-full py-4 iron-button-ghost flex justify-center items-center gap-2"
        >
          <Plus size={20} /> ADD EXERCISE
        </button>

        {/* Cardio Section */}
        {cardioLogs.length > 0 && (
          <div className="mt-8 space-y-4">
            <h3 className="font-bold text-xl uppercase border-b border-[var(--bg-border)] pb-2 m-0 text-[var(--chart-3)]">Cardio</h3>
            {cardioLogs.map((cardio, index) => (
              <CardioBlock 
                key={cardio.id}
                cardio={cardio}
                onChange={(field, value) => updateCardio(index, field, value)}
                onRemove={() => removeCardio(index)}
              />
            ))}
          </div>
        )}
        
        <button 
          onClick={addCardio}
          className="w-full py-4 border border-dashed border-[var(--bg-border)] text-[var(--text-secondary)] rounded flex justify-center items-center gap-2 hover:border-[var(--chart-3)] hover:text-[var(--chart-3)] transition-colors uppercase font-mono text-sm tracking-wider"
        >
          <Plus size={16} /> ADD CARDIO
        </button>

        {/* Notes & Behavioral Toggles */}
        <div className="mt-8 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-[10px] text-[var(--text-secondary)] font-mono uppercase font-bold">
              Session Notes
            </label>
            <label className="flex items-center gap-2 text-xs font-mono text-[var(--warning)] cursor-pointer">
              <input
                type="checkbox"
                checked={isMicroSession}
                onChange={e => setIsMicroSession(e.target.checked)}
                className="accent-[var(--warning)] rounded"
              />
              <span>Tag as Scaled Emergency Micro-Session ⚡</span>
            </label>
          </div>

          <textarea 
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full bg-[var(--bg-surface)] border border-[var(--bg-border)] rounded-xl p-3 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] min-h-[90px]"
            placeholder="How did it feel today? Any breakthroughs, pain points, or mental conquests?"
          />
        </div>

        {sessionId && (
          <button 
            onClick={handleDeleteSession}
            disabled={saving}
            className="w-full mt-10 py-4 flex justify-center items-center gap-2 text-[var(--error)] bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-xl hover:bg-[var(--error)]/10 transition-colors uppercase font-mono text-xs tracking-[0.2em]"
          >
            <Trash2 size={16} /> Delete Entire Session
          </button>
        )}
      </div>

      {showExerciseModal && (
        <ExerciseSelector 
          session={session} 
          onSelect={addExercise} 
          onClose={() => setShowExerciseModal(false)} 
        />
      )}

      {/* Cookie Jar & PR Glory Vault Modal */}
      {cookieJarOpen && (
        <CookieJarModal
          session={session}
          activeExerciseId={cookieJarExercise.id}
          activeExerciseName={cookieJarExercise.name}
          onClose={() => setCookieJarOpen(false)}
        />
      )}
    </div>
  );
}
