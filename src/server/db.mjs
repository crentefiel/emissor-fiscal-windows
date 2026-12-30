import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { DEFAULT_DB_PATH } from './paths.mjs';

export { DEFAULT_DB_PATH };

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS company (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cnpj TEXT DEFAULT '',
  companyName TEXT DEFAULT '',
  tradeName TEXT DEFAULT '',
  ie TEXT DEFAULT '',
  ieExempt INTEGER DEFAULT 0,
  im TEXT DEFAULT '',
  cnae TEXT DEFAULT '',
  taxRegime TEXT DEFAULT '1',
  logoBase64 TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  zipCode TEXT DEFAULT '',
  street TEXT DEFAULT '',
  number TEXT DEFAULT '',
  complement TEXT DEFAULT '',
  neighborhood TEXT DEFAULT '',
  city TEXT DEFAULT '',
  cityCode TEXT DEFAULT '',
  state TEXT DEFAULT '',
  stateCode TEXT DEFAULT '',
  updatedAt TEXT DEFAULT ''
);

INSERT OR IGNORE INTO company (id, updatedAt) VALUES (1, datetime('now', 'localtime'));

CREATE TABLE IF NOT EXISTS fiscal_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  environment TEXT DEFAULT 'homologation',
  certConfigured INTEGER DEFAULT 0,
  certPfxEnc TEXT DEFAULT '',
  certPassEnc TEXT DEFAULT '',
  certCnpj TEXT DEFAULT '',
  certCompanyName TEXT DEFAULT '',
  certSubject TEXT DEFAULT '',
  certIssuer TEXT DEFAULT '',
  certSerial TEXT DEFAULT '',
  certThumbprint TEXT DEFAULT '',
  certNotBefore TEXT DEFAULT '',
  certNotAfter TEXT DEFAULT '',
  nfeSerie INTEGER DEFAULT 1,
  nfeNextNumber INTEGER DEFAULT 1,
  nfceSerie INTEGER DEFAULT 1,
  nfceNextNumber INTEGER DEFAULT 1,
  nfceCsc TEXT DEFAULT '',
  nfceCscId TEXT DEFAULT '',
  nfseSerie TEXT DEFAULT '1',
  nfseNextDpsNumber INTEGER DEFAULT 1,
  defaultCfopInternal TEXT DEFAULT '5102',
  defaultCfopInterstate TEXT DEFAULT '6102',
  defaultCsosn TEXT DEFAULT '102',
  defaultOrigin TEXT DEFAULT '0',
  defaultServiceCode TEXT DEFAULT '130501',
  defaultIssRate REAL DEFAULT 2.0,
  printerA4 TEXT DEFAULT '',
  printerThermal TEXT DEFAULT '',
  thermalWidth TEXT DEFAULT '80mm'
);

INSERT OR IGNORE INTO fiscal_config (id) VALUES (1);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  personType TEXT DEFAULT 'PJ',
  cpfCnpj TEXT UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  tradeName TEXT DEFAULT '',
  ie TEXT DEFAULT '',
  ieIndicator TEXT DEFAULT '9',
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  zipCode TEXT DEFAULT '',
  street TEXT DEFAULT '',
  number TEXT DEFAULT '',
  complement TEXT DEFAULT '',
  neighborhood TEXT DEFAULT '',
  city TEXT DEFAULT '',
  cityCode TEXT DEFAULT '',
  state TEXT DEFAULT '',
  stateCode TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  createdAt TEXT DEFAULT '',
  updatedAt TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(name);
CREATE INDEX IF NOT EXISTS idx_clients_cpfcnpj ON clients(cpfCnpj);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT DEFAULT '',
  barCode TEXT DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  itemType TEXT DEFAULT 'product',
  unit TEXT DEFAULT 'UN',
  costPrice REAL DEFAULT 0,
  profitPercent REAL DEFAULT 0,
  sellingPrice REAL DEFAULT 0,
  stock REAL DEFAULT 0,
  minStock REAL DEFAULT 0,
  trackStock INTEGER DEFAULT 1,
  active INTEGER DEFAULT 1,
  ncm TEXT DEFAULT '',
  cest TEXT DEFAULT '',
  origin TEXT DEFAULT '0',
  cfopInternal TEXT DEFAULT '5102',
  cfopInterstate TEXT DEFAULT '6102',
  csosn TEXT DEFAULT '102',
  cstIcms TEXT DEFAULT '00',
  icmsRate REAL DEFAULT 0,
  ipiCst TEXT DEFAULT '99',
  ipiRate REAL DEFAULT 0,
  pisCst TEXT DEFAULT '49',
  pisRate REAL DEFAULT 0,
  cofinsCst TEXT DEFAULT '49',
  cofinsRate REAL DEFAULT 0,
  serviceCode TEXT DEFAULT '',
  nbsCode TEXT DEFAULT '',
  issRate REAL DEFAULT 0,
  createdAt TEXT DEFAULT '',
  updatedAt TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
CREATE INDEX IF NOT EXISTS idx_products_code ON products(code);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barCode);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  productId INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  productName TEXT DEFAULT '',
  type TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  previousStock REAL NOT NULL DEFAULT 0,
  newStock REAL NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  invoiceId INTEGER,
  createdAt TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(productId, id DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_invoice ON stock_movements(invoiceId);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model TEXT NOT NULL,
  environment TEXT NOT NULL,
  serie TEXT DEFAULT '1',
  number INTEGER NOT NULL,
  accessKey TEXT DEFAULT '',
  nfseNumber TEXT DEFAULT '',
  protocol TEXT DEFAULT '',
  status TEXT NOT NULL,
  cStat TEXT DEFAULT '',
  xMotivo TEXT DEFAULT '',
  clientId INTEGER,
  clientName TEXT DEFAULT '',
  clientCpfCnpj TEXT DEFAULT '',
  clientPhone TEXT DEFAULT '',
  clientEmail TEXT DEFAULT '',
  totalProducts REAL DEFAULT 0,
  discount REAL DEFAULT 0,
  freight REAL DEFAULT 0,
  totalValue REAL DEFAULT 0,
  itemsJson TEXT DEFAULT '[]',
  paymentsJson TEXT DEFAULT '[]',
  transportJson TEXT DEFAULT '{}',
  notes TEXT DEFAULT '',
  xmlPath TEXT DEFAULT '',
  pdfPath TEXT DEFAULT '',
  cceXmlPath TEXT DEFAULT '',
  ccePdfPath TEXT DEFAULT '',
  cceProtocol TEXT DEFAULT '',
  cceText TEXT DEFAULT '',
  cancelProtocol TEXT DEFAULT '',
  cancelJustification TEXT DEFAULT '',
  qrCodeUrl TEXT DEFAULT '',
  issuedAt TEXT DEFAULT '',
  createdAt TEXT DEFAULT '',
  updatedAt TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_invoices_issued ON invoices(issuedAt DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_model_status ON invoices(model, status);

CREATE TABLE IF NOT EXISTS inutilizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model TEXT NOT NULL,
  environment TEXT NOT NULL,
  serie TEXT DEFAULT '1',
  startNumber INTEGER NOT NULL,
  endNumber INTEGER NOT NULL,
  justification TEXT NOT NULL,
  protocol TEXT DEFAULT '',
  cStat TEXT DEFAULT '',
  xMotivo TEXT DEFAULT '',
  xmlPath TEXT DEFAULT '',
  createdAt TEXT DEFAULT ''
);
`;

export function openDatabase(dbPath = DEFAULT_DB_PATH) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);
  return db;
}

export function nowIsoLocal() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const absOff = Math.abs(off);
  const hh = pad(Math.floor(absOff / 60));
  const mm = pad(absOff % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${hh}:${mm}`;
}

export function getCompany(db) {
  return db.prepare('SELECT * FROM company WHERE id = 1').get();
}

export function getFiscalConfig(db) {
  return db.prepare('SELECT * FROM fiscal_config WHERE id = 1').get();
}
