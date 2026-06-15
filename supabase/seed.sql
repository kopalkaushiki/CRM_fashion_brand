-- Fashion Brand Mini-CRM — Comprehensive Seed Data
-- Run AFTER schema.sql in the Supabase SQL Editor.

TRUNCATE communications, search_history, shoppers, products RESTART IDENTITY CASCADE;

-- ─── Products (7 items across 5 categories) ───────────────────────────────────
INSERT INTO products (slug, name, category, inventory_count, price, is_on_sale, available_sizes) VALUES
  ('black_dress',        'Black Slim-fit Dress',    'Dresses',     24,  89.99, FALSE, ARRAY['S', 'M', 'L']),
  ('denim_jacket',       'Denim Jacket',            'Outerwear',   12, 129.50, TRUE,  ARRAY['S', 'M']),
  ('white_blouse',       'Classic White Blouse',    'Tops',         0,  59.00, FALSE, ARRAY['S', 'M', 'L', 'XL']),
  ('floral_midi_dress',  'Floral Midi Dress',       'Dresses',      0, 110.00, FALSE, ARRAY['S', 'M', 'L']),
  ('knit_sweater',       'Oversized Knit Sweater',  'Outerwear',   45,  65.00, TRUE,  ARRAY['M', 'L', 'XL']),
  ('linen_trousers',     'Tailored Linen Trousers', 'Bottoms',     12,  95.00, FALSE, ARRAY['S', 'M', 'L']),
  ('tote_bag',           'Minimalist Tote Bag',     'Accessories', 50,  45.00, FALSE, ARRAY['Universal']);

-- ─── Shoppers (expanded wishlists) ────────────────────────────────────────────
INSERT INTO shoppers (name, email, phone, preferred_size, wishlist) VALUES
  ('Aria Chen',     'aria.chen@email.com',     '+1-555-0101', 'M',  ARRAY['black_dress', 'floral_midi_dress', 'linen_trousers']),
  ('Marcus Webb',   'marcus.webb@email.com',   '+1-555-0102', 'S',  ARRAY['denim_jacket', 'knit_sweater', 'tote_bag']),
  ('Sofia Alvarez', 'sofia.alvarez@email.com', '+1-555-0103', 'M',  ARRAY['denim_jacket', 'linen_trousers', 'white_blouse']),
  ('James Okafor',  'james.okafor@email.com',  '+1-555-0104', 'L',  ARRAY['black_dress', 'knit_sweater', 'floral_midi_dress']),
  ('Lena Park',     'lena.park@email.com',     NULL,          'S',  ARRAY['floral_midi_dress', 'tote_bag', 'white_blouse']);

-- ─── Search History (cross-referenced user intent) ────────────────────────────
INSERT INTO search_history (shopper_id, search_term, searched_at)
SELECT s.id, term, ts FROM shoppers s
JOIN (VALUES
  ('Aria Chen',     'floral midi dress',    NOW() - INTERVAL '2 days'),
  ('Aria Chen',     'linen trousers',       NOW() - INTERVAL '1 day'),
  ('Aria Chen',     'black slim dress',     NOW() - INTERVAL '5 hours'),
  ('Marcus Webb',   'denim jacket',         NOW() - INTERVAL '3 days'),
  ('Marcus Webb',   'oversized sweater',    NOW() - INTERVAL '1 day'),
  ('Marcus Webb',   'winter outerwear',     NOW() - INTERVAL '6 hours'),
  ('Sofia Alvarez', 'tailored trousers',    NOW() - INTERVAL '4 days'),
  ('Sofia Alvarez', 'denim jacket sale',    NOW() - INTERVAL '2 days'),
  ('Sofia Alvarez', 'linen pants',          NOW() - INTERVAL '12 hours'),
  ('James Okafor',  'knit sweater',         NOW() - INTERVAL '3 days'),
  ('James Okafor',  'black dress',          NOW() - INTERVAL '1 day'),
  ('James Okafor',  'floral dress',         NOW() - INTERVAL '8 hours'),
  ('Lena Park',     'floral dress',         NOW() - INTERVAL '2 days'),
  ('Lena Park',     'tote bag',             NOW() - INTERVAL '1 day'),
  ('Lena Park',     'white blouse',         NOW() - INTERVAL '3 hours')
) AS v(shopper_name, term, ts) ON s.name = v.shopper_name;
