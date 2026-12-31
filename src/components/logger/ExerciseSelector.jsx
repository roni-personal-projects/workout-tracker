import { useState, useEffect } from 'react';
import { supabase } from '../../supabaseClient';
import { Search, X, Check } from 'lucide-react';

export default function ExerciseSelector({ session, onSelect, onClose, multiSelect = false, selectedIds = [], onSelectMultiple }) {
  const [exercises, setExercises] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState([]);

  useEffect(() => {
    fetchExercises();
  }, []);

  const fetchExercises = async () => {
    setLoading(true);
    const { data } = await supabase
      .from('exercises')
      .select('*')
      .eq('user_id', session.user.id)
      .order('name');
    
    if (data) setExercises(data);
    setLoading(false);
  };

  const filtered = exercises.filter(ex => 
    ex.name.toLowerCase().includes(search.toLowerCase())
  );

  const existingSet = new Set(selectedIds);
  const pickedSet = new Set(picked.map(ex => ex.id));

  const togglePick = (ex) => {
    if (existingSet.has(ex.id)) return;
    setPicked(prev =>
      prev.some(p => p.id === ex.id)
        ? prev.filter(p => p.id !== ex.id)
        : [...prev, ex]
    );
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4">
      <div className="bg-[var(--bg-surface)] border border-[var(--bg-border)] rounded-lg w-full max-w-md max-h-[80vh] flex flex-col">
        <div className="p-4 border-b border-[var(--bg-border)] flex justify-between items-center">
          <h3 className="font-bold text-xl uppercase m-0">{multiSelect ? 'Add Exercises' : 'Add Exercise'}</h3>
          <button onClick={onClose} className="text-[var(--text-secondary)] hover:text-white">
            <X size={20} />
          </button>
        </div>
        
        <div className="p-4 border-b border-[var(--bg-border)]">
          <div className="relative">
            <Search className="absolute left-3 top-3 text-[var(--text-secondary)]" size={18} />
            <input 
              type="text" 
              placeholder="Search exercises..." 
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-9 py-2.5 bg-[var(--bg-base)] border border-[var(--bg-border)] rounded text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
              autoFocus
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-2.5 p-0.5 text-[var(--text-secondary)] hover:text-white"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="text-center py-8 text-[var(--text-secondary)] font-mono text-sm animate-pulse">Loading...</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-8 text-[var(--text-secondary)] font-mono text-sm">No exercises found.</div>
          ) : (
            <div className="space-y-1">
              {filtered.map(ex => {
                const isAdded = multiSelect && existingSet.has(ex.id);
                const isPicked = multiSelect && pickedSet.has(ex.id);
                return (
                  <button
                    key={ex.id}
                    type="button"
                    disabled={isAdded}
                    onClick={() => (multiSelect ? togglePick(ex) : onSelect(ex))}
                    className={`w-full text-left p-3 rounded border flex justify-between items-center gap-2 transition-colors ${
                      isAdded
                        ? 'opacity-45 border-transparent cursor-not-allowed'
                        : isPicked
                        ? 'bg-[var(--accent-dim)] border-[var(--accent-primary)]/50'
                        : 'border-transparent hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {multiSelect && (
                        <span className={`w-4 h-4 rounded border shrink-0 flex items-center justify-center ${
                          isPicked
                            ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-white'
                            : 'border-[var(--bg-border)] bg-[var(--bg-base)]'
                        }`}>
                          {(isPicked || isAdded) && <Check size={11} strokeWidth={3} />}
                        </span>
                      )}
                      <span className="font-bold truncate">{ex.name}</span>
                    </div>
                    <span className="text-[10px] font-mono uppercase text-[var(--text-secondary)] shrink-0">
                      {isAdded ? 'Added' : ex.muscle_group}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {multiSelect && (
          <div className="p-3 border-t border-[var(--bg-border)] flex items-center justify-between gap-2 bg-[var(--bg-elevated)]">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs font-mono uppercase text-[var(--text-secondary)] hover:text-white transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={picked.length === 0}
              onClick={() => onSelectMultiple?.(picked)}
              className="iron-button-primary py-2 px-4 text-xs font-mono uppercase disabled:opacity-40 disabled:pointer-events-none"
            >
              Add {picked.length} Exercise{picked.length === 1 ? '' : 's'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
