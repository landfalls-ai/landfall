-- Multi-currency, part one: amounts become minor units with a currency. Shipped ahead of the
-- checkout change that writes the new column.
ALTER TABLE orders
  RENAME COLUMN total_cents TO amount_minor,
  ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'USD';
