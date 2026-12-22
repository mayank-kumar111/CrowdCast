-- Durable, transaction-pooler-safe delivery claims. No venue or RLS changes.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS delivery_claim_token UUID,
  ADD COLUMN IF NOT EXISTS delivery_claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivery_review_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_delivery_claim_pair,
  DROP CONSTRAINT IF EXISTS notifications_delivery_claim_status,
  ADD CONSTRAINT notifications_delivery_claim_pair CHECK (
    (delivery_claim_token IS NULL) = (delivery_claimed_at IS NULL)
  ),
  ADD CONSTRAINT notifications_delivery_claim_status CHECK (
    (NOT delivery_review_required OR status = 'failed')
    AND (delivery_claim_token IS NULL OR status = 'queued' OR (status = 'failed' AND delivery_review_required))
  );
CREATE INDEX IF NOT EXISTS notifications_delivery_claim_idx
  ON notifications(location_id, status, delivery_claimed_at);
