import { NFSE_ENDPOINTS, NFSE_NS, brasiliaDateTime, tpAmbOf } from './endpoints.mjs';
import { digitsOnly, escapeXml } from './nfe-xml.mjs';

function el(name, content) {
  if (Array.isArray(content)) {
    const joined = content.join('');
    return `<${name}>${joined}</${name}>`;
  }
  return `<${name}>${escapeXml(content)}</${name}>`;
}

function opt(name, content) {
  if (content === undefined || content === null || content === '') return '';
  return el(name, String(content));
}

export function mapOpSimpNac(taxRegime) {
  const reg = String(taxRegime || '1');
  if (reg === '4') return '2'; // MEI
  if (reg === '3') return '1'; // Regime Normal (não optante Simples)
  return '3'; // Simples Nacional ME/EPP
}

export function buildDpsId({ cityCode, cnpj, serie, number }) {
  const cMun = digitsOnly(cityCode).padStart(7, '0').slice(0, 7);
  const cleanCnpj = digitsOnly(cnpj).padStart(14, '0').slice(-14);
  const ser5 = String(serie || '1').replace(/\D/g, '').padStart(5, '0').slice(-5) || '00001';
  const num15 = String(Number(number) || 1).padStart(15, '0');
  return `DPS${cMun}2${cleanCnpj}${ser5}${num15}`;
}

export function buildNfseDpsXml({
  environment = 'homologation',
  company = {},
  fiscalConfig = {},
  customer = null,
  items = [],
  notes = '',
  serie = '1',
  number = 1,
  issuedAt,
  discount = 0,
}) {
  const tpAmb = tpAmbOf(environment);
  const isProd = tpAmb === 1;
  const emitCnpj = digitsOnly(company.cnpj);
  if (emitCnpj.length !== 14) {
    throw new Error('CNPJ da empresa emitente inválido para emissão de NFS-e.');
  }
  const cityCode = digitsOnly(company.cityCode).padStart(7, '0').slice(0, 7);
  if (cityCode.length !== 7 || cityCode === '0000000') {
    throw new Error('Código IBGE do município (cityCode) da empresa é obrigatório para NFS-e.');
  }

  // Stay 60s behind local clock so dhEmi never exceeds gov server clock
  const emitDate = issuedAt instanceof Date ? issuedAt : new Date(Date.now() - 60_000);
  const dhEmi = brasiliaDateTime(emitDate);
  const dCompet = dhEmi.slice(0, 10);

  const ser5 = String(serie || '1').replace(/\D/g, '').padStart(5, '0').slice(-5) || '00001';
  const nDPS = Number(number) || 1;
  const id = buildDpsId({ cityCode, cnpj: emitCnpj, serie: ser5, number: nDPS });

  const opSimpNac = mapOpSimpNac(company.taxRegime);
  const isMeEpp = opSimpNac === '3';

  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Informe ao menos 1 serviço para emitir a NFS-e.');
  }

  const first = items[0];
  let totalCents = 0;
  const descParts = [];
  for (const it of items) {
    const qty = Number(it.quantity ?? it.qty ?? 1);
    const unitPrice = Number(it.unitPrice ?? it.sellingPrice ?? 0);
    const itemDisc = Number(it.discount || 0);
    const itemTotalCents = Math.max(0, Math.round((qty * unitPrice - itemDisc) * 100));
    totalCents += itemTotalCents;
    const itemName = String(it.name || it.description || 'Prestação de serviço').trim();
    descParts.push(items.length > 1 ? `${qty}x ${itemName} (R$ ${(itemTotalCents / 100).toFixed(2)})` : itemName);
  }
  const extraDiscCents = Math.round((Number(discount) || 0) * 100);
  const itemsHaveDiscount = items.some((it) => Number(it.discount) > 0);
  if (!itemsHaveDiscount && extraDiscCents > 0) {
    totalCents = Math.max(0, totalCents - extraDiscCents);
  }

  const description = [descParts.join('; '), String(notes || '').trim()]
    .filter(Boolean)
    .join(' - ')
    .slice(0, 2000);

  const rawServiceCode = digitsOnly(first.serviceCode || fiscalConfig.defaultServiceCode || '130501');
  const cTribNac = rawServiceCode.padStart(6, '0').slice(0, 6);
  const cNBS = digitsOnly(first.nbsCode);
  const validNbs = cNBS.length === 9 ? cNBS : '';

  const custDoc = digitsOnly(customer?.cpfCnpj || customer?.cnpj || customer?.cpf);
  let tomaXml = '';
  if (custDoc.length === 11 || custDoc.length === 14) {
    const fone = digitsOnly(customer?.phone);
    const cep = digitsOnly(customer?.zipCode);
    const custCity = digitsOnly(customer?.cityCode);
    let endXml = '';
    if (customer?.street && custCity.length === 7 && cep.length === 8) {
      endXml = el('end', [
        el('endNac', [el('cMun', custCity), el('CEP', cep)]),
        el('xLgr', String(customer.street).trim().slice(0, 255)),
        el('nro', String(customer.number || 'S/N').trim().slice(0, 60)),
        opt('xCpl', customer.complement ? String(customer.complement).trim().slice(0, 156) : ''),
        el('xBairro', String(customer.neighborhood || 'CENTRO').trim().slice(0, 60)),
      ]);
    }
    tomaXml = el('toma', [
      el(custDoc.length === 14 ? 'CNPJ' : 'CPF', custDoc),
      el('xNome', String(customer?.name || customer?.companyName || 'TOMADOR').trim().slice(0, 300)),
      endXml,
      fone.length >= 6 && fone.length <= 20 ? el('fone', fone) : '',
      opt('email', customer?.email ? String(customer.email).trim().slice(0, 80) : ''),
    ]);
  }

  const simplesRate = Number(first.issRate ?? fiscalConfig.defaultIssRate ?? 6);
  const totTribXml = isMeEpp
    ? el('totTrib', [el('pTotTribSN', simplesRate.toFixed(2))])
    : el('totTrib', [el('indTotTrib', '0')]);

  const cServChildren = isProd
    ? [el('cTribNac', cTribNac), el('xDescServ', description), opt('cNBS', validNbs)]
    : [el('cTribNac', cTribNac), opt('cNBS', validNbs), el('xDescServ', description)];

  const im = digitsOnly(company.im);

  const body = [
    el('tpAmb', String(tpAmb)),
    el('dhEmi', dhEmi),
    el('verAplic', 'EmissorFiscal-1.0'),
    el('serie', ser5),
    el('nDPS', String(nDPS)),
    el('dCompet', dCompet),
    el('tpEmit', '1'),
    !isProd ? el('finNFSe', '0') : '',
    el('cLocEmi', cityCode),
    el('prest', [
      el('CNPJ', emitCnpj),
      opt('IM', im),
      el('regTrib', [
        el('opSimpNac', opSimpNac),
        isMeEpp ? el('regApTribSN', '1') : '',
        el('regEspTrib', '0'),
      ]),
    ]),
    tomaXml,
    el('serv', [
      el('locPrest', [el('cLocPrestacao', cityCode)]),
      el('cServ', cServChildren),
    ]),
    el('valores', [
      el('vServPrest', [el('vServ', (totalCents / 100).toFixed(2))]),
      el('trib', [
        el('tribMun', [el('tribISSQN', '1'), el('tpRetISSQN', '1')]),
        totTribXml,
      ]),
    ]),
  ].join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="${NFSE_NS}" versao="1.01"><infDPS Id="${id}">${body}</infDPS></DPS>`;

  const envKey = isProd ? 'production' : 'homologation';
  const qrCodeUrl = `${NFSE_ENDPOINTS[envKey].publicLookupBase}${id}`;

  return {
    accessKey: id,
    dpsId: id,
    dhEmi,
    xml,
    qrCodeUrl,
    totals: {
      vProd: Number((totalCents / 100).toFixed(2)),
      vDesc: 0,
      vFrete: 0,
      vICMS: 0,
      vBC: 0,
      vIPI: 0,
      vPIS: 0,
      vCOFINS: 0,
      vNF: Number((totalCents / 100).toFixed(2)),
      vTroco: 0,
    },
    resolvedItems: items.map((it, idx) => {
      const qty = Number(it.quantity ?? it.qty ?? 1);
      const unitPrice = Number(it.unitPrice ?? it.sellingPrice ?? 0);
      const itemDisc = Number(it.discount || 0);
      const itemTotal = Number(Math.max(0, qty * unitPrice - itemDisc).toFixed(2));
      return {
        nItem: idx + 1,
        productId: it.productId ?? null,
        itemType: it.itemType || 'service',
        code: it.code || cTribNac,
        name: items.length === 1 ? description : String(it.name || it.description || description).trim(),
        serviceCode: digitsOnly(it.serviceCode || cTribNac).padStart(6, '0').slice(0, 6),
        nbsCode: digitsOnly(it.nbsCode).length === 9 ? digitsOnly(it.nbsCode) : validNbs,
        unit: it.unit || 'SV',
        quantity: qty,
        unitPrice,
        total: itemTotal,
      };
    }),
  };
}

export function buildNfseCancelEventXml({
  environment = 'homologation',
  company = {},
  accessKey,
  reasonCode = '2',
  justification,
  issuedAt,
}) {
  const tpAmb = tpAmbOf(environment);
  const emitCnpj = digitsOnly(company.cnpj).padStart(14, '0').slice(-14);
  const just = String(justification || '').trim();
  if (just.length < 15) {
    throw new Error('Justificativa de cancelamento deve ter no mínimo 15 caracteres.');
  }
  const emitDate = issuedAt instanceof Date ? issuedAt : new Date(Date.now() - 60_000);
  const id = `PRE${accessKey}101101`;
  const body = [
    el('tpAmb', String(tpAmb)),
    el('verAplic', 'EmissorFiscal-1.0'),
    el('dhEvento', brasiliaDateTime(emitDate)),
    el('CNPJAutor', emitCnpj),
    el('chNFSe', accessKey),
    el('e101101', [
      el('xDesc', 'Cancelamento de NFS-e'),
      el('cMotivo', String(reasonCode || '2')),
      el('xMotivo', just.slice(0, 255)),
    ]),
  ].join('');
  return `<?xml version="1.0" encoding="UTF-8"?><pedRegEvento xmlns="${NFSE_NS}" versao="1.01"><infPedReg Id="${id}">${body}</infPedReg></pedRegEvento>`;
}
