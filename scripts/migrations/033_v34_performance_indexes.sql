BEGIN;

CREATE INDEX IF NOT EXISTS idx_quotes_updated_at ON quotes (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_date_desc ON quotes (date DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_finance_orders_status_date ON finance_orders (order_status, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_crm_site_visits_visit_date ON crm_site_visits (visit_date DESC);
CREATE INDEX IF NOT EXISTS idx_customer_invoices_status_date ON customer_invoices (status, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_notifications_unread_user ON erp_notifications (target_user_id, is_read);

INSERT INTO schema_migrations (version, description)
VALUES ('033', 'V3.4 composite performance lookup indexes')
ON CONFLICT (version) DO NOTHING;

COMMIT;
