-- VECTALIS Migration 004: Covering indexes for ai_conversations foreign keys
CREATE INDEX IF NOT EXISTS idx_ai_conversations_dashboard_id ON public.ai_conversations(dashboard_id);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_dataset_id ON public.ai_conversations(dataset_id);
