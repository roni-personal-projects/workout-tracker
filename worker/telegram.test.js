import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGeminiSystemPrompt,
  defaultMealTypeByHour,
  getGeminiModelChain,
  parseGeminiResponse,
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

test('getGeminiModelChain deduplicates primary and falls back on spikes', () => {
  const chain = getGeminiModelChain({ GEMINI_MODEL: 'gemini-2.5-flash' });
  assert.equal(chain[0], 'gemini-2.5-flash');
  assert.ok(chain.includes('gemini-2.5-flash-lite'));
  assert.equal(new Set(chain).size, chain.length);
  const custom = getGeminiModelChain({
    GEMINI_MODEL: 'gemini-flash-latest',
    GEMINI_FALLBACK_MODELS: 'gemini-2.5-flash-lite, gemini-flash-latest',
  });
  assert.deepEqual(custom, ['gemini-flash-latest', 'gemini-2.5-flash-lite']);
});
