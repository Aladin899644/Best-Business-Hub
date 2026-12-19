PRAGMA foreign_keys = ON;

-- 1. Users registry for payment ownership & role verification
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- 2. Payment Orders (authoritative order & amount record)
CREATE TABLE IF NOT EXISTS payment_orders (
  order_id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL CHECK (provider IN ('bkash', 'nagad')),
  order_type TEXT NOT NULL DEFAULT 'subscription' CHECK (order_type IN ('subscription', 'product', 'service')),
  plan_code TEXT NOT NULL DEFAULT 'weekly_pro',
  item_title TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  amount REAL NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'BDT' CHECK (currency = 'BDT'),
  gateway_payment_id TEXT NOT NULL DEFAULT '',
  gateway_transaction_id TEXT NOT NULL DEFAULT '',
  checkout_url TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'EXPIRED', 'REFUNDED', 'UNKNOWN')),
  failure_reason TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  verified_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_payment_orders_user ON payment_orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status ON payment_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_orders_provider ON payment_orders(provider, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_orders_gateway_pid ON payment_orders(provider, gateway_payment_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_orders_idemp ON payment_orders(user_id, idempotency_key) WHERE idempotency_key != '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_orders_unique_trx ON payment_orders(provider, gateway_transaction_id) WHERE gateway_transaction_id != '';

-- 3. Payment Transactions (gateway execution / verification ledger)
CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  invoice_number TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('bkash', 'nagad')),
  gateway_payment_id TEXT NOT NULL DEFAULT '',
  gateway_transaction_id TEXT NOT NULL DEFAULT '',
  payer_reference TEXT NOT NULL DEFAULT '',
  customer_msisdn TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'BDT' CHECK (currency = 'BDT'),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'CANCELLED', 'EXPIRED', 'REFUNDED', 'UNKNOWN')),
  gateway_status_code TEXT NOT NULL DEFAULT '',
  gateway_status_message TEXT NOT NULL DEFAULT '',
  raw_response_redacted TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  verified_at INTEGER,
  FOREIGN KEY (order_id) REFERENCES payment_orders(order_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_payment_tx_order ON payment_transactions(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_tx_user ON payment_transactions(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_tx_provider_trx ON payment_transactions(provider, gateway_transaction_id) WHERE gateway_transaction_id != '';

-- 4. Payment Callbacks (immutable callback audit & replay prevention)
CREATE TABLE IF NOT EXISTS payment_callbacks (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL CHECK (provider IN ('bkash', 'nagad')),
  gateway_payment_id TEXT NOT NULL DEFAULT '',
  gateway_transaction_id TEXT NOT NULL DEFAULT '',
  callback_status TEXT NOT NULL DEFAULT '',
  signature_valid INTEGER NOT NULL DEFAULT 0 CHECK (signature_valid IN (0, 1)),
  source_ip TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  processed INTEGER NOT NULL DEFAULT 0 CHECK (processed IN (0, 1)),
  processing_result TEXT NOT NULL DEFAULT '',
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_cb_order ON payment_callbacks(order_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_cb_pid ON payment_callbacks(provider, gateway_payment_id);

-- 5. Subscriptions (activated ONLY after authoritative gateway verification)
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  plan_code TEXT NOT NULL DEFAULT 'weekly_pro',
  status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'expired', 'cancelled', 'refunded')),
  active_order_id TEXT NOT NULL DEFAULT '',
  trial_started_at INTEGER NOT NULL DEFAULT 0,
  trial_ends_at INTEGER NOT NULL DEFAULT 0,
  paid_until INTEGER NOT NULL DEFAULT 0,
  last_verified_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status, paid_until);

-- 6. Payment Audit Logs (append-only security & financial audit trail)
CREATE TABLE IF NOT EXISTS payment_audit_logs (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  details TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payment_audit_order ON payment_audit_logs(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_audit_created ON payment_audit_logs(created_at DESC);

-- 7. Refunds (admin-authorized refund ledger)
CREATE TABLE IF NOT EXISTS refunds (
  refund_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  invoice_number TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('bkash', 'nagad')),
  gateway_payment_id TEXT NOT NULL DEFAULT '',
  original_trx_id TEXT NOT NULL,
  refund_trx_id TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'BDT' CHECK (currency = 'BDT'),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCESS', 'FAILED', 'UNKNOWN')),
  initiated_by TEXT NOT NULL,
  raw_response_redacted TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  FOREIGN KEY (order_id) REFERENCES payment_orders(order_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refunds_created ON refunds(created_at DESC);
