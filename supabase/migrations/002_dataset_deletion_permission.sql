-- NEXUS BI / VECTALIS Migration 002: Dataset deletion permission on profiles
-- Safe to run multiple times (idempotent)

ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS allow_dataset_deletion BOOLEAN NOT NULL DEFAULT true;
