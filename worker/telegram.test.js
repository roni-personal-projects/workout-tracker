import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGeminiSystemPrompt,
  daysBetweenDates,
  defaultMealTypeByHour,
  evaluateMealGuardrails,
  formatPendingMealMessage,
  formatPendingTemplateMessage,
  getGeminiModelChain,
  parseGeminiResponse,
  parsePendingMealMessage,
  parsePendingTemplateMessage,
  resolveMealMacros,
  uint8ToBase64,
} from './telegram.js';

test('uint8ToBase64 encodes large buffers safely without stack overflow', () => {
  const bytes = new Uint8Array(100000);
  bytes.fill(65); // 'A'
  const b64 = uint8ToBase64(bytes);
  assert.equal(b64.slice(0, 4), 'QUFB');
  assert.ok(b64.length > 130000);
});

test('defaultMealTypeByHour maps IST hours cleanly', () => {
  assert.equal(defaultMealTypeByHour(8), 'breakfast');
  assert.equal(defaultMealTypeByHour(13), 'lunch');
  assert.equal(defaultMealTypeByHour(17), 'snack');
  assert.equal(defaultMealTypeByHour(21), 'dinner');
});

test('buildGeminiSystemPrompt injects exact saved templates', () => {
  const prompt = buildGeminiSystemPrompt(
    [
      {
        id: 'tpl-1',
        name: 'HP Smoothie',
        aliases: ['protein smoothie', 'shake'],
        meal_type: 'breakfast',
        calories: 650,
        protein_g: 45,
        carbs_g: 70,
        fat_g: 18,
      },
    ],
    '2026-12-23',
    19
  );
  assert.match(prompt, /HP Smoothie/);
  assert.match(prompt, /kcal=650/);
  assert.match(prompt, /P=45g/);
  assert.match(prompt, /NEVER guess macros/);
});

test('parseGeminiResponse handles fenced JSON and validates defaults', () => {
  const raw = '```json\n{"intent":"log_meal","transcript":"HP smoothie aur 2 ande","name":"HP Smoothie + 2 Eggs","calories":790.456,"protein_g":57.2,"carbs_g":71,"fat_g":28,"used_templates":["HP Smoothie"]}\n```';
  const parsed = parseGeminiResponse(raw, '2026-12-23', 9);
  assert.equal(parsed.intent, 'log_meal');
  assert.equal(parsed.meal_type, 'breakfast');
  assert.equal(parsed.log_date, '2026-12-23');
  assert.equal(parsed.calories, 790.46);
  assert.equal(parsed.protein_g, 57.2);
  assert.deepEqual(parsed.used_templates, ['HP Smoothie']);
});

test('resolveMealMacros falls back to top-level macros when item rows are all zero', async () => {
  const { resolveMealMacros } = await import('./telegram.js');
  const resolved = resolveMealMacros(
    {
      calories: 880,
      protein_g: 20,
      carbs_g: 165,
      fat_g: 14,
      fiber_g: 12,
      sugar_g: 2,
      template_refs: [],
      items: [{ name: 'Rice', calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0 }],
    },
    []
  );
  assert.equal(resolved.calories, 880);
  assert.equal(resolved.protein_g, 20);
  assert.equal(resolved.carbs_g, 165);
  assert.equal(resolved.fat_g, 14);
});

test('getGeminiModelChain deduplicates primary and uses latest Gemini 3.x models', () => {
  const chain = getGeminiModelChain({ GEMINI_MODEL: 'gemini-3.1-flash-lite' });
  assert.equal(chain[0], 'gemini-3.1-flash-lite');
  assert.ok(chain.includes('gemini-3-flash-preview'));
  assert.ok(chain.includes('gemini-3.5-flash-lite'));
  assert.ok(!chain.includes('gemini-2.5-flash'));
  assert.equal(new Set(chain).size, chain.length);
  const custom = getGeminiModelChain({
    GEMINI_MODEL: 'gemini-flash-latest',
    GEMINI_FALLBACK_MODELS: 'gemini-3.1-flash-lite, gemini-flash-latest',
  });
  assert.deepEqual(custom, ['gemini-flash-latest', 'gemini-3.1-flash-lite']);
});

test('parseGeminiResponse parses template_refs, items, confidence and rejects fake calendar dates', () => {
  const raw = JSON.stringify({
    intent: 'log_meal',
    transcript: '2x HP smoothie plus 2 eggs',
    name: '2x HP Smoothie + 2 Eggs',
    log_date: '2026-02-31',
    template_refs: [{ id: 'tpl-1', name: 'HP Smoothie', multiplier: 2 }],
    items: [{ name: '2 Boiled Eggs', est_grams: 100, calories: 140, protein_g: 12, carbs_g: 1, fat_g: 10 }],
    confidence: 'medium',
    assumptions: ['assumed large eggs'],
  });
  const parsed = parseGeminiResponse(raw, '2026-12-26', 18);
  assert.equal(parsed.log_date, '2026-12-26');
  assert.equal(parsed.meal_type, 'snack');
  assert.equal(parsed.template_refs[0].multiplier, 2);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.confidence, 'medium');
  assert.deepEqual(parsed.assumptions, ['assumed large eggs']);
});

test('resolveMealMacros computes template math in JS, drops duplicate items, and flags bad refs', () => {
  const templates = [
    {
      id: 'tpl-1',
      name: 'HP Smoothie',
      aliases: ['protein smoothie'],
      calories: 650,
      protein_g: 45,
      carbs_g: 70,
      fat_g: 18,
      fiber_g: 8,
      sugar_g: 25,
    },
  ];
  const resolved = resolveMealMacros(
    {
      calories: 9999, // wrong LLM total should be ignored
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
      fiber_g: 0,
      sugar_g: 0,
      template_refs: [{ id: 'tpl-1', name: 'HP Smoothie', multiplier: 2 }],
      items: [
        { name: 'protein smoothie', calories: 1300, protein_g: 90, carbs_g: 140, fat_g: 36 },
        { name: '2 Boiled Eggs', calories: 140, protein_g: 12, carbs_g: 1, fat_g: 10, fiber_g: 0, sugar_g: 1 },
      ],
    },
    templates
  );
  assert.equal(resolved.calories, 1440);
  assert.equal(resolved.protein_g, 102);
  assert.equal(resolved.carbs_g, 141);
  assert.equal(resolved.fat_g, 46);
  assert.equal(resolved.fiber_g, 16);
  assert.equal(resolved.sugar_g, 51);
  assert.deepEqual(resolved.used_templates, ['2x HP Smoothie']);
  assert.equal(resolved.extra_items.length, 1);

  const bad = resolveMealMacros(
    {
      calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0,
      template_refs: [
        { id: 'nope', name: 'Ghost Shake', multiplier: 1 },
        { id: 'tpl-1', name: 'HP Smoothie', multiplier: 10 },
      ],
      items: [],
    },
    templates
  );
  assert.deepEqual(bad.unmatched_templates, ['Ghost Shake']);
  assert.equal(bad.invalid_multipliers.length, 1);
});

test('evaluateMealGuardrails enforces bounds, Atwater math, dates and confidence', () => {
  const ok = evaluateMealGuardrails(
    {
      log_date: '2026-12-25',
      calories: 650,
      protein_g: 45,
      carbs_g: 70,
      fat_g: 18,
      fiber_g: 8,
      sugar_g: 25,
      confidence: 'high',
      assumptions: [],
    },
    '2026-12-26'
  );
  assert.equal(ok.requiresConfirm, false);
  assert.equal(ok.hardWarnings.length, 0);
  assert.equal(ok.softWarnings.length, 0);

  const bad = evaluateMealGuardrails(
    {
      log_date: '2026-12-01',
      calories: 3200,
      protein_g: 160,
      carbs_g: 50,
      fat_g: 20,
      fiber_g: 60,
      sugar_g: 70,
      confidence: 'low',
      assumptions: ['blurry photo'],
    },
    '2026-12-26'
  );
  assert.equal(bad.requiresConfirm, true);
  assert.ok(bad.hardWarnings.some((w) => w.includes('outside the last 3 days')));
  assert.ok(bad.hardWarnings.some((w) => w.includes('2500 kcal')));
  assert.ok(bad.hardWarnings.some((w) => w.includes('150g')));
  assert.ok(bad.hardWarnings.some((w) => w.includes('Sugar')));
  assert.ok(bad.hardWarnings.some((w) => w.includes('Fiber')));
  assert.ok(bad.hardWarnings.some((w) => w.includes('Macro math mismatch')));
  assert.ok(bad.softWarnings.some((w) => w.includes('Low confidence')));
  assert.equal(daysBetweenDates('2026-12-27', '2026-12-26'), 1);

  const soft = evaluateMealGuardrails(
    {
      log_date: '2026-12-23',
      calories: 500, // expected 400 (25% off -> soft)
      protein_g: 25,
      carbs_g: 30,
      fat_g: 20,
      fiber_g: 3,
      sugar_g: 5,
      confidence: 'medium',
      assumptions: ['assumed 1 tbsp ghee'],
    },
    '2026-12-26'
  );
  assert.equal(soft.requiresConfirm, false);
  assert.equal(soft.softWarnings.length, 2);
});

test('pending confirmation messages round-trip losslessly for meals and templates', () => {
  const mealMsg = formatPendingMealMessage(
    {
      name: 'Cheat Pizza: Large',
      meal_type: 'dinner',
      log_date: '2026-12-26',
      calories: 2700.5,
      protein_g: 95,
      carbs_g: 290,
      fat_g: 125,
      fiber_g: 12,
      sugar_g: 18,
    },
    ['Meal calories (2701) > 2500 kcal'],
    'telegram_voice',
    'ek poori large pizza khayi'
  );
  assert.deepEqual(parsePendingMealMessage(mealMsg), {
    name: 'Cheat Pizza: Large',
    meal_type: 'dinner',
    log_date: '2026-12-26',
    calories: 2700.5,
    protein_g: 95,
    carbs_g: 290,
    fat_g: 125,
    fiber_g: 12,
    sugar_g: 18,
    source: 'telegram_voice',
    transcript: 'ek poori large pizza khayi',
  });

  const tplMsg = formatPendingTemplateMessage(
    {
      name: 'HP Smoothie',
      meal_type: 'breakfast',
      calories: 650,
      protein_g: 45,
      carbs_g: 70,
      fat_g: 18,
      fiber_g: 8,
      sugar_g: 25,
      aliases: ['shake', 'smoothie'],
    },
    [],
    true
  );
  assert.deepEqual(parsePendingTemplateMessage(tplMsg), {
    name: 'HP Smoothie',
    meal_type: 'breakfast',
    calories: 650,
    protein_g: 45,
    carbs_g: 70,
    fat_g: 18,
    fiber_g: 8,
    sugar_g: 25,
    aliases: ['shake', 'smoothie'],
  });
});
