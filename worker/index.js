import { normalizeHealthPayload } from './normalizer.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB payload guard

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function verifySecret(request, expectedSecret) {
  if (!expectedSecret) return false;
  const authHeader = request.headers.get('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const altHeader = (request.headers.get('x-webhook-secret') || '').trim();
  const provided = bearerToken || altHeader;
  if (!provided) return false;

  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expectedSecret)),
  ]);

  return crypto.subtle.timingSafeEqual(hashA, hashB);
}

async function upsertSupabase(env, table, rows, onConflict) {
  if (!rows || rows.length === 0) return 0;

  const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
  const url = `${baseUrl}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase upsert failed (${table} ${res.status}): ${errText.slice(0, 300)}`);
  }

  return rows.length;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'ironlog-health-ingest' });
    }

    if (url.pathname !== '/ingest/health') {
      return jsonResponse({ ok: false, error: 'Not found' }, 404);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
    }

    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.TARGET_USER_ID || !env.WEBHOOK_SECRET) {
      return jsonResponse({ ok: false, error: 'Worker secrets not configured' }, 500);
    }

    const authorized = await verifySecret(request, env.WEBHOOK_SECRET);
    if (!authorized) {
      return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
    }

    const contentLength = Number(request.headers.get('content-length') || '0');
    if (contentLength > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: 'Payload too large' }, 413);
    }

    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return jsonResponse({ ok: false, error: 'Payload too large' }, 413);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const timeZone = env.TIMEZONE || 'Asia/Kolkata';
    const { nutritionRows, weightRows, stepsRows, activeKcalRows, totalKcalRows } =
      normalizeHealthPayload(payload, env.TARGET_USER_ID, timeZone);

    try {
      const [nutrition, weight, steps, activeKcal, totalKcal] = await Promise.all([
        upsertSupabase(env, 'nutrition_logs', nutritionRows, 'user_id,external_id'),
        upsertSupabase(env, 'bodyweight_logs', weightRows, 'user_id,external_id'),
        upsertSupabase(env, 'daily_activity_logs', stepsRows, 'user_id,log_date'),
        upsertSupabase(env, 'daily_activity_logs', activeKcalRows, 'user_id,log_date'),
        upsertSupabase(env, 'daily_activity_logs', totalKcalRows, 'user_id,log_date'),
      ]);

      return jsonResponse({
        ok: true,
        timezone: timeZone,
        upserted: {
          nutrition,
          weight,
          steps,
          active_kcal: activeKcal,
          total_kcal: totalKcal,
        },
      });
    } catch (err) {
      console.error('Ingest error:', err);
      return jsonResponse({ ok: false, error: err.message || 'Database write failed' }, 502);
    }
  },
};
