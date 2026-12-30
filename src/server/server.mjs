import { spawn } from 'node:child_process';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { URL, fileURLToPath } from 'node:url';

import { dpapiProtect, dpapiUnprotect, runBridge } from './bridge-client.mjs';
import { DEFAULT_DB_PATH, getCompany, getFiscalConfig, nowIsoLocal, openDatabase } from './db.mjs';
import {
  UF_TO_IBGE,
  isValidCnpj,
  isValidCpf,
  lookupCep,
  lookupCnpj,
  onlyDigits,
} from './lookup.mjs';
import { BASE_DIR, DATA_DIR, NOTAS_PDF_DIR, NOTAS_XML_DIR, UI_DIR } from './paths.mjs';
import { importFromSigeLite } from './sige-importer.mjs';
import { adjustStock, deductInvoiceStock, revertInvoiceStock } from './stock.mjs';
import { exportMonthZip } from './zip-exporter.mjs';

export const APP_VERSION = '1.0.0';
export { BASE_DIR, DATA_DIR, NOTAS_XML_DIR, NOTAS_PDF_DIR, UI_DIR };

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.xml': 'application/xml; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

async function getFiscalModule() {
  return import('../fiscal/index.mjs');
}

function ensureDirectories() {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(NOTAS_XML_DIR, { recursive: true });
  mkdirSync(NOTAS_PDF_DIR, { recursive: true });
}

function sanitizeFilenamePart(value, fallback = 'SemNome') {
  const s = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return s || fallback;
}

function modelLabel(model) {
  if (model === '55') return 'NFe';
  if (model === '65') return 'NFCe';
  if (model === 'NFSE') return 'NFSe';
  return sanitizeFilenamePart(model, 'NF');
}

function parseJsonSafe(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function buildCertificateSummary(fc) {
  const configured = Boolean(fc?.certConfigured && fc?.certPfxEnc);
  let daysRemaining = 0;
  let isExpired = false;

  if (configured && fc.certNotAfter) {
    const expMs = Date.parse(fc.certNotAfter);
    if (Number.isFinite(expMs)) {
      const diff = expMs - Date.now();
      daysRemaining = Math.ceil(diff / (1000 * 60 * 60 * 24));
      isExpired = diff < 0;
    }
  }

  return {
    configured,
    cnpj: fc?.certCnpj || '',
    companyName: fc?.certCompanyName || '',
    subject: fc?.certSubject || '',
    issuer: fc?.certIssuer || '',
    serialNumber: fc?.certSerial || '',
    thumbprint: fc?.certThumbprint || '',
    notBefore: fc?.certNotBefore || '',
    notAfter: fc?.certNotAfter || '',
    daysRemaining,
    isExpired,
  };
}

function sanitizeFiscalConfig(fc) {
  if (!fc) return {};
  const {
    certPfxEnc: _pfx,
    certPassEnc: _pass,
    ...rest
  } = fc;
  return {
    ...rest,
    certConfigured: Boolean(fc.certConfigured && fc.certPfxEnc),
  };
}

async function getDecryptedCertificate(fc) {
  if (!fc?.certConfigured || !fc?.certPfxEnc || !fc?.certPassEnc) {
    throw new HttpError(
      400,
      'Certificado Digital A1 não configurado. Acesse Configurações e envie seu arquivo .pfx/.p12.'
    );
  }
  const pfxBase64 = await dpapiUnprotect(fc.certPfxEnc);
  const pfxPassword = await dpapiUnprotect(fc.certPassEnc);
  if (!pfxBase64) {
    throw new HttpError(400, 'Falha ao descriptografar o Certificado Digital A1.');
  }
  return { pfxBase64, pfxPassword };
}

function hydrateInvoice(db, row) {
  if (!row) return null;
  const items = parseJsonSafe(row.itemsJson, []);
  const payments = parseJsonSafe(row.paymentsJson, []);
  const transport = parseJsonSafe(row.transportJson, {});
  let customer = null;
  if (row.clientId) {
    customer = db.prepare('SELECT * FROM clients WHERE id = ?').get(row.clientId) || null;
  } else if (row.clientCpfCnpj) {
    customer =
      db.prepare('SELECT * FROM clients WHERE cpfCnpj = ?').get(onlyDigits(row.clientCpfCnpj)) || null;
  }
  if (!customer && (row.clientName || row.clientCpfCnpj)) {
    customer = {
      name: row.clientName || '',
      cpfCnpj: row.clientCpfCnpj || '',
      phone: row.clientPhone || '',
      email: row.clientEmail || '',
    };
  }
  return {
    ...row,
    items,
    payments,
    transport,
    customer,
  };
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new HttpError(413, 'Payload excede o limite máximo permitido.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolveBody({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolveBody({});
        return;
      }
      try {
        resolveBody(JSON.parse(raw));
      } catch {
        rejectBody(new HttpError(400, 'JSON inválido no corpo da requisição.'));
      }
    });
    req.on('error', (err) => rejectBody(err));
  });
}

function serveStaticFile(reqPath, res) {
  const cleanRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const fullPath = resolve(UI_DIR, normalize(cleanRel));
  const uiRoot = resolve(UI_DIR);
  if (!fullPath.startsWith(uiRoot)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!existsSync(fullPath) || statSync(fullPath).isDirectory()) {
    // SPA fallback to index.html for unknown non-api paths
    const fallback = join(UI_DIR, 'index.html');
    if (existsSync(fallback) && !extname(cleanRel)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      createReadStream(fallback).pipe(res);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  createReadStream(fullPath).pipe(res);
}

function updateCompanyRow(db, data = {}) {
  const current = getCompany(db);
  const state = (data.state !== undefined ? String(data.state) : current.state || '')
    .trim()
    .toUpperCase();
  const stateCode =
    data.stateCode !== undefined && String(data.stateCode).trim() !== ''
      ? String(data.stateCode).trim()
      : UF_TO_IBGE[state] || current.stateCode || '';

  const fields = {
    cnpj: data.cnpj !== undefined ? onlyDigits(data.cnpj) : current.cnpj,
    companyName: data.companyName !== undefined ? String(data.companyName).trim() : current.companyName,
    tradeName: data.tradeName !== undefined ? String(data.tradeName).trim() : current.tradeName,
    ie: data.ie !== undefined ? String(data.ie).trim() : current.ie,
    ieExempt: data.ieExempt !== undefined ? (data.ieExempt ? 1 : 0) : current.ieExempt,
    im: data.im !== undefined ? String(data.im).trim() : current.im,
    cnae: data.cnae !== undefined ? onlyDigits(data.cnae).slice(0, 7) : current.cnae,
    taxRegime: data.taxRegime !== undefined ? String(data.taxRegime) : current.taxRegime,
    logoBase64: data.logoBase64 !== undefined ? String(data.logoBase64) : current.logoBase64,
    phone: data.phone !== undefined ? String(data.phone).trim() : current.phone,
    email: data.email !== undefined ? String(data.email).trim() : current.email,
    zipCode: data.zipCode !== undefined ? onlyDigits(data.zipCode).slice(0, 8) : current.zipCode,
    street: data.street !== undefined ? String(data.street).trim() : current.street,
    number: data.number !== undefined ? String(data.number).trim() : current.number,
    complement: data.complement !== undefined ? String(data.complement).trim() : current.complement,
    neighborhood:
      data.neighborhood !== undefined ? String(data.neighborhood).trim() : current.neighborhood,
    city: data.city !== undefined ? String(data.city).trim() : current.city,
    cityCode: data.cityCode !== undefined ? onlyDigits(data.cityCode) : current.cityCode,
    state,
    stateCode,
    updatedAt: nowIsoLocal(),
  };

  db.prepare(
    `UPDATE company SET
      cnpj = ?, companyName = ?, tradeName = ?, ie = ?, ieExempt = ?,
      im = ?, cnae = ?, taxRegime = ?, logoBase64 = ?, phone = ?, email = ?,
      zipCode = ?, street = ?, number = ?, complement = ?, neighborhood = ?,
      city = ?, cityCode = ?, state = ?, stateCode = ?, updatedAt = ?
    WHERE id = 1`
  ).run(
    fields.cnpj,
    fields.companyName,
    fields.tradeName,
    fields.ie,
    fields.ieExempt,
    fields.im,
    fields.cnae,
    fields.taxRegime,
    fields.logoBase64,
    fields.phone,
    fields.email,
    fields.zipCode,
    fields.street,
    fields.number,
    fields.complement,
    fields.neighborhood,
    fields.city,
    fields.cityCode,
    fields.state,
    fields.stateCode,
    fields.updatedAt
  );
  return getCompany(db);
}

function updateFiscalConfigRow(db, data = {}) {
  const current = getFiscalConfig(db);
  const env =
    data.environment === 'production' || data.environment === 'homologation'
      ? data.environment
      : current.environment;
  const thermalWidth =
    data.thermalWidth === '58mm' || data.thermalWidth === '80mm'
      ? data.thermalWidth
      : current.thermalWidth;

  const nfeSerie =
    data.nfeSerie !== undefined ? parseInt(data.nfeSerie, 10) : current.nfeSerie;
  if (!Number.isInteger(nfeSerie) || nfeSerie < 1 || nfeSerie > 999) {
    throw new HttpError(400, 'Série NF-e (55) deve estar entre 1 e 999.');
  }
  const nfceSerie =
    data.nfceSerie !== undefined ? parseInt(data.nfceSerie, 10) : current.nfceSerie;
  if (!Number.isInteger(nfceSerie) || nfceSerie < 1 || nfceSerie > 999) {
    throw new HttpError(400, 'Série NFC-e (65) deve estar entre 1 e 999.');
  }

  db.prepare(
    `UPDATE fiscal_config SET
      environment = ?,
      nfeSerie = ?,
      nfeNextNumber = ?,
      nfceSerie = ?,
      nfceNextNumber = ?,
      nfceCsc = ?,
      nfceCscId = ?,
      nfseSerie = ?,
      nfseNextDpsNumber = ?,
      defaultCfopInternal = ?,
      defaultCfopInterstate = ?,
      defaultCsosn = ?,
      defaultOrigin = ?,
      defaultServiceCode = ?,
      defaultIssRate = ?,
      printerA4 = ?,
      printerThermal = ?,
      thermalWidth = ?
    WHERE id = 1`
  ).run(
    env,
    nfeSerie,
    data.nfeNextNumber !== undefined
      ? Math.max(1, parseInt(data.nfeNextNumber, 10) || 1)
      : current.nfeNextNumber,
    nfceSerie,
    data.nfceNextNumber !== undefined
      ? Math.max(1, parseInt(data.nfceNextNumber, 10) || 1)
      : current.nfceNextNumber,
    data.nfceCsc !== undefined ? String(data.nfceCsc).trim() : current.nfceCsc,
    data.nfceCscId !== undefined ? String(data.nfceCscId).trim() : current.nfceCscId,
    data.nfseSerie !== undefined ? String(data.nfseSerie).trim() || '1' : current.nfseSerie,
    data.nfseNextDpsNumber !== undefined
      ? Math.max(1, parseInt(data.nfseNextDpsNumber, 10) || 1)
      : current.nfseNextDpsNumber,
    data.defaultCfopInternal !== undefined
      ? onlyDigits(data.defaultCfopInternal) || '5102'
      : current.defaultCfopInternal,
    data.defaultCfopInterstate !== undefined
      ? onlyDigits(data.defaultCfopInterstate) || '6102'
      : current.defaultCfopInterstate,
    data.defaultCsosn !== undefined ? String(data.defaultCsosn).trim() || '102' : current.defaultCsosn,
    data.defaultOrigin !== undefined ? String(data.defaultOrigin).trim() || '0' : current.defaultOrigin,
    data.defaultServiceCode !== undefined
      ? String(data.defaultServiceCode).trim() || '130501'
      : current.defaultServiceCode,
    data.defaultIssRate !== undefined ? Number(data.defaultIssRate) || 0 : current.defaultIssRate,
    data.printerA4 !== undefined ? String(data.printerA4) : current.printerA4,
    data.printerThermal !== undefined ? String(data.printerThermal) : current.printerThermal,
    thermalWidth
  );
  return getFiscalConfig(db);
}

function upsertClientFromPayload(db, clientInput) {
  if (!clientInput) return null;
  const cpfCnpj = onlyDigits(clientInput.cpfCnpj);
  const name = String(clientInput.name || clientInput.companyName || '').trim();
  if (!cpfCnpj && !name) return null;

  const state = String(clientInput.state || '').trim().toUpperCase();
  const stateCode = String(clientInput.stateCode || UF_TO_IBGE[state] || '').trim();
  const personType =
    clientInput.personType === 'PF' || clientInput.personType === 'PJ'
      ? clientInput.personType
      : cpfCnpj.length === 11
      ? 'PF'
      : 'PJ';
  const isPf = personType === 'PF' || cpfCnpj.length === 11;
  const ie = isPf ? '' : String(clientInput.ie || '').trim();
  const ieIndicator = isPf
    ? '9'
    : String(clientInput.ieIndicator || (ie ? '1' : '9')).trim();
  const now = nowIsoLocal();

  if (cpfCnpj) {
    const existing = db.prepare('SELECT id FROM clients WHERE cpfCnpj = ?').get(cpfCnpj);
    if (existing) {
      db.prepare(
        `UPDATE clients SET
          personType = ?, name = COALESCE(NULLIF(?, ''), name),
          tradeName = COALESCE(NULLIF(?, ''), tradeName),
          ie = CASE WHEN ? = 'PF' THEN '' ELSE COALESCE(NULLIF(?, ''), ie) END,
          ieIndicator = ?,
          email = COALESCE(NULLIF(?, ''), email),
          phone = COALESCE(NULLIF(?, ''), phone),
          zipCode = COALESCE(NULLIF(?, ''), zipCode),
          street = COALESCE(NULLIF(?, ''), street),
          number = COALESCE(NULLIF(?, ''), number),
          complement = COALESCE(NULLIF(?, ''), complement),
          neighborhood = COALESCE(NULLIF(?, ''), neighborhood),
          city = COALESCE(NULLIF(?, ''), city),
          cityCode = COALESCE(NULLIF(?, ''), cityCode),
          state = COALESCE(NULLIF(?, ''), state),
          stateCode = COALESCE(NULLIF(?, ''), stateCode),
          updatedAt = ?
        WHERE id = ?`
      ).run(
        personType,
        name,
        String(clientInput.tradeName || '').trim(),
        personType,
        ie,
        ieIndicator,
        String(clientInput.email || '').trim(),
        String(clientInput.phone || '').trim(),
        onlyDigits(clientInput.zipCode).slice(0, 8),
        String(clientInput.street || '').trim(),
        String(clientInput.number || '').trim(),
        String(clientInput.complement || '').trim(),
        String(clientInput.neighborhood || '').trim(),
        String(clientInput.city || '').trim(),
        onlyDigits(clientInput.cityCode),
        state,
        stateCode,
        now,
        existing.id
      );
      return db.prepare('SELECT * FROM clients WHERE id = ?').get(existing.id);
    }

    const info = db
      .prepare(
        `INSERT INTO clients (
          personType, cpfCnpj, name, tradeName, ie, ieIndicator, email, phone,
          zipCode, street, number, complement, neighborhood, city, cityCode, state, stateCode,
          notes, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        personType,
        cpfCnpj,
        name || cpfCnpj,
        String(clientInput.tradeName || '').trim(),
        ie,
        ieIndicator,
        String(clientInput.email || '').trim(),
        String(clientInput.phone || '').trim(),
        onlyDigits(clientInput.zipCode).slice(0, 8),
        String(clientInput.street || '').trim(),
        String(clientInput.number || '').trim() || 'S/N',
        String(clientInput.complement || '').trim(),
        String(clientInput.neighborhood || '').trim(),
        String(clientInput.city || '').trim(),
        onlyDigits(clientInput.cityCode),
        state,
        stateCode,
        String(clientInput.notes || '').trim(),
        now,
        now
      );
    return db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(info.lastInsertRowid));
  }

  return null;
}

function hydrateItems(db, rawItems = [], fiscalConfig, company, customer) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new HttpError(400, 'Adicione ao menos um produto ou serviço na nota fiscal.');
  }
  const emitUf = String(company?.state || '').toUpperCase();
  const destUf = String(customer?.state || emitUf).toUpperCase();
  const isInterstate = Boolean(emitUf && destUf && emitUf !== destUf);

  return rawItems.map((raw, idx) => {
    const product = raw.productId
      ? db.prepare('SELECT * FROM products WHERE id = ?').get(Number(raw.productId))
      : null;

    const quantity = Number(raw.quantity ?? raw.qty ?? 1);
    const unitPrice = Number(raw.unitPrice ?? raw.price ?? product?.sellingPrice ?? 0);
    const discount = Number(raw.discount ?? 0);
    const total = Math.max(0, Math.round((quantity * unitPrice - discount) * 100) / 100);

    const cfopInternal =
      raw.cfopInternal || product?.cfopInternal || fiscalConfig.defaultCfopInternal || '5102';
    const cfopInterstate =
      raw.cfopInterstate || product?.cfopInterstate || fiscalConfig.defaultCfopInterstate || '6102';
    const cfop = raw.cfop || (isInterstate ? cfopInterstate : cfopInternal);

    return {
      index: idx + 1,
      productId: product?.id || raw.productId || null,
      code: String(raw.code || product?.code || idx + 1),
      barCode: String(raw.barCode || product?.barCode || ''),
      name: String(raw.name || product?.name || '').trim(),
      itemType: raw.itemType || product?.itemType || 'product',
      unit: String(raw.unit || product?.unit || 'UN').slice(0, 6),
      quantity,
      unitPrice,
      discount,
      total,
      ncm: onlyDigits(raw.ncm ?? product?.ncm ?? ''),
      cest: onlyDigits(raw.cest ?? product?.cest ?? ''),
      origin: String(raw.origin ?? product?.origin ?? fiscalConfig.defaultOrigin ?? '0'),
      cfop,
      cfopInternal,
      cfopInterstate,
      csosn: String(raw.csosn ?? product?.csosn ?? fiscalConfig.defaultCsosn ?? '102'),
      cstIcms: String(raw.cstIcms ?? product?.cstIcms ?? '00'),
      icmsRate: Number(raw.icmsRate ?? product?.icmsRate ?? 0),
      ipiCst: String(raw.ipiCst ?? product?.ipiCst ?? '99'),
      ipiRate: Number(raw.ipiRate ?? product?.ipiRate ?? 0),
      pisCst: String(raw.pisCst ?? product?.pisCst ?? '49'),
      pisRate: Number(raw.pisRate ?? product?.pisRate ?? 0),
      cofinsCst: String(raw.cofinsCst ?? product?.cofinsCst ?? '49'),
      cofinsRate: Number(raw.cofinsRate ?? product?.cofinsRate ?? 0),
      serviceCode: String(
        raw.serviceCode ?? product?.serviceCode ?? fiscalConfig.defaultServiceCode ?? '130501'
      ),
      nbsCode: String(raw.nbsCode ?? product?.nbsCode ?? ''),
      issRate: Number(raw.issRate ?? product?.issRate ?? fiscalConfig.defaultIssRate ?? 2.0),
    };
  });
}

function getSerieAndNumber(fc, model) {
  if (model === '65') {
    return {
      serie: String(fc.nfceSerie || 1),
      number: Number(fc.nfceNextNumber || 1),
    };
  }
  if (model === 'NFSE') {
    return {
      serie: String(fc.nfseSerie || '1'),
      number: Number(fc.nfseNextDpsNumber || 1),
    };
  }
  return {
    serie: String(fc.nfeSerie || 1),
    number: Number(fc.nfeNextNumber || 1),
  };
}

function incrementNextNumber(db, model, currentNumber) {
  const next = Number(currentNumber) + 1;
  if (model === '65') {
    db.prepare('UPDATE fiscal_config SET nfceNextNumber = ? WHERE id = 1').run(next);
  } else if (model === 'NFSE') {
    db.prepare('UPDATE fiscal_config SET nfseNextDpsNumber = ? WHERE id = 1').run(next);
  } else {
    db.prepare('UPDATE fiscal_config SET nfeNextNumber = ? WHERE id = 1').run(next);
  }
}

function validateEmitData(company, model, customer, { dryRun = false } = {}) {
  if (!company?.cnpj || company.cnpj.length !== 14) {
    throw new HttpError(400, 'Configure o CNPJ da empresa emitente em Configurações.');
  }
  if (!company?.companyName) {
    throw new HttpError(400, 'Configure a Razão Social da empresa emitente em Configurações.');
  }
  if (!company?.state || !company?.cityCode) {
    throw new HttpError(
      400,
      'Configure o endereço completo (UF e Código IBGE do Município) da empresa emitente.'
    );
  }
  if (model !== 'NFSE' && !dryRun && !onlyDigits(company.ie)) {
    throw new HttpError(
      400,
      'Para emitir NF-e (55) ou NFC-e (65) na SEFAZ, informe a Inscrição Estadual (CF-DF no DF) da SUA EMPRESA em Configurações. Se a nota for de serviço (ex: impressão, arte, gráfica sem CF-DF), selecione "NFS-e Nacional" no topo da tela (NFS-e não exige Inscrição Estadual).'
    );
  }
  if (model === '55' && (!customer || !customer.cpfCnpj || !customer.name)) {
    throw new HttpError(400, 'NF-e (Modelo 55) exige destinatário com CPF/CNPJ e Nome/Razão Social.');
  }
  if (model === 'NFSE' && (!customer || !customer.cpfCnpj || !customer.name)) {
    throw new HttpError(400, 'NFS-e exige tomador com CPF/CNPJ e Nome/Razão Social.');
  }
}

async function ensureInvoicePdf(db, invoice) {
  if (invoice.pdfPath && existsSync(invoice.pdfPath)) {
    return invoice.pdfPath;
  }
  const fiscal = await getFiscalModule();
  const company = getCompany(db);
  const fc = getFiscalConfig(db);
  const hydrated = hydrateInvoice(db, invoice);
  const label = modelLabel(invoice.model);
  const clientSlug = sanitizeFilenamePart(invoice.clientName || 'Consumidor');
  const pdfPath =
    invoice.pdfPath ||
    join(NOTAS_PDF_DIR, `DANFE_${label}_${invoice.number}_${clientSlug}.pdf`);

  const html = fiscal.renderDanfeHtml({
    invoice: hydrated,
    company,
    fiscalConfig: fc,
    paperWidth: invoice.model === '65' ? fc.thermalWidth || '80mm' : 'A4',
  });
  await fiscal.renderHtmlToPdf({
    html,
    outputPdfPath: pdfPath,
    paperType: invoice.model === '65' ? fc.thermalWidth || '80mm' : 'A4',
  });
  db.prepare('UPDATE invoices SET pdfPath = ?, updatedAt = ? WHERE id = ?').run(
    pdfPath,
    nowIsoLocal(),
    invoice.id
  );
  return pdfPath;
}

export function createAppServer({ dbPath = DEFAULT_DB_PATH } = {}) {
  ensureDirectories();
  const db = openDatabase(dbPath);

  const server = createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      if (!pathname.startsWith('/api/')) {
        serveStaticFile(pathname, res);
        return;
      }

      // 1. Health
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { ok: true, version: APP_VERSION });
        return;
      }

      // 2. Dashboard
      if (method === 'GET' && pathname === '/api/dashboard') {
        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        const now = new Date();
        const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

        const monthRows = db
          .prepare(
            `SELECT model, COUNT(*) as cnt, COALESCE(SUM(totalValue), 0) as total
             FROM invoices
             WHERE substr(issuedAt, 1, 7) = ? AND status IN ('authorized', 'simulated')
             GROUP BY model`
          )
          .all(ym);

        let nfeMonth = 0;
        let nfceMonth = 0;
        let nfseMonth = 0;
        let totalMonthValue = 0;
        for (const r of monthRows) {
          if (r.model === '55') nfeMonth = r.cnt;
          else if (r.model === '65') nfceMonth = r.cnt;
          else if (r.model === 'NFSE') nfseMonth = r.cnt;
          totalMonthValue += Number(r.total || 0);
        }

        const lowStockCount = db
          .prepare(
            `SELECT COUNT(*) as c FROM products
             WHERE active = 1 AND trackStock = 1 AND itemType != 'service' AND stock <= minStock`
          )
          .get().c;
        const clientsCount = db.prepare('SELECT COUNT(*) as c FROM clients').get().c;
        const productsCount = db.prepare('SELECT COUNT(*) as c FROM products WHERE active = 1').get().c;
        const recentInvoices = db
          .prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 10')
          .all()
          .map((row) => hydrateInvoice(db, row));

        sendJson(res, 200, {
          ok: true,
          certificateStatus: buildCertificateSummary(fc),
          environment: fc.environment,
          company,
          counts: {
            nfeMonth,
            nfceMonth,
            nfseMonth,
            totalMonthValue: Math.round(totalMonthValue * 100) / 100,
            lowStockCount,
            clientsCount,
            productsCount,
          },
          recentInvoices,
        });
        return;
      }

      // 3. Settings
      if (method === 'GET' && pathname === '/api/settings') {
        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        sendJson(res, 200, {
          ok: true,
          company,
          fiscal: sanitizeFiscalConfig(fc),
          certificate: buildCertificateSummary(fc),
        });
        return;
      }

      if (method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const companyPayload = body.company || (body.cnpj !== undefined || body.companyName !== undefined ? body : null);
        const fiscalPayload =
          body.fiscal ||
          (body.environment !== undefined ||
          body.nfeSerie !== undefined ||
          body.nfceSerie !== undefined ||
          body.printerA4 !== undefined ||
          body.thermalWidth !== undefined
            ? body
            : null);

        if (companyPayload) updateCompanyRow(db, companyPayload);
        if (fiscalPayload) updateFiscalConfigRow(db, fiscalPayload);

        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        sendJson(res, 200, {
          ok: true,
          company,
          fiscal: sanitizeFiscalConfig(fc),
          certificate: buildCertificateSummary(fc),
        });
        return;
      }

      // 4. Certificate A1
      if (method === 'POST' && pathname === '/api/certificate/upload') {
        const body = await readJsonBody(req);
        const rawPfx = String(body.pfxBase64 || '').replace(/^data:[^;]+;base64,/i, '').trim();
        const password = String(body.password ?? '');
        const autoFillCompany = body.autoFillCompany !== false;

        if (!rawPfx) {
          throw new HttpError(400, 'Selecione um arquivo de certificado .pfx ou .p12.');
        }

        const inspected = await runBridge({
          action: 'inspect-pfx',
          pfxBase64: rawPfx,
          password,
        });
        if (inspected.hasPrivateKey === false) {
          throw new HttpError(400, 'O arquivo selecionado não possui chave privada (A1).');
        }

        const certPfxEnc = await dpapiProtect(rawPfx);
        const certPassEnc = await dpapiProtect(password);

        db.prepare(
          `UPDATE fiscal_config SET
            certConfigured = 1,
            certPfxEnc = ?,
            certPassEnc = ?,
            certCnpj = ?,
            certCompanyName = ?,
            certSubject = ?,
            certIssuer = ?,
            certSerial = ?,
            certThumbprint = ?,
            certNotBefore = ?,
            certNotAfter = ?
          WHERE id = 1`
        ).run(
          certPfxEnc,
          certPassEnc,
          inspected.cnpj || '',
          inspected.companyName || '',
          inspected.subject || '',
          inspected.issuer || '',
          inspected.serialNumber || '',
          inspected.thumbprint || '',
          inspected.notBefore || '',
          inspected.notAfter || ''
        );

        let autoFilled = false;
        let autoFillWarning = '';
        if (autoFillCompany && inspected.cnpj && inspected.cnpj.length === 14) {
          try {
            const cnpjData = await lookupCnpj(inspected.cnpj);
            const currentCompany = getCompany(db);
            updateCompanyRow(db, {
              ...cnpjData,
              ie: cnpjData.ie || currentCompany.ie,
              im: currentCompany.im,
              logoBase64: currentCompany.logoBase64,
            });
            autoFilled = true;
          } catch (err) {
            autoFillWarning = err.message;
            const currentCompany = getCompany(db);
            if (!currentCompany.cnpj) {
              updateCompanyRow(db, {
                cnpj: inspected.cnpj,
                companyName: inspected.companyName || currentCompany.companyName,
                tradeName: inspected.companyName || currentCompany.tradeName,
              });
            }
          }
        }

        const fc = getFiscalConfig(db);
        sendJson(res, 200, {
          ok: true,
          certificate: buildCertificateSummary(fc),
          company: getCompany(db),
          autoFilled,
          autoFillWarning,
        });
        return;
      }

      if (method === 'DELETE' && pathname === '/api/certificate') {
        db.prepare(
          `UPDATE fiscal_config SET
            certConfigured = 0, certPfxEnc = '', certPassEnc = '',
            certCnpj = '', certCompanyName = '', certSubject = '',
            certIssuer = '', certSerial = '', certThumbprint = '',
            certNotBefore = '', certNotAfter = ''
          WHERE id = 1`
        ).run();
        const fc = getFiscalConfig(db);
        sendJson(res, 200, { ok: true, certificate: buildCertificateSummary(fc) });
        return;
      }

      // 5. Printers
      if (method === 'GET' && pathname === '/api/printers') {
        const result = await runBridge({ action: 'list-printers' });
        sendJson(res, 200, {
          ok: true,
          printers: result.printers || [],
          defaultPrinter: result.defaultPrinter || '',
        });
        return;
      }

      // 6. SEFAZ Status
      if (method === 'GET' && pathname === '/api/sefaz/status') {
        const model = reqUrl.searchParams.get('model') || '55';
        const fc = getFiscalConfig(db);
        const company = getCompany(db);
        const { pfxBase64, pfxPassword } = await getDecryptedCertificate(fc);
        const fiscal = await getFiscalModule();
        const statusRes = await fiscal.checkSefazStatus({
          model,
          environment: fc.environment,
          uf: company.state || 'SP',
          pfxBase64,
          pfxPassword,
          bridgeRunner: runBridge,
        });
        sendJson(res, 200, statusRes);
        return;
      }

      // 7. Lookups
      let m = pathname.match(/^\/api\/lookup\/document\/([^/]+)$/);
      if (method === 'GET' && m) {
        const digits = onlyDigits(decodeURIComponent(m[1]));

        if (digits.length === 11) {
          if (!isValidCpf(digits)) {
            sendJson(res, 400, {
              ok: false,
              type: 'PF',
              valid: false,
              error: 'CPF inválido. Verifique os 11 dígitos informados.',
            });
            return;
          }

          const localClient = db
            .prepare('SELECT * FROM clients WHERE cpfCnpj = ? LIMIT 1')
            .get(digits);
          if (localClient) {
            sendJson(res, 200, {
              ok: true,
              type: 'PF',
              valid: true,
              foundLocally: true,
              source: 'local',
              cpf: digits,
              client: { ...localClient, personType: 'PF', ie: '', ieIndicator: '9' },
            });
            return;
          }

          const lastInv = db
            .prepare(
              `SELECT clientName, clientCpfCnpj, clientPhone, clientEmail
               FROM invoices
               WHERE clientCpfCnpj = ? AND TRIM(COALESCE(clientName, '')) != ''
               ORDER BY id DESC LIMIT 1`
            )
            .get(digits);
          if (lastInv) {
            sendJson(res, 200, {
              ok: true,
              type: 'PF',
              valid: true,
              foundLocally: true,
              source: 'invoice_history',
              cpf: digits,
              client: {
                id: null,
                personType: 'PF',
                cpfCnpj: digits,
                name: lastInv.clientName,
                tradeName: '',
                ieIndicator: '9',
                ie: '',
                phone: lastInv.clientPhone || '',
                email: lastInv.clientEmail || '',
                zipCode: '',
                street: '',
                number: '',
                complement: '',
                neighborhood: '',
                city: '',
                cityCode: '',
                state: '',
                stateCode: '',
              },
            });
            return;
          }

          sendJson(res, 200, {
            ok: true,
            type: 'PF',
            valid: true,
            foundLocally: false,
            source: 'validated',
            cpf: digits,
            personType: 'PF',
            ieIndicator: '9',
            notice:
              'CPF válido (Pessoa Física). Por lei (LGPD), a Receita Federal não disponibiliza consulta pública de nome e endereço por CPF. Informe o Nome Completo e o CEP (o endereço e o IBGE serão preenchidos automaticamente) — o cliente ficará salvo para as próximas notas.',
          });
          return;
        }

        if (digits.length === 14) {
          if (!isValidCnpj(digits)) {
            sendJson(res, 400, {
              ok: false,
              type: 'PJ',
              valid: false,
              error: 'CNPJ inválido. Verifique os 14 dígitos informados.',
            });
            return;
          }

          const existingLocal = db
            .prepare('SELECT * FROM clients WHERE cpfCnpj = ? LIMIT 1')
            .get(digits);

          try {
            const data = await lookupCnpj(digits);
            const merged = {
              ...data,
              localClientId: existingLocal?.id || null,
              ie: data.ie || existingLocal?.ie || '',
              ieIndicator:
                data.ie || existingLocal?.ie
                  ? '1'
                  : existingLocal?.ieIndicator || data.ieIndicator || '9',
              phone: data.phone || existingLocal?.phone || '',
              email: data.email || existingLocal?.email || '',
            };
            sendJson(res, 200, {
              ok: true,
              type: 'PJ',
              valid: true,
              foundLocally: Boolean(existingLocal),
              source: 'receita',
              data: merged,
              ...merged,
            });
            return;
          } catch (err) {
            if (existingLocal) {
              sendJson(res, 200, {
                ok: true,
                type: 'PJ',
                valid: true,
                foundLocally: true,
                source: 'local',
                localClientId: existingLocal.id,
                data: existingLocal,
                ...existingLocal,
                cnpj: digits,
                companyName: existingLocal.name,
              });
              return;
            }
            throw err;
          }
        }

        sendJson(res, 400, {
          ok: false,
          valid: false,
          error: 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.',
        });
        return;
      }

      m = pathname.match(/^\/api\/lookup\/cnpj\/([^/]+)$/);
      if (method === 'GET' && m) {
        const data = await lookupCnpj(decodeURIComponent(m[1]));
        sendJson(res, 200, { ok: true, data, ...data });
        return;
      }

      m = pathname.match(/^\/api\/lookup\/cep\/([^/]+)$/);
      if (method === 'GET' && m) {
        const data = await lookupCep(decodeURIComponent(m[1]));
        sendJson(res, 200, { ok: true, data, ...data });
        return;
      }

      // 8. Clients CRUD
      if (method === 'GET' && pathname === '/api/clients') {
        const q = (reqUrl.searchParams.get('q') || '').trim();
        let rows;
        if (q) {
          const like = `%${q}%`;
          const digits = onlyDigits(q);
          rows = db
            .prepare(
              `SELECT * FROM clients
               WHERE name LIKE ? OR tradeName LIKE ? OR email LIKE ? OR city LIKE ?
               ${digits ? 'OR cpfCnpj LIKE ?' : ''}
               ORDER BY name ASC LIMIT 200`
            )
            .all(...(digits ? [like, like, like, like, `%${digits}%`] : [like, like, like, like]));
        } else {
          rows = db.prepare('SELECT * FROM clients ORDER BY name ASC LIMIT 500').all();
        }
        sendJson(res, 200, { ok: true, clients: rows });
        return;
      }

      if (method === 'POST' && pathname === '/api/clients') {
        const body = await readJsonBody(req);
        const name = String(body.name || body.companyName || '').trim();
        const cpfCnpj = onlyDigits(body.cpfCnpj) || null;
        if (!name) {
          throw new HttpError(400, 'Nome / Razão Social do cliente é obrigatório.');
        }

        const state = String(body.state || '').trim().toUpperCase();
        const stateCode = String(body.stateCode || UF_TO_IBGE[state] || '').trim();
        const personType =
          body.personType === 'PF' || body.personType === 'PJ'
            ? body.personType
            : cpfCnpj && cpfCnpj.length === 11
            ? 'PF'
            : 'PJ';
        const now = nowIsoLocal();

        try {
            const isPf = personType === 'PF' || (cpfCnpj && cpfCnpj.length === 11);
            const ie = isPf ? '' : String(body.ie || '').trim();
            const ieIndicator = isPf ? '9' : String(body.ieIndicator || (body.ie ? '1' : '9'));
            const info = db
            .prepare(
              `INSERT INTO clients (
                personType, cpfCnpj, name, tradeName, ie, ieIndicator, email, phone,
                zipCode, street, number, complement, neighborhood, city, cityCode, state, stateCode,
                notes, createdAt, updatedAt
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              personType,
              cpfCnpj,
              name,
              String(body.tradeName || '').trim(),
              ie,
              ieIndicator,
              String(body.email || '').trim(),
              String(body.phone || '').trim(),
              onlyDigits(body.zipCode).slice(0, 8),
              String(body.street || '').trim(),
              String(body.number || '').trim() || 'S/N',
              String(body.complement || '').trim(),
              String(body.neighborhood || '').trim(),
              String(body.city || '').trim(),
              onlyDigits(body.cityCode),
              state,
              stateCode,
              String(body.notes || '').trim(),
              now,
              now
            );
          const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(info.lastInsertRowid));
          sendJson(res, 201, { ok: true, client });
          return;
        } catch (err) {
          if (String(err.message).includes('UNIQUE')) {
            throw new HttpError(409, 'Já existe um cliente cadastrado com este CPF/CNPJ.');
          }
          throw err;
        }
      }

      m = pathname.match(/^\/api\/clients\/(\d+)$/);
      if (m) {
        const clientId = Number(m[1]);
        const existing = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
        if (!existing) throw new HttpError(404, 'Cliente não encontrado.');

        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const name = String(body.name ?? existing.name).trim();
          if (!name) throw new HttpError(400, 'Nome / Razão Social é obrigatório.');
          const cpfCnpj =
            body.cpfCnpj !== undefined ? onlyDigits(body.cpfCnpj) || null : existing.cpfCnpj;
          const state = String(body.state ?? existing.state).trim().toUpperCase();
          const stateCode =
            body.stateCode !== undefined && String(body.stateCode).trim() !== ''
              ? String(body.stateCode).trim()
              : UF_TO_IBGE[state] || existing.stateCode;
          const now = nowIsoLocal();

          const nextType = body.personType || (cpfCnpj && cpfCnpj.length === 11 ? 'PF' : existing.personType);
          const isPfPut = nextType === 'PF' || (cpfCnpj && cpfCnpj.length === 11);
          const nextIe = isPfPut ? '' : String(body.ie ?? existing.ie).trim();
          const nextIeInd = isPfPut ? '9' : String(body.ieIndicator ?? existing.ieIndicator);

          try {
            db.prepare(
              `UPDATE clients SET
                personType = ?, cpfCnpj = ?, name = ?, tradeName = ?, ie = ?, ieIndicator = ?,
                email = ?, phone = ?, zipCode = ?, street = ?, number = ?, complement = ?,
                neighborhood = ?, city = ?, cityCode = ?, state = ?, stateCode = ?,
                notes = ?, updatedAt = ?
              WHERE id = ?`
            ).run(
              nextType,
              cpfCnpj,
              name,
              String(body.tradeName ?? existing.tradeName).trim(),
              nextIe,
              nextIeInd,
              String(body.email ?? existing.email).trim(),
              String(body.phone ?? existing.phone).trim(),
              onlyDigits(body.zipCode ?? existing.zipCode).slice(0, 8),
              String(body.street ?? existing.street).trim(),
              String(body.number ?? existing.number).trim(),
              String(body.complement ?? existing.complement).trim(),
              String(body.neighborhood ?? existing.neighborhood).trim(),
              String(body.city ?? existing.city).trim(),
              onlyDigits(body.cityCode ?? existing.cityCode),
              state,
              stateCode,
              String(body.notes ?? existing.notes).trim(),
              now,
              clientId
            );
          } catch (err) {
            if (String(err.message).includes('UNIQUE')) {
              throw new HttpError(409, 'Já existe outro cliente com este CPF/CNPJ.');
            }
            throw err;
          }
          const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
          sendJson(res, 200, { ok: true, client });
          return;
        }

        if (method === 'DELETE') {
          db.prepare('DELETE FROM clients WHERE id = ?').run(clientId);
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // 9. Products & Stock CRUD
      if (method === 'GET' && pathname === '/api/products') {
        const q = (reqUrl.searchParams.get('q') || '').trim();
        const lowStock = reqUrl.searchParams.get('lowStock') === '1';
        const where = [];
        const params = [];

        if (q) {
          const like = `%${q}%`;
          where.push('(name LIKE ? OR code LIKE ? OR barCode LIKE ? OR ncm LIKE ?)');
          params.push(like, like, like, like);
        }
        if (lowStock) {
          where.push("active = 1 AND trackStock = 1 AND itemType != 'service' AND stock <= minStock");
        }

        const sql = `SELECT * FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name ASC LIMIT 500`;
        const rows = db.prepare(sql).all(...params);
        sendJson(res, 200, { ok: true, products: rows });
        return;
      }

      if (method === 'POST' && pathname === '/api/products') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        if (!name) throw new HttpError(400, 'Nome do produto/serviço é obrigatório.');
        const fc = getFiscalConfig(db);
        const now = nowIsoLocal();
        const initialStock = Number(body.stock || 0);
        const trackStock = body.trackStock === undefined ? 1 : body.trackStock ? 1 : 0;
        const itemType = body.itemType === 'service' ? 'service' : 'product';

        const info = db
          .prepare(
            `INSERT INTO products (
              code, barCode, name, itemType, unit, costPrice, profitPercent, sellingPrice,
              stock, minStock, trackStock, active, ncm, cest, origin, cfopInternal, cfopInterstate,
              csosn, cstIcms, icmsRate, ipiCst, ipiRate, pisCst, pisRate, cofinsCst, cofinsRate,
              serviceCode, nbsCode, issRate, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            String(body.code || '').trim(),
            String(body.barCode || '').trim(),
            name,
            itemType,
            String(body.unit || (itemType === 'service' ? 'SV' : 'UN')).trim().slice(0, 6),
            Number(body.costPrice || 0),
            Number(body.profitPercent || 0),
            Number(body.sellingPrice || 0),
            0, // stock set via adjustStock below if initialStock != 0
            Number(body.minStock || 0),
            trackStock,
            body.active === undefined ? 1 : body.active ? 1 : 0,
            onlyDigits(body.ncm).slice(0, 8),
            onlyDigits(body.cest).slice(0, 7),
            String(body.origin ?? fc.defaultOrigin ?? '0'),
            onlyDigits(body.cfopInternal || fc.defaultCfopInternal || '5102'),
            onlyDigits(body.cfopInterstate || fc.defaultCfopInterstate || '6102'),
            String(body.csosn || fc.defaultCsosn || '102'),
            String(body.cstIcms || '00'),
            Number(body.icmsRate || 0),
            String(body.ipiCst || '99'),
            Number(body.ipiRate || 0),
            String(body.pisCst || '49'),
            Number(body.pisRate || 0),
            String(body.cofinsCst || '49'),
            Number(body.cofinsRate || 0),
            String(body.serviceCode || fc.defaultServiceCode || ''),
            String(body.nbsCode || ''),
            Number(body.issRate ?? fc.defaultIssRate ?? 0),
            now,
            now
          );

        const productId = Number(info.lastInsertRowid);
        if (initialStock !== 0) {
          adjustStock(db, {
            productId,
            type: initialStock > 0 ? 'IN' : 'ADJUST',
            quantity: initialStock,
            reason: 'Estoque inicial no cadastro',
          });
        }
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
        sendJson(res, 201, { ok: true, product });
        return;
      }

      m = pathname.match(/^\/api\/products\/(\d+)\/stock-movements$/);
      if (method === 'GET' && m) {
        const productId = Number(m[1]);
        const movements = db
          .prepare('SELECT * FROM stock_movements WHERE productId = ? ORDER BY id DESC LIMIT 200')
          .all(productId);
        sendJson(res, 200, { ok: true, movements });
        return;
      }

      m = pathname.match(/^\/api\/products\/(\d+)\/stock$/);
      if (method === 'POST' && m) {
        const productId = Number(m[1]);
        const body = await readJsonBody(req);
        const movement = adjustStock(db, {
          productId,
          type: body.type,
          quantity: body.quantity,
          reason: body.reason || 'Ajuste manual',
        });
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
        sendJson(res, 200, { ok: true, movement, product });
        return;
      }

      m = pathname.match(/^\/api\/products\/(\d+)$/);
      if (m) {
        const productId = Number(m[1]);
        const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
        if (!existing) throw new HttpError(404, 'Produto não encontrado.');

        if (method === 'PUT') {
          const body = await readJsonBody(req);
          const name = String(body.name ?? existing.name).trim();
          if (!name) throw new HttpError(400, 'Nome do produto é obrigatório.');
          const now = nowIsoLocal();

          db.prepare(
            `UPDATE products SET
              code = ?, barCode = ?, name = ?, itemType = ?, unit = ?,
              costPrice = ?, profitPercent = ?, sellingPrice = ?,
              minStock = ?, trackStock = ?, active = ?, ncm = ?, cest = ?,
              origin = ?, cfopInternal = ?, cfopInterstate = ?, csosn = ?,
              cstIcms = ?, icmsRate = ?, ipiCst = ?, ipiRate = ?,
              pisCst = ?, pisRate = ?, cofinsCst = ?, cofinsRate = ?,
              serviceCode = ?, nbsCode = ?, issRate = ?, updatedAt = ?
            WHERE id = ?`
          ).run(
            String(body.code ?? existing.code).trim(),
            String(body.barCode ?? existing.barCode).trim(),
            name,
            body.itemType === 'service' ? 'service' : body.itemType === 'product' ? 'product' : existing.itemType,
            String(body.unit ?? existing.unit).trim().slice(0, 6),
            Number(body.costPrice ?? existing.costPrice),
            Number(body.profitPercent ?? existing.profitPercent),
            Number(body.sellingPrice ?? existing.sellingPrice),
            Number(body.minStock ?? existing.minStock),
            body.trackStock !== undefined ? (body.trackStock ? 1 : 0) : existing.trackStock,
            body.active !== undefined ? (body.active ? 1 : 0) : existing.active,
            onlyDigits(body.ncm ?? existing.ncm).slice(0, 8),
            onlyDigits(body.cest ?? existing.cest).slice(0, 7),
            String(body.origin ?? existing.origin),
            onlyDigits(body.cfopInternal ?? existing.cfopInternal),
            onlyDigits(body.cfopInterstate ?? existing.cfopInterstate),
            String(body.csosn ?? existing.csosn),
            String(body.cstIcms ?? existing.cstIcms),
            Number(body.icmsRate ?? existing.icmsRate),
            String(body.ipiCst ?? existing.ipiCst),
            Number(body.ipiRate ?? existing.ipiRate),
            String(body.pisCst ?? existing.pisCst),
            Number(body.pisRate ?? existing.pisRate),
            String(body.cofinsCst ?? existing.cofinsCst),
            Number(body.cofinsRate ?? existing.cofinsRate),
            String(body.serviceCode ?? existing.serviceCode),
            String(body.nbsCode ?? existing.nbsCode),
            Number(body.issRate ?? existing.issRate),
            now,
            productId
          );

          if (body.stock !== undefined && Number(body.stock) !== Number(existing.stock)) {
            adjustStock(db, {
              productId,
              type: 'ADJUST',
              quantity: Number(body.stock),
              reason: 'Ajuste na edição do produto',
            });
          }

          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
          sendJson(res, 200, { ok: true, product });
          return;
        }

        if (method === 'DELETE') {
          db.prepare('DELETE FROM products WHERE id = ?').run(productId);
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // 10. Invoices Preview
      if (method === 'POST' && pathname === '/api/invoices/preview') {
        const body = await readJsonBody(req);
        const model = String(body.model || '55').toUpperCase();
        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        const customer =
          body.client ||
          (body.clientId ? db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(body.clientId)) : null) ||
          {};
        validateEmitData(company, model, customer, { dryRun: true });
        const { pfxBase64, pfxPassword } = await getDecryptedCertificate(fc);
        const items = hydrateItems(db, body.items, fc, company, customer);
        const { serie, number } = getSerieAndNumber(fc, model);
        const fiscal = await getFiscalModule();

        const discount = Number(body.discount || 0);
        const freight = Number(body.freight || 0);

        const signed = await fiscal.buildAndSignInvoice({
          model,
          environment: fc.environment,
          company,
          fiscalConfig: fc,
          customer,
          items,
          payments: body.payments || [],
          transport: body.transport || {},
          notes: body.notes || '',
          discount,
          freight,
          serie,
          number,
          pfxBase64,
          pfxPassword,
          bridgeRunner: runBridge,
        });

        const resolvedItems = Array.isArray(signed.resolvedItems)
          ? signed.resolvedItems.map((it, idx) => ({
              ...it,
              productId: it.productId ?? items[idx]?.productId ?? null,
              itemType: it.itemType || items[idx]?.itemType || 'product',
            }))
          : items;

        const totalProducts =
          signed.totals?.totalProducts ??
          items.reduce((acc, it) => acc + Number(it.total || 0), 0);
        const totalValue =
          signed.totals?.totalValue ??
          Math.max(0, Math.round((totalProducts - discount + freight) * 100) / 100);

        const previewInvoice = {
          id: 0,
          model,
          environment: fc.environment,
          serie,
          number,
          accessKey: signed.accessKey || '',
          protocol: 'PRÉ-VISUALIZAÇÃO',
          status: 'simulated',
          cStat: 'PREV',
          xMotivo: 'Pré-visualização local (sem transmissão à SEFAZ)',
          clientName: customer.name || customer.companyName || 'Consumidor Final',
          clientCpfCnpj: onlyDigits(customer.cpfCnpj),
          clientPhone: customer.phone || '',
          clientEmail: customer.email || '',
          customer,
          totalProducts,
          discount,
          freight,
          totalValue,
          items: resolvedItems,
          payments: body.payments || [],
          transport: body.transport || {},
          notes: body.notes || '',
          qrCodeUrl: signed.qrCodeUrl || '',
          issuedAt: nowIsoLocal(),
        };

        const html = fiscal.renderDanfeHtml({
          invoice: previewInvoice,
          company,
          fiscalConfig: fc,
          paperWidth: model === '65' ? fc.thermalWidth || '80mm' : 'A4',
        });

        const previewPdfPath = join(DATA_DIR, 'preview-danfe.pdf');
        try {
          await fiscal.renderHtmlToPdf({
            html,
            outputPdfPath: previewPdfPath,
            paperType: model === '65' ? fc.thermalWidth || '80mm' : 'A4',
          });
        } catch {
          // Non-fatal if Edge preview PDF fails while returning HTML
        }

        sendJson(res, 200, {
          ok: true,
          accessKey: signed.accessKey || '',
          html,
          xmlPreview: signed.xmlSigned || '',
        });
        return;
      }

      // 11. Invoices Emit
      if (method === 'POST' && pathname === '/api/invoices/emit') {
        const body = await readJsonBody(req);
        const model = String(body.model || '55').toUpperCase();
        const dryRun = Boolean(body.dryRun);
        const company = getCompany(db);
        const fc = getFiscalConfig(db);

        let customer = null;
        if (body.client && (onlyDigits(body.client.cpfCnpj) || body.client.name || body.client.companyName)) {
          customer = upsertClientFromPayload(db, body.client) || body.client;
        } else if (body.clientId) {
          customer = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(body.clientId));
        }

        validateEmitData(company, model, customer, { dryRun });
        const { pfxBase64, pfxPassword } = await getDecryptedCertificate(fc);
        const items = hydrateItems(db, body.items, fc, company, customer);
        const { serie, number } = getSerieAndNumber(fc, model);
        const fiscal = await getFiscalModule();

        const discount = Number(body.discount || 0);
        const freight = Number(body.freight || 0);

        const signed = await fiscal.buildAndSignInvoice({
          model,
          environment: fc.environment,
          company,
          fiscalConfig: fc,
          customer: customer || {},
          items,
          payments: body.payments || [],
          transport: body.transport || {},
          notes: body.notes || '',
          discount,
          freight,
          serie,
          number,
          pfxBase64,
          pfxPassword,
          bridgeRunner: runBridge,
        });

        const totalProducts =
          signed.totals?.totalProducts ??
          items.reduce((acc, it) => acc + Number(it.total || 0), 0);
        const totalValue =
          signed.totals?.totalValue ??
          Math.max(0, Math.round((totalProducts - discount + freight) * 100) / 100);
        const resolvedItems = Array.isArray(signed.resolvedItems)
          ? signed.resolvedItems.map((it, idx) => ({
              ...it,
              productId: it.productId ?? items[idx]?.productId ?? null,
              itemType: it.itemType || items[idx]?.itemType || 'product',
            }))
          : items;
        const now = nowIsoLocal();
        const label = modelLabel(model);
        const clientSlug = sanitizeFilenamePart(customer?.name || customer?.companyName || 'Consumidor');
        const keyPart = signed.accessKey || `${Date.now()}`;
        const xmlPath = join(NOTAS_XML_DIR, `${label}_${number}_${keyPart}.xml`);
        const pdfPath = join(NOTAS_PDF_DIR, `DANFE_${label}_${number}_${clientSlug}.pdf`);

        if (dryRun) {
          writeFileSync(xmlPath, signed.xmlSigned, 'utf8');
          const info = db
            .prepare(
              `INSERT INTO invoices (
                model, environment, serie, number, accessKey, nfseNumber, protocol,
                status, cStat, xMotivo, clientId, clientName, clientCpfCnpj, clientPhone, clientEmail,
                totalProducts, discount, freight, totalValue, itemsJson, paymentsJson, transportJson,
                notes, xmlPath, pdfPath, qrCodeUrl, issuedAt, createdAt, updatedAt
              ) VALUES (?, ?, ?, ?, ?, '', 'SIMULACAO-LOCAL', 'simulated', 'SIM',
                'Emissão simulada localmente (sem envio à SEFAZ)', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              model,
              fc.environment,
              serie,
              number,
              signed.accessKey || '',
              customer?.id || null,
              customer?.name || customer?.companyName || 'Consumidor Final',
              onlyDigits(customer?.cpfCnpj),
              customer?.phone || '',
              customer?.email || '',
              totalProducts,
              discount,
              freight,
              totalValue,
              JSON.stringify(resolvedItems),
              JSON.stringify(body.payments || []),
              JSON.stringify(body.transport || {}),
              String(body.notes || ''),
              xmlPath,
              pdfPath,
              signed.qrCodeUrl || '',
              now,
              now,
              now
            );

          const invoiceId = Number(info.lastInsertRowid);
          deductInvoiceStock(db, invoiceId, resolvedItems);
          incrementNextNumber(db, model, number);

          const saved = hydrateInvoice(
            db,
            db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId)
          );
          const html = fiscal.renderDanfeHtml({
            invoice: saved,
            company,
            fiscalConfig: fc,
            paperWidth: model === '65' ? fc.thermalWidth || '80mm' : 'A4',
          });
          await fiscal.renderHtmlToPdf({
            html,
            outputPdfPath: pdfPath,
            paperType: model === '65' ? fc.thermalWidth || '80mm' : 'A4',
          });

          sendJson(res, 200, { ok: true, invoice: saved });
          return;
        }

        // Real transmission to SEFAZ / ADN
        const tx = await fiscal.transmitInvoice({
          model,
          environment: fc.environment,
          uf: company.state,
          company,
          signedXml: signed.xmlSigned,
          accessKey: signed.accessKey,
          lotId: String(number),
          pfxBase64,
          pfxPassword,
          bridgeRunner: runBridge,
        });

        if (tx.authorized) {
          const finalXml = tx.authorizedXml || signed.xmlSigned;
          writeFileSync(xmlPath, finalXml, 'utf8');

          const info = db
            .prepare(
              `INSERT INTO invoices (
                model, environment, serie, number, accessKey, nfseNumber, protocol,
                status, cStat, xMotivo, clientId, clientName, clientCpfCnpj, clientPhone, clientEmail,
                totalProducts, discount, freight, totalValue, itemsJson, paymentsJson, transportJson,
                notes, xmlPath, pdfPath, qrCodeUrl, issuedAt, createdAt, updatedAt
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'authorized', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              model,
              fc.environment,
              serie,
              number,
              tx.accessKey || signed.accessKey || '',
              tx.nfseNumber || '',
              tx.protocol || '',
              String(tx.cStat || '100'),
              String(tx.xMotivo || 'Autorizado o uso da NF-e'),
              customer?.id || null,
              customer?.name || customer?.companyName || 'Consumidor Final',
              onlyDigits(customer?.cpfCnpj),
              customer?.phone || '',
              customer?.email || '',
              totalProducts,
              discount,
              freight,
              totalValue,
              JSON.stringify(resolvedItems),
              JSON.stringify(body.payments || []),
              JSON.stringify(body.transport || {}),
              String(body.notes || ''),
              xmlPath,
              pdfPath,
              signed.qrCodeUrl || '',
              now,
              now,
              now
            );

          const invoiceId = Number(info.lastInsertRowid);
          deductInvoiceStock(db, invoiceId, resolvedItems);
          incrementNextNumber(db, model, number);

          const saved = hydrateInvoice(
            db,
            db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId)
          );
          const html = fiscal.renderDanfeHtml({
            invoice: saved,
            company,
            fiscalConfig: fc,
            paperWidth: model === '65' ? fc.thermalWidth || '80mm' : 'A4',
          });
          await fiscal.renderHtmlToPdf({
            html,
            outputPdfPath: pdfPath,
            paperType: model === '65' ? fc.thermalWidth || '80mm' : 'A4',
          });

          sendJson(res, 200, { ok: true, invoice: saved });
          return;
        }

        // Rejected or error — save record without deducting stock or incrementing number
        const rejectedXmlPath = join(NOTAS_XML_DIR, `REJEITADA_${label}_${number}_${keyPart}.xml`);
        writeFileSync(rejectedXmlPath, signed.xmlSigned, 'utf8');
        const rejStatus = tx.status === 'error' ? 'error' : 'rejected';
        const cStat = String(tx.cStat || '');
        const xMotivo = String(tx.xMotivo || 'Nota rejeitada pela SEFAZ.');

        const info = db
          .prepare(
            `INSERT INTO invoices (
              model, environment, serie, number, accessKey, nfseNumber, protocol,
              status, cStat, xMotivo, clientId, clientName, clientCpfCnpj, clientPhone, clientEmail,
              totalProducts, discount, freight, totalValue, itemsJson, paymentsJson, transportJson,
              notes, xmlPath, pdfPath, qrCodeUrl, issuedAt, createdAt, updatedAt
            ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
          )
          .run(
            model,
            fc.environment,
            serie,
            number,
            tx.accessKey || signed.accessKey || '',
            tx.protocol || '',
            rejStatus,
            cStat,
            xMotivo,
            customer?.id || null,
            customer?.name || customer?.companyName || 'Consumidor Final',
            onlyDigits(customer?.cpfCnpj),
            customer?.phone || '',
            customer?.email || '',
            totalProducts,
            discount,
            freight,
            totalValue,
            JSON.stringify(resolvedItems),
            JSON.stringify(body.payments || []),
            JSON.stringify(body.transport || {}),
            String(body.notes || ''),
            rejectedXmlPath,
            signed.qrCodeUrl || '',
            now,
            now,
            now
          );

        const saved = hydrateInvoice(
          db,
          db.prepare('SELECT * FROM invoices WHERE id = ?').get(Number(info.lastInsertRowid))
        );
        sendJson(res, 200, {
          ok: false,
          error: cStat ? `Rejeição ${cStat}: ${xMotivo}` : xMotivo,
          cStat,
          xMotivo,
          invoice: saved,
        });
        return;
      }

      // 12. Export ZIP & Inutilizations (before /api/invoices/:id)
      if (method === 'GET' && pathname === '/api/invoices/export-zip') {
        const month = (reqUrl.searchParams.get('month') || '').trim();
        let rows;
        if (month) {
          rows = db
            .prepare(`SELECT * FROM invoices WHERE substr(issuedAt, 1, 7) = ? ORDER BY id ASC`)
            .all(month);
        } else {
          rows = db.prepare('SELECT * FROM invoices ORDER BY id ASC').all();
        }
        const { buffer, filename } = exportMonthZip({ invoices: rows, month });
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': buffer.length,
        });
        res.end(buffer);
        return;
      }

      if (method === 'POST' && pathname === '/api/invoices/inutilizar') {
        const body = await readJsonBody(req);
        const model = String(body.model || '55');
        const serie = String(body.serie || '1');
        const startNumber = parseInt(body.startNumber, 10);
        const endNumber = parseInt(body.endNumber, 10);
        const justification = String(body.justification || '').trim();

        if (!Number.isFinite(startNumber) || !Number.isFinite(endNumber) || startNumber < 1 || endNumber < startNumber) {
          throw new HttpError(400, 'Informe uma faixa numérica válida (Número Inicial <= Número Final).');
        }
        if (justification.length < 15) {
          throw new HttpError(400, 'A justificativa de inutilização deve ter no mínimo 15 caracteres.');
        }

        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        const { pfxBase64, pfxPassword } = await getDecryptedCertificate(fc);
        const fiscal = await getFiscalModule();

        const inutRes = await fiscal.inutilizarNumeracao({
          model,
          environment: fc.environment,
          uf: company.state,
          company,
          serie,
          startNumber,
          endNumber,
          justification,
          pfxBase64,
          pfxPassword,
          bridgeRunner: runBridge,
        });

        const xmlPath = join(
          NOTAS_XML_DIR,
          `Inutilizacao_${model}_S${serie}_${startNumber}_${endNumber}.xml`
        );
        if (inutRes.inutXml) {
          writeFileSync(xmlPath, inutRes.inutXml, 'utf8');
        }

        const now = nowIsoLocal();
        const info = db
          .prepare(
            `INSERT INTO inutilizations (
              model, environment, serie, startNumber, endNumber, justification,
              protocol, cStat, xMotivo, xmlPath, createdAt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            model,
            fc.environment,
            serie,
            startNumber,
            endNumber,
            justification,
            inutRes.protocol || '',
            String(inutRes.cStat || ''),
            String(inutRes.xMotivo || ''),
            inutRes.inutXml ? xmlPath : '',
            now
          );

        const inutilization = db
          .prepare('SELECT * FROM inutilizations WHERE id = ?')
          .get(Number(info.lastInsertRowid));
        sendJson(res, 200, { ok: Boolean(inutRes.ok), inutilization, ...inutRes });
        return;
      }

      if (method === 'GET' && pathname === '/api/inutilizations') {
        const rows = db.prepare('SELECT * FROM inutilizations ORDER BY id DESC LIMIT 200').all();
        sendJson(res, 200, { ok: true, inutilizations: rows });
        return;
      }

      // 13. List Invoices
      if (method === 'GET' && pathname === '/api/invoices') {
        const model = (reqUrl.searchParams.get('model') || '').trim();
        const status = (reqUrl.searchParams.get('status') || '').trim();
        const month = (reqUrl.searchParams.get('month') || '').trim();
        const q = (reqUrl.searchParams.get('q') || '').trim();

        const where = [];
        const params = [];
        if (model && model !== 'all') {
          where.push('model = ?');
          params.push(model);
        }
        if (status && status !== 'all') {
          where.push('status = ?');
          params.push(status);
        }
        if (month) {
          where.push('substr(issuedAt, 1, 7) = ?');
          params.push(month);
        }
        if (q) {
          const like = `%${q}%`;
          where.push(
            '(clientName LIKE ? OR clientCpfCnpj LIKE ? OR accessKey LIKE ? OR CAST(number AS TEXT) LIKE ?)'
          );
          params.push(like, like, like, like);
        }

        const sql = `SELECT * FROM invoices ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 500`;
        const invoices = db
          .prepare(sql)
          .all(...params)
          .map((row) => hydrateInvoice(db, row));
        sendJson(res, 200, { ok: true, invoices });
        return;
      }

      // 14. Invoice sub-routes (/api/invoices/:id/...)
      m = pathname.match(/^\/api\/invoices\/(\d+)\/cancel$/);
      if (method === 'POST' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        if (invoice.status === 'canceled') {
          throw new HttpError(400, 'Esta nota fiscal já está cancelada.');
        }
        if (invoice.status !== 'authorized' && invoice.status !== 'simulated') {
          throw new HttpError(400, 'Apenas notas autorizadas ou simuladas podem ser canceladas.');
        }

        const body = await readJsonBody(req);
        const justification = String(body.justification || '').trim();
        if (justification.length < 15) {
          throw new HttpError(400, 'A justificativa de cancelamento deve ter no mínimo 15 caracteres.');
        }

        const now = nowIsoLocal();
        if (invoice.status === 'simulated') {
          db.prepare(
            `UPDATE invoices SET
              status = 'canceled', cancelProtocol = 'SIMULADO-CANCEL',
              cancelJustification = ?, updatedAt = ?
            WHERE id = ?`
          ).run(justification, now, invoiceId);
          revertInvoiceStock(db, invoiceId);
          const updated = hydrateInvoice(db, db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId));
          sendJson(res, 200, { ok: true, invoice: updated });
          return;
        }

        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        const { pfxBase64, pfxPassword } = await getDecryptedCertificate(fc);
        const fiscal = await getFiscalModule();

        const cancelRes = await fiscal.cancelInvoice({
          model: invoice.model,
          environment: invoice.environment,
          uf: company.state,
          company,
          accessKey: invoice.accessKey,
          protocol: invoice.protocol,
          justification,
          seqEvent: 1,
          pfxBase64,
          pfxPassword,
          bridgeRunner: runBridge,
        });

        if (!cancelRes.ok) {
          throw new HttpError(
            422,
            `Cancelamento rejeitado (${cancelRes.cStat || ''}): ${cancelRes.xMotivo || 'Erro na SEFAZ'}`
          );
        }

        if (cancelRes.eventXml) {
          const cancelXmlPath = join(
            NOTAS_XML_DIR,
            `Cancelamento_${modelLabel(invoice.model)}_${invoice.number}_${invoice.accessKey || invoice.id}.xml`
          );
          writeFileSync(cancelXmlPath, cancelRes.eventXml, 'utf8');
        }

        db.prepare(
          `UPDATE invoices SET
            status = 'canceled', cancelProtocol = ?, cancelJustification = ?, updatedAt = ?
          WHERE id = ?`
        ).run(cancelRes.protocol || '', justification, now, invoiceId);
        revertInvoiceStock(db, invoiceId);

        const updated = hydrateInvoice(db, db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId));
        sendJson(res, 200, { ok: true, invoice: updated, cStat: cancelRes.cStat, xMotivo: cancelRes.xMotivo });
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)\/cce$/);
      if (method === 'POST' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        if (invoice.model !== '55') {
          throw new HttpError(400, 'Carta de Correção (CC-e) é permitida apenas para NF-e Modelo 55.');
        }
        if (invoice.status !== 'authorized' && invoice.status !== 'simulated') {
          throw new HttpError(400, 'A nota precisa estar autorizada para emitir Carta de Correção.');
        }

        const body = await readJsonBody(req);
        const correctionText = String(body.correctionText || '').trim();
        if (correctionText.length < 15) {
          throw new HttpError(400, 'O texto da correção deve ter no mínimo 15 caracteres.');
        }

        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        const fiscal = await getFiscalModule();
        const now = nowIsoLocal();
        let cceProtocol = 'SIMULADO-CCE';
        let cceXml = '';

        if (invoice.status === 'authorized') {
          const { pfxBase64, pfxPassword } = await getDecryptedCertificate(fc);
          const cceRes = await fiscal.sendCartaCorrecao({
            environment: invoice.environment,
            uf: company.state,
            company,
            accessKey: invoice.accessKey,
            correctionText,
            seqEvent: 1,
            pfxBase64,
            pfxPassword,
            bridgeRunner: runBridge,
          });
          if (!cceRes.ok) {
            throw new HttpError(
              422,
              `CC-e rejeitada (${cceRes.cStat || ''}): ${cceRes.xMotivo || 'Erro na SEFAZ'}`
            );
          }
          cceProtocol = cceRes.protocol || '';
          cceXml = cceRes.eventXml || '';
        }

        const cceXmlPath = join(NOTAS_XML_DIR, `CCe_NFe_${invoice.number}_${invoice.accessKey || invoice.id}.xml`);
        const ccePdfPath = join(NOTAS_PDF_DIR, `CCe_NFe_${invoice.number}.pdf`);
        if (cceXml) writeFileSync(cceXmlPath, cceXml, 'utf8');

        db.prepare(
          `UPDATE invoices SET
            cceXmlPath = ?, ccePdfPath = ?, cceProtocol = ?, cceText = ?, updatedAt = ?
          WHERE id = ?`
        ).run(cceXml ? cceXmlPath : '', ccePdfPath, cceProtocol, correctionText, now, invoiceId);

        const updated = hydrateInvoice(db, db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId));
        const html = fiscal.renderDanfeHtml({
          invoice: { ...updated, cceXml },
          company,
          fiscalConfig: fc,
          paperWidth: 'A4',
          cce: { protocol: cceProtocol, correctionText, xml: cceXml },
        });
        await fiscal.renderHtmlToPdf({ html, outputPdfPath: ccePdfPath, paperType: 'A4' });

        sendJson(res, 200, { ok: true, invoice: updated });
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)\/duplicate$/);
      if (method === 'POST' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        const hydrated = hydrateInvoice(db, invoice);
        sendJson(res, 200, {
          ok: true,
          draft: {
            model: hydrated.model,
            clientId: hydrated.clientId,
            client: hydrated.customer,
            items: hydrated.items,
            payments: hydrated.payments,
            freight: hydrated.freight,
            discount: hydrated.discount,
            transport: hydrated.transport,
            notes: hydrated.notes,
          },
        });
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)\/print-html$/);
      if (method === 'GET' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        const hydrated = hydrateInvoice(db, invoice);
        const company = getCompany(db);
        const fc = getFiscalConfig(db);
        const fiscal = await getFiscalModule();

        const paperWidth =
          reqUrl.searchParams.get('paperWidth') ||
          (invoice.model === '65' ? fc.thermalWidth || '80mm' : 'A4');
        const autoprint = reqUrl.searchParams.get('autoprint') === '1';

        let html = fiscal.renderDanfeHtml({
          invoice: hydrated,
          company,
          fiscalConfig: fc,
          paperWidth,
        });
        if (autoprint) {
          const scriptTag =
            '<script>window.addEventListener("load",function(){setTimeout(function(){window.print();},250);});</script>';
          html = html.includes('</body>') ? html.replace('</body>', `${scriptTag}</body>`) : html + scriptTag;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)\/pdf$/);
      if (method === 'GET' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        const pdfPath = await ensureInvoicePdf(db, invoice);
        const st = statSync(pdfPath);
        const download = reqUrl.searchParams.get('download') === '1';
        const fileName = `DANFE_${modelLabel(invoice.model)}_${invoice.number}.pdf`;
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': st.size,
          'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${fileName}"`,
        });
        createReadStream(pdfPath).pipe(res);
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)\/xml$/);
      if (method === 'GET' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        if (!invoice.xmlPath || !existsSync(invoice.xmlPath)) {
          throw new HttpError(404, 'Arquivo XML não encontrado no disco.');
        }
        const xmlBuf = readFileSync(invoice.xmlPath);
        const fileName = `${modelLabel(invoice.model)}_${invoice.number}_${invoice.accessKey || invoice.id}.xml`;
        res.writeHead(200, {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Length': xmlBuf.length,
          'Content-Disposition': `attachment; filename="${fileName}"`,
        });
        res.end(xmlBuf);
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)\/whatsapp$/);
      if (method === 'POST' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        const pdfPath = await ensureInvoicePdf(db, invoice);

        await runBridge({ action: 'clipboard-file', filePath: pdfPath });

        const rawPhone = onlyDigits(invoice.clientPhone);
        let waPhone = rawPhone;
        if (rawPhone.length === 10 || rawPhone.length === 11) {
          waPhone = `55${rawPhone}`;
        }
        const totalStr = Number(invoice.totalValue || 0)
          .toFixed(2)
          .replace('.', ',');
        const message = `Olá${invoice.clientName ? ' ' + invoice.clientName : ''}! Segue a ${modelLabel(invoice.model)} nº ${invoice.number} no valor de R$ ${totalStr}.`;
        const waUrl = waPhone
          ? `https://wa.me/${waPhone}?text=${encodeURIComponent(message)}`
          : `https://wa.me/?text=${encodeURIComponent(message)}`;

        sendJson(res, 200, {
          ok: true,
          pdfPath,
          waUrl,
          phone: waPhone,
          message,
        });
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)\/open-folder$/);
      if (method === 'POST' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        let targetPath = invoice.pdfPath;
        if (!targetPath || !existsSync(targetPath)) {
          targetPath = await ensureInvoicePdf(db, invoice);
        }
        const child = spawn('explorer.exe', [`/select,${targetPath}`], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        sendJson(res, 200, { ok: true, pdfPath: targetPath });
        return;
      }

      m = pathname.match(/^\/api\/invoices\/(\d+)$/);
      if (method === 'GET' && m) {
        const invoiceId = Number(m[1]);
        const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
        if (!invoice) throw new HttpError(404, 'Nota fiscal não encontrada.');
        sendJson(res, 200, { ok: true, invoice: hydrateInvoice(db, invoice) });
        return;
      }

      // 15. SIGE Lite Importer
      if (method === 'POST' && pathname === '/api/import/sige-lite') {
        const result = importFromSigeLite(db);
        sendJson(res, result.ok ? 200 : 404, result);
        return;
      }

      sendJson(res, 404, { ok: false, error: `Rota não encontrada: ${method} ${pathname}` });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const extra = err instanceof HttpError ? err.extra : {};
      sendJson(res, status, {
        ok: false,
        error: err?.message || 'Erro interno no servidor.',
        ...extra,
      });
    }
  });

  server.db = db;
  server.on('close', () => {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  });

  return server;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase();

if (isMainModule) {
  const port = Number(process.env.PORT) || 45820;
  const host = '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`EmissorFiscal API server listening on http://${host}:${port}`);
  });
}
