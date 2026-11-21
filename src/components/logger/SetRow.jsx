import { useState, useRef, useEffect } from 'react';
import { Trash2, Copy, Zap, Check } from 'lucide-react';

const COMMON_RPES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];

export default function SetRow({ set, isNewPR, trackingType, ghostSet, onChange, onRemove, onMatchPrev }) {
  const isTimed = trackingType === 'Timed';
  const isRepsOnly = trackingType === 'Reps Only';
  const [showRpePicker, setShowRpePicker] = useState(false);
  const rpeRef = useRef(null);

  // Close RPE dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e) {
      if (rpeRef.current && !rpeRef.current.contains(e.target)) {
        setShowRpePicker(false);
      }
    }
    if (showRpePicker) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showRpePicker]);

  const handleMatch = () => {
    if (onMatchPrev) {
      onMatchPrev();
    } else if (ghostSet) {
      if (ghostSet.weight !== undefined && ghostSet.weight !== '') onChange('weight', ghostSet.weight);
      if (ghostSet.reps !== undefined && ghostSet.reps !== '') onChange('reps', ghostSet.reps);
      if (ghostSet.rpe !== undefined && ghostSet.rpe !== '') onChange('rpe', ghostSet.rpe);
    }
  };

  const getRpeColor = (rpeValue) => {
    const val = Number(rpeValue);
    if (!val) return 'text-[var(--text-tertiary)]';
    if (val <= 7) return 'text-[var(--success)] border-[var(--success)]/40 bg-[var(--success)]/10';
    if (val <= 8.5) return 'text-[var(--warning)] border-[var(--warning)]/40 bg-[var(--warning)]/10';
    return 'text-[var(--accent-primary)] border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10';
  };

  const hasGhostValues = ghostSet && (ghostSet.weight || ghostSet.reps);
  const isMatched = ghostSet && (
    (!ghostSet.weight || String(set.weight) === String(ghostSet.weight)) &&
    (!ghostSet.reps || String(set.reps) === String(ghostSet.reps)) &&
    (set.weight || set.reps)
  );

  return (
    <div className={`grid grid-cols-12 gap-1.5 sm:gap-2 items-center mb-2 px-1 py-1 rounded relative transition-all ${
      isNewPR ? 'bg-[var(--accent-dim)] border border-[var(--accent-primary)] shadow-sm' : ''
    }`}>
      {/* Set Number */}
      <div className="col-span-1 sm:col-span-1 text-center font-mono text-xs text-[var(--text-secondary)] font-bold">
        {set.set_number}
      </div>
      
      {isTimed ? (
        <div className="col-span-5 sm:col-span-6">
          <div className="relative">
            <input 
              type="number" 
              inputMode="numeric"
              value={set.reps} // Use reps field for seconds
              onChange={(e) => onChange('reps', e.target.value)}
              placeholder={ghostSet?.reps ? `${ghostSet.reps}` : '0'}
              className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded p-2 text-center font-mono text-sm sm:text-base text-[var(--text-primary)] placeholder-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent-primary)] pr-10"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-[var(--text-tertiary)] uppercase pointer-events-none">
              Secs
            </span>
          </div>
        </div>
      ) : isRepsOnly ? (
        <>
          <div className="col-span-2 sm:col-span-3">
            <div className="w-full bg-[var(--bg-elevated)] border border-[var(--bg-border)] rounded p-2 text-center font-mono text-xs text-[var(--text-tertiary)] uppercase flex items-center justify-center h-[38px] sm:h-[42px]">
              BW
            </div>
          </div>
          
          <div className="col-span-3 sm:col-span-3">
            <input 
              type="number" 
              inputMode="numeric"
              value={set.reps}
              onChange={(e) => onChange('reps', e.target.value)}
              placeholder={ghostSet?.reps ? `${ghostSet.reps}` : '0'}
              className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded p-2 text-center font-mono text-sm sm:text-base text-[var(--text-primary)] placeholder-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>
        </>
      ) : (
        <>
          {/* Weight Input with Ghost Value Placeholder */}
          <div className="col-span-3 sm:col-span-3">
            <input 
              type="number" 
              step="any"
              inputMode="decimal"
              value={set.weight}
              onChange={(e) => onChange('weight', e.target.value)}
              placeholder={ghostSet?.weight ? `${ghostSet.weight}` : '0'}
              className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded p-2 text-center font-mono text-sm sm:text-base text-[var(--text-primary)] placeholder-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>
          
          {/* Reps Input with Ghost Value Placeholder */}
          <div className="col-span-2 sm:col-span-3">
            <input 
              type="number" 
              inputMode="numeric"
              value={set.reps}
              onChange={(e) => onChange('reps', e.target.value)}
              placeholder={ghostSet?.reps ? `${ghostSet.reps}` : '0'}
              className="w-full bg-[var(--bg-base)] border border-[var(--bg-border)] rounded p-2 text-center font-mono text-sm sm:text-base text-[var(--text-primary)] placeholder-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>
        </>
      )}
      
      {/* 1-Tap Inline RPE Selector */}
      <div className="col-span-2 sm:col-span-2 relative" ref={rpeRef}>
        <button
          type="button"
          onClick={() => setShowRpePicker(!showRpePicker)}
          className={`w-full h-[38px] sm:h-[42px] border rounded font-mono text-xs sm:text-sm font-bold flex items-center justify-center transition-all ${
            set.rpe ? getRpeColor(set.rpe) : 'bg-[var(--bg-base)] border-[var(--bg-border)] text-[var(--text-secondary)] hover:border-[var(--info)]'
          }`}
          title="1-Tap RPE Selector"
        >
          {set.rpe ? `RPE ${set.rpe}` : (ghostSet?.rpe ? `~${ghostSet.rpe}` : 'RPE')}
        </button>

        {showRpePicker && (
          <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-1 z-30 bg-[var(--bg-surface)] border-2 border-[var(--bg-border)] rounded-xl shadow-2xl p-2 w-56 animate-in zoom-in-95 duration-150">
            <div className="text-[9px] font-mono text-[var(--text-tertiary)] uppercase text-center mb-1.5 font-bold">
              Rate of Perceived Exertion (RPE)
            </div>
            <div className="grid grid-cols-3 gap-1">
              {COMMON_RPES.map((val) => {
                const colorClass = val <= 7 
                  ? 'hover:bg-[var(--success)]/20 hover:text-[var(--success)] border-[var(--success)]/30'
                  : val <= 8.5
                  ? 'hover:bg-[var(--warning)]/20 hover:text-[var(--warning)] border-[var(--warning)]/30'
                  : 'hover:bg-[var(--accent-primary)]/20 hover:text-[var(--accent-primary)] border-[var(--accent-primary)]/30';
                return (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      onChange('rpe', val);
                      setShowRpePicker(false);
                    }}
                    className={`py-1.5 text-xs font-mono font-bold rounded border bg-[var(--bg-elevated)] transition-colors ${
                      Number(set.rpe) === val ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]' : colorClass
                    }`}
                  >
                    {val}
                  </button>
                );
              })}
            </div>
            <div className="flex justify-between items-center mt-2 pt-1 border-t border-[var(--bg-border)] px-1">
              <button
                type="button"
                onClick={() => {
                  onChange('rpe', '');
                  setShowRpePicker(false);
                }}
                className="text-[10px] font-mono text-[var(--text-tertiary)] hover:text-white uppercase"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setShowRpePicker(false)}
                className="text-[10px] font-mono text-[var(--info)] uppercase font-bold"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 1-Tap "Match Prev" Button + Delete Row */}
      <div className="col-span-4 sm:col-span-3 flex items-center justify-end gap-1">
        {hasGhostValues && (
          <button
            type="button"
            onClick={handleMatch}
            className={`px-2 py-1.5 text-[10px] font-mono rounded font-bold uppercase transition-all flex items-center gap-1 ${
              isMatched 
                ? 'bg-[var(--success)]/10 text-[var(--success)] border border-[var(--success)]/30' 
                : 'bg-[var(--bg-elevated)] border border-[var(--bg-border)] text-[var(--text-secondary)] hover:text-white hover:border-[var(--accent-primary)] hover:bg-[var(--accent-dim)]'
            }`}
            title="1-Tap: Copy last week's logged numbers"
          >
            {isMatched ? (
              <>
                <Check size={11} /> Matched
              </>
            ) : (
              <>
                <Zap size={11} className="text-[var(--warning)]" />
                <span>Prev</span>
              </>
            )}
          </button>
        )}

        <button 
          type="button"
          onClick={onRemove} 
          className="text-[var(--text-secondary)] hover:text-[var(--accent-primary)] p-1.5 transition-colors"
          title="Delete Set"
        >
          <Trash2 size={15} />
        </button>
      </div>
      
      {/* New PR Badge */}
      {isNewPR && (
        <div className="absolute -top-2 -right-1 bg-[var(--accent-primary)] text-white text-[8px] font-mono font-bold uppercase px-1.5 py-0.5 rounded shadow-lg animate-bounce">
          PR 🔴
        </div>
      )}
    </div>
  );
}
