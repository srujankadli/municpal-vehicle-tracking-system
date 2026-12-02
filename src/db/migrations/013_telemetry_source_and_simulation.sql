-- Migration: 013_telemetry_source_and_simulation.sql
-- Description: Add explicit telemetry source attribution (SIMULATION vs PHYSICAL_DEVICE)
-- Phase: 9K.37A (GPS Reality & Physical-Device-Ready Architecture)

-- 1. Add source_type to vehicle_telemetry_logs
ALTER TABLE vehicle_telemetry_logs
ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT 'SIMULATION';

-- 2. Add source_type to latest_vehicle_positions
ALTER TABLE latest_vehicle_positions
ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT 'SIMULATION';

-- 3. Add check constraints ensuring source integrity
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_telemetry_log_source_type'
    ) THEN
        ALTER TABLE vehicle_telemetry_logs
        ADD CONSTRAINT chk_telemetry_log_source_type CHECK (source_type IN ('SIMULATION', 'PHYSICAL_DEVICE'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_latest_pos_source_type'
    ) THEN
        ALTER TABLE latest_vehicle_positions
        ADD CONSTRAINT chk_latest_pos_source_type CHECK (source_type IN ('SIMULATION', 'PHYSICAL_DEVICE'));
    END IF;
END $$;
