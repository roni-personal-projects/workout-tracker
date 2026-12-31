import { toLocalDate } from './normalizer.js';

const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB safety limit
const ALLOWED_MEAL_TYPES = new Set(['breakfast', 'lunch', 'dinner', 'snack', 'unknown']);
const ALLOWED_CONFIDENCE = new Set(['high', 'medium', 'low']);
const MAX_BACKDATE_DAYS = 3;
const MEAL_LIMITS = { calories: 2500, protein_g: 150, carbs_g: 350, fat_g: 150 };
const MAX_TEMPLATE_MULTIPLIER = 6;

export function uint8ToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function getLocalHour(timestamp, timeZone = 'Asia/Kolkata') {
  const date = timestamp ? new Date(timestamp) : new Date();
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    hour12: false,
  }).format(date);
  return Number(hourStr) % 24;
}

export function defaultMealTypeByHour(hour) {
  if (hour >= 4 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 19) return 'snack';
  return 'dinner';
}

function round2(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.round(num * 100) / 100);
}

function sanitizeMealType(raw, fallbackHour) {
  const norm = String(raw || '').trim().toLowerCase();
  if (ALLOWED_MEAL_TYPES.has(norm) && norm !== 'unknown') return norm;
  return defaultMealTypeByHour(fallbackHour);
}

function isValidCalendarDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toISOString().slice(0, 10) === dateStr;
}

export function daysBetweenDates(dateA, dateB) {
  const [ya, ma, da] = dateA.split('-').map(Number);
  const [yb, mb, db] = dateB.split('-').map(Number);
  return Math.round((Date.UTC(ya, ma - 1, da) - Date.UTC(yb, mb - 1, db)) / 86400000);
}

function normKey(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function findTemplate(templates, ref) {
  const refId = String(ref?.id || '').trim();
  const refName = normKey(ref?.name);
  return (templates || []).find((t) => {
    if (refId && t.id === refId) return true;
    if (refName && normKey(t.name) === refName) return true;
    if (refName && Array.isArray(t.aliases) && t.aliases.some((a) => normKey(a) === refName)) {
      return true;
    }
    return false;
  });
}

// Compute meal totals deterministically in JS from DB templates + un-templated items[].
export function resolveMealMacros(parsed, templates = []) {
  const refs = Array.isArray(parsed.template_refs) ? parsed.template_refs : [];
  const items = Array.isArray(parsed.items) ? parsed.items : [];
  const usedTemplates = [];
  const unmatchedTemplates = [];
  const invalidMultipliers = [];
  const matchedKeys = new Map();

  let calories = 0;
  let protein_g = 0;
  let carbs_g = 0;
  let fat_g = 0;
  let fiber_g = 0;
  let sugar_g = 0;

  for (const ref of refs) {
    const tpl = findTemplate(templates, ref);
    if (!tpl) {
      unmatchedTemplates.push(String(ref?.name || ref?.id || 'unknown'));
      continue;
    }
    const mult = Number(ref?.multiplier ?? 1);
    if (!Number.isFinite(mult) || mult <= 0 || mult > MAX_TEMPLATE_MULTIPLIER) {
      invalidMultipliers.push(`${tpl.name} (x${ref?.multiplier})`);
      continue;
    }
    const scaledCal = (Number(tpl.calories) || 0) * mult;
    calories += scaledCal;
    protein_g += (Number(tpl.protein_g) || 0) * mult;
    carbs_g += (Number(tpl.carbs_g) || 0) * mult;
    fat_g += (Number(tpl.fat_g) || 0) * mult;
    fiber_g += (Number(tpl.fiber_g) || 0) * mult;
    sugar_g += (Number(tpl.sugar_g) || 0) * mult;
    usedTemplates.push(mult === 1 ? tpl.name : `${mult}x ${tpl.name}`);
    matchedKeys.set(normKey(tpl.name), scaledCal);
    for (const a of tpl.aliases || []) matchedKeys.set(normKey(a), scaledCal);
  }

  // Drop accidental duplicate template rows emitted inside items[].
  const extraItems = items.filter((item) => {
    const dupCal = matchedKeys.get(normKey(item.name));
    if (dupCal === undefined) return true;
    const itemCal = Number(item.calories) || 0;
    return dupCal > 0 && Math.abs(itemCal - dupCal) / dupCal > 0.15;
  });

  if (refs.length > 0 || extraItems.length > 0) {
    for (const item of extraItems) {
      calories += round2(item.calories);
      protein_g += round2(item.protein_g);
      carbs_g += round2(item.carbs_g);
      fat_g += round2(item.fat_g);
      fiber_g += round2(item.fiber_g);
      sugar_g += round2(item.sugar_g);
    }
    // If resolved items/templates produced zero macros, fall back to top-level estimates.
    const hasPositiveTotal = calories > 0 || protein_g > 0 || carbs_g > 0 || fat_g > 0;
    if (!hasPositiveTotal && unmatchedTemplates.length === 0 && invalidMultipliers.length === 0) {
      calories = parsed.calories;
      protein_g = parsed.protein_g;
      carbs_g = parsed.carbs_g;
      fat_g = parsed.fat_g;
      fiber_g = parsed.fiber_g;
      sugar_g = parsed.sugar_g;
    }
  } else {
    calories = parsed.calories;
    protein_g = parsed.protein_g;
    carbs_g = parsed.carbs_g;
    fat_g = parsed.fat_g;
    fiber_g = parsed.fiber_g;
    sugar_g = parsed.sugar_g;
  }

  return {
    calories: round2(calories),
    protein_g: round2(protein_g),
    carbs_g: round2(carbs_g),
    fat_g: round2(fat_g),
    fiber_g: round2(fiber_g),
    sugar_g: round2(sugar_g),
    used_templates: usedTemplates.length > 0 ? usedTemplates : parsed.used_templates || [],
    extra_items: extraItems,
    unmatched_templates: unmatchedTemplates,
    invalid_multipliers: invalidMultipliers,
  };
}

export function evaluateMealGuardrails(meal, todayDate, opts = {}) {
  const {
    checkDate = true,
    unmatchedTemplates = [],
    invalidMultipliers = [],
    isTemplate = false,
  } = opts;
  const hardWarnings = [];
  const softWarnings = [];

  if (unmatchedTemplates.length > 0) {
    hardWarnings.push(`Unmatched template: ${unmatchedTemplates.join(', ')}`);
  }
  if (invalidMultipliers.length > 0) {
    hardWarnings.push(`Invalid template multiplier: ${invalidMultipliers.join(', ')}`);
  }

  if (checkDate && todayDate && isValidCalendarDate(meal.log_date)) {
    const diff = daysBetweenDates(meal.log_date, todayDate);
    if (diff > 0 || diff < -MAX_BACKDATE_DAYS) {
      hardWarnings.push(`Date ${meal.log_date} is outside the last ${MAX_BACKDATE_DAYS} days`);
    }
  }

  const label = isTemplate ? 'Template' : 'Meal';
  if (meal.calories > MEAL_LIMITS.calories) {
    hardWarnings.push(`${label} calories (${Math.round(meal.calories)}) > ${MEAL_LIMITS.calories} kcal`);
  }
  if (meal.protein_g > MEAL_LIMITS.protein_g) {
    hardWarnings.push(`Protein (${Math.round(meal.protein_g)}g) > ${MEAL_LIMITS.protein_g}g`);
  }
  if (meal.carbs_g > MEAL_LIMITS.carbs_g) {
    hardWarnings.push(`Carbs (${Math.round(meal.carbs_g)}g) > ${MEAL_LIMITS.carbs_g}g`);
  }
  if (meal.fat_g > MEAL_LIMITS.fat_g) {
    hardWarnings.push(`Fat (${Math.round(meal.fat_g)}g) > ${MEAL_LIMITS.fat_g}g`);
  }
  if (meal.sugar_g > meal.carbs_g + 1) {
    hardWarnings.push(`Sugar (${meal.sugar_g}g) exceeds carbs (${meal.carbs_g}g)`);
  }
  if (meal.fiber_g > meal.carbs_g + 1) {
    hardWarnings.push(`Fiber (${meal.fiber_g}g) exceeds carbs (${meal.carbs_g}g)`);
  }

  const expectedKcal = 4 * meal.protein_g + 4 * meal.carbs_g + 9 * meal.fat_g;
  if (expectedKcal >= 50 || meal.calories >= 50) {
    const diff = Math.abs(meal.calories - expectedKcal);
    const softTol = Math.max(40, expectedKcal * 0.2);
    const hardTol = Math.max(80, expectedKcal * 0.35);
    if (diff > hardTol) {
      hardWarnings.push(
        `Macro math mismatch (${Math.round(meal.calories)} vs ~${Math.round(expectedKcal)} kcal from P/C/F)`
      );
    } else if (diff > softTol) {
      softWarnings.push(
        `Calorie/macro gap (${Math.round(meal.calories)} vs ~${Math.round(expectedKcal)} kcal from P/C/F)`
      );
    }
  }

  if (meal.confidence && meal.confidence !== 'high') {
    const note = meal.assumptions?.length ? ` — ${meal.assumptions.slice(0, 2).join('; ')}` : '';
    softWarnings.push(`${meal.confidence[0].toUpperCase()}${meal.confidence.slice(1)} confidence${note}`);
  }

  return { hardWarnings, softWarnings, requiresConfirm: hardWarnings.length > 0 };
}

function cleanLine(s, maxLen = 200) {
  return String(s || '').replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen);
}

// shortcut: stateless confirmation reads fields from bot message text (no pending_actions table); move to DB if full items[] fidelity is needed on overridden outliers.
export function formatPendingMealMessage(meal, warnings, source, transcript) {
  const lines = [
    '⚠️ Hold on — please check before saving:',
    ...warnings.map((w) => `• ${w}`),
    '',
    `Meal: ${cleanLine(meal.name || 'Logged Meal', 120)}`,
    `Type: ${meal.meal_type} | Date: ${meal.log_date}`,
    `Macros: ${meal.calories} kcal | ${meal.protein_g}g P · ${meal.carbs_g}g C · ${meal.fat_g}g F | ${meal.fiber_g}g fiber · ${meal.sugar_g}g sugar`,
    `Source: ${source}`,
  ];
  if (transcript) lines.push(`Heard: ${cleanLine(transcript, 240)}`);
  return lines.join('\n');
}

export function parsePendingMealMessage(text) {
  const s = String(text || '');
  const name = s.match(/^Meal:\s*(.+)$/m)?.[1]?.trim();
  const typeDate = s.match(/^Type:\s*(\w+)\s*\|\s*Date:\s*(\d{4}-\d{2}-\d{2})$/m);
  const macros = s.match(
    /^Macros:\s*([\d.]+)\s*kcal\s*\|\s*([\d.]+)g\s*P\s*·\s*([\d.]+)g\s*C\s*·\s*([\d.]+)g\s*F\s*\|\s*([\d.]+)g\s*fiber\s*·\s*([\d.]+)g\s*sugar$/m
  );
  if (!name || !typeDate || !macros) return null;
  const source = s.match(/^Source:\s*(\S+)$/m)?.[1]?.trim() || 'telegram_text';
  const transcript = s.match(/^Heard:\s*(.+)$/m)?.[1]?.trim() || '';
  return {
    name,
    meal_type: typeDate[1],
    log_date: typeDate[2],
    calories: round2(macros[1]),
    protein_g: round2(macros[2]),
    carbs_g: round2(macros[3]),
    fat_g: round2(macros[4]),
    fiber_g: round2(macros[5]),
    sugar_g: round2(macros[6]),
    source,
    transcript,
  };
}

export function formatPendingTemplateMessage(tpl, warnings, isOverwrite) {
  const lines = [isOverwrite ? '⚠️ Template already exists — overwrite?' : '⚠️ Check template before saving:'];
  if (warnings.length > 0) lines.push(...warnings.map((w) => `• ${w}`));
  lines.push(
    '',
    `Template: ${cleanLine(tpl.name, 100)}`,
    `Type: ${tpl.meal_type}`,
    `Macros: ${tpl.calories} kcal | ${tpl.protein_g}g P · ${tpl.carbs_g}g C · ${tpl.fat_g}g F | ${tpl.fiber_g}g fiber · ${tpl.sugar_g}g sugar`
  );
  if (tpl.aliases?.length) lines.push(`Aliases: ${tpl.aliases.map((a) => cleanLine(a, 40)).join(', ')}`);
  return lines.join('\n');
}

export function parsePendingTemplateMessage(text) {
  const s = String(text || '');
  const name = s.match(/^Template:\s*(.+)$/m)?.[1]?.trim();
  const mealType = s.match(/^Type:\s*(\w+)$/m)?.[1]?.trim() || 'snack';
  const macros = s.match(
    /^Macros:\s*([\d.]+)\s*kcal\s*\|\s*([\d.]+)g\s*P\s*·\s*([\d.]+)g\s*C\s*·\s*([\d.]+)g\s*F\s*\|\s*([\d.]+)g\s*fiber\s*·\s*([\d.]+)g\s*sugar$/m
  );
  if (!name || !macros) return null;
  const rawAliases = s.match(/^Aliases:\s*(.+)$/m)?.[1]?.trim() || '';
  return {
    name,
    meal_type: mealType,
    calories: round2(macros[1]),
    protein_g: round2(macros[2]),
    carbs_g: round2(macros[3]),
    fat_g: round2(macros[4]),
    fiber_g: round2(macros[5]),
    sugar_g: round2(macros[6]),
    aliases: rawAliases
      ? rawAliases.split(',').map((a) => a.trim()).filter(Boolean).slice(0, 8)
      : [],
  };
}

export function buildGeminiSystemPrompt(templates, todayDate, localHour) {
  const defaultMeal = defaultMealTypeByHour(localHour);
  const templateLines =
    templates && templates.length > 0
      ? templates
          .map(
            (t) =>
              `- id="${t.id}" | name="${t.name}" | aliases=${JSON.stringify(t.aliases || [])} | default_meal=${t.meal_type || 'snack'} | kcal=${t.calories} | P=${t.protein_g}g | C=${t.carbs_g}g | F=${t.fat_g}g | fiber=${t.fiber_g || 0}g | sugar=${t.sugar_g || 0}g`
          )
          .join('\n')
      : '(none saved yet)';

  return [
    'You are the nutrition parser for IronLog (personal fitness tracker in India).',
    `Current local date: ${todayDate} (Asia/Kolkata). Current local hour: ${localHour}. Default meal_type if unspecified: "${defaultMeal}".`,
    'Input may be English, Hindi, or Hinglish voice audio, text, a food plate photo, a packaged nutrition label photo, or a MyFitnessPal recipe screenshot.',
    '',
    'Saved meal templates (EXACT measured macros — NEVER guess macros for these!):',
    templateLines,
    '',
    'Rules:',
    '1. intent="save_template": Use when the user explicitly asks to save/update/remember a meal/recipe (e.g. "save recipe HP smoothie...", or a MyFitnessPal recipe screenshot with caption "save as HP smoothie"). Extract exact macros into top-level fields and clean name + useful short aliases. Set items=[] and template_refs=[].',
    '2. intent="log_weight": Use when the user reports bodyweight (e.g. "weight 62.8", "aaj 63 kg tha"). Return weight_kg in kg (convert lbs if spoken). Set items=[], template_refs=[], and meal macros=0.',
    '3. intent="log_meal": Use when the user reports food eaten or sends a food/nutrition-label photo.',
    '   - If ANY saved template is referenced (even shorthand, fuzzy pronunciation, or with a multiplier like "2x HP smoothie" or "half HP smoothie"), put its exact { id, name, multiplier } in `template_refs` (and template name in `used_templates`). Do NOT do template math yourself and do NOT repeat matched templates inside `items[]`.',
    '   - Put EVERY un-templated food in `items[]` with realistic Indian nutrition estimates (est_grams, calories, protein_g, carbs_g, fat_g, fiber_g, sugar_g — NEVER leave calories/carbs/fat at 0 for real food). Also sum un-templated foods into top-level calories/protein_g/carbs_g/fat_g/fiber_g/sugar_g as a backup (the server recomputes final totals in code when template_refs or items[] are present).',
    '   - Write a clean, concise FOOD title in `name` — NEVER generic meal labels like "Dinner" or "Lunch" (e.g. "2x HP Smoothie + 2 Boiled Eggs" or "500g Cooked Rice + 200g Dal Makhani").',
    '   - Set `confidence`: "high" (exact templates/labels/weighed grams), "medium" (named dishes with typical portion estimates), or "low" (vague description, blurry photo, or unclear quantities). List brief `assumptions` (e.g. "assumed 1 tbsp ghee").',
    '4. intent="unknown": Only if the message has nothing to do with food, recipes, or bodyweight. Set items=[], template_refs=[], and meal macros=0.',
    '5. Always fill `transcript` with a concise summary of what you heard/read (verbatim for voice). Use YYYY-MM-DD for `log_date` (default today unless user explicitly says "yesterday"/"kal" etc.).',
  ].join('\n');
}

export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    intent: {
      type: 'STRING',
      enum: ['log_meal', 'log_weight', 'save_template', 'unknown'],
    },
    transcript: { type: 'STRING' },
    name: { type: 'STRING' },
    aliases: { type: 'ARRAY', items: { type: 'STRING' } },
    meal_type: {
      type: 'STRING',
      enum: ['breakfast', 'lunch', 'dinner', 'snack'],
    },
    log_date: { type: 'STRING' },
    calories: { type: 'NUMBER' },
    protein_g: { type: 'NUMBER' },
    carbs_g: { type: 'NUMBER' },
    fat_g: { type: 'NUMBER' },
    fiber_g: { type: 'NUMBER' },
    sugar_g: { type: 'NUMBER' },
    weight_kg: { type: 'NUMBER' },
    used_templates: { type: 'ARRAY', items: { type: 'STRING' } },
    template_refs: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          multiplier: { type: 'NUMBER' },
        },
        required: ['name', 'multiplier'],
      },
    },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          est_grams: { type: 'NUMBER' },
          calories: { type: 'NUMBER' },
          protein_g: { type: 'NUMBER' },
          carbs_g: { type: 'NUMBER' },
          fat_g: { type: 'NUMBER' },
          fiber_g: { type: 'NUMBER' },
          sugar_g: { type: 'NUMBER' },
        },
        required: ['name', 'est_grams', 'calories', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugar_g'],
      },
    },
    confidence: {
      type: 'STRING',
      enum: ['high', 'medium', 'low'],
    },
    assumptions: { type: 'ARRAY', items: { type: 'STRING' } },
    reply_note: { type: 'STRING' },
  },
  required: [
    'intent',
    'transcript',
    'name',
    'meal_type',
    'log_date',
    'calories',
    'protein_g',
    'carbs_g',
    'fat_g',
    'fiber_g',
    'sugar_g',
    'template_refs',
    'items',
    'confidence',
  ],
};

export function parseGeminiResponse(rawText, fallbackDate, fallbackHour) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const decoded = JSON.parse(cleaned);
  const parsed = Array.isArray(decoded) ? decoded[0] || {} : decoded || {};

  const validDate = isValidCalendarDate(parsed.log_date) ? parsed.log_date : fallbackDate;
  const rawConfidence = String(parsed.confidence || '').trim().toLowerCase();
  return {
    intent: parsed.intent || 'unknown',
    transcript: String(parsed.transcript || '').trim(),
    name: String(parsed.name || '').trim(),
    aliases: Array.isArray(parsed.aliases)
      ? parsed.aliases.map((a) => String(a).trim()).filter(Boolean).slice(0, 8)
      : [],
    meal_type: sanitizeMealType(parsed.meal_type, fallbackHour),
    log_date: validDate,
    calories: round2(parsed.calories),
    protein_g: round2(parsed.protein_g),
    carbs_g: round2(parsed.carbs_g),
    fat_g: round2(parsed.fat_g),
    fiber_g: round2(parsed.fiber_g),
    sugar_g: round2(parsed.sugar_g),
    weight_kg: parsed.weight_kg ? round2(parsed.weight_kg) : null,
    used_templates: Array.isArray(parsed.used_templates)
      ? parsed.used_templates.map((x) => String(x).trim()).filter(Boolean)
      : [],
    template_refs: Array.isArray(parsed.template_refs)
      ? parsed.template_refs
          .filter((r) => r && (r.id || r.name))
          .map((r) => ({
            id: String(r.id || '').trim(),
            name: String(r.name || '').trim(),
            multiplier: Number(r.multiplier ?? 1),
          }))
      : [],
    items: Array.isArray(parsed.items)
      ? parsed.items
          .filter((it) => it && it.name)
          .slice(0, 20)
          .map((it) => ({
            name: String(it.name).trim(),
            est_grams: round2(it.est_grams),
            calories: round2(it.calories),
            protein_g: round2(it.protein_g),
            carbs_g: round2(it.carbs_g),
            fat_g: round2(it.fat_g),
            fiber_g: round2(it.fiber_g),
            sugar_g: round2(it.sugar_g),
          }))
      : [],
    confidence: ALLOWED_CONFIDENCE.has(rawConfidence) ? rawConfidence : 'high',
    assumptions: Array.isArray(parsed.assumptions)
      ? parsed.assumptions.map((a) => String(a).trim()).filter(Boolean).slice(0, 5)
      : [],
    reply_note: String(parsed.reply_note || '').trim(),
  };
}

async function supabaseFetch(env, path, options = {}) {
  const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  return res;
}

async function telegramApi(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error(`Telegram ${method} failed (${res.status}):`, text.slice(0, 250));
  }
  return res;
}

async function downloadTelegramFile(env, fileId) {
  const metaRes = await fetch(
    `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`
  );
  if (!metaRes.ok) throw new Error(`Telegram getFile failed (${metaRes.status})`);
  const meta = await metaRes.json();
  const filePath = meta?.result?.file_path;
  if (!filePath) throw new Error('Telegram file_path missing');
  if ((meta?.result?.file_size || 0) > MAX_MEDIA_BYTES) {
    throw new Error('File too large (max 8 MB).');
  }

  const fileRes = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${filePath}`);
  if (!fileRes.ok) throw new Error(`Telegram file download failed (${fileRes.status})`);
  const buf = new Uint8Array(await fileRes.arrayBuffer());
  if (buf.length > MAX_MEDIA_BYTES) throw new Error('File too large (max 8 MB).');
  return { bytes: buf, filePath };
}

async function fetchUserTemplates(env) {
  const res = await supabaseFetch(
    env,
    `meal_templates?user_id=eq.${encodeURIComponent(env.TARGET_USER_ID)}&order=name.asc&select=*`
  );
  if (!res.ok) return []; // Gracefully skip if meal_templates migration not applied yet
  return res.json();
}

async function fetchGoals(env) {
  const res = await supabaseFetch(
    env,
    `bulk_goals?user_id=eq.${encodeURIComponent(env.TARGET_USER_ID)}&select=target_weight_kg,daily_calories_target,daily_protein_target_g,daily_carbs_target_g,daily_fat_target_g&limit=1`
  );
  if (!res.ok) return { target_weight_kg: 70, daily_calories_target: 2800, daily_protein_target_g: 130 };
  const rows = await res.json();
  return rows[0] || { target_weight_kg: 70, daily_calories_target: 2800, daily_protein_target_g: 130 };
}

async function fetchDayTotals(env, logDate) {
  const res = await supabaseFetch(
    env,
    `nutrition_logs?user_id=eq.${encodeURIComponent(env.TARGET_USER_ID)}&log_date=eq.${logDate}&select=meal_type,name,calories,protein_g,carbs_g,fat_g&order=created_at.asc`
  );
  if (!res.ok) return { calories: 0, protein: 0, carbs: 0, fat: 0, rows: [] };
  const rows = await res.json();
  return {
    calories: Math.round(rows.reduce((s, r) => s + (Number(r.calories) || 0), 0)),
    protein: Math.round(rows.reduce((s, r) => s + (Number(r.protein_g) || 0), 0)),
    carbs: Math.round(rows.reduce((s, r) => s + (Number(r.carbs_g) || 0), 0)),
    fat: Math.round(rows.reduce((s, r) => s + (Number(r.fat_g) || 0), 0)),
    rows,
  };
}

const DEFAULT_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
];

export function getGeminiModelChain(env) {
  const primary = env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  const extras = env.GEMINI_FALLBACK_MODELS
    ? String(env.GEMINI_FALLBACK_MODELS)
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean)
    : DEFAULT_FALLBACK_MODELS;
  return Array.from(new Set([primary, ...extras]));
}

const RETRYABLE_STATUS = new Set([404, 429, 500, 502, 503, 504]);
const MODEL_ERROR_PATTERN = /not supported|not found|deprecated|unsupported|no longer available/i;
const PER_MODEL_TIMEOUT_MS = 12000;

async function callGemini(env, systemPrompt, parts) {
  const models = getGeminiModelChain(env);
  let lastError = 'Gemini request failed.';

  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        signal: AbortSignal.timeout(PER_MODEL_TIMEOUT_MS),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
            responseSchema: GEMINI_RESPONSE_SCHEMA,
          },
        }),
      });
    } catch (err) {
      lastError = `Gemini (${model}) timeout/network error: ${err?.message || err}`;
      console.warn(`Retrying with next model after: ${lastError}`);
      continue;
    }

    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return { text, model, isFallback: i > 0 };
      lastError = `Gemini (${model}) returned empty response.`;
      continue;
    }

    const errText = await res.text().catch(() => '');
    lastError = `Gemini API error (${model} ${res.status}): ${errText.slice(0, 200)}`;
    const isFallbackable =
      RETRYABLE_STATUS.has(res.status) ||
      (res.status === 400 && MODEL_ERROR_PATTERN.test(errText));
    if (!isFallbackable) {
      throw new Error(lastError);
    }
    console.warn(`Retrying with next model after: ${lastError}`);
  }

  throw new Error(lastError);
}

function formatMealConfirmation(parsed, dayTotals, goals, sourceLabel, meta = {}) {
  const lines = [];
  if (parsed.transcript && sourceLabel === 'Voice') {
    lines.push(`🎙 "${parsed.transcript}"`);
  }
  const fallbackTag = meta.isFallback && meta.modelUsed ? ` · ⚡ ${meta.modelUsed}` : '';
  lines.push(`✅ Logged (${parsed.meal_type} · ${parsed.log_date}${fallbackTag})`);
  lines.push(`• ${parsed.name}`);
  lines.push(
    `• ${Math.round(parsed.calories)} kcal | ${Math.round(parsed.protein_g)}g P · ${Math.round(
      parsed.carbs_g
    )}g C · ${Math.round(parsed.fat_g)}g F`
  );
  if (parsed.used_templates?.length) {
    lines.push(`📌 Exact template: ${parsed.used_templates.join(', ')}`);
  }
  if (meta.warnings?.length) {
    for (const w of meta.warnings) lines.push(`⚠️ ${w}`);
  }
  if (dayTotals && goals) {
    lines.push(
      `📊 Today: ${dayTotals.calories.toLocaleString()} / ${goals.daily_calories_target} kcal · ${dayTotals.protein} / ${goals.daily_protein_target_g}g P`
    );
  }
  return lines.join('\n');
}

async function handleCallbackQuery(env, cb, timeZone) {
  const chatId = cb.message?.chat?.id;
  const messageId = cb.message?.message_id;
  const data = String(cb.data || '');
  if (!chatId) return;

  if (env.TELEGRAM_ALLOWED_CHAT_ID && String(chatId) !== String(env.TELEGRAM_ALLOWED_CHAT_ID)) {
    await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Unauthorized' });
    return;
  }

  if (data.startsWith('undo_nut:')) {
    const extId = data.slice('undo_nut:'.length);
    const res = await supabaseFetch(
      env,
      `nutrition_logs?user_id=eq.${encodeURIComponent(env.TARGET_USER_ID)}&external_id=eq.${encodeURIComponent(extId)}`,
      { method: 'DELETE' }
    );
    await telegramApi(env, 'answerCallbackQuery', {
      callback_query_id: cb.id,
      text: res.ok ? 'Removed from IronLog' : 'Undo failed',
    });
    if (res.ok && messageId) {
      await telegramApi(env, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: '🗑 Undone — meal removed from IronLog.',
      });
    }
    return;
  }

  if (data.startsWith('undo_wt:')) {
    const extId = data.slice('undo_wt:'.length);
    const res = await supabaseFetch(
      env,
      `bodyweight_logs?user_id=eq.${encodeURIComponent(env.TARGET_USER_ID)}&external_id=eq.${encodeURIComponent(extId)}`,
      { method: 'DELETE' }
    );
    await telegramApi(env, 'answerCallbackQuery', {
      callback_query_id: cb.id,
      text: res.ok ? 'Weigh-in removed' : 'Undo failed',
    });
    if (res.ok && messageId) {
      await telegramApi(env, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: '🗑 Undone — weigh-in removed from IronLog.',
      });
    }
    return;
  }

  if (data.startsWith('tpl:')) {
    const tplId = data.slice('tpl:'.length);
    const tplRes = await supabaseFetch(
      env,
      `meal_templates?user_id=eq.${encodeURIComponent(env.TARGET_USER_ID)}&id=eq.${encodeURIComponent(tplId)}&limit=1`
    );
    const rows = tplRes.ok ? await tplRes.json() : [];
    const tpl = rows[0];
    if (!tpl) {
      await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Template not found' });
      return;
    }

    const nowIso = new Date().toISOString();
    const today = toLocalDate(nowIso, timeZone);
    const externalId = `tg_tpl_${cb.id}`;
    const mealType = sanitizeMealType(tpl.meal_type, getLocalHour(nowIso, timeZone));

    const insertRes = await supabaseFetch(env, 'nutrition_logs?on_conflict=user_id,external_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          user_id: env.TARGET_USER_ID,
          log_date: today,
          external_id: externalId,
          meal_type: mealType,
          name: tpl.name,
          calories: round2(tpl.calories),
          protein_g: round2(tpl.protein_g),
          carbs_g: round2(tpl.carbs_g),
          fat_g: round2(tpl.fat_g),
          fiber_g: round2(tpl.fiber_g),
          sugar_g: round2(tpl.sugar_g),
          recorded_at: nowIso,
          source: 'telegram_template',
          raw_payload: { template_id: tpl.id, template_name: tpl.name },
        },
      ]),
    });

    if (!insertRes.ok) {
      await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Save failed' });
      return;
    }

    const [dayTotals, goals] = await Promise.all([fetchDayTotals(env, today), fetchGoals(env)]);
    await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: `Logged ${tpl.name}` });
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: formatMealConfirmation(
        {
          meal_type: mealType,
          log_date: today,
          name: tpl.name,
          calories: tpl.calories,
          protein_g: tpl.protein_g,
          carbs_g: tpl.carbs_g,
          fat_g: tpl.fat_g,
          used_templates: [tpl.name],
        },
        dayTotals,
        goals,
        'Template'
      ),
      reply_markup: {
        inline_keyboard: [[{ text: '🗑 Undo', callback_data: `undo_nut:${externalId}` }]],
      },
    });
    return;
  }

  if (data === 'cancel_msg') {
    await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Cancelled' });
    if (messageId) {
      await telegramApi(env, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: '❌ Cancelled — nothing saved.',
      });
    }
    return;
  }

  if (data === 'confirm_meal') {
    const pending = parsePendingMealMessage(cb.message?.text);
    if (!pending) {
      await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Could not read meal details' });
      return;
    }
    const nowIso = new Date().toISOString();
    const externalId = `tg_nut_c_${messageId || cb.id}`;
    const res = await supabaseFetch(env, 'nutrition_logs?on_conflict=user_id,external_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          user_id: env.TARGET_USER_ID,
          log_date: pending.log_date,
          external_id: externalId,
          meal_type: sanitizeMealType(pending.meal_type, getLocalHour(nowIso, timeZone)),
          name: pending.name,
          calories: pending.calories,
          protein_g: pending.protein_g,
          carbs_g: pending.carbs_g,
          fat_g: pending.fat_g,
          fiber_g: pending.fiber_g,
          sugar_g: pending.sugar_g,
          recorded_at: nowIso,
          source: pending.source,
          raw_payload: {
            transcript: pending.transcript,
            confirmed_override: true,
          },
        },
      ]),
    });
    if (!res.ok) {
      await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Save failed' });
      return;
    }
    const [dayTotals, goals] = await Promise.all([fetchDayTotals(env, pending.log_date), fetchGoals(env)]);
    await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Saved to IronLog' });
    if (messageId) {
      await telegramApi(env, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: formatMealConfirmation(pending, dayTotals, goals, 'Confirmed'),
        reply_markup: {
          inline_keyboard: [[{ text: '🗑 Undo', callback_data: `undo_nut:${externalId}` }]],
        },
      });
    }
    return;
  }

  if (data === 'confirm_tpl') {
    const pending = parsePendingTemplateMessage(cb.message?.text);
    if (!pending) {
      await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Could not read template' });
      return;
    }
    const nowIso = new Date().toISOString();
    const res = await supabaseFetch(env, 'meal_templates?on_conflict=user_id,name', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          user_id: env.TARGET_USER_ID,
          name: pending.name,
          aliases: pending.aliases,
          meal_type: sanitizeMealType(pending.meal_type, getLocalHour(nowIso, timeZone)),
          calories: pending.calories,
          protein_g: pending.protein_g,
          carbs_g: pending.carbs_g,
          fat_g: pending.fat_g,
          fiber_g: pending.fiber_g,
          sugar_g: pending.sugar_g,
          updated_at: nowIso,
        },
      ]),
    });
    if (!res.ok) {
      await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Save failed' });
      return;
    }
    await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id, text: `Saved ${pending.name}` });
    if (messageId) {
      await telegramApi(env, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: `💾 Saved template: ${pending.name}\n${Math.round(pending.calories)} kcal | ${Math.round(
          pending.protein_g
        )}g P · ${Math.round(pending.carbs_g)}g C · ${Math.round(pending.fat_g)}g F\nUse /meals anytime for 1-tap logging.`,
      });
    }
    return;
  }

  await telegramApi(env, 'answerCallbackQuery', { callback_query_id: cb.id });
}

async function handleMessage(env, msg, timeZone) {
  const chatId = msg.chat?.id;
  if (!chatId) return;

  if (!env.TELEGRAM_ALLOWED_CHAT_ID) {
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: `IronLog Bot is locked.\nYour chat_id is: ${chatId}\nSet TELEGRAM_ALLOWED_CHAT_ID in Wrangler secrets to activate logging.`,
    });
    return;
  }

  if (String(chatId) !== String(env.TELEGRAM_ALLOWED_CHAT_ID)) {
    return; // Silently ignore unauthorized chats
  }

  const text = String(msg.text || msg.caption || '').trim();
  const cmd = text.toLowerCase().split(/\s+/)[0];

  if (cmd === '/start' || cmd === '/help') {
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: [
        'IronLog Nutrition Bot ready.',
        '• Voice/Text: "HP smoothie + 2 boiled eggs" or "3 roti, 100g paneer, dal"',
        '• Weight: "weight 62.8 kg"',
        '• Photo: food plate, nutrition label, or MFP recipe screenshot + "save as HP smoothie"',
        '• /meals — 1-tap buttons for saved templates',
        '• /today — today’s totals vs bulk targets',
      ].join('\n'),
    });
    return;
  }

  if (cmd === '/meals' || cmd === '/templates') {
    const templates = await fetchUserTemplates(env);
    if (templates.length === 0) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: 'No saved templates yet.\nSend: "save recipe HP smoothie: 650 kcal, 45g protein, 70g carbs, 18g fat"\n(or send a screenshot of your MFP recipe with caption "save as HP smoothie").',
      });
      return;
    }
    const keyboard = templates.slice(0, 20).map((t) => [
      {
        text: `${t.name} (${Math.round(t.calories)} kcal · ${Math.round(t.protein_g)}g P)`,
        callback_data: `tpl:${t.id}`,
      },
    ]);
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: 'Tap to log exact saved macros:',
      reply_markup: { inline_keyboard: keyboard },
    });
    return;
  }

  if (cmd === '/today') {
    const today = toLocalDate(new Date().toISOString(), timeZone);
    const [dayTotals, goals] = await Promise.all([fetchDayTotals(env, today), fetchGoals(env)]);
    const mealLines =
      dayTotals.rows.length > 0
        ? dayTotals.rows.map(
            (r) => `• [${r.meal_type}] ${r.name || 'Meal'} — ${Math.round(r.calories)} kcal (${Math.round(r.protein_g)}g P)`
          )
        : ['• No meals logged yet today.'];
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: [
        `📊 Today (${today})`,
        `Calories: ${dayTotals.calories.toLocaleString()} / ${goals.daily_calories_target} kcal`,
        `Protein: ${dayTotals.protein} / ${goals.daily_protein_target_g}g`,
        `Carbs: ${dayTotals.carbs}g | Fat: ${dayTotals.fat}g`,
        '',
        ...mealLines.slice(0, 12),
      ].join('\n'),
    });
    return;
  }

  if (!env.GEMINI_API_KEY) {
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: 'GEMINI_API_KEY is not configured on the Worker yet.',
    });
    return;
  }

  const nowIso = new Date().toISOString();
  const today = toLocalDate(nowIso, timeZone);
  const localHour = getLocalHour(nowIso, timeZone);

  const parts = [];
  let source = 'telegram_text';
  let sourceLabel = 'Text';

  if (msg.voice || msg.audio) {
    const media = msg.voice || msg.audio;
    const { bytes } = await downloadTelegramFile(env, media.file_id);
    const mimeType = media.mime_type || 'audio/ogg';
    parts.push({ inlineData: { mimeType, data: uint8ToBase64(bytes) } });
    if (text) parts.push({ text });
    else parts.push({ text: 'Parse this voice note for IronLog nutrition/weight/template logging.' });
    source = 'telegram_voice';
    sourceLabel = 'Voice';
  } else if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const best = msg.photo[msg.photo.length - 1];
    const { bytes } = await downloadTelegramFile(env, best.file_id);
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: uint8ToBase64(bytes) } });
    parts.push({
      text: text || 'Parse this food plate, nutrition label, or MyFitnessPal recipe screenshot for IronLog.',
    });
    source = 'telegram_photo';
    sourceLabel = 'Photo';
  } else if (text) {
    parts.push({ text });
  } else {
    return;
  }

  const [templates, goals] = await Promise.all([fetchUserTemplates(env), fetchGoals(env)]);
  const systemPrompt = buildGeminiSystemPrompt(templates, today, localHour);
  const { text: rawJson, model: modelUsed, isFallback } = await callGemini(env, systemPrompt, parts);
  const parsed = parseGeminiResponse(rawJson, today, localHour);

  if (parsed.intent === 'save_template') {
    if (!parsed.name) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: 'Could not read template name. Try: "save recipe HP smoothie: 650 kcal, 45g P, 70g C, 18g F"',
      });
      return;
    }
    const isOverwrite = templates.some((t) => normKey(t.name) === normKey(parsed.name));
    const tplGuard = evaluateMealGuardrails(parsed, today, { checkDate: false, isTemplate: true });
    if (isOverwrite || tplGuard.requiresConfirm) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: formatPendingTemplateMessage(
          parsed,
          [...tplGuard.hardWarnings, ...tplGuard.softWarnings],
          isOverwrite
        ),
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Save template', callback_data: 'confirm_tpl' },
              { text: '❌ Cancel', callback_data: 'cancel_msg' },
            ],
          ],
        },
      });
      return;
    }
    const res = await supabaseFetch(env, 'meal_templates?on_conflict=user_id,name', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          user_id: env.TARGET_USER_ID,
          name: parsed.name,
          aliases: parsed.aliases,
          meal_type: parsed.meal_type,
          calories: parsed.calories,
          protein_g: parsed.protein_g,
          carbs_g: parsed.carbs_g,
          fat_g: parsed.fat_g,
          fiber_g: parsed.fiber_g,
          sugar_g: parsed.sugar_g,
          updated_at: nowIso,
        },
      ]),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Failed saving template (${res.status}): ${errText.slice(0, 200)}`);
    }
    const fallbackTag = isFallback ? ` (⚡ ${modelUsed})` : '';
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: `💾 Saved template: ${parsed.name}${fallbackTag}\n${Math.round(parsed.calories)} kcal | ${Math.round(
        parsed.protein_g
      )}g P · ${Math.round(parsed.carbs_g)}g C · ${Math.round(parsed.fat_g)}g F\nUse /meals anytime for 1-tap logging.`,
    });
    return;
  }

  if (parsed.intent === 'log_weight') {
    if (!parsed.weight_kg || parsed.weight_kg <= 20 || parsed.weight_kg >= 300) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: 'Could not parse a valid weight in kg (20–300). Try: "weight 62.8"',
      });
      return;
    }
    const dateDiff = daysBetweenDates(parsed.log_date, today);
    if (dateDiff > 0 || dateDiff < -MAX_BACKDATE_DAYS) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: `⚠️ Weight not saved — date ${parsed.log_date} is outside the last ${MAX_BACKDATE_DAYS} days (today is ${today}). Resend with the right date.`,
      });
      return;
    }
    const externalId = `tg_wt_${msg.message_id}`;
    const res = await supabaseFetch(env, 'bodyweight_logs?on_conflict=user_id,external_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          user_id: env.TARGET_USER_ID,
          log_date: parsed.log_date,
          external_id: externalId,
          weight_kg: parsed.weight_kg,
          recorded_at: nowIso,
          source,
        },
      ]),
    });
    if (!res.ok) throw new Error(`Weight save failed (${res.status})`);
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: `⚖️ Logged ${parsed.weight_kg} kg (${parsed.log_date})`,
      reply_markup: {
        inline_keyboard: [[{ text: '🗑 Undo', callback_data: `undo_wt:${externalId}` }]],
      },
    });
    return;
  }

  if (parsed.intent === 'log_meal') {
    const resolved = resolveMealMacros(parsed, templates);
    const meal = {
      ...parsed,
      calories: resolved.calories,
      protein_g: resolved.protein_g,
      carbs_g: resolved.carbs_g,
      fat_g: resolved.fat_g,
      fiber_g: resolved.fiber_g,
      sugar_g: resolved.sugar_g,
      used_templates: resolved.used_templates,
    };

    if (
      meal.calories === 0 &&
      meal.protein_g === 0 &&
      meal.carbs_g === 0 &&
      meal.fat_g === 0 &&
      resolved.unmatched_templates.length === 0 &&
      resolved.invalid_multipliers.length === 0
    ) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: `🤔 Heard "${parsed.transcript || text}", but couldn't estimate macros. Try adding portion sizes.`,
      });
      return;
    }

    const guard = evaluateMealGuardrails(meal, today, {
      unmatchedTemplates: resolved.unmatched_templates,
      invalidMultipliers: resolved.invalid_multipliers,
    });

    if (guard.requiresConfirm) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: formatPendingMealMessage(
          meal,
          [...guard.hardWarnings, ...guard.softWarnings],
          source,
          parsed.transcript
        ),
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Save anyway', callback_data: 'confirm_meal' },
              { text: '❌ Cancel', callback_data: 'cancel_msg' },
            ],
          ],
        },
      });
      return;
    }

    const externalId = `tg_nut_${msg.message_id}`;
    const finalSource =
      source === 'telegram_text' &&
      meal.used_templates.length > 0 &&
      resolved.extra_items.length === 0 &&
      !/\+|and|plus|with|aur/i.test(meal.name)
        ? 'telegram_template'
        : source;

    const res = await supabaseFetch(env, 'nutrition_logs?on_conflict=user_id,external_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          user_id: env.TARGET_USER_ID,
          log_date: meal.log_date,
          external_id: externalId,
          meal_type: meal.meal_type,
          name: meal.name || 'Logged Meal',
          calories: meal.calories,
          protein_g: meal.protein_g,
          carbs_g: meal.carbs_g,
          fat_g: meal.fat_g,
          fiber_g: meal.fiber_g,
          sugar_g: meal.sugar_g,
          recorded_at: nowIso,
          source: finalSource,
          raw_payload: {
            transcript: parsed.transcript,
            items: resolved.extra_items,
            template_refs: parsed.template_refs,
            used_templates: meal.used_templates,
            confidence: parsed.confidence,
            assumptions: parsed.assumptions,
            model_used: modelUsed,
            used_fallback: isFallback,
            warnings: guard.softWarnings,
            telegram_message_id: msg.message_id,
          },
        },
      ]),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Meal save failed (${res.status}): ${errText.slice(0, 200)}`);
    }

    const dayTotals = await fetchDayTotals(env, meal.log_date);
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: formatMealConfirmation(meal, dayTotals, goals, sourceLabel, {
        isFallback,
        modelUsed,
        warnings: guard.softWarnings,
      }),
      reply_markup: {
        inline_keyboard: [[{ text: '🗑 Undo', callback_data: `undo_nut:${externalId}` }]],
      },
    });
    return;
  }

  await telegramApi(env, 'sendMessage', {
    chat_id: chatId,
    text: `Didn't catch a meal, recipe, or weight.${parsed.transcript ? `\nHeard: "${parsed.transcript}"` : ''}\nSend /help for examples.`,
  });
}

export async function processTelegramUpdate(env, update, timeZone = 'Asia/Kolkata') {
  try {
    if (update?.callback_query) {
      await handleCallbackQuery(env, update.callback_query, timeZone);
      return;
    }
    if (update?.message) {
      await handleMessage(env, update.message, timeZone);
    }
  } catch (err) {
    console.error('Telegram processing error:', err);
    const chatId = update?.message?.chat?.id || update?.callback_query?.message?.chat?.id;
    if (chatId && env.TELEGRAM_BOT_TOKEN) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: `⚠️ Error: ${String(err.message || err).slice(0, 220)}`,
      });
    }
  }
}
