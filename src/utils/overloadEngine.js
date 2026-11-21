/**
 * IronLog Behavioral & Progressive Overload Engine
 * Foundations:
 * - Atomic Habits (James Clear): 1% micro-progression, Make it Easy (frictionless ghost sets), Never Miss Twice (emergency workouts)
 * - The Slight Edge (Jeff Olson): Compounding volume, consistent daily discipline vs exponential results
 * - Can't Hurt Me (David Goggins): The Cookie Jar (PR Glory Vault) & The Accountability Mirror (unfiltered execution)
 */

export const PHYSICAL_MILESTONES = [
  { minKg: 0, maxKg: 500, name: 'Grand Piano / Heavy Motorcycle', weightKg: 500, icon: '🏍️' },
  { minKg: 500, maxKg: 1200, name: 'Mid-Sized Hatchback Car', weightKg: 1200, icon: '🚗' },
  { minKg: 1200, maxKg: 2500, name: 'Heavy-Duty 4x4 Truck', weightKg: 2500, icon: '🛻' },
  { minKg: 2500, maxKg: 5000, name: 'Adult African Bush Elephant', weightKg: 5000, icon: '🐘' },
  { minKg: 5000, maxKg: 15000, name: 'City Transit Bus', weightKg: 15000, icon: '🚌' },
  { minKg: 15000, maxKg: 25000, name: 'Space Shuttle Solid Rocket Booster', weightKg: 25000, icon: '🚀' },
  { minKg: 25000, maxKg: 45000, name: 'Boeing 737 Airliner Fuselage', weightKg: 45000, icon: '✈️' },
  { minKg: 45000, maxKg: 70000, name: 'M1 Abrams Battle Tank', weightKg: 70000, icon: '🛡️' },
  { minKg: 70000, maxKg: 150000, name: 'Fully Grown Blue Whale', weightKg: 150000, icon: '🐋' },
  { minKg: 150000, maxKg: 450000, name: 'The International Space Station (ISS)', weightKg: 450000, icon: '🛰️' },
  { minKg: 450000, maxKg: 1000000, name: 'Fully Loaded Freight Train', weightKg: 1000000, icon: '🚂' }
];

export const GOGGINS_PRIMERS = [
  {
    quote: "When you think you're done, you're only at 40% of what your body is capable of. Silence the voice that seeks comfort.",
    author: "David Goggins",
    context: "Can't Hurt Me — The 40% Rule"
  },
  {
    quote: "The Cookie Jar is your mental fortress. You built these PRs through suffering. Step up to the bar and take what's yours.",
    author: "David Goggins",
    context: "The Cookie Jar Philosophy"
  },
  {
    quote: "Most people quit at the first sign of pain. You didn't then, and you won't today. Face the weight.",
    author: "David Goggins",
    context: "Pre-Lift Callus"
  },
  {
    quote: "You have to build calluses on your brain just like how you build calluses on your hands.",
    author: "David Goggins",
    context: "Mental Resilience"
  },
  {
    quote: "Nobody is coming to save you. The iron doesn't care about your bad day. Execute.",
    author: "David Goggins",
    context: "The Accountability Mirror"
  }
];

export const HABIT_PRIMERS = [
  {
    quote: "You do not rise to the level of your goals. You fall to the level of your systems.",
    author: "James Clear",
    context: "Atomic Habits"
  },
  {
    quote: "Never miss twice. Missing once is an accident. Missing twice is the start of a new habit.",
    author: "James Clear",
    context: "The 2nd Law of Consistency"
  },
  {
    quote: "Simple disciplines repeated consistently over time compound into massive physical breakthroughs.",
    author: "Jeff Olson",
    context: "The Slight Edge"
  }
];

/**
 * Evaluates whether Double Progression is unlocked for an exercise
 * based on previous session logs and target rep ranges.
 */
export function evaluateDoubleProgression(exercise, previousSets = [], customRange = null) {
  const minReps = customRange?.min || exercise?.target_min_reps || exercise?.min_reps || 8;
  const maxReps = customRange?.max || exercise?.target_max_reps || exercise?.max_reps || 12;
  const trackingType = exercise?.tracking_type || 'Weight & Reps';
  const unit = localStorage.getItem('ironlog_unit') || 'kg';
  const increment = unit === 'lbs' ? 5 : 2.5;

  if (!previousSets || previousSets.length === 0) {
    return {
      hasHistory: false,
      unlocked: false,
      minReps,
      maxReps,
      microTargetText: 'First session — establish your baseline target today!',
      recommendation: null,
      prevSummary: null
    };
  }

  // Filter out empty sets
  const validSets = previousSets.filter(s => {
    if (trackingType === 'Weight & Reps') return s.reps && s.weight;
    return !!s.reps;
  });

  if (validSets.length === 0) {
    return {
      hasHistory: false,
      unlocked: false,
      minReps,
      maxReps,
      microTargetText: 'First session — establish your baseline target today!',
      recommendation: null,
      prevSummary: null
    };
  }

  // Find top set or average stats
  const topSet = [...validSets].sort((a, b) => {
    if (trackingType === 'Weight & Reps') {
      return (Number(b.weight) * Number(b.reps)) - (Number(a.weight) * Number(a.reps));
    }
    return Number(b.reps) - Number(a.reps);
  })[0];

  const prevWeight = Number(topSet.weight) || 0;
  const prevReps = Number(topSet.reps) || 0;
  const prevRpe = Number(topSet.rpe) || null;

  // Check Double Progression criterion:
  // All working sets hit the top of the rep range (reps >= maxReps) with RPE <= 8 (or RPE not recorded/<=8)
  const allHitTopRange = validSets.every(s => Number(s.reps) >= maxReps);
  const manageableRpe = validSets.every(s => !s.rpe || Number(s.rpe) <= 8);

  const isUnlocked = trackingType === 'Weight & Reps' && allHitTopRange && manageableRpe;

  let microTargetText = '';
  let recommendation = null;

  if (isUnlocked) {
    const nextWeight = prevWeight + increment;
    recommendation = {
      type: 'DOUBLE_PROGRESSION',
      suggestedWeight: nextWeight,
      suggestedReps: minReps,
      increment,
      message: `🎯 Double Progression Unlocked: +${increment} ${unit} recommended today! (${nextWeight} ${unit} × ${minReps} reps)`
    };
    microTargetText = `🎯 Unlocked! Step up to ${nextWeight} ${unit} × ${minReps}+ reps`;
  } else {
    if (trackingType === 'Weight & Reps') {
      const nextReps = prevReps + 1;
      const nextWeight = prevWeight + increment;
      microTargetText = `Beat Last Week: ${prevWeight} ${unit} × ${prevReps} reps (Target: ${nextReps} reps OR ${nextWeight} ${unit} × ${minReps} reps)`;
    } else if (trackingType === 'Reps Only') {
      const nextReps = prevReps + 1;
      microTargetText = `Beat Last Week: BW × ${prevReps} reps (Target: ${nextReps} reps)`;
    } else if (trackingType === 'Timed') {
      const nextSecs = prevReps + 5;
      microTargetText = `Beat Last Week: ${prevReps}s (Target: ${nextSecs}s / +5s)`;
    }
  }

  return {
    hasHistory: true,
    unlocked: isUnlocked,
    minReps,
    maxReps,
    microTargetText,
    recommendation,
    prevSets: validSets,
    topSet: {
      weight: prevWeight,
      reps: prevReps,
      rpe: prevRpe
    }
  };
}

/**
 * Formats ghost sets from the previous session to serve as frictionless placeholders.
 */
export function getGhostSet(previousSets = [], setNumber = 1) {
  if (!previousSets || previousSets.length === 0) return null;
  // Match set number or fall back to the last available set
  const match = previousSets.find(s => s.set_number === setNumber) || previousSets[previousSets.length - 1];
  if (!match) return null;
  return {
    weight: match.weight !== null && match.weight !== undefined ? String(match.weight) : '',
    reps: match.reps !== null && match.reps !== undefined ? String(match.reps) : '',
    rpe: match.rpe !== null && match.rpe !== undefined ? String(match.rpe) : ''
  };
}

/**
 * Calculates total volume (tonnage in kg or lbs) for a list of sets.
 */
export function calculateVolume(sets = []) {
  return sets.reduce((acc, s) => {
    const w = parseFloat(s.weight) || 0;
    const r = parseInt(s.reps) || 0;
    return acc + (w * r);
  }, 0);
}

/**
 * Translates abstract kilogram tonnage into memorable, visceral physical milestones.
 */
export function getPhysicalMilestone(totalKg = 0) {
  const kg = Math.max(0, Math.round(totalKg));
  
  // Find current and next milestone
  let currentMilestone = PHYSICAL_MILESTONES[0];
  let nextMilestone = PHYSICAL_MILESTONES[1];

  for (let i = 0; i < PHYSICAL_MILESTONES.length; i++) {
    if (kg >= PHYSICAL_MILESTONES[i].weightKg) {
      currentMilestone = PHYSICAL_MILESTONES[i];
      nextMilestone = PHYSICAL_MILESTONES[i + 1] || PHYSICAL_MILESTONES[i];
    }
  }

  const prevThreshold = currentMilestone.weightKg;
  const nextThreshold = nextMilestone.weightKg;
  const progressRatio = nextThreshold > prevThreshold
    ? Math.min(100, Math.max(0, Math.round(((kg - prevThreshold) / (nextThreshold - prevThreshold)) * 100)))
    : 100;

  // Generate visceral comparison examples
  let comparisonText = '';
  if (kg < 1200) {
    const count = (kg / 500).toFixed(1);
    comparisonText = `equivalent to moving ${count} Grand Pianos / Touring Motorcycles`;
  } else if (kg < 5000) {
    const cars = (kg / 1200).toFixed(1);
    comparisonText = `equivalent to lifting ${cars} mid-sized passenger cars`;
  } else if (kg < 25000) {
    const elephants = (kg / 5000).toFixed(1);
    const suvs = Math.round(kg / 2000);
    comparisonText = `equivalent to ${suvs} mid-sized SUVs or ${elephants} African Bull Elephants`;
  } else if (kg < 70000) {
    const planes = (kg / 45000).toFixed(1);
    const elephants = (kg / 5000).toFixed(1);
    comparisonText = `equivalent to ${elephants} African Bull Elephants or ${planes} Boeing 737 fuselage`;
  } else if (kg < 150000) {
    const tanks = (kg / 70000).toFixed(1);
    comparisonText = `equivalent to hoisting ${tanks} M1 Abrams Battle Tanks`;
  } else {
    const whales = (kg / 150000).toFixed(1);
    comparisonText = `equivalent to moving ${whales} Blue Whales of raw steel`;
  }

  return {
    totalKg: kg,
    currentMilestone,
    nextMilestone,
    progressPercentage: progressRatio,
    comparisonText,
    remainingToNextKg: Math.max(0, nextThreshold - kg)
  };
}
