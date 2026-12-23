-- =====================================================================
-- MIGRATION: Nutrition, Bodyweight & Bulk Telemetry (MFP / Health Connect)
-- Run this script once in your Supabase SQL Editor (idempotent / safe to re-run).
-- =====================================================================

-- 1. Nutrition / Meal Logs (synced from MyFitnessPal -> Health Connect -> HC Webhook, or manual)
CREATE TABLE IF NOT EXISTS nutrition_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date DATE NOT NULL,
  external_id TEXT NOT NULL,
  meal_type TEXT DEFAULT 'unknown',
  name TEXT,
  calories NUMERIC(7,2) DEFAULT 0,
  protein_g NUMERIC(6,2) DEFAULT 0,
  carbs_g NUMERIC(6,2) DEFAULT 0,
  fat_g NUMERIC(6,2) DEFAULT 0,
  fiber_g NUMERIC(6,2) DEFAULT 0,
  sugar_g NUMERIC(6,2) DEFAULT 0,
  recorded_at TIMESTAMPTZ,
  source TEXT DEFAULT 'health_connect',
  raw_payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (user_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_nutrition_logs_user_date
  ON nutrition_logs (user_id, log_date DESC);

-- 2. Bodyweight Logs (morning weigh-ins synced from Health Connect or manual)
CREATE TABLE IF NOT EXISTS bodyweight_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date DATE NOT NULL,
  external_id TEXT NOT NULL,
  weight_kg NUMERIC(5,2) NOT NULL CHECK (weight_kg > 20 AND weight_kg < 300),
  recorded_at TIMESTAMPTZ,
  source TEXT DEFAULT 'health_connect',
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (user_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_bodyweight_logs_user_date
  ON bodyweight_logs (user_id, log_date DESC);

-- 3. Daily Activity Logs (optional steps / active burn from Health Connect)
CREATE TABLE IF NOT EXISTS daily_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date DATE NOT NULL,
  steps INT DEFAULT 0,
  active_kcal NUMERIC(7,2) DEFAULT 0,
  total_kcal NUMERIC(7,2) DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (user_id, log_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_activity_logs_user_date
  ON daily_activity_logs (user_id, log_date DESC);

-- 4. Bulk & Macro Targets (1 row per user)
CREATE TABLE IF NOT EXISTS bulk_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE,
  target_weight_kg NUMERIC(5,2) DEFAULT 70.0,
  target_date DATE DEFAULT '2027-12-31',
  daily_calories_target INT DEFAULT 2800,
  daily_protein_target_g INT DEFAULT 130,
  daily_carbs_target_g INT DEFAULT 350,
  daily_fat_target_g INT DEFAULT 80,
  timezone TEXT DEFAULT 'Asia/Kolkata',
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- Enable Row Level Security (browser anon key can ONLY touch own rows)
ALTER TABLE nutrition_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE bodyweight_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE bulk_goals ENABLE ROW LEVEL SECURITY;

-- Idempotent RLS Policies
DROP POLICY IF EXISTS "own_data" ON nutrition_logs;
CREATE POLICY "own_data" ON nutrition_logs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "own_data" ON bodyweight_logs;
CREATE POLICY "own_data" ON bodyweight_logs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "own_data" ON daily_activity_logs;
CREATE POLICY "own_data" ON daily_activity_logs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "own_data" ON bulk_goals;
CREATE POLICY "own_data" ON bulk_goals
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
