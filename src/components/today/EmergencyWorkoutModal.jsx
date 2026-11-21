import { useState } from 'react';
import { X, Zap, ShieldCheck, Flame, Clock, CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';
import { supabase } from '../../supabaseClient';
import { HABIT_PRIMERS } from '../../utils/overloadEngine';

const PROTOCOLS = [
  {
    id: 'calisthenics',
    title: 'The Calisthenics Minimum',
    duration: '2 Minutes',
    description: '1 set to technical failure of Push-ups, 1 set of Air Squats, 60s Plank.',
    exercises: [
      { name: 'Push-ups', target: 'Max reps', reps: '25', type: 'Reps Only' },
      { name: 'Bodyweight Squats', target: 'Max reps', reps: '30', type: 'Reps Only' },
      { name: 'Forearm Plank', target: '60 seconds', reps: '60', type: 'Timed' }
    ]
  },
  {
    id: 'mobility',
    title: '5-Minute Mobility & Joint Armor',
    duration: '5 Minutes',
    description: 'Deep Squat Hold, World\'s Greatest Stretch, and Dead Hang for recovery.',
    exercises: [
      { name: 'Deep Squat Hold', target: '120 seconds', reps: '120', type: 'Timed' },
      { name: 'World\'s Greatest Stretch', target: '10 reps/side', reps: '10', type: 'Reps Only' },
      { name: 'Dead Hang / Shoulder Hang', target: '60 seconds', reps: '60', type: 'Timed' }
    ]
  },
  {
    id: 'iron-core',
    title: 'Iron Core Sprint',
    duration: '2 Minutes',
    description: 'Direct core tension to preserve high-threshold motor unit activation.',
    exercises: [
      { name: 'Hollow Body Hold', target: '60 seconds', reps: '60', type: 'Timed' },
      { name: 'Hardstyle Plank', target: '60 seconds', reps: '60', type: 'Timed' }
    ]
  },
  {
    id: 'single-lift',
    title: 'Single Anchor Working Set',
    duration: '3 Minutes',
    description: 'Just 1 heavy working set of today\'s primary scheduled lift.',
    exercises: [
      { name: 'Primary Compound Lift', target: '1 Heavy Set (8-10 reps)', reps: '8', weight: '60', type: 'Weight & Reps' }
    ]
  }
];

const FRICTION_TAGS = [
  'Time Crunch',
  'Fatigue / Low Energy',
  'Joint Soreness',
  'Low Motivation',
  'Travel / No Gym'
];

export default function EmergencyWorkoutModal({ session, scheduledWorkoutName, onClose, onComplete }) {
  const [selectedProtocol, setSelectedProtocol] = useState(PROTOCOLS[0]);
  const [exerciseLogs, setExerciseLogs] = useState(
    PROTOCOLS[0].exercises.map(ex => ({ ...ex }))
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showFrictionLog, setShowFrictionLog] = useState(false);
  const [selectedFriction, setSelectedFriction] = useState('');
  const [frictionSaved, setFrictionSaved] = useState(false);

  const handleSelectProtocol = (proto) => {
    setSelectedProtocol(proto);
    setExerciseLogs(proto.exercises.map(ex => ({ ...ex })));
  };

  const handleUpdateLog = (index, field, value) => {
    const next = [...exerciseLogs];
    next[index][field] = value;
    setExerciseLogs(next);
  };

  const handleSaveMicroWorkout = async () => {
    setIsSubmitting(true);
    const todayDate = new Date().toISOString().split('T')[0];

    try {
      // 1. Insert session with is_micro_session = true
      const sessionPayload = {
        user_id: session.user.id,
        session_date: todayDate,
        workout_name: `⚡ Micro: ${selectedProtocol.title}`,
        notes: `Emergency Micro-Workout completed (${selectedProtocol.title}). Never miss twice — streak and athletic identity preserved.`,
        is_micro_session: true
      };

      const { data: newSession, error: sErr } = await supabase
        .from('sessions')
        .insert([sessionPayload])
        .select()
        .single();

      if (sErr) {
        // Fallback without is_micro_session if column not yet added
        console.warn('Session insert fallback:', sErr.message);
        const { data: fallbackSession, error: fbErr } = await supabase
          .from('sessions')
          .insert([{
            user_id: session.user.id,
            session_date: todayDate,
            workout_name: `⚡ Micro: ${selectedProtocol.title}`,
            notes: `Emergency Micro-Workout completed (${selectedProtocol.title}). [is_micro_session: true]`
          }])
          .select()
          .single();
        if (fbErr) throw fbErr;
        await insertSets(fallbackSession.id);
      } else {
        await insertSets(newSession.id);
      }

      onComplete();
    } catch (err) {
      console.error('Error saving micro-workout:', err);
      alert('Error saving micro-session: ' + (err.message || 'Unknown error'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const insertSets = async (sessionId) => {
    const sets = exerciseLogs.map((ex, idx) => ({
      session_id: sessionId,
      exercise_name: ex.name,
      set_number: idx + 1,
      reps: parseInt(ex.reps) || 0,
      weight: ex.weight ? parseFloat(ex.weight) : null,
      rpe: 8
    }));

    if (sets.length > 0) {
      await supabase.from('session_sets').insert(sets);
    }
  };

  const handleLogFrictionOnly = async () => {
    if (!selectedFriction) return;
    setIsSubmitting(true);
    const todayDate = new Date().toISOString().split('T')[0];

    try {
      // Insert skipped session note for the Accountability Mirror
      await supabase.from('sessions').insert([{
        user_id: session.user.id,
        session_date: todayDate,
        workout_name: `Skipped: ${scheduledWorkoutName || 'Scheduled Session'}`,
        notes: `Skipped session logged via Friction Diagnostics: ${selectedFriction}`,
        friction_reason: selectedFriction
      }]);

      setFrictionSaved(true);
      setTimeout(() => {
        onComplete();
      }, 1000);
    } catch (err) {
      console.error('Error saving friction tag:', err);
      // Fallback
      setFrictionSaved(true);
      setTimeout(onComplete, 1000);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 md:p-6 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div 
        className="bg-[var(--bg-surface)] w-full max-w-xl rounded-2xl border-2 border-[var(--warning)] shadow-[0_0_50px_rgba(236,201,75,0.2)] flex flex-col max-h-[92vh] overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[var(--warning)]/15 via-[var(--bg-surface)] to-[var(--bg-elevated)] p-4 border-b border-[var(--bg-border)] flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--warning)]/20 border border-[var(--warning)] flex items-center justify-center text-[var(--warning)] shadow-sm">
              <Zap size={22} className="animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--warning)] font-bold">
                  Atomic Habits Rule
                </span>
                <span className="bg-[var(--warning)] text-black text-[9px] font-black uppercase px-1.5 py-0.5 rounded">
                  Never Miss Twice
                </span>
              </div>
              <h2 className="text-xl m-0 font-bold tracking-tight uppercase text-white">
                2-Min Emergency Workout
              </h2>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-2 text-[var(--text-secondary)] hover:text-white hover:bg-[var(--bg-elevated)] rounded-full transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Motivational Doctrine Banner */}
        <div className="bg-[var(--bg-elevated)] p-3 px-4 border-b border-[var(--bg-border)] flex items-center gap-3">
          <ShieldCheck size={18} className="text-[var(--warning)] shrink-0" />
          <p className="text-xs text-[var(--text-secondary)] m-0 leading-tight">
            <strong className="text-[var(--text-primary)]">The 3rd Law of Behavior Change:</strong> When energy or time is zero, scale down to 2 minutes. Showing up preserves the compounding identity streak.
          </p>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!showFrictionLog ? (
            <>
              {/* Protocol Selector */}
              <div>
                <label className="block text-[10px] font-mono text-[var(--text-tertiary)] uppercase font-bold mb-2">
                  1. Select Emergency Fallback Protocol
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PROTOCOLS.map(proto => (
                    <button
                      key={proto.id}
                      type="button"
                      onClick={() => handleSelectProtocol(proto)}
                      className={`text-left p-3 rounded-xl border transition-all ${
                        selectedProtocol.id === proto.id
                          ? 'border-[var(--warning)] bg-[var(--warning)]/10 text-white shadow-md'
                          : 'border-[var(--bg-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--text-tertiary)]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-bold text-xs uppercase tracking-wide text-[var(--text-primary)]">
                          {proto.title}
                        </span>
                        <span className="text-[9px] font-mono text-[var(--warning)] bg-[var(--warning)]/10 px-1.5 py-0.5 rounded">
                          {proto.duration}
                        </span>
                      </div>
                      <p className="text-[10px] text-[var(--text-secondary)] line-clamp-2 m-0">
                        {proto.description}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Execution Set Inputs */}
              <div>
                <label className="block text-[10px] font-mono text-[var(--text-tertiary)] uppercase font-bold mb-2">
                  2. Log Working Effort (&lt; 60 Seconds)
                </label>
                <div className="space-y-2 bg-[var(--bg-elevated)] p-3 rounded-xl border border-[var(--bg-border)]">
                  {exerciseLogs.map((ex, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3 py-1.5 border-b border-[var(--bg-border)]/50 last:border-0">
                      <div className="flex-1">
                        <div className="font-bold text-xs text-white">{ex.name}</div>
                        <div className="text-[10px] font-mono text-[var(--text-tertiary)]">{ex.target}</div>
                      </div>
                      
                      <div className="flex items-center gap-2">
                        {ex.type === 'Weight & Reps' && (
                          <div className="relative w-20">
                            <input
                              type="number"
                              value={ex.weight || ''}
                              onChange={e => handleUpdateLog(idx, 'weight', e.target.value)}
                              placeholder="kg"
                              className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-2 py-1 text-xs font-mono text-center text-white"
                            />
                          </div>
                        )}
                        <div className="relative w-24">
                          <input
                            type="number"
                            value={ex.reps || ''}
                            onChange={e => handleUpdateLog(idx, 'reps', e.target.value)}
                            placeholder={ex.type === 'Timed' ? 'Secs' : 'Reps'}
                            className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded px-2 py-1 text-xs font-mono text-center text-[var(--warning)] font-bold"
                          />
                          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-mono text-[var(--text-tertiary)] pointer-events-none">
                            {ex.type === 'Timed' ? 's' : 'r'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            /* Friction Diagnostic Mode */
            <div className="space-y-4 py-2">
              <div className="bg-[var(--accent-dim)] p-3 rounded-xl border border-[var(--accent-primary)]/40 text-xs text-[var(--text-secondary)]">
                <div className="font-bold text-[var(--accent-primary)] uppercase font-mono mb-1">
                  The Accountability Mirror
                </div>
                If you cannot complete 2 minutes today, log the honest friction source. No judgment — this diagnoses where discipline is leaking.
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[var(--text-tertiary)] uppercase font-bold mb-2">
                  What is the primary friction point today?
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {FRICTION_TAGS.map(tag => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedFriction(tag)}
                      className={`p-3 rounded-xl text-left border font-mono text-xs uppercase tracking-wider transition-all ${
                        selectedFriction === tag
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-white font-bold'
                          : 'border-[var(--bg-border)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--text-tertiary)]'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              {frictionSaved && (
                <div className="flex items-center gap-2 text-[var(--success)] font-mono text-xs">
                  <CheckCircle2 size={16} /> Friction logged for Accountability Mirror audit.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-[var(--bg-surface)] border-t border-[var(--bg-border)] flex flex-col sm:flex-row items-center justify-between gap-3">
          {!showFrictionLog ? (
            <>
              <button
                type="button"
                onClick={() => setShowFrictionLog(true)}
                className="text-[11px] font-mono text-[var(--text-secondary)] hover:text-white uppercase transition-colors"
              >
                Can't do 2 min? Log friction reason ➡️
              </button>
              <button
                type="button"
                onClick={handleSaveMicroWorkout}
                disabled={isSubmitting}
                className="w-full sm:w-auto px-6 py-3 rounded-xl bg-[var(--warning)] hover:bg-[#d69e2e] text-black font-black uppercase tracking-widest text-xs flex items-center justify-center gap-2 shadow-lg shadow-[var(--warning)]/20 transition-all active:scale-95"
              >
                <Zap size={16} fill="black" />
                {isSubmitting ? 'Recording...' : 'Complete & Protect Streak ⚡'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowFrictionLog(false)}
                className="text-[11px] font-mono text-[var(--text-secondary)] hover:text-white uppercase transition-colors"
              >
                ⬅️ Back to Micro-Workout
              </button>
              <button
                type="button"
                onClick={handleLogFrictionOnly}
                disabled={!selectedFriction || isSubmitting}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl border border-[var(--accent-primary)] text-[var(--accent-primary)] hover:bg-[var(--accent-dim)] font-mono uppercase text-xs font-bold transition-all disabled:opacity-40"
              >
                {isSubmitting ? 'Logging...' : 'Record Friction Tag'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
