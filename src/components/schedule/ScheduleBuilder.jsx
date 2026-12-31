import { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { X, ChevronUp, ChevronDown, GripVertical } from 'lucide-react';
import ExerciseSelector from '../logger/ExerciseSelector';

const DAYS_OF_WEEK = [
  { id: 1, name: 'Monday' },
  { id: 2, name: 'Tuesday' },
  { id: 3, name: 'Wednesday' },
  { id: 4, name: 'Thursday' },
  { id: 5, name: 'Friday' },
  { id: 6, name: 'Saturday' },
  { id: 0, name: 'Sunday' }
];

const CATEGORIES = ['Strength', 'Calisthenics', 'Cardio', 'Hybrid', 'Rest'];
const COLORS = [
  '#E53E3E', // red
  '#ED8936', // orange
  '#ECC94B', // yellow
  '#48BB78', // green
  '#38B2AC', // teal
  '#4299E1', // blue
  '#9F7AEA', // purple
  '#A0AEC0'  // grey
];

export default function ScheduleBuilder({ session }) {
  const [schedule, setSchedule] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [showExerciseModal, setShowExerciseModal] = useState(null); // dayId or null
  const [dragState, setDragState] = useState(null); // { dayId, from, over } | null

  useEffect(() => {
    fetchData();
  }, [session]);

  const fetchData = async () => {
    setLoading(true);

    // Fetch schedule
    const { data: daysData } = await supabase
      .from('workout_days')
      .select('*')
      .eq('user_id', session.user.id);
      
    if (daysData) {
      const scheduleMap = {};
      
      // Fetch exercises for each day
      const dayIds = daysData.map(d => d.id);
      const { data: dayExData } = await supabase
        .from('workout_day_exercises')
        .select('*, exercises(*)')
        .in('workout_day_id', dayIds)
        .order('order_index');

      daysData.forEach(day => {
        scheduleMap[day.day_of_week] = {
          ...day,
          exercises: dayExData?.filter(de => de.workout_day_id === day.id).map(de => ({
            ...de.exercises,
            target_sets: de.target_sets || 3,
            target_weight: de.target_weight
          })) || []
        };
      });

      // Fill missing days with defaults
      DAYS_OF_WEEK.forEach(d => {
        if (!scheduleMap[d.id]) {
          scheduleMap[d.id] = {
            day_of_week: d.id,
            workout_name: '',
            category: 'Rest',
            color: '#A0AEC0',
            exercises: []
          };
        }
      });
      setSchedule(scheduleMap);
    }
    setLoading(false);
  };

  const handleUpdate = (dayId, field, value) => {
    setSchedule(prev => ({
      ...prev,
      [dayId]: {
        ...prev[dayId],
        [field]: value,
        ...(field === 'category' && value === 'Rest' ? { workout_name: 'Rest Day', color: '#A0AEC0', exercises: [] } : {})
      }
    }));
  };

  const addExercisesToDay = (dayId, exercises) => {
    setSchedule(prev => {
      const currentExs = prev[dayId].exercises || [];
      const existingIds = new Set(currentExs.map(e => e.id));
      const additions = exercises
        .filter(ex => !existingIds.has(ex.id))
        .map(ex => ({ ...ex, target_sets: 3, target_weight: '' }));
      if (additions.length === 0) return prev;
      return {
        ...prev,
        [dayId]: {
          ...prev[dayId],
          exercises: [...currentExs, ...additions]
        }
      };
    });
    setShowExerciseModal(null);
  };

  const removeExerciseFromDay = (dayId, exerciseId) => {
    setSchedule(prev => ({
      ...prev,
      [dayId]: {
        ...prev[dayId],
        exercises: prev[dayId].exercises.filter(e => e.id !== exerciseId)
      }
    }));
  };

  const reorderExerciseInDay = (dayId, from, to) => {
    setSchedule(prev => {
      const list = [...(prev[dayId].exercises || [])];
      if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return prev;
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      return {
        ...prev,
        [dayId]: {
          ...prev[dayId],
          exercises: list
        }
      };
    });
  };

  const moveExerciseInDay = (dayId, index, direction) => {
    reorderExerciseInDay(dayId, index, index + direction);
  };

  const handleDragStart = (e, dayId, index) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragState({ dayId, from: index, over: index });
  };

  const handleDragMove = (e) => {
    if (!dragState) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-reorder-idx]');
    if (!el || el.dataset.reorderGroup !== String(dragState.dayId)) return;
    const over = Number(el.dataset.reorderIdx);
    if (!Number.isNaN(over) && over !== dragState.over) {
      setDragState(prev => (prev ? { ...prev, over } : null));
    }
  };

  const handleDragEnd = () => {
    if (dragState && dragState.from !== dragState.over) {
      reorderExerciseInDay(dragState.dayId, dragState.from, dragState.over);
    }
    setDragState(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    
    try {
      // 1. Upsert workout_days
      const dayUpdates = Object.values(schedule).map(day => ({
        user_id: session.user.id,
        day_of_week: day.day_of_week,
        workout_name: day.workout_name,
        category: day.category,
        color: day.color,
        ...(day.id ? { id: day.id } : {})
      }));

      const { data: savedDays, error: dayError } = await supabase
        .from('workout_days')
        .upsert(dayUpdates, { onConflict: 'day_of_week, user_id' }) // On local it might be different, let's assume id or composite
        .select();

      if (dayError) throw dayError;

      // 2. Update exercises for each day
      // Delete old mapping for these days and insert new ones
      const savedDayIds = savedDays.map(d => d.id);
      await supabase.from('workout_day_exercises').delete().in('workout_day_id', savedDayIds);

      const mappingToInsert = [];
      savedDays.forEach(savedDay => {
        const localDay = schedule[savedDay.day_of_week];
        if (localDay.exercises) {
          localDay.exercises.forEach((ex, idx) => {
            mappingToInsert.push({
              workout_day_id: savedDay.id,
              exercise_id: ex.id,
              target_sets: ex.target_sets || 3,
              target_weight: ex.target_weight || null,
              order_index: idx
            });
          });
        }
      });

      if (mappingToInsert.length > 0) {
        const { error: mapError } = await supabase.from('workout_day_exercises').insert(mappingToInsert);
        if (mapError) throw mapError;
      }
      
      setMessage({ type: 'success', text: 'Schedule and templates saved successfully.' });
      await fetchData();
    } catch (err) {
      console.error(err);
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
      setTimeout(() => setMessage(null), 3000);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[var(--accent-primary)]"></div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto pb-10">
      <div className="flex justify-between items-end mb-6 border-b border-[var(--bg-border)] pb-2 px-4 md:px-0">
        <div>
          <h2 className="text-3xl m-0 tracking-tight">Weekly Training Split</h2>
          <p className="text-[var(--text-secondary)] font-mono text-sm mt-1">Define your workouts and exercise templates.</p>
        </div>
        <button 
          onClick={handleSave} 
          disabled={saving}
          className="iron-button-primary"
        >
          {saving ? 'Saving...' : 'Save Schedule'}
        </button>
      </div>

      {message && (
        <div className={`mx-4 md:mx-0 mb-6 p-3 rounded font-mono text-sm border ${message.type === 'success' ? 'bg-[var(--accent-dim)] border-[var(--success)] text-[var(--success)]' : 'bg-[var(--accent-dim)] border-[var(--accent-primary)] text-[var(--accent-primary)]'}`}>
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 px-4 md:px-0">
        {DAYS_OF_WEEK.map(day => {
          const dayData = schedule[day.id];
          const isRest = dayData?.category === 'Rest';

          return (
            <div 
              key={day.id} 
              className={`iron-card flex flex-col gap-4 transition-all duration-300 ${isRest ? 'opacity-60 grayscale-[0.5]' : 'opacity-100 shadow-xl'}`}
              style={{ borderTopWidth: '4px', borderTopColor: dayData?.color || 'var(--bg-border)' }}
            >
              <div className="font-bold text-xl uppercase tracking-widest border-b border-[var(--bg-border)] pb-2">{day.name}</div>
              
              <div>
                <label className="block text-[10px] text-[var(--text-secondary)] font-mono uppercase mb-1">Focus</label>
                <select 
                  value={dayData?.category}
                  onChange={(e) => handleUpdate(day.id, 'category', e.target.value)}
                  className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded p-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                >
                  {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>

              {!isRest && (
                <>
                  <div>
                    <label className="block text-[10px] text-[var(--text-secondary)] font-mono uppercase mb-1">Workout Name</label>
                    <input 
                      type="text" 
                      value={dayData?.workout_name || ''}
                      onChange={(e) => handleUpdate(day.id, 'workout_name', e.target.value)}
                      placeholder="e.g. Heavy Push"
                      className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded p-2 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] text-[var(--text-secondary)] font-mono uppercase mb-1 flex justify-between items-center">
                      Template Exercises
                      <button onClick={() => setShowExerciseModal(day.id)} className="text-[var(--accent-primary)] hover:underline">Add</button>
                    </label>
                    <div className="space-y-1 mt-1">
                      {dayData?.exercises?.length > 0 ? (
                        dayData.exercises.map((ex, exIndex) => {
                          const isDragging = dragState?.dayId === day.id && dragState.from === exIndex;
                          const isDropTarget = dragState?.dayId === day.id && dragState.over === exIndex && dragState.from !== exIndex;
                          const dropClass = isDropTarget
                            ? dragState.from < exIndex
                              ? 'shadow-[inset_0_-2px_0_var(--accent-primary)]'
                              : 'shadow-[inset_0_2px_0_var(--accent-primary)]'
                            : '';

                          return (
                          <div
                            key={ex.id}
                            data-reorder-group={day.id}
                            data-reorder-idx={exIndex}
                            className={`flex flex-col bg-[var(--bg-elevated)] p-3 rounded-xl border border-[var(--bg-border)] group/ex transition-all hover:border-[var(--accent-primary)]/30 ${isDragging ? 'opacity-50 ring-1 ring-[var(--accent-primary)]' : ''} ${dropClass}`}
                          >
                            <div className="flex justify-between items-center gap-1.5 mb-2">
                              <div className="flex items-center gap-1 min-w-0">
                                <button
                                  type="button"
                                  onPointerDown={(e) => handleDragStart(e, day.id, exIndex)}
                                  onPointerMove={handleDragMove}
                                  onPointerUp={handleDragEnd}
                                  onPointerCancel={() => setDragState(null)}
                                  aria-label={`Drag to reorder ${ex.name}`}
                                  title="Drag to reorder"
                                  className="p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing touch-none select-none shrink-0"
                                >
                                  <GripVertical size={14} />
                                </button>
                                <span className="truncate min-w-0 font-bold text-[var(--text-primary)]">{ex.name}</span>
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => moveExerciseInDay(day.id, exIndex, -1)}
                                  disabled={exIndex === 0}
                                  aria-label={`Move ${ex.name} up`}
                                  title="Move up"
                                  className="p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                >
                                  <ChevronUp size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveExerciseInDay(day.id, exIndex, 1)}
                                  disabled={exIndex === dayData.exercises.length - 1}
                                  aria-label={`Move ${ex.name} down`}
                                  title="Move down"
                                  className="p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                >
                                  <ChevronDown size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeExerciseFromDay(day.id, ex.id)}
                                  aria-label={`Remove ${ex.name}`}
                                  title="Remove exercise"
                                  className="p-0.5 text-[var(--text-tertiary)] hover:text-[var(--accent-primary)] transition-colors"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[9px] font-mono uppercase text-[var(--text-secondary)]">Sets</span>
                                <input 
                                  type="number" 
                                  value={ex.target_sets || 3}
                                  onChange={(e) => {
                                    const val = parseInt(e.target.value) || 1;
                                    setSchedule(prev => {
                                      const dayData = prev[day.id];
                                      const updatedExs = dayData.exercises.map(e => 
                                        e.id === ex.id ? { ...e, target_sets: val } : e
                                      );
                                      return { ...prev, [day.id]: { ...dayData, exercises: updatedExs } };
                                    });
                                  }}
                                  className="w-10 bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-1 py-0.5 text-[10px] font-mono focus:border-[var(--accent-primary)] focus:outline-none"
                                />
                              </div>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[9px] font-mono uppercase text-[var(--text-secondary)]">Weight</span>
                                {ex.tracking_type === 'Reps Only' ? (
                                  <div className="bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-2 py-0.5 text-[9px] font-mono text-[var(--text-tertiary)] uppercase">
                                    BW
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1">
                                    <input 
                                      type="number" 
                                      step="0.5"
                                      value={ex.target_weight || ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setSchedule(prev => {
                                          const dayData = prev[day.id];
                                          const updatedExs = dayData.exercises.map(e => 
                                            e.id === ex.id ? { ...e, target_weight: val } : e
                                          );
                                          return { ...prev, [day.id]: { ...dayData, exercises: updatedExs } };
                                        });
                                      }}
                                      placeholder="0"
                                      className="w-14 bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-1 py-0.5 text-[10px] font-mono focus:border-[var(--accent-primary)] focus:outline-none"
                                    />
                                    <span className="text-[8px] font-mono text-[var(--text-tertiary)] uppercase">
                                      {localStorage.getItem('ironlog_unit') || 'kg'}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                          );
                        })
                      ) : (
                        <div className="text-[10px] text-[var(--text-tertiary)] font-mono italic p-2 border border-dashed border-[var(--bg-border)] rounded text-center">
                          No exercises set
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] text-[var(--text-secondary)] font-mono uppercase mb-1">Color Code</label>
                    <div className="flex flex-wrap gap-2">
                      {COLORS.map(color => (
                        <button
                          key={color}
                          onClick={() => handleUpdate(day.id, 'color', color)}
                          className={`w-5 h-5 rounded-full border-2 ${dayData?.color === color ? 'border-white scale-110' : 'border-transparent opacity-50'}`}
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>

      {showExerciseModal !== null && (
        <ExerciseSelector
          session={session}
          multiSelect
          selectedIds={(schedule[showExerciseModal]?.exercises || []).map(e => e.id)}
          onSelectMultiple={(exs) => addExercisesToDay(showExerciseModal, exs)}
          onClose={() => setShowExerciseModal(null)}
        />
      )}
    </div>
  );
}
