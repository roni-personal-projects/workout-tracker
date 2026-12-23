import { toLocalDate } from './normalizer.js';

const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB safety limit
const ALLOWED_MEAL_TYPES = new Set(['breakfast', 'lunch', 'dinner', 'snack', 'unknown']);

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
    '1. intent="save_template": Use when the user explicitly asks to save/update/remember a meal/recipe (e.g. "save recipe HP smoothie...", or a MyFitnessPal recipe screenshot with caption "save as HP smoothie"). Extract exact macros and clean name + useful short aliases.',
    '2. intent="log_weight": Use when the user reports bodyweight (e.g. "weight 62.8", "aaj 63 kg tha"). Return weight_kg in kg (convert lbs if spoken).',
    '3. intent="log_meal": Use when the user reports food eaten or sends a food/nutrition-label photo. If ANY saved template is referenced (even shorthand, fuzzy pronunciation, or with a multiplier like "2x HP smoothie" or "half HP smoothie"), copy its EXACT scaled macros into the total, list the template name(s) in used_templates, and ONLY estimate un-templated add-ons (e.g. "+ 2 boiled eggs"). For Indian home food without a template, estimate realistically based on typical Indian portion sizes. Write a clean, concise meal name in `name` (e.g. "HP Smoothie + 2 Boiled Eggs" or "100g Paneer, 3 Roti, Dal").',
    '4. intent="unknown": Only if the message has nothing to do with food, recipes, or bodyweight.',
    '5. Always fill `transcript` with a concise summary of what you heard/read (verbatim for voice). Use YYYY-MM-DD for `log_date` (default today unless user says "yesterday"/"kal" etc.).',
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
    reply_note: { type: 'STRING' },
  },
  required: ['intent', 'transcript'],
};

export function parseGeminiResponse(rawText, fallbackDate, fallbackHour) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const parsed = JSON.parse(cleaned);

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(parsed.log_date || '') ? parsed.log_date : fallbackDate;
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
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-flash-latest',
  'gemini-3-flash-preview',
];

export function getGeminiModelChain(env) {
  const primary = env.GEMINI_MODEL || 'gemini-2.5-flash';
  const extras = env.GEMINI_FALLBACK_MODELS
    ? String(env.GEMINI_FALLBACK_MODELS)
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean)
    : DEFAULT_FALLBACK_MODELS;
  return Array.from(new Set([primary, ...extras]));
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

async function callGemini(env, systemPrompt, parts) {
  const models = getGeminiModelChain(env);
  let lastError = 'Gemini request failed.';

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY,
      },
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

    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return text;
      lastError = `Gemini (${model}) returned empty response.`;
      continue;
    }

    const errText = await res.text().catch(() => '');
    lastError = `Gemini API error (${model} ${res.status}): ${errText.slice(0, 200)}`;
    if (!RETRYABLE_STATUS.has(res.status)) {
      throw new Error(lastError);
    }
    console.warn(`Retrying with next model after: ${lastError}`);
  }

  throw new Error(lastError);
}

function formatMealConfirmation(parsed, dayTotals, goals, sourceLabel) {
  const lines = [];
  if (parsed.transcript && sourceLabel === 'Voice') {
    lines.push(`🎙 "${parsed.transcript}"`);
  }
  lines.push(`✅ Logged (${parsed.meal_type} · ${parsed.log_date})`);
  lines.push(`• ${parsed.name}`);
  lines.push(
    `• ${Math.round(parsed.calories)} kcal | ${Math.round(parsed.protein_g)}g P · ${Math.round(
      parsed.carbs_g
    )}g C · ${Math.round(parsed.fat_g)}g F`
  );
  if (parsed.used_templates?.length) {
    lines.push(`📌 Exact template: ${parsed.used_templates.join(', ')}`);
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
  const rawJson = await callGemini(env, systemPrompt, parts);
  const parsed = parseGeminiResponse(rawJson, today, localHour);

  if (parsed.intent === 'save_template') {
    if (!parsed.name) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: 'Could not read template name. Try: "save recipe HP smoothie: 650 kcal, 45g P, 70g C, 18g F"',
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
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: `💾 Saved template: ${parsed.name}\n${Math.round(parsed.calories)} kcal | ${Math.round(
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
    if (parsed.calories === 0 && parsed.protein_g === 0 && parsed.carbs_g === 0 && parsed.fat_g === 0) {
      await telegramApi(env, 'sendMessage', {
        chat_id: chatId,
        text: `🤔 Heard "${parsed.transcript || text}", but couldn't estimate macros. Try adding portion sizes.`,
      });
      return;
    }

    const externalId = `tg_nut_${msg.message_id}`;
    const finalSource =
      source === 'telegram_text' && parsed.used_templates.length > 0 && !/\+|and|plus|with|aur/i.test(parsed.name)
        ? 'telegram_template'
        : source;

    const res = await supabaseFetch(env, 'nutrition_logs?on_conflict=user_id,external_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([
        {
          user_id: env.TARGET_USER_ID,
          log_date: parsed.log_date,
          external_id: externalId,
          meal_type: parsed.meal_type,
          name: parsed.name || 'Logged Meal',
          calories: parsed.calories,
          protein_g: parsed.protein_g,
          carbs_g: parsed.carbs_g,
          fat_g: parsed.fat_g,
          fiber_g: parsed.fiber_g,
          sugar_g: parsed.sugar_g,
          recorded_at: nowIso,
          source: finalSource,
          raw_payload: {
            transcript: parsed.transcript,
            used_templates: parsed.used_templates,
            telegram_message_id: msg.message_id,
          },
        },
      ]),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Meal save failed (${res.status}): ${errText.slice(0, 200)}`);
    }

    const dayTotals = await fetchDayTotals(env, parsed.log_date);
    await telegramApi(env, 'sendMessage', {
      chat_id: chatId,
      text: formatMealConfirmation(parsed, dayTotals, goals, sourceLabel),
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
