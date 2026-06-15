-- Fashion Brand Mini-CRM — Expanded Database Schema
-- Run this in the Supabase SQL Editor before seed data.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ─── Shoppers ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS shoppers (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name           TEXT NOT NULL,
  email          TEXT NOT NULL,
  phone          TEXT,
  preferred_size TEXT NOT NULL DEFAULT 'M',
  wishlist       TEXT[] NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Products ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS products (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  category         TEXT NOT NULL DEFAULT 'General',
  inventory_count  INTEGER NOT NULL DEFAULT 0 CHECK (inventory_count >= 0),
  price            NUMERIC(10, 2) NOT NULL DEFAULT 0,
  is_on_sale       BOOLEAN NOT NULL DEFAULT FALSE,
  available_sizes  TEXT[] NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Migration-safe: add category if upgrading from earlier schema
ALTER TABLE products ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'General';

-- ─── Search History (user intent tracking) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS search_history (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shopper_id   UUID NOT NULL REFERENCES shoppers(id) ON DELETE CASCADE,
  search_term  TEXT NOT NULL,
  searched_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Communications ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS communications (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shopper_id    UUID NOT NULL REFERENCES shoppers(id) ON DELETE CASCADE,
  channel       TEXT NOT NULL CHECK (channel IN ('WhatsApp', 'SMS', 'Email')),
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'clicked', 'failed')),
  message_body  TEXT NOT NULL,
  product_slug  TEXT,
  search_term   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE communications ADD COLUMN IF NOT EXISTS search_term TEXT;

-- Auto-update updated_at on row changes
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS communications_updated_at ON communications;
CREATE TRIGGER communications_updated_at
  BEFORE UPDATE ON communications
  FOR EACH ROW
  EXECUTE PROCEDURE set_updated_at();

-- Indexes
CREATE INDEX IF NOT EXISTS idx_communications_status ON communications(status);
CREATE INDEX IF NOT EXISTS idx_communications_created_at ON communications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shoppers_wishlist ON shoppers USING GIN (wishlist);
CREATE INDEX IF NOT EXISTS idx_search_history_shopper ON search_history(shopper_id);
CREATE INDEX IF NOT EXISTS idx_search_history_term ON search_history(search_term);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
