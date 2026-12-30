import { createHash, randomInt } from 'node:crypto';
import {
  NFE_NS,
  UF_TABLE,
  dhEmiFor,
  normalizeUf,
  resolveNfceUrls,
  tpAmbOf,
} from './endpoints.mjs';

export const HOMOLOGATION_DEST_NAME =
  'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';
export const HOMOLOGATION_NFCE_PROD_NAME =
  'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL';

export const CORRECTION_USE_CONDITIONS =
  'A Carta de Correção é disciplinada pelo § 1º-A do art. 7º do Convênio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularização de erro ocorrido na emissão de documento fiscal, desde que o erro não esteja relacionado com: I - as variáveis que determinam o valor do imposto tais como: base de cálculo, alíquota, diferença de preço, quantidade, valor da operação ou da prestação; II - a correção de dados cadastrais que implique mudança do remetente ou do destinatário; III - a data de emissão ou de saída.';

export function digitsOnly(value) {
  return String(value ?? '').replace(/\D/g, '');
}

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function tag(name, value) {
  if (value === undefined || value === null || value === '') return '';
  return `<${name}>${escapeXml(value)}</${name}>`;
}

function rawTag(name, innerXml) {
  if (!innerXml) return '';
  return `<${name}>${innerXml}</${name}>`;
}

export function toCents(num) {
  return Math.round((Number(num) || 0) * 100);
}

export function centsToStr(cents) {
  return (Math.round(Number(cents) || 0) / 100).toFixed(2);
}

export function formatDec(value, decimals = 2) {
  return (Number(value) || 0).toFixed(decimals);
}

export function formatUnitPrice(value) {
  const fixed = (Number(value) || 0).toFixed(10);
  const [whole, frac = ''] = fixed.split('.');
  return `${whole}.${frac.replace(/0+$/, '').padEnd(2, '0')}`;
}

/**
 * Modulo-11 check digit for the 43-digit base access key.
 */
export function accessKeyDv(first43) {
  if (!/^[0-9A-Z]{43}$/.test(first43)) {
    throw new Error('Base da chave de acesso deve ter exatamente 43 caracteres.');
  }
  let sum = 0;
  let weight = 2;
  for (let i = first43.length - 1; i >= 0; i--) {
    sum += (first43.charCodeAt(i) - 48) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rem = sum % 11;
  return rem < 2 ? 0 : 11 - rem;
}

/**
 * Generates a random 8-digit cNF different from nNF and avoiding trivial sequences.
 */
export function randomCnf(nNF) {
  for (let i = 0; i < 100; i++) {
    const val = randomInt(1, 100_000_000);
    const cNF = String(val).padStart(8, '0');
    if (val === Number(nNF)) continue;
    if (/^(\d)\1{7}$/.test(cNF)) continue;
    if ('01234567890123456789'.includes(cNF)) continue;
    return cNF;
  }
  return String(randomInt(10_000_000, 99_999_999));
}

export function buildAccessKey({ cUF, issuedAt, cnpj, model, serie, number, tpEmis = 1, cNF }) {
  const dateMatch = /^(\d{4})-(\d{2})-\d{2}T/.exec(String(issuedAt));
  if (!dateMatch) throw new Error('dhEmi inválido para compor a chave de acesso.');
  const aamm = `${dateMatch[1].slice(2)}${dateMatch[2]}`;
  const cleanCnpj = digitsOnly(cnpj).padStart(14, '0').slice(-14);
  const mod = String(model) === '65' ? '65' : '55';
  const serNum = Number(serie ?? 1);
  if (!Number.isInteger(serNum) || serNum < 0 || serNum > 999) {
    throw new Error(`Série da NF-e/NFC-e deve ser de 1 a 999 (atual: ${serie}). Ajuste em Configurações.`);
  }
  const ser = String(serNum).padStart(3, '0');
  const numVal = Number(number ?? 1);
  if (!Number.isInteger(numVal) || numVal < 1 || numVal > 999999999) {
    throw new Error(`Número da NF-e/NFC-e inválido (${number}). Ajuste em Configurações.`);
  }
  const num = String(numVal).padStart(9, '0');
  const em = String(tpEmis || 1);
  const code = String(cNF).padStart(8, '0').slice(-8);
  const first43 = `${cUF}${aamm}${cleanCnpj}${mod}${ser}${num}${em}${code}`;
  return `${first43}${accessKeyDv(first43)}`;
}

/**
 * Builds the NFC-e QR Code v2 URL with SHA-1 cHashQRCode (chave|2|tpAmb|idCSC + CSC).
 */
export function buildNfceQrCode({ accessKey, environment, uf, csc, cscId }) {
  const tpAmb = tpAmbOf(environment);
  const { qrCode: baseQr, urlChave } = resolveNfceUrls({ uf, environment });
  const idCscNum = String(parseInt(String(cscId || '1').replace(/\D/g, ''), 10) || 1);
  const token = String(csc || '0000000000000000').trim() || '0000000000000000';
  const params = `${accessKey}|2|${tpAmb}|${idCscNum}`;
  const cHashQRCode = createHash('sha1')
    .update(`${params}${token}`, 'utf8')
    .digest('hex')
    .toUpperCase();
  return {
    qrCodeUrl: `${baseQr}?p=${params}|${cHashQRCode}`,
    urlChave,
  };
}

function cleanGtin(barCode) {
  const d = digitsOnly(barCode);
  if ([8, 12, 13, 14].includes(d.length)) return d;
  return 'SEM GTIN';
}

function cleanNcm(ncm) {
  const d = digitsOnly(ncm);
  if (d.length === 8 || d.length === 2) return d;
  if (d.length > 0 && d.length < 8) return d.padStart(8, '0');
  return '00000000';
}

function buildAddressXml(addr, includeCountry = true) {
  if (!addr) return '';
  const cep = digitsOnly(addr.zipCode || addr.zip).padStart(8, '0').slice(0, 8);
  return [
    tag('xLgr', String(addr.street || 'NAO INFORMADO').trim().slice(0, 60)),
    tag('nro', String(addr.number || 'S/N').trim().slice(0, 60)),
    tag('xCpl', addr.complement ? String(addr.complement).trim().slice(0, 60) : ''),
    tag('xBairro', String(addr.neighborhood || addr.district || 'CENTRO').trim().slice(0, 60)),
    tag('cMun', digitsOnly(addr.cityCode).padStart(7, '0').slice(0, 7) || '3550308'),
    tag('xMun', String(addr.city || 'SAO PAULO').trim().slice(0, 60)),
    tag('UF', String(addr.state || 'SP').trim().toUpperCase().slice(0, 2)),
    cep && cep !== '00000000' ? tag('CEP', cep) : '',
    includeCountry ? tag('cPais', '1058') + tag('xPais', 'Brasil') : '',
  ].join('');
}

function distributeExtraCents(itemCount, totalExtraCents, itemProdCentsList) {
  const result = new Array(itemCount).fill(0);
  if (totalExtraCents <= 0 || itemCount === 0) return result;
  const totalProd = itemProdCentsList.reduce((a, b) => a + b, 0);
  let distributed = 0;
  for (let i = 0; i < itemCount; i++) {
    if (i === itemCount - 1) {
      result[i] = Math.max(0, totalExtraCents - distributed);
    } else if (totalProd > 0) {
      const share = Math.floor((totalExtraCents * itemProdCentsList[i]) / totalProd);
      result[i] = share;
      distributed += share;
    }
  }
  return result;
}

function buildIcmsXml({ crt, origin, csosn, cstIcms, vProdCents, vDescCents, vFreteCents, icmsRate }) {
  const orig = String(origin ?? '0').slice(0, 1);
  const isRegimeNormal = String(crt) === '3';

  if (!isRegimeNormal) {
    const code = String(csosn || '102').trim();
    if (code === '101') {
      const pCredSN = Number(icmsRate) > 0 ? Number(icmsRate) : 0;
      const baseCents = Math.max(0, vProdCents - vDescCents + vFreteCents);
      const vCredCents = Math.round((baseCents * pCredSN) / 100);
      return {
        xml: rawTag(
          'ICMS',
          rawTag(
            'ICMSSN101',
            tag('orig', orig) +
              tag('CSOSN', '101') +
              tag('pCredSN', formatDec(pCredSN, 2)) +
              tag('vCredICMSSN', centsToStr(vCredCents))
          )
        ),
        vBcCents: 0,
        vIcmsCents: 0,
      };
    }
    if (code === '500') {
      return {
        xml: rawTag('ICMS', rawTag('ICMSSN500', tag('orig', orig) + tag('CSOSN', '500'))),
        vBcCents: 0,
        vIcmsCents: 0,
      };
    }
    if (code === '900') {
      const rate = Number(icmsRate) || 0;
      const baseCents = rate > 0 ? Math.max(0, vProdCents - vDescCents + vFreteCents) : 0;
      const icmsCents = Math.round((baseCents * rate) / 100);
      return {
        xml: rawTag(
          'ICMS',
          rawTag(
            'ICMSSN900',
            tag('orig', orig) +
              tag('CSOSN', '900') +
              (rate > 0
                ? tag('modBC', '3') +
                  tag('vBC', centsToStr(baseCents)) +
                  tag('pICMS', formatDec(rate, 2)) +
                  tag('vICMS', centsToStr(icmsCents))
                : '')
          )
        ),
        vBcCents: baseCents,
        vIcmsCents: icmsCents,
      };
    }
    // 102, 103, 300, 400 all map to ICMSSN102 in SEFAZ 4.00
    const safeCsosn = ['102', '103', '300', '400'].includes(code) ? code : '102';
    return {
      xml: rawTag('ICMS', rawTag('ICMSSN102', tag('orig', orig) + tag('CSOSN', safeCsosn))),
      vBcCents: 0,
      vIcmsCents: 0,
    };
  }

  // Regime Normal (CRT = 3)
  const cst = String(cstIcms || '00').padStart(2, '0').slice(-2);
  const rate = Number(icmsRate) || 0;
  const baseCents = Math.max(0, vProdCents - vDescCents + vFreteCents);
  const icmsCents = Math.round((baseCents * rate) / 100);

  if (cst === '20') {
    return {
      xml: rawTag(
        'ICMS',
        rawTag(
          'ICMS20',
          tag('orig', orig) +
            tag('CST', '20') +
            tag('modBC', '3') +
            tag('pRedBC', '0.00') +
            tag('vBC', centsToStr(baseCents)) +
            tag('pICMS', formatDec(rate, 2)) +
            tag('vICMS', centsToStr(icmsCents))
        )
      ),
      vBcCents: baseCents,
      vIcmsCents: icmsCents,
    };
  }
  if (['40', '41', '50'].includes(cst)) {
    return {
      xml: rawTag('ICMS', rawTag('ICMS40', tag('orig', orig) + tag('CST', cst))),
      vBcCents: 0,
      vIcmsCents: 0,
    };
  }
  if (cst === '60') {
    return {
      xml: rawTag('ICMS', rawTag('ICMS60', tag('orig', orig) + tag('CST', '60'))),
      vBcCents: 0,
      vIcmsCents: 0,
    };
  }
  if (cst === '90') {
    return {
      xml: rawTag(
        'ICMS',
        rawTag(
          'ICMS90',
          tag('orig', orig) +
            tag('CST', '90') +
            (rate > 0
              ? tag('modBC', '3') +
                tag('vBC', centsToStr(baseCents)) +
                tag('pICMS', formatDec(rate, 2)) +
                tag('vICMS', centsToStr(icmsCents))
              : '')
        )
      ),
      vBcCents: rate > 0 ? baseCents : 0,
      vIcmsCents: rate > 0 ? icmsCents : 0,
    };
  }
  // Default CST 00
  return {
    xml: rawTag(
      'ICMS',
      rawTag(
        'ICMS00',
        tag('orig', orig) +
          tag('CST', '00') +
          tag('modBC', '3') +
          tag('vBC', centsToStr(baseCents)) +
          tag('pICMS', formatDec(rate, 2)) +
          tag('vICMS', centsToStr(icmsCents))
      )
    ),
    vBcCents: baseCents,
    vIcmsCents: icmsCents,
  };
}

function buildIpiXml({ model, crt, item, baseCents }) {
  // SEFAZ XSD forbids <IPI> on NFC-e (model 65)
  if (String(model) === '65') return { xml: '', vIpiCents: 0 };
  const rate = Number(item.ipiRate) || 0;
  const hasExplicit = item.ipiCst !== undefined && item.ipiCst !== null && item.ipiCst !== '';
  if (String(crt) !== '3' && rate <= 0 && !hasExplicit) {
    return { xml: '', vIpiCents: 0 };
  }
  const cst = String(item.ipiCst || '99').padStart(2, '0').slice(-2);
  if (['01', '02', '03', '04', '05', '51', '52', '53', '54', '55'].includes(cst)) {
    return {
      xml: rawTag('IPI', tag('cEnq', '999') + rawTag('IPINT', tag('CST', cst))),
      vIpiCents: 0,
    };
  }
  const vIpiCents = Math.round((baseCents * rate) / 100);
  return {
    xml: rawTag(
      'IPI',
      tag('cEnq', '999') +
        rawTag(
          'IPITrib',
          tag('CST', cst) +
            tag('vBC', centsToStr(rate > 0 ? baseCents : 0)) +
            tag('pIPI', formatDec(rate, 2)) +
            tag('vIPI', centsToStr(vIpiCents))
        )
    ),
    vIpiCents,
  };
}

function buildPisXml({ item, crt, baseCents }) {
  const defaultCst = String(crt) === '3' ? '01' : '49';
  const cst = String(item.pisCst || defaultCst).padStart(2, '0').slice(-2);
  const rate = Number(item.pisRate) || 0;
  if (['04', '05', '06', '07', '08', '09'].includes(cst)) {
    return { xml: rawTag('PIS', rawTag('PISNT', tag('CST', cst))), vPisCents: 0 };
  }
  if (['01', '02'].includes(cst)) {
    const vPisCents = Math.round((baseCents * rate) / 100);
    return {
      xml: rawTag(
        'PIS',
        rawTag(
          'PISAliq',
          tag('CST', cst) +
            tag('vBC', centsToStr(baseCents)) +
            tag('pPIS', formatDec(rate, 4)) +
            tag('vPIS', centsToStr(vPisCents))
        )
      ),
      vPisCents,
    };
  }
  const vPisCents = Math.round((baseCents * rate) / 100);
  return {
    xml: rawTag(
      'PIS',
      rawTag(
        'PISOutr',
        tag('CST', cst) +
          tag('vBC', centsToStr(rate > 0 ? baseCents : 0)) +
          tag('pPIS', formatDec(rate, 4)) +
          tag('vPIS', centsToStr(vPisCents))
      )
    ),
    vPisCents,
  };
}

function buildCofinsXml({ item, crt, baseCents }) {
  const defaultCst = String(crt) === '3' ? '01' : '49';
  const cst = String(item.cofinsCst || defaultCst).padStart(2, '0').slice(-2);
  const rate = Number(item.cofinsRate) || 0;
  if (['04', '05', '06', '07', '08', '09'].includes(cst)) {
    return { xml: rawTag('COFINS', rawTag('COFINSNT', tag('CST', cst))), vCofinsCents: 0 };
  }
  if (['01', '02'].includes(cst)) {
    const vCofinsCents = Math.round((baseCents * rate) / 100);
    return {
      xml: rawTag(
        'COFINS',
        rawTag(
          'COFINSAliq',
          tag('CST', cst) +
            tag('vBC', centsToStr(baseCents)) +
            tag('pCOFINS', formatDec(rate, 4)) +
            tag('vCOFINS', centsToStr(vCofinsCents))
        )
      ),
      vCofinsCents,
    };
  }
  const vCofinsCents = Math.round((baseCents * rate) / 100);
  return {
    xml: rawTag(
      'COFINS',
      rawTag(
        'COFINSOutr',
        tag('CST', cst) +
          tag('vBC', centsToStr(rate > 0 ? baseCents : 0)) +
          tag('pCOFINS', formatDec(rate, 4)) +
          tag('vCOFINS', centsToStr(vCofinsCents))
      )
    ),
    vCofinsCents,
  };
}

/**
 * Builds canonical unsigned SEFAZ 4.00 <NFe> XML and returns metadata.
 */
export function buildNfeXml({
  model = '55',
  environment = 'homologation',
  company = {},
  fiscalConfig = {},
  customer = null,
  items = [],
  payments = [],
  transport = {},
  notes = '',
  serie = 1,
  number = 1,
  issuedAt = new Date(),
  cNF: providedCnf,
  tpEmis = 1,
  natOp,
  discount = 0,
  freight = 0,
}) {
  const mod = String(model) === '65' ? '65' : '55';
  const tpAmb = tpAmbOf(environment);
  const emitUf = normalizeUf(company.state || 'SP');
  const ufInfo = UF_TABLE[emitUf];
  const dhEmi = issuedAt instanceof Date ? dhEmiFor(emitUf, issuedAt) : String(issuedAt);
  const cNF = providedCnf || randomCnf(number);
  const crt = String(company.taxRegime || '1');

  const emitCnpj = digitsOnly(company.cnpj);
  if (emitCnpj.length !== 14) {
    throw new Error('CNPJ da empresa emitente inválido (deve ter 14 dígitos).');
  }

  const accessKey = buildAccessKey({
    cUF: ufInfo.cUF,
    issuedAt: dhEmi,
    cnpj: emitCnpj,
    model: mod,
    serie,
    number,
    tpEmis,
    cNF,
  });

  const custDoc = digitsOnly(customer?.cpfCnpj || customer?.cnpj || customer?.cpf);
  const destUf = customer?.state ? String(customer.state).trim().toUpperCase() : emitUf;
  const isInterstate = mod === '55' && destUf !== emitUf && destUf !== 'EX' && Boolean(customer?.state);
  const idDest = destUf === 'EX' && mod === '55' ? '3' : isInterstate ? '2' : '1';

  const ieIndRaw = String(customer?.ieIndicator || '');
  const isContributor = mod === '55' && custDoc.length === 14 && ieIndRaw === '1';
  const indFinal = mod === '65' || !isContributor ? '1' : '0';
  const indPres = mod === '65' ? '1' : String(fiscalConfig.indPres || '1');
  const tpImp = mod === '65' ? '4' : '1';

  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Informe ao menos 1 item para gerar o documento fiscal.');
  }

  // Compute item base product cents and distribute invoice-level discount/freight if needed
  const itemProdCentsList = items.map((it) => {
    const qty = Number(it.quantity ?? it.qty ?? 1);
    const unitPrice = Number(it.unitPrice ?? it.sellingPrice ?? 0);
    return Math.round(qty * unitPrice * 100);
  });

  const explicitItemDiscount = items.some((it) => Number(it.discount) > 0);
  const extraDiscountShares = explicitItemDiscount
    ? items.map((it) => toCents(it.discount))
    : distributeExtraCents(items.length, toCents(discount), itemProdCentsList);

  const explicitItemFreight = items.some((it) => Number(it.freight) > 0);
  const freightTotal = Number(freight) || Number(transport?.freight) || 0;
  const extraFreightShares = explicitItemFreight
    ? items.map((it) => toCents(it.freight))
    : distributeExtraCents(items.length, toCents(freightTotal), itemProdCentsList);

  let totalVProdCents = 0;
  let totalVDescCents = 0;
  let totalVFreteCents = 0;
  let totalVSegCents = 0;
  let totalVOutroCents = 0;
  let totalVBcCents = 0;
  let totalVIcmsCents = 0;
  let totalVIpiCents = 0;
  let totalVPisCents = 0;
  let totalVCofinsCents = 0;

  const resolvedItems = [];
  const detXmlParts = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const nItem = i + 1;
    const qty = Number(item.quantity ?? item.qty ?? 1);
    const unitPrice = Number(item.unitPrice ?? item.sellingPrice ?? 0);
    const vProdCents = itemProdCentsList[i];
    const vDescCents = extraDiscountShares[i];
    const vFreteCents = extraFreightShares[i];
    const vSegCents = toCents(item.insurance || 0);
    const vOutroCents = toCents(item.other || 0);

    const defaultCfop = isInterstate
      ? item.cfopInterstate || fiscalConfig.defaultCfopInterstate || '6102'
      : item.cfopInternal || fiscalConfig.defaultCfopInternal || '5102';
    const cfop = digitsOnly(item.cfop || defaultCfop).slice(0, 4) || (isInterstate ? '6102' : '5102');
    const origin = String(item.origin ?? fiscalConfig.defaultOrigin ?? '0').slice(0, 1);
    const csosn = String(item.csosn || fiscalConfig.defaultCsosn || '102');

    let xProd = String(item.name || item.description || `PRODUTO ${nItem}`).trim().slice(0, 120);
    if (mod === '65' && tpAmb === 2 && nItem === 1) {
      xProd = HOMOLOGATION_NFCE_PROD_NAME;
    }

    const ncm = cleanNcm(item.ncm);
    const cest = digitsOnly(item.cest);
    const gtin = cleanGtin(item.barCode || item.gtin);
    const unit = String(item.unit || 'UN').trim().toUpperCase().slice(0, 6) || 'UN';
    const cProd = String(item.code || item.id || nItem).trim().slice(0, 60);

    const netBaseCents = Math.max(0, vProdCents - vDescCents + vFreteCents + vSegCents + vOutroCents);

    const icmsRes = buildIcmsXml({
      crt,
      origin,
      csosn,
      cstIcms: item.cstIcms,
      vProdCents,
      vDescCents,
      vFreteCents,
      icmsRate: item.icmsRate,
    });
    const ipiRes = buildIpiXml({ model: mod, crt, item, baseCents: netBaseCents });
    const pisRes = buildPisXml({ item, crt, baseCents: netBaseCents });
    const cofinsRes = buildCofinsXml({ item, crt, baseCents: netBaseCents });

    totalVProdCents += vProdCents;
    totalVDescCents += vDescCents;
    totalVFreteCents += vFreteCents;
    totalVSegCents += vSegCents;
    totalVOutroCents += vOutroCents;
    totalVBcCents += icmsRes.vBcCents;
    totalVIcmsCents += icmsRes.vIcmsCents;
    totalVIpiCents += ipiRes.vIpiCents;
    totalVPisCents += pisRes.vPisCents;
    totalVCofinsCents += cofinsRes.vCofinsCents;

    const prodXml = rawTag(
      'prod',
      [
        tag('cProd', cProd),
        tag('cEAN', gtin),
        tag('xProd', xProd),
        tag('NCM', ncm),
        cest.length === 7 ? tag('CEST', cest) + tag('indEscala', 'S') : '',
        tag('CFOP', cfop),
        tag('uCom', unit),
        tag('qCom', formatDec(qty, 4)),
        tag('vUnCom', formatUnitPrice(unitPrice)),
        tag('vProd', centsToStr(vProdCents)),
        tag('cEANTrib', gtin),
        tag('uTrib', unit),
        tag('qTrib', formatDec(qty, 4)),
        tag('vUnTrib', formatUnitPrice(unitPrice)),
        vFreteCents > 0 ? tag('vFrete', centsToStr(vFreteCents)) : '',
        vSegCents > 0 ? tag('vSeg', centsToStr(vSegCents)) : '',
        vDescCents > 0 ? tag('vDesc', centsToStr(vDescCents)) : '',
        vOutroCents > 0 ? tag('vOutro', centsToStr(vOutroCents)) : '',
        tag('indTot', '1'),
      ].join('')
    );

    const impostoXml = rawTag(
      'imposto',
      [icmsRes.xml, ipiRes.xml, pisRes.xml, cofinsRes.xml].join('')
    );

    detXmlParts.push(`<det nItem="${nItem}">${prodXml}${impostoXml}</det>`);

    resolvedItems.push({
      nItem,
      productId: item.productId ?? null,
      itemType: item.itemType || 'product',
      code: cProd,
      barCode: gtin,
      name: String(item.name || item.description || `PRODUTO ${nItem}`).trim(),
      ncm,
      cest,
      origin,
      cfop,
      csosn,
      cstIcms: item.cstIcms || '00',
      unit,
      quantity: qty,
      unitPrice,
      total: Number(centsToStr(vProdCents)),
      discount: Number(centsToStr(vDescCents)),
      freight: Number(centsToStr(vFreteCents)),
      icmsBase: Number(centsToStr(icmsRes.vBcCents)),
      icmsValue: Number(centsToStr(icmsRes.vIcmsCents)),
      icmsRate: Number(item.icmsRate) || 0,
      ipiValue: Number(centsToStr(ipiRes.vIpiCents)),
      ipiRate: Number(item.ipiRate) || 0,
    });
  }

  const totalVNfCents = Math.max(
    0,
    totalVProdCents - totalVDescCents + totalVFreteCents + totalVSegCents + totalVOutroCents + totalVIpiCents
  );

  // <ide>
  const ideXml = rawTag(
    'ide',
    [
      tag('cUF', ufInfo.cUF),
      tag('cNF', cNF),
      tag('natOp', String(natOp || 'VENDA DE MERCADORIA').trim().slice(0, 60)),
      tag('mod', mod),
      tag('serie', String(Number(serie) || 1)),
      tag('nNF', String(Number(number) || 1)),
      tag('dhEmi', dhEmi),
      tag('tpNF', '1'),
      tag('idDest', idDest),
      tag('cMunFG', digitsOnly(company.cityCode).padStart(7, '0').slice(0, 7) || '3550308'),
      tag('tpImp', tpImp),
      tag('tpEmis', String(tpEmis)),
      tag('cDV', accessKey.slice(-1)),
      tag('tpAmb', String(tpAmb)),
      tag('finNFe', '1'),
      tag('indFinal', indFinal),
      tag('indPres', indPres),
      tag('procEmi', '0'),
      tag('verProc', 'EmissorFiscal 1.0'),
    ].join('')
  );

  // <emit>
  const emitIe = company.ieExempt ? 'ISENTO' : digitsOnly(company.ie) || 'ISENTO';
  const emitIm = digitsOnly(company.im);
  const emitCnae = digitsOnly(company.cnae);
  const emitXml = rawTag(
    'emit',
    [
      tag('CNPJ', emitCnpj),
      tag('xNome', String(company.companyName || company.tradeName || 'EMPRESA EMITENTE').trim().slice(0, 60)),
      company.tradeName ? tag('xFant', String(company.tradeName).trim().slice(0, 60)) : '',
      rawTag('enderEmit', buildAddressXml(company, true)),
      tag('IE', emitIe),
      emitIm ? tag('IM', emitIm) : '',
      emitIm && emitCnae ? tag('CNAE', emitCnae.slice(0, 7)) : '',
      tag('CRT', crt),
    ].join('')
  );

  // <dest>
  let destXml = '';
  if (custDoc.length === 11 || custDoc.length === 14) {
    const isCpf = custDoc.length === 11;
    const destName =
      tpAmb === 2
        ? HOMOLOGATION_DEST_NAME
        : String(customer?.name || customer?.companyName || 'CONSUMIDOR').trim().slice(0, 60);
    const hasAddress = Boolean(customer?.street && customer?.city && customer?.state);
    const destIndIe = mod === '65' || isCpf ? '9' : ieIndRaw || (digitsOnly(customer?.ie) ? '1' : '9');
    const destIe = destIndIe === '1' && !isCpf ? digitsOnly(customer?.ie) : '';

    destXml = rawTag(
      'dest',
      [
        tag(isCpf ? 'CPF' : 'CNPJ', custDoc),
        tag('xNome', destName),
        mod === '55' || hasAddress ? rawTag('enderDest', buildAddressXml(customer || company, true)) : '',
        tag('indIEDest', destIndIe),
        destIe ? tag('IE', destIe) : '',
        customer?.email ? tag('email', String(customer.email).trim().slice(0, 60)) : '',
      ].join('')
    );
  } else if (mod === '55') {
    throw new Error('NF-e modelo 55 exige CPF ou CNPJ válido do destinatário.');
  }

  // <total>
  const totalXml = rawTag(
    'total',
    rawTag(
      'ICMSTot',
      [
        tag('vBC', centsToStr(totalVBcCents)),
        tag('vICMS', centsToStr(totalVIcmsCents)),
        tag('vICMSDeson', '0.00'),
        tag('vFCPUFDest', '0.00'),
        tag('vICMSUFDest', '0.00'),
        tag('vICMSUFRemet', '0.00'),
        tag('vFCP', '0.00'),
        tag('vBCST', '0.00'),
        tag('vST', '0.00'),
        tag('vFCPST', '0.00'),
        tag('vFCPSTRet', '0.00'),
        tag('vProd', centsToStr(totalVProdCents)),
        tag('vFrete', centsToStr(totalVFreteCents)),
        tag('vSeg', centsToStr(totalVSegCents)),
        tag('vDesc', centsToStr(totalVDescCents)),
        tag('vII', '0.00'),
        tag('vIPI', centsToStr(totalVIpiCents)),
        tag('vIPIDevol', '0.00'),
        tag('vPIS', centsToStr(totalVPisCents)),
        tag('vCOFINS', centsToStr(totalVCofinsCents)),
        tag('vOutro', centsToStr(totalVOutroCents)),
        tag('vNF', centsToStr(totalVNfCents)),
      ].join('')
    )
  );

  // <transp>
  const modFrete = String(transport?.modFrete ?? (totalVFreteCents > 0 ? '0' : '9'));
  let transportaXml = '';
  const carrierDoc = digitsOnly(transport?.carrierCpfCnpj);
  if (mod === '55' && transport?.carrierName) {
    transportaXml = rawTag(
      'transporta',
      [
        carrierDoc.length === 14 ? tag('CNPJ', carrierDoc) : carrierDoc.length === 11 ? tag('CPF', carrierDoc) : '',
        tag('xNome', String(transport.carrierName).trim().slice(0, 60)),
        transport.carrierIe ? tag('IE', digitsOnly(transport.carrierIe)) : '',
        transport.carrierAddress ? tag('xEnder', String(transport.carrierAddress).trim().slice(0, 60)) : '',
        transport.carrierCity ? tag('xMun', String(transport.carrierCity).trim().slice(0, 60)) : '',
        transport.carrierState ? tag('UF', String(transport.carrierState).trim().toUpperCase().slice(0, 2)) : '',
      ].join('')
    );
  }
  const transpXml = rawTag('transp', tag('modFrete', modFrete) + transportaXml);

  // <pag>
  const normalizedPayments =
    Array.isArray(payments) && payments.length > 0
      ? payments
      : [{ tPag: '01', amount: totalVNfCents / 100 }];

  let totalPaidCents = 0;
  const detPagList = normalizedPayments.map((p) => {
    const tPag = String(p.tPag || p.method || '01').padStart(2, '0').slice(-2);
    const amountCents =
      p.amount !== undefined
        ? toCents(p.amount)
        : p.vPag !== undefined
        ? toCents(p.vPag)
        : totalVNfCents;
    totalPaidCents += amountCents;
    const needsCard = ['03', '04'].includes(tPag);
    const cardXml = needsCard
      ? rawTag('card', tag('tpIntegra', String(p.tpIntegra || '2')))
      : '';
    return rawTag(
      'detPag',
      tag('indPag', String(p.indPag ?? '0')) +
        tag('tPag', tPag) +
        tag('vPag', centsToStr(amountCents)) +
        cardXml
    );
  });
  const trocoCents = Math.max(0, totalPaidCents - totalVNfCents);
  const pagXml = rawTag(
    'pag',
    detPagList.join('') + (trocoCents > 0 ? tag('vTroco', centsToStr(trocoCents)) : '')
  );

  // <infAdic>
  const cleanNotes = String(notes || '').trim().slice(0, 5000);
  const infAdicXml = cleanNotes ? rawTag('infAdic', tag('infCpl', cleanNotes)) : '';

  const xml =
    `<NFe xmlns="${NFE_NS}">` +
    `<infNFe versao="4.00" Id="NFe${accessKey}">` +
    ideXml +
    emitXml +
    destXml +
    detXmlParts.join('') +
    totalXml +
    transpXml +
    pagXml +
    infAdicXml +
    `</infNFe>` +
    `</NFe>`;

  return {
    accessKey,
    cNF,
    dhEmi,
    xml,
    totals: {
      vProd: Number(centsToStr(totalVProdCents)),
      vDesc: Number(centsToStr(totalVDescCents)),
      vFrete: Number(centsToStr(totalVFreteCents)),
      vICMS: Number(centsToStr(totalVIcmsCents)),
      vBC: Number(centsToStr(totalVBcCents)),
      vIPI: Number(centsToStr(totalVIpiCents)),
      vPIS: Number(centsToStr(totalVPisCents)),
      vCOFINS: Number(centsToStr(totalVCofinsCents)),
      vNF: Number(centsToStr(totalVNfCents)),
      vTroco: Number(centsToStr(trocoCents)),
    },
    resolvedItems,
  };
}

/**
 * Inserts <infNFeSupl> into a signed <NFe> right before <Signature (required by XSD TNFe sequence).
 */
export function injectNfceSuplIntoSignedXml(signedXml, qrCodeUrl, urlChave) {
  const supl =
    `<infNFeSupl>` +
    `<qrCode>${escapeXml(qrCodeUrl)}</qrCode>` +
    `<urlChave>${escapeXml(urlChave)}</urlChave>` +
    `</infNFeSupl>`;
  const sigIdx = signedXml.indexOf('<Signature');
  if (sigIdx >= 0) {
    return signedXml.slice(0, sigIdx) + supl + signedXml.slice(sigIdx);
  }
  const closeIdx = signedXml.lastIndexOf('</NFe>');
  if (closeIdx >= 0) {
    return signedXml.slice(0, closeIdx) + supl + signedXml.slice(closeIdx);
  }
  return signedXml + supl;
}

export function buildCancelEventXml({
  accessKey,
  cnpj,
  uf,
  environment,
  protocol,
  justification,
  seqEvent = 1,
  issuedAt = new Date(),
}) {
  const code = normalizeUf(uf);
  const cOrgao = UF_TABLE[code].cUF;
  const tpAmb = tpAmbOf(environment);
  const dhEvento = dhEmiFor(code, issuedAt);
  const cleanCnpj = digitsOnly(cnpj).padStart(14, '0').slice(-14);
  const seq = Number(seqEvent) || 1;
  const id = `ID110111${accessKey}${String(seq).padStart(2, '0')}`;
  const just = String(justification || '').trim();
  if (just.length < 15) {
    throw new Error('Justificativa de cancelamento deve ter no mínimo 15 caracteres.');
  }

  return (
    `<envEvento xmlns="${NFE_NS}" versao="1.00">` +
    `<idLote>1</idLote>` +
    `<evento versao="1.00">` +
    `<infEvento Id="${id}">` +
    `<cOrgao>${cOrgao}</cOrgao>` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<CNPJ>${cleanCnpj}</CNPJ>` +
    `<chNFe>${accessKey}</chNFe>` +
    `<dhEvento>${dhEvento}</dhEvento>` +
    `<tpEvento>110111</tpEvento>` +
    `<nSeqEvento>${seq}</nSeqEvento>` +
    `<verEvento>1.00</verEvento>` +
    `<detEvento versao="1.00">` +
    `<descEvento>Cancelamento</descEvento>` +
    `<nProt>${escapeXml(protocol)}</nProt>` +
    `<xJust>${escapeXml(just.slice(0, 255))}</xJust>` +
    `</detEvento>` +
    `</infEvento>` +
    `</evento>` +
    `</envEvento>`
  );
}

export function buildCceEventXml({
  accessKey,
  cnpj,
  uf,
  environment,
  correctionText,
  seqEvent = 1,
  issuedAt = new Date(),
}) {
  const code = normalizeUf(uf);
  const cOrgao = UF_TABLE[code].cUF;
  const tpAmb = tpAmbOf(environment);
  const dhEvento = dhEmiFor(code, issuedAt);
  const cleanCnpj = digitsOnly(cnpj).padStart(14, '0').slice(-14);
  const seq = Number(seqEvent) || 1;
  const id = `ID110110${accessKey}${String(seq).padStart(2, '0')}`;
  const corr = String(correctionText || '').trim();
  if (corr.length < 15) {
    throw new Error('Texto da Carta de Correção deve ter no mínimo 15 caracteres.');
  }

  return (
    `<envEvento xmlns="${NFE_NS}" versao="1.00">` +
    `<idLote>1</idLote>` +
    `<evento versao="1.00">` +
    `<infEvento Id="${id}">` +
    `<cOrgao>${cOrgao}</cOrgao>` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<CNPJ>${cleanCnpj}</CNPJ>` +
    `<chNFe>${accessKey}</chNFe>` +
    `<dhEvento>${dhEvento}</dhEvento>` +
    `<tpEvento>110110</tpEvento>` +
    `<nSeqEvento>${seq}</nSeqEvento>` +
    `<verEvento>1.00</verEvento>` +
    `<detEvento versao="1.00">` +
    `<descEvento>Carta de Correção</descEvento>` +
    `<xCorrecao>${escapeXml(corr.slice(0, 1000))}</xCorrecao>` +
    `<xCondUso>${escapeXml(CORRECTION_USE_CONDITIONS)}</xCondUso>` +
    `</detEvento>` +
    `</infEvento>` +
    `</evento>` +
    `</envEvento>`
  );
}

export function buildInutilizacaoXml({
  model = '55',
  environment = 'homologation',
  uf,
  cnpj,
  serie = 1,
  startNumber = 1,
  endNumber = 1,
  justification,
  year,
}) {
  const code = normalizeUf(uf);
  const cUF = UF_TABLE[code].cUF;
  const tpAmb = tpAmbOf(environment);
  const mod = String(model) === '65' ? '65' : '55';
  const ano = String(year || new Date().getFullYear()).slice(-2);
  const cleanCnpj = digitsOnly(cnpj).padStart(14, '0').slice(-14);
  const ser = Number(serie) || 1;
  const nIni = Number(startNumber) || 1;
  const nFin = Number(endNumber) || nIni;
  const just = String(justification || '').trim();
  if (just.length < 15) {
    throw new Error('Justificativa de inutilização deve ter no mínimo 15 caracteres.');
  }

  const id =
    `ID${cUF}${ano}${cleanCnpj}${mod}` +
    `${String(ser).padStart(3, '0')}` +
    `${String(nIni).padStart(9, '0')}` +
    `${String(nFin).padStart(9, '0')}`;

  return {
    id,
    xml:
      `<inutNFe xmlns="${NFE_NS}" versao="4.00">` +
      `<infInut Id="${id}">` +
      `<tpAmb>${tpAmb}</tpAmb>` +
      `<xServ>INUTILIZAR</xServ>` +
      `<cUF>${cUF}</cUF>` +
      `<ano>${ano}</ano>` +
      `<CNPJ>${cleanCnpj}</CNPJ>` +
      `<mod>${mod}</mod>` +
      `<serie>${ser}</serie>` +
      `<nNFIni>${nIni}</nNFIni>` +
      `<nNFFin>${nFin}</nNFFin>` +
      `<xJust>${escapeXml(just.slice(0, 255))}</xJust>` +
      `</infInut>` +
      `</inutNFe>`,
  };
}
