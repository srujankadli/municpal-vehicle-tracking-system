-- Migration: 014_municipal_reference_boundaries.sql
-- Description: Additive reference schema for Greater Bengaluru Authority corporation and ward boundaries
-- Phase: 3 (Approved Reference Data Transition)
-- Target Municipality: Bengaluru Central City Corporation (63 statutory wards)
-- Role: waste_migration_user (Schema Owner)

-- 1. Reference Import Batches (Audit Trail, Ingestion Lineage & Payload Archival)
CREATE TABLE IF NOT EXISTS ref_import_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_authority VARCHAR(255) NOT NULL,
    source_endpoint_url TEXT NOT NULL,
    dataset_identifier VARCHAR(100) NOT NULL,
    boundary_version VARCHAR(64) NOT NULL, -- e.g. 'GBA-DELIM-2025-INTERNAL-V1' (Internal Platform Convention)
    retrieval_timestamp TIMESTAMPTZ NOT NULL,
    source_record_count_matched INT NOT NULL DEFAULT 0,  -- GeoServer WFS numberMatched
    source_record_count_returned INT NOT NULL DEFAULT 0, -- GeoServer WFS numberReturned
    total_features_queried INT NOT NULL DEFAULT 0,
    features_imported INT NOT NULL DEFAULT 0,
    features_quarantined INT NOT NULL DEFAULT 0,
    features_superseded INT NOT NULL DEFAULT 0,
    payload_sha256_hash VARCHAR(64) NOT NULL, -- SHA-256 hex digest of raw WFS response body
    raw_source_payload JSONB NOT NULL,        -- Complete archived GeoJSON FeatureCollection payload
    import_status VARCHAR(32) NOT NULL DEFAULT 'COMPLETED', -- 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'DRY_RUN'
    validation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_ref_batch_status CHECK (import_status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED', 'DRY_RUN'))
);

CREATE INDEX IF NOT EXISTS idx_ref_batches_version ON ref_import_batches(boundary_version, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ref_batches_sha256 ON ref_import_batches(payload_sha256_hash);

-- 2. Reference Municipal Corporations (Corporate Outer Boundaries & Headquarters)
CREATE TABLE IF NOT EXISTS ref_municipal_corporations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES ref_import_batches(id) ON DELETE RESTRICT,
    boundary_version VARCHAR(64) NOT NULL,
    source_corporation_id INT NOT NULL,
    corporation_code VARCHAR(32) NOT NULL, -- e.g. 'BCCC' (Bengaluru Central City Corporation)
    official_name_en VARCHAR(255) NOT NULL,
    official_name_kn VARCHAR(255) NOT NULL,
    state_or_ut VARCHAR(100) NOT NULL DEFAULT 'Karnataka',
    parent_authority VARCHAR(255) NOT NULL DEFAULT 'Greater Bengaluru Authority',
    statutory_act VARCHAR(255) NOT NULL DEFAULT 'Greater Bengaluru Governance Act, 2024',
    total_gazetted_wards INT NOT NULL DEFAULT 63,
    center_latitude NUMERIC(10, 7) NOT NULL,
    center_longitude NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lon NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lon NUMERIC(10, 7) NOT NULL,
    boundary_geometry JSONB NOT NULL, -- Validated WGS84 GeoJSON MultiPolygon (No native GIS type)
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
    effective_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ref_corp_version UNIQUE (boundary_version, corporation_code)
);

CREATE INDEX IF NOT EXISTS idx_ref_corp_code ON ref_municipal_corporations(corporation_code);
-- Note on GIN index: GIN on JSONB accelerates containment queries (@>), NOT 2D geographic topology.
CREATE INDEX IF NOT EXISTS idx_ref_corp_geometry ON ref_municipal_corporations USING GIN (boundary_geometry);
-- B-Tree on numeric bounds enables fast planar range scans without PostGIS
CREATE INDEX IF NOT EXISTS idx_ref_corp_bbox ON ref_municipal_corporations(bounding_box_min_lat, bounding_box_max_lat, bounding_box_min_lon, bounding_box_max_lon);

-- 3. Reference Ward Boundaries (Gazetted 63 Ward Polygons & Demographic Metadata)
CREATE TABLE IF NOT EXISTS ref_ward_boundaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES ref_import_batches(id) ON DELETE RESTRICT,
    corporation_id UUID NOT NULL REFERENCES ref_municipal_corporations(id) ON DELETE RESTRICT,
    boundary_version VARCHAR(64) NOT NULL,
    source_feature_id VARCHAR(64) NOT NULL, -- e.g. 'ward_369_final.42'
    source_ward_number INT NOT NULL,         -- e.g. 42
    ward_code VARCHAR(32) NOT NULL,          -- Formatted 'WARD-042'
    ward_name_en VARCHAR(255) NOT NULL,
    ward_name_kn VARCHAR(255) NOT NULL,
    assembly_constituency_number INT NOT NULL,
    assembly_constituency_name_en VARCHAR(255) NOT NULL,
    assembly_constituency_name_kn VARCHAR(255) NOT NULL,
    zone_code VARCHAR(32) NOT NULL,          -- 'Zone1', 'Zone2'
    zone_name VARCHAR(100) NOT NULL,         -- 'C.V. Raman Nagar', 'Gandhinagara'
    returning_officer_division VARCHAR(255),
    assistant_returning_officer_division VARCHAR(255),
    census_population_total INT,
    census_population_male INT,
    census_population_female INT,
    center_latitude NUMERIC(10, 7) NOT NULL,
    center_longitude NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lat NUMERIC(10, 7) NOT NULL,
    bounding_box_min_lon NUMERIC(10, 7) NOT NULL,
    bounding_box_max_lon NUMERIC(10, 7) NOT NULL,
    boundary_geometry JSONB NOT NULL, -- Validated WGS84 GeoJSON MultiPolygon (No native GIS type)
    validation_status VARCHAR(32) NOT NULL DEFAULT 'VALIDATED',
    data_quality_status VARCHAR(32) NOT NULL DEFAULT 'VERIFIED',
    data_quality_flags TEXT[] NOT NULL DEFAULT '{}',
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_ref_ward_version UNIQUE (boundary_version, corporation_id, source_ward_number),
    CONSTRAINT chk_ref_ward_status CHECK (validation_status IN ('VALIDATED', 'QUARANTINED', 'SUPERSEDED')),
    CONSTRAINT chk_ref_ward_quality_status CHECK (data_quality_status IN ('VERIFIED', 'WARNING_ARITHMETIC_MISMATCH', 'CORRUPT_DEMOGRAPHICS')),
    CONSTRAINT chk_ref_ward_quality_flags_coherence CHECK (
        (data_quality_status = 'VERIFIED' AND data_quality_flags = '{}') OR
        (data_quality_status != 'VERIFIED' AND cardinality(data_quality_flags) > 0)
    )
);

CREATE INDEX IF NOT EXISTS idx_ref_wards_corp_number ON ref_ward_boundaries(corporation_id, source_ward_number);
-- Note on GIN index: GIN on JSONB accelerates key/document queries, NOT spatial 2D containment.
CREATE INDEX IF NOT EXISTS idx_ref_wards_geometry ON ref_ward_boundaries USING GIN (boundary_geometry);
-- B-Tree on numeric bounds enables fast planar range scans without PostGIS
CREATE INDEX IF NOT EXISTS idx_ref_wards_bbox ON ref_ward_boundaries(bounding_box_min_lat, bounding_box_max_lat, bounding_box_min_lon, bounding_box_max_lon);
-- B-Tree on data_quality_status for fast filtering of clean vs warning-bearing wards
CREATE INDEX IF NOT EXISTS idx_ref_wards_quality_status ON ref_ward_boundaries(data_quality_status);
-- GIN index on data_quality_flags TEXT[] for fast array overlap/containment queries
CREATE INDEX IF NOT EXISTS idx_ref_wards_quality_flags ON ref_ward_boundaries USING GIN (data_quality_flags);

-- Grant scoped read-only access to runtime application role
GRANT SELECT ON ref_import_batches TO waste_app_user;
GRANT SELECT ON ref_municipal_corporations TO waste_app_user;
GRANT SELECT ON ref_ward_boundaries TO waste_app_user;
