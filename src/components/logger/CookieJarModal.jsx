import { useState, useEffect } from 'react';
import { X, Flame, Trophy, Calendar, Sparkles, Plus, Check, ShieldAlert } from 'lucide-react';
import { GOGGINS_PRIMERS } from '../../utils/overloadEngine';
import { supabase } from '../../supabaseClient';

export default function CookieJarModal({ session, activeExerciseId, activeExerciseName, onClose, onSelectPrime }) {
  const [activeTab, setActiveTab] = useState(activeExerciseId ? 'exercise' : 'all');
  const [quoteIndex, setQuoteIndex] = useState(0);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingSetId, setEditingSetId] = useState(null);
  const [tempNote, setTempNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    fetchGloryVaultRecords();
  }, [session, activeTab, activeExerciseId]);

  const fetchGloryVaultRecords = async () => {
    setLoading(true);
    try {
      // Fetch user sessions
      const { data: userSessions } = await supabase
        .from('sessions')
        .select('id, session_date')
        .eq('user_id', session.user.id);

      if (!userSessions || userSessions.length === 0) {
        setLoading(false);
        return;
      }

      const sessionDateMap = {};
      userSessions.forEach(s => sessionDateMap[s.id] = s.session_date);
      const sessionIds = userSessions.map(s => s.id);

      let query = supabase
        .from('session_sets')
        .select('*, exercises(tracking_type, muscle_group)')
        .in('session_id', sessionIds)
        .order('created_at', { ascending: false });

      if (activeTab === 'exercise' && activeExerciseId) {
        query = query.eq('exercise_id', activeExerciseId);
      }

      const { data: sets } = await query;

      if (sets) {
        // Group by exercise and calculate breakthrough PRs
        const prMap = {};
        
        sets.forEach(set => {
          const key = set.exercise_name || set.exercise_id;
          const trackingType = set.exercises?.tracking_type || 'Weight & Reps';
          let score = 0;
          let displayValue = '';

          if (trackingType === 'Timed') {
            if (!set.reps) return;
            score = Number(set.reps);
            displayValue = `${score}s hold`;
          } else if (trackingType === 'Reps Only') {
            if (!set.reps) return;
            score = Number(set.reps);
            displayValue = `BW × ${score} reps`;
          } else {
            if (!set.weight || !set.reps) return;
            score = Number(set.weight) * Number(set.reps);
            displayValue = `${set.weight} kg × ${set.reps} reps`;
          }

          const est1RM = set.weight && set.reps && Number(set.reps) > 1 
            ? Math.round(Number(set.weight) * (1 + Number(set.reps) / 30))
            : set.weight;

          const date = sessionDateMap[set.session_id] || set.created_at?.split('T')[0] || 'Previous';

          // Keep all top performances or any with personal notes
          if (!prMap[key] || score > prMap[key].score || set.pr_notes) {
            prMap[key] = {
              id: set.id,
              exercise_name: set.exercise_name,
              muscle_group: set.exercises?.muscle_group || 'Compound',
              tracking_type: trackingType,
              weight: set.weight,
              reps: set.reps,
              rpe: set.rpe,
              displayValue,
              score,
              est1RM,
              date,
              pr_notes: set.pr_notes || (set.notes ? set.notes : null)
            };
          }
        });

        setRecords(Object.values(prMap).sort((a, b) => b.score - a.score));
      }
    } catch (err) {
      console.error('Glory Vault fetch error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSavePrNote = async (setId) => {
    if (!setId) return;
    setSavingNote(true);
    try {
      // Attempt update on session_sets
      const { error } = await supabase
        .from('session_sets')
        .update({ pr_notes: tempNote })
        .eq('id', setId);

      if (error) {
        console.warn('DB might lack pr_notes column, saving locally:', error.message);
      }
      
      // Update local state regardless
      setRecords(prev => prev.map(r => r.id === setId ? { ...r, pr_notes: tempNote } : r));
      setEditingSetId(null);
      setTempNote('');
    } catch (err) {
      console.error('Note save error:', err);
    } finally {
      setSavingNote(false);
    }
  };

  const currentQuote = GOGGINS_PRIMERS[quoteIndex % GOGGINS_PRIMERS.length];

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 md:p-6 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div 
        className="bg-[var(--bg-surface)] w-full max-w-2xl rounded-2xl border-2 border-[var(--accent-primary)] shadow-[0_0_50px_rgba(229,62,62,0.25)] flex flex-col max-h-[90vh] overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[var(--accent-dim)] via-[var(--bg-surface)] to-[var(--bg-elevated)] p-4 border-b border-[var(--bg-border)] flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)] flex items-center justify-center text-[var(--accent-primary)] shadow-sm">
              <Flame size={22} className="animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono uppercase tracking-[0.25em] text-[var(--accent-primary)] font-bold">
                  David Goggins Glory Vault
                </span>
                <span className="bg-[var(--accent-primary)] text-white text-[9px] font-bold uppercase px-1.5 py-0.5 rounded">
                  Cookie Jar
                </span>
              </div>
              <h2 className="text-xl m-0 font-bold tracking-wider uppercase text-[var(--text-primary)]">
                The Cookie Jar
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

        {/* Goggins Mindset Priming Card */}
        <div className="bg-[var(--bg-elevated)]/70 p-4 border-b border-[var(--bg-border)] relative overflow-hidden">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-medium italic text-[var(--text-primary)] leading-relaxed m-0">
                "{currentQuote.quote}"
              </p>
              <div className="flex items-center gap-2 pt-1">
                <span className="text-[10px] font-mono text-[var(--accent-primary)] uppercase font-bold">
                  — {currentQuote.author}
                </span>
                <span className="text-[10px] font-mono text-[var(--text-tertiary)] uppercase">
                  ({currentQuote.context})
                </span>
              </div>
            </div>
            <button 
              onClick={() => setQuoteIndex(prev => prev + 1)}
              className="text-[10px] font-mono uppercase px-2 py-1 bg-[var(--bg-surface)] border border-[var(--bg-border)] hover:border-[var(--accent-primary)] text-[var(--text-secondary)] hover:text-white rounded shrink-0 transition-colors"
              title="Next Mindset Primer"
            >
              Rotate 🔄
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-[var(--bg-border)] px-4 bg-[var(--bg-surface)]">
          {activeExerciseId && (
            <button
              onClick={() => setActiveTab('exercise')}
              className={`py-3 px-4 font-mono text-xs uppercase tracking-wider font-bold border-b-2 transition-colors ${
                activeTab === 'exercise'
                  ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-white'
              }`}
            >
              {activeExerciseName || 'Current Movement'} PRs
            </button>
          )}
          <button
            onClick={() => setActiveTab('all')}
            className={`py-3 px-4 font-mono text-xs uppercase tracking-wider font-bold border-b-2 transition-colors ${
              activeTab === 'all'
                ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-white'
            }`}
          >
            All Breakthrough PRs
          </button>
        </div>

        {/* Content List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="py-12 text-center font-mono text-sm text-[var(--text-secondary)] animate-pulse">
              Reaching into the Cookie Jar...
            </div>
          ) : records.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <ShieldAlert size={36} className="mx-auto text-[var(--text-secondary)]" />
              <p className="text-sm text-[var(--text-secondary)] font-mono uppercase tracking-wide">
                No conquered PRs stored yet. Today is day one. Go earn your first cookie.
              </p>
            </div>
          ) : (
            records.map((rec) => (
              <div 
                key={rec.id || rec.exercise_name}
                className="bg-[var(--bg-elevated)] border border-[var(--bg-border)] hover:border-[var(--accent-primary)]/50 rounded-xl p-3.5 transition-all space-y-2.5"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="m-0 font-bold text-base tracking-wide text-white">
                        {rec.exercise_name}
                      </h4>
                      <span className="text-[9px] font-mono uppercase bg-[var(--bg-surface)] text-[var(--accent-primary)] px-2 py-0.5 rounded border border-[var(--bg-border)]">
                        {rec.muscle_group}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-[11px] font-mono text-[var(--text-secondary)]">
                      <span className="flex items-center gap-1">
                        <Calendar size={12} /> {rec.date}
                      </span>
                      {rec.est1RM && (
                        <span>Est 1RM: <strong className="text-[var(--text-primary)]">{rec.est1RM} kg</strong></span>
                      )}
                      {rec.rpe && (
                        <span>RPE: <strong className="text-[var(--warning)]">{rec.rpe}</strong></span>
                      )}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="font-mono font-black text-lg text-[var(--warning)] tracking-tight">
                      {rec.displayValue}
                    </div>
                    <span className="text-[9px] font-mono text-[var(--text-tertiary)] uppercase">Conquered</span>
                  </div>
                </div>

                {/* Conquered Mental Note */}
                <div className="bg-[var(--bg-surface)] p-2.5 rounded-lg border border-[var(--bg-border)]/60 text-xs">
                  {editingSetId === rec.id ? (
                    <div className="space-y-2">
                      <textarea
                        value={tempNote}
                        onChange={e => setTempNote(e.target.value)}
                        placeholder="What mental barrier did you break to lock out this set?"
                        className="w-full bg-[var(--bg-elevated)] border border-[var(--bg-border)] rounded p-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] min-h-[60px]"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => setEditingSetId(null)}
                          className="px-2 py-1 text-[10px] font-mono uppercase text-[var(--text-secondary)] hover:text-white"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={() => handleSavePrNote(rec.id)}
                          disabled={savingNote}
                          className="iron-button-primary px-3 py-1 text-[10px] font-mono uppercase flex items-center gap-1"
                        >
                          <Check size={12} /> {savingNote ? 'Saving...' : 'Save Note'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="italic text-[var(--text-secondary)] font-mono text-[11px]">
                        {rec.pr_notes ? (
                          <span>"{rec.pr_notes}"</span>
                        ) : (
                          <span className="text-[var(--text-tertiary)]">
                            No mental conquest note added yet.
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => {
                          setEditingSetId(rec.id);
                          setTempNote(rec.pr_notes || '');
                        }}
                        className="text-[10px] font-mono text-[var(--accent-primary)] hover:underline shrink-0 uppercase"
                      >
                        {rec.pr_notes ? 'Edit Note' : '+ Add Note'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Action */}
        <div className="p-4 bg-[var(--bg-surface)] border-t border-[var(--bg-border)] flex items-center justify-between gap-3">
          <p className="text-[11px] font-mono text-[var(--text-secondary)] m-0">
            Remind yourself who you are before you touch the bar.
          </p>
          <button
            onClick={() => {
              if (onSelectPrime) onSelectPrime();
              onClose();
            }}
            className="iron-button-primary uppercase tracking-widest text-xs px-5 py-2.5 flex items-center gap-2 shadow-lg shadow-[var(--accent-primary)]/20"
          >
            <Flame size={16} /> Prime Mindset & Attack Set
          </button>
        </div>
      </div>
    </div>
  );
}
