import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { nowIsoLocal } from './db.mjs';
import { UF_TO_IBGE, onlyDigits } from './lookup.mjs';

export const DEFAULT_SIGE_DB_PATH = 'C:\\SIGE Lite\\data.sqlite';

function mapTaxRegime(val) {
  const s = String(val ?? '').trim().toLowerCase();
  if (s === '4' || s.includes('mei')) return '4';
  if (s === '3' || s.includes('normal') || s.includes('presumido') || s.includes('real')) return '3';
  return '1';
}

function deriveInterstateCfop(cfopInternal) {
  const clean = onlyDigits(cfopInternal);
  if (clean.length === 4 && clean.startsWith('5')) {
    return '6' + clean.slice(1);
  }
  if (clean.length === 4 && clean.startsWith('6')) {
    return clean;
  }
  return '6102';
}

function getActiveRows(sigeDb, tableNames, table) {
  if (!tableNames.has(table)) return [];
  const cols = sigeDb
    .prepare(`PRAGMA table_info("${table}")`)
    .all()
    .map((c) => c.name);
  if (cols.includes('TrashTitle')) {
    return sigeDb
      .prepare(`SELECT * FROM "${table}" WHERE TrashTitle IS NULL OR TrashTitle = ''`)
      .all();
  }
  return sigeDb.prepare(`SELECT * FROM "${table}"`).all();
}

export function importFromSigeLite(emissorDb, sigeDbPath = DEFAULT_SIGE_DB_PATH) {
  if (!existsSync(sigeDbPath)) {
    return {
      ok: false,
      error: `Arquivo do SIGE Lite não encontrado em ${sigeDbPath}.`,
      imported: { companies: 0, products: 0, clients: 0, fiscalUpdated: false },
    };
  }

  let sigeDb;
  try {
    sigeDb = new DatabaseSync(sigeDbPath, { readOnly: true });
    const tables = new Set(
      sigeDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => r.name)
    );

    const companies = getActiveRows(sigeDb, tables, 'Companies');
    const products = getActiveRows(sigeDb, tables, 'Products');
    const people = getActiveRows(sigeDb, tables, 'People');
    const users = getActiveRows(sigeDb, tables, 'Users');
    const fiscalConfigs = getActiveRows(sigeDb, tables, 'ConfigurationFiscal');

    const now = nowIsoLocal();
    let importedCompanies = 0;
    let importedProducts = 0;
    let importedClients = 0;
    let fiscalUpdated = false;

    emissorDb.exec('BEGIN IMMEDIATE');
    try {
      // 1. Company
      if (companies.length > 0) {
        const c = companies[0];
        const state = String(c.Address_State || '').trim().toUpperCase();
        const stateCode = String(c.Address_StateCode || UF_TO_IBGE[state] || '').trim();
        let logoBase64 = String(c.Logo || '').trim();
        if (logoBase64 && !logoBase64.startsWith('data:')) {
          logoBase64 = `data:image/png;base64,${logoBase64}`;
        }

        emissorDb
          .prepare(
            `UPDATE company SET
              cnpj = ?, companyName = ?, tradeName = ?, ie = ?, ieExempt = ?,
              cnae = ?, taxRegime = ?, logoBase64 = COALESCE(NULLIF(?, ''), logoBase64),
              phone = ?, email = ?, zipCode = ?, street = ?, number = ?,
              complement = ?, neighborhood = ?, city = ?, cityCode = ?,
              state = ?, stateCode = ?, updatedAt = ?
            WHERE id = 1`
          )
          .run(
            onlyDigits(c.Cnpj),
            String(c.CompanyName || c.Name || '').trim(),
            String(c.Name || c.CompanyName || '').trim(),
            String(c.IE || '').trim(),
            c.IEExempt ? 1 : 0,
            onlyDigits(c.MainCNAE).slice(0, 7),
            mapTaxRegime(c.TaxRegime),
            logoBase64,
            String(c.Phone || '').trim(),
            String(c.Email || '').trim(),
            onlyDigits(c.Address_ZipCode).slice(0, 8),
            String(c.Address_Street || '').trim(),
            String(c.Address_Number || '').trim() || 'S/N',
            String(c.Address_Complement || '').trim(),
            String(c.Address_Neighborhood || '').trim(),
            String(c.Address_City || '').trim(),
            onlyDigits(c.Address_CityCode),
            state,
            stateCode,
            now
          );
        importedCompanies = 1;
      }

      // 2. Products
      const findProductByCode = emissorDb.prepare('SELECT id FROM products WHERE code = ? AND code != \'\' LIMIT 1');
      const findProductByBarcode = emissorDb.prepare('SELECT id FROM products WHERE barCode = ? AND barCode != \'\' LIMIT 1');
      const findProductByName = emissorDb.prepare('SELECT id FROM products WHERE name = ? LIMIT 1');
      const insertProduct = emissorDb.prepare(
        `INSERT INTO products (
          code, barCode, name, itemType, unit, costPrice, profitPercent, sellingPrice,
          stock, minStock, trackStock, active, ncm, cest, origin, cfopInternal, cfopInterstate,
          csosn, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '102', ?, ?)`
      );
      const updateProduct = emissorDb.prepare(
        `UPDATE products SET
          code = ?, barCode = ?, name = ?, itemType = ?, unit = ?,
          costPrice = ?, profitPercent = ?, sellingPrice = ?, stock = ?, minStock = ?,
          trackStock = ?, active = ?, ncm = ?, cest = ?, origin = ?,
          cfopInternal = ?, cfopInterstate = ?, updatedAt = ?
        WHERE id = ?`
      );

      for (const p of products) {
        const name = String(p.Name || '').trim();
        if (!name) continue;
        const code = String(p.Code || '').trim();
        const barCode = String(p.BarCode || '').trim();
        const genre = String(p.Genre || '').toLowerCase();
        const unit = String(p.UnitOfMeasurement || p.UnitOfMeasurementCode || 'UN').trim().slice(0, 6) || 'UN';
        const itemType = genre.includes('servi') || unit.toUpperCase() === 'SV' ? 'service' : 'product';
        const cfopInternal = onlyDigits(p.CFOPCode).slice(0, 4) || '5102';
        const cfopInterstate = deriveInterstateCfop(cfopInternal);
        const origin = String(p.ProductOrigin ?? '0').trim().slice(0, 1) || '0';

        const existing =
          (code ? findProductByCode.get(code) : null) ||
          (barCode ? findProductByBarcode.get(barCode) : null) ||
          findProductByName.get(name);

        if (existing) {
          updateProduct.run(
            code,
            barCode,
            name,
            itemType,
            unit,
            Number(p.CostPrice || 0),
            Number(p.ProfitPercent || 0),
            Number(p.SellingPrice || 0),
            Number(p.Stock || 0),
            Number(p.StockAlert || 0),
            p.IgnoreStockAlert ? 0 : 1,
            p.InactiveProduct ? 0 : 1,
            onlyDigits(p.NCM).slice(0, 8),
            onlyDigits(p.CEST).slice(0, 7),
            origin,
            cfopInternal,
            cfopInterstate,
            now,
            existing.id
          );
        } else {
          insertProduct.run(
            code,
            barCode,
            name,
            itemType,
            unit,
            Number(p.CostPrice || 0),
            Number(p.ProfitPercent || 0),
            Number(p.SellingPrice || 0),
            Number(p.Stock || 0),
            Number(p.StockAlert || 0),
            p.IgnoreStockAlert ? 0 : 1,
            p.InactiveProduct ? 0 : 1,
            onlyDigits(p.NCM).slice(0, 8),
            onlyDigits(p.CEST).slice(0, 7),
            origin,
            cfopInternal,
            cfopInterstate,
            now,
            now
          );
        }
        importedProducts++;
      }

      // 3. People -> Clients
      const upsertClientByDoc = emissorDb.prepare(
        `INSERT INTO clients (
          personType, cpfCnpj, name, tradeName, ie, ieIndicator, email, phone,
          zipCode, street, number, complement, neighborhood, city, cityCode, state, stateCode,
          createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cpfCnpj) DO UPDATE SET
          personType = excluded.personType,
          name = excluded.name,
          tradeName = excluded.tradeName,
          ie = excluded.ie,
          ieIndicator = excluded.ieIndicator,
          email = excluded.email,
          phone = excluded.phone,
          zipCode = excluded.zipCode,
          street = excluded.street,
          number = excluded.number,
          complement = excluded.complement,
          neighborhood = excluded.neighborhood,
          city = excluded.city,
          cityCode = excluded.cityCode,
          state = excluded.state,
          stateCode = excluded.stateCode,
          updatedAt = excluded.updatedAt`
      );
      const insertClientNoDoc = emissorDb.prepare(
        `INSERT INTO clients (
          personType, cpfCnpj, name, tradeName, ie, ieIndicator, email, phone,
          zipCode, street, number, complement, neighborhood, city, cityCode, state, stateCode,
          createdAt, updatedAt
        ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const findClientNoDoc = emissorDb.prepare('SELECT id FROM clients WHERE cpfCnpj IS NULL AND name = ? LIMIT 1');

      for (const person of people) {
        const cpfCnpj = onlyDigits(person.CpfCnpj);
        const name = String(person.CompanyName || person.Name || '').trim();
        if (!name && !cpfCnpj) continue;

        const isNatural = String(person.Type || '').toLowerCase() === 'natural' || cpfCnpj.length === 11;
        const personType = isNatural ? 'PF' : 'PJ';
        const ie = String(person.IE || '').trim();
        const ieIndicator = person.IEExempt ? '2' : ie ? '1' : '9';
        const state = String(person.Address_State || '').trim().toUpperCase();
        const stateCode = String(person.Address_StateCode || UF_TO_IBGE[state] || '').trim();

        const params = [
          personType,
          name || cpfCnpj,
          String(person.Name || person.CompanyName || '').trim(),
          ie,
          ieIndicator,
          String(person.Email || '').trim(),
          String(person.Phone || '').trim(),
          onlyDigits(person.Address_ZipCode).slice(0, 8),
          String(person.Address_Street || '').trim(),
          String(person.Address_Number || '').trim() || 'S/N',
          String(person.Address_Complement || '').trim(),
          String(person.Address_Neighborhood || '').trim(),
          String(person.Address_City || '').trim(),
          onlyDigits(person.Address_CityCode),
          state,
          stateCode,
        ];

        if (cpfCnpj) {
          upsertClientByDoc.run(
            params[0],
            cpfCnpj,
            ...params.slice(1),
            now,
            now
          );
          importedClients++;
        } else if (!findClientNoDoc.get(params[1])) {
          insertClientNoDoc.run(...params, now, now);
          importedClients++;
        }
      }

      // 4. Users numbering & ConfigurationFiscal
      const userWithNums = users.find((u) => Number(u.NFeNumber) > 0 || Number(u.NFCeNumber) > 0);
      if (userWithNums) {
        const current = emissorDb.prepare('SELECT * FROM fiscal_config WHERE id = 1').get();
        const nfeSerie = Number(userWithNums.NFeSerie) > 0 ? Number(userWithNums.NFeSerie) : current.nfeSerie;
        const nfeNext = Math.max(Number(current.nfeNextNumber || 1), Number(userWithNums.NFeNumber || 1));
        const nfceSerie = Number(userWithNums.NFCeSerie) > 0 ? Number(userWithNums.NFCeSerie) : current.nfceSerie;
        const nfceNext = Math.max(Number(current.nfceNextNumber || 1), Number(userWithNums.NFCeNumber || 1));
        emissorDb
          .prepare(
            `UPDATE fiscal_config SET nfeSerie = ?, nfeNextNumber = ?, nfceSerie = ?, nfceNextNumber = ? WHERE id = 1`
          )
          .run(nfeSerie, nfeNext, nfceSerie, nfceNext);
        fiscalUpdated = true;
      }

      if (fiscalConfigs.length > 0) {
        const fc = fiscalConfigs[0];
        const env = fc.NFeUseHomologation ? 'homologation' : 'production';
        emissorDb
          .prepare(
            `UPDATE fiscal_config SET
              environment = ?,
              nfceCsc = COALESCE(NULLIF(?, ''), nfceCsc),
              nfceCscId = COALESCE(NULLIF(?, ''), nfceCscId)
            WHERE id = 1`
          )
          .run(env, String(fc.NFCeToken || '').trim(), String(fc.NFCeTokenCode || '').trim());
        fiscalUpdated = true;
      }

      emissorDb.exec('COMMIT');
    } catch (err) {
      emissorDb.exec('ROLLBACK');
      throw err;
    }

    const total = importedCompanies + importedProducts + importedClients + (fiscalUpdated ? 1 : 0);
    return {
      ok: true,
      imported: {
        companies: importedCompanies,
        products: importedProducts,
        clients: importedClients,
        fiscalUpdated,
      },
      message:
        total === 0
          ? 'Banco do SIGE Lite encontrado, porém sem registros cadastrados para importar.'
          : `Importação concluída: ${importedCompanies} empresa(s), ${importedProducts} produto(s), ${importedClients} cliente(s).`,
    };
  } finally {
    if (sigeDb) {
      try {
        sigeDb.close();
      } catch {
        // ignore close errors
      }
    }
  }
}
