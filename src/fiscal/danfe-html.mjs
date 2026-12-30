import { NFSE_ENDPOINTS, resolveNfceUrls, tpAmbOf } from './endpoints.mjs';
import { CORRECTION_USE_CONDITIONS, digitsOnly, escapeXml } from './nfe-xml.mjs';
import { generateCode128CSvg, generateQrSvg } from './svg-codes.mjs';

function esc(val) {
  return escapeXml(val ?? '');
}

function parseJsonField(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val;
}

function fmtMoney(val) {
  const n = Number(val) || 0;
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtQty(val) {
  const n = Number(val) || 0;
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

function fmtCpfCnpj(raw) {
  const d = digitsOnly(raw);
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return raw || '—';
}

function fmtCep(raw) {
  const d = digitsOnly(raw);
  if (d.length === 8) return d.replace(/^(\d{5})(\d{3})$/, '$1-$2');
  return raw || '';
}

function fmtAccessKey(key) {
  const clean = String(key || '').replace(/\s+/g, '');
  return clean.replace(/(.{4})(?=.)/g, '$1 ');
}

function fmtDateTime(iso) {
  if (!iso) return '—';
  const s = String(iso);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const datePart = s.slice(0, 10).split('-').reverse().join('/');
    const timePart = s.length >= 19 ? s.slice(11, 19) : '';
    return timePart ? `${datePart} ${timePart}` : datePart;
  }
  return s;
}

const PAYMENT_LABELS = {
  '01': 'Dinheiro',
  '02': 'Cheque',
  '03': 'Cartão de Crédito',
  '04': 'Cartão de Débito',
  '05': 'Crédito Loja',
  '10': 'Vale Alimentação',
  '11': 'Vale Refeição',
  '12': 'Vale Presente',
  '13': 'Vale Combustível',
  '15': 'Boleto Bancário',
  '16': 'Depósito Bancário',
  '17': 'PIX',
  '18': 'Transferência Bancária',
  '19': 'Programa de Fidelidade',
  '90': 'Sem Pagamento',
  '99': 'Outros',
};

const MOD_FRETE_LABELS = {
  '0': '0 - Por conta do Emitente (CIF)',
  '1': '1 - Por conta do Destinatário (FOB)',
  '2': '2 - Por conta de Terceiros',
  '3': '3 - Transporte Próprio Remetente',
  '4': '4 - Transporte Próprio Destinatário',
  '9': '9 - Sem Ocorrência de Transporte',
};

function paymentLabel(p) {
  const code = String(p.tPag || p.method || '01').padStart(2, '0').slice(-2);
  return PAYMENT_LABELS[code] || `Pagamento (${code})`;
}

function watermarkHtml(invoice) {
  const isHomol =
    invoice.environment === 'homologation' ||
    invoice.status === 'simulated';
  const isCanceled = invoice.status === 'canceled';
  const marks = [];
  if (isHomol) marks.push('SEM VALOR FISCAL - HOMOLOGAÇÃO');
  if (isCanceled) marks.push('CANCELADA');
  if (marks.length === 0) return '';
  return `<div class="watermark">${marks.map(esc).join('<br>')}</div>`;
}

function normalizeAddress(obj) {
  if (!obj) return '';
  return [obj.street, obj.number, obj.complement].filter(Boolean).join(', ');
}

function renderCceHtml({ invoice, company, cce }) {
  const key = String(invoice.accessKey || '');
  const barcodeSvg = /^\d{44}$/.test(key) ? generateCode128CSvg(key, { height: 42 }) : '';
  const cceText = cce?.correctionText || invoice.cceText || invoice.cce?.correctionText || '';
  const cceProtocol = cce?.protocol || invoice.cceProtocol || invoice.cce?.protocol || '';
  const isHomol = invoice.environment === 'homologation' || invoice.status === 'simulated';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Carta de Correção Eletrônica - NF-e ${esc(invoice.number)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #111; font-size: 11px; margin: 0; padding: 0; position: relative; }
  .doc { max-width: 190mm; margin: 0 auto; border: 1px solid #333; padding: 12px; }
  h1 { font-size: 15px; margin: 0 0 4px; text-align: center; letter-spacing: 0.4px; }
  .sub { font-size: 10px; color: #555; text-align: center; margin-bottom: 12px; }
  .box { border: 1px solid #444; margin-bottom: 10px; }
  .box-title { background: #eef1f4; font-weight: 700; font-size: 9px; padding: 4px 8px; border-bottom: 1px solid #444; text-transform: uppercase; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 8px; }
  .field label { display: block; font-size: 8px; color: #555; text-transform: uppercase; font-weight: 700; }
  .field span { font-size: 11px; font-weight: 600; }
  .barcode { text-align: center; padding: 8px; }
  .barcode svg { width: 100%; max-width: 420px; height: 42px; }
  .key-text { font-family: Consolas, monospace; font-size: 11px; font-weight: 700; margin-top: 4px; letter-spacing: 0.6px; }
  .corr-body { padding: 10px; font-size: 12px; line-height: 1.5; white-space: pre-wrap; min-height: 80px; }
  .cond { padding: 8px; font-size: 9.5px; line-height: 1.4; color: #333; }
  .watermark { position: fixed; top: 42%; left: 50%; transform: translate(-50%, -50%) rotate(-35deg); font-size: 38px; font-weight: 800; color: rgba(180, 0, 30, 0.16); text-align: center; pointer-events: none; z-index: 99; white-space: nowrap; }
</style>
</head>
<body>
${isHomol ? '<div class="watermark">SEM VALOR FISCAL - HOMOLOGAÇÃO</div>' : ''}
<div class="doc">
  <h1>REPRESENTAÇÃO GRÁFICA DE CARTA DE CORREÇÃO ELETRÔNICA (CC-e)</h1>
  <div class="sub">Documento auxiliar de evento vinculado à Nota Fiscal Eletrônica (Modelo 55)</div>

  <div class="box">
    <div class="box-title">Identificação do Emitente</div>
    <div class="grid">
      <div class="field"><label>Razão Social</label><span>${esc(company.companyName || company.tradeName)}</span></div>
      <div class="field"><label>CNPJ</label><span>${esc(fmtCpfCnpj(company.cnpj))}</span></div>
      <div class="field"><label>Endereço</label><span>${esc(normalizeAddress(company))} - ${esc(company.neighborhood)}</span></div>
      <div class="field"><label>Município / UF</label><span>${esc(company.city)} / ${esc(company.state)}</span></div>
    </div>
  </div>

  <div class="box">
    <div class="box-title">NF-e Vinculada e Protocolo do Evento</div>
    <div class="grid">
      <div class="field"><label>Número / Série</label><span>NF-e nº ${esc(invoice.number)} / Série ${esc(invoice.serie || 1)}</span></div>
      <div class="field"><label>Protocolo da CC-e</label><span>${esc(cceProtocol || '—')}</span></div>
      <div class="field"><label>Destinatário</label><span>${esc(invoice.clientName || '—')} (${esc(fmtCpfCnpj(invoice.clientCpfCnpj))})</span></div>
      <div class="field"><label>Ambiente</label><span>${isHomol ? 'Homologação (Sem Valor Fiscal)' : 'Produção'}</span></div>
    </div>
    <div class="barcode">
      ${barcodeSvg}
      <div class="key-text">${esc(fmtAccessKey(key))}</div>
    </div>
  </div>

  <div class="box">
    <div class="box-title">Texto da Correção</div>
    <div class="corr-body">${esc(cceText)}</div>
  </div>

  <div class="box">
    <div class="box-title">Condições de Uso</div>
    <div class="cond">${esc(CORRECTION_USE_CONDITIONS)}</div>
  </div>
</div>
</body>
</html>`;
}

function renderNfceHtml({ invoice, company, fiscalConfig, paperWidth }) {
  const width = paperWidth || fiscalConfig?.thermalWidth || '80mm';
  const is58 = String(width).includes('58');
  const pageW = is58 ? '58mm' : '80mm';
  const items = parseJsonField(invoice.items ?? invoice.itemsJson, []);
  const payments = parseJsonField(invoice.payments ?? invoice.paymentsJson, []);
  const uf = company.state || 'SP';
  let urlChave = '';
  try {
    urlChave = resolveNfceUrls({ uf, environment: invoice.environment }).urlChave;
  } catch {
    urlChave = 'Portal SEFAZ da UF';
  }
  const qrValue = invoice.qrCodeUrl || `https://www.nfce.fazenda.sp.gov.br/qrcode?p=${invoice.accessKey || '0000'}|2|2|1|00`;
  const qrSvg = generateQrSvg(qrValue, { sizePx: is58 ? 118 : 148 });
  const isHomol = invoice.environment === 'homologation' || invoice.status === 'simulated';
  const isCanceled = invoice.status === 'canceled';

  const totalProducts = Number(invoice.totalProducts ?? invoice.totalValue ?? 0);
  const discount = Number(invoice.discount ?? 0);
  const totalValue = Number(invoice.totalValue ?? totalProducts - discount);
  const totalPaid = payments.reduce((s, p) => s + Number(p.amount ?? p.vPag ?? 0), 0);
  const troco = Math.max(0, totalPaid - totalValue);

  const itemsHtml = items
    .map((it, idx) => {
      const qty = Number(it.quantity ?? it.qty ?? 1);
      const unitPrice = Number(it.unitPrice ?? it.sellingPrice ?? 0);
      const total = Number(it.total ?? qty * unitPrice - Number(it.discount || 0));
      const code = it.code || String(idx + 1).padStart(3, '0');
      const unit = it.unit || 'UN';
      return `
        <tr>
          <td colspan="4" class="item-desc">${esc(code)} - ${esc(it.name || it.description)}</td>
        </tr>
        <tr class="item-nums">
          <td>${esc(fmtQty(qty))} ${esc(unit)}</td>
          <td>x</td>
          <td class="r">${esc(fmtMoney(unitPrice))}</td>
          <td class="r b">${esc(fmtMoney(total))}</td>
        </tr>`;
    })
    .join('');

  const paymentsHtml = (payments.length ? payments : [{ tPag: '01', amount: totalValue }])
    .map(
      (p) => `
      <div class="pair">
        <span>${esc(paymentLabel(p))}</span>
        <span>R$ ${esc(fmtMoney(p.amount ?? p.vPag ?? totalValue))}</span>
      </div>`
    )
    .join('');

  const consumerText = invoice.clientCpfCnpj
    ? `CONSUMIDOR: ${fmtCpfCnpj(invoice.clientCpfCnpj)} - ${invoice.clientName || ''}`
    : 'CONSUMIDOR NÃO IDENTIFICADO';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>DANFE NFC-e ${esc(invoice.number)}</title>
<style>
  @page { size: ${pageW} auto; margin: 2mm; }
  * { box-sizing: border-box; }
  body {
    font-family: "Segoe UI", Consolas, Arial, sans-serif;
    width: calc(${pageW} - 4mm);
    margin: 0 auto;
    padding: 2mm 1mm;
    font-size: ${is58 ? '8.5px' : '10px'};
    color: #000;
    line-height: 1.3;
  }
  .c { text-align: center; }
  .r { text-align: right; }
  .b { font-weight: 700; }
  .sm { font-size: ${is58 ? '7.5px' : '8.5px'}; }
  .rule { border-top: 1px dashed #333; margin: 5px 0; }
  .banner { border: 1px solid #000; padding: 3px; text-align: center; font-weight: 700; margin: 4px 0; font-size: ${is58 ? '8px' : '9px'}; }
  table { width: 100%; border-collapse: collapse; }
  .item-desc { padding-top: 3px; font-weight: 600; }
  .item-nums td { padding-bottom: 2px; border-bottom: 1px dotted #ccc; }
  .pair { display: flex; justify-content: space-between; gap: 4px; margin: 1px 0; }
  .total-line { font-size: ${is58 ? '10px' : '12px'}; font-weight: 700; margin-top: 3px; }
  .key { font-family: Consolas, monospace; font-size: ${is58 ? '7.5px' : '8.5px'}; word-break: break-all; margin: 3px 0; }
  .qr { display: flex; justify-content: center; margin: 6px 0; }
</style>
</head>
<body>
  <div class="c b" style="font-size:${is58 ? '10px' : '11.5px'}">${esc(company.companyName || company.tradeName)}</div>
  <div class="c sm">CNPJ: ${esc(fmtCpfCnpj(company.cnpj))} | IE: ${esc(company.ie || 'ISENTO')}</div>
  <div class="c sm">${esc(normalizeAddress(company))}, ${esc(company.neighborhood)} - ${esc(company.city)}/${esc(company.state)}</div>
  <div class="rule"></div>
  <div class="c b sm">DANFE NFC-e - Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</div>
  <div class="c sm">Não permite aproveitamento de crédito de ICMS</div>

  ${isHomol ? '<div class="banner">EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO<br>SEM VALOR FISCAL</div>' : ''}
  ${isCanceled ? '<div class="banner">DOCUMENTO FISCAL CANCELADO</div>' : ''}

  <div class="rule"></div>
  <table>
    <thead>
      <tr class="sm b">
        <td>Qtd Un</td><td></td><td class="r">Vl. Unit</td><td class="r">Vl. Total</td>
      </tr>
    </thead>
    <tbody>${itemsHtml}</tbody>
  </table>
  <div class="rule"></div>

  <div class="pair"><span>Qtde. total de itens</span><span>${items.length}</span></div>
  ${discount > 0 ? `<div class="pair"><span>Valor dos produtos</span><span>R$ ${esc(fmtMoney(totalProducts))}</span></div>` : ''}
  ${discount > 0 ? `<div class="pair"><span>Desconto</span><span>- R$ ${esc(fmtMoney(discount))}</span></div>` : ''}
  <div class="pair total-line"><span>VALOR TOTAL</span><span>R$ ${esc(fmtMoney(totalValue))}</span></div>

  <div class="rule"></div>
  <div class="b sm">FORMA DE PAGAMENTO</div>
  ${paymentsHtml}
  ${troco > 0 ? `<div class="pair b"><span>Troco</span><span>R$ ${esc(fmtMoney(troco))}</span></div>` : ''}

  <div class="rule"></div>
  <div class="c sm">Consulte pela Chave de Acesso em:</div>
  <div class="c sm">${esc(urlChave)}</div>
  <div class="c b key">${esc(fmtAccessKey(invoice.accessKey))}</div>

  <div class="rule"></div>
  <div class="c b sm">${esc(consumerText)}</div>
  <div class="c sm">NFC-e nº ${esc(invoice.number)} Série ${esc(invoice.serie || 1)} - ${esc(fmtDateTime(invoice.issuedAt))}</div>
  ${invoice.protocol ? `<div class="c sm">Protocolo de Autorização: ${esc(invoice.protocol)}</div>` : ''}

  <div class="qr">${qrSvg}</div>
  ${invoice.notes ? `<div class="rule"></div><div class="sm">${esc(invoice.notes)}</div>` : ''}
</body>
</html>`;
}

function renderDanfseHtml({ invoice, company, fiscalConfig }) {
  const items = parseJsonField(invoice.items ?? invoice.itemsJson, []);
  const first = items[0] || {};
  const tpAmb = tpAmbOf(invoice.environment);
  const envKey = tpAmb === 1 ? 'production' : 'homologation';
  const key = String(invoice.accessKey || '');
  const qrUrl = invoice.qrCodeUrl || `${NFSE_ENDPOINTS[envKey].publicLookupBase}${key}`;
  const qrSvg = generateQrSvg(qrUrl, { sizePx: 104 });

  const simpLabel =
    String(company.taxRegime) === '4'
      ? 'Optante - MEI'
      : String(company.taxRegime) === '3'
      ? 'Não Optante (Regime Normal)'
      : 'Optante - Simples Nacional (ME/EPP)';

  const serviceCode = first.serviceCode || fiscalConfig?.defaultServiceCode || '130501';
  const issRate = Number(first.issRate ?? fiscalConfig?.defaultIssRate ?? 2);
  const totalValue = Number(invoice.totalValue ?? invoice.totalProducts ?? 0);
  const desc = items.map((it) => it.name || it.description).filter(Boolean).join('; ') || invoice.notes || 'Prestação de serviço';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>DANFSe - NFS-e ${esc(invoice.nfseNumber || invoice.number)}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #111; font-size: 10.5px; margin: 0; padding: 0; }
  .sheet { max-width: 190mm; margin: 0 auto; border: 1px solid #2b3440; }
  .header { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border-bottom: 1px solid #2b3440; background: #f8fafc; }
  .header-left { display: flex; gap: 12px; align-items: center; }
  .logo { max-width: 84px; max-height: 54px; object-fit: contain; }
  .title { font-size: 16px; font-weight: 800; color: #0f172a; }
  .subtitle { font-size: 10px; color: #475569; }
  .nf-num { font-size: 13px; font-weight: 700; margin-top: 4px; color: #047857; }
  .section { border-bottom: 1px solid #cbd5e1; }
  .sec-head { background: #e2e8f0; padding: 4px 10px; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; color: #1e293b; border-bottom: 1px solid #cbd5e1; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px; padding: 8px 10px; }
  .full { grid-column: 1 / -1; }
  .lbl { font-size: 8px; color: #64748b; text-transform: uppercase; font-weight: 700; display: block; }
  .val { font-size: 10.5px; font-weight: 600; color: #0f172a; }
  .key-bar { padding: 7px 10px; background: #f1f5f9; border-bottom: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; }
  .key-code { font-family: Consolas, monospace; font-size: 10.5px; font-weight: 700; }
  .desc-box { padding: 8px 10px; min-height: 60px; white-space: pre-wrap; line-height: 1.45; }
  .footer { padding: 8px 10px; font-size: 8.5px; color: #64748b; text-align: center; }
  .watermark { position: fixed; top: 44%; left: 50%; transform: translate(-50%, -50%) rotate(-35deg); font-size: 36px; font-weight: 800; color: rgba(185, 28, 28, 0.16); text-align: center; pointer-events: none; z-index: 99; white-space: nowrap; }
</style>
</head>
<body>
${watermarkHtml(invoice)}
<div class="sheet">
  <div class="header">
    <div class="header-left">
      ${company.logoBase64 ? `<img class="logo" src="${esc(company.logoBase64)}" alt="Logo">` : ''}
      <div>
        <div class="title">DANFSe — Padrão Nacional</div>
        <div class="subtitle">Documento Auxiliar da Nota Fiscal de Serviço Eletrônica</div>
        <div class="nf-num">NFS-e nº ${esc(invoice.nfseNumber || invoice.number)} · DPS Série ${esc(invoice.serie || 1)} nº ${esc(invoice.number)}</div>
        <div class="subtitle">Emitida em ${esc(fmtDateTime(invoice.issuedAt))}</div>
      </div>
    </div>
    <div>${qrSvg}</div>
  </div>

  <div class="key-bar">
    <div><span class="lbl">Chave de Acesso / Identificador DPS</span><span class="key-code">${esc(key)}</span></div>
    <div style="text-align:right"><span class="lbl">Protocolo</span><span class="val">${esc(invoice.protocol || '—')}</span></div>
  </div>

  <div class="section">
    <div class="sec-head">Prestador do Serviço</div>
    <div class="grid">
      <div><span class="lbl">Razão Social</span><span class="val">${esc(company.companyName || company.tradeName)}</span></div>
      <div><span class="lbl">CNPJ / Inscrição Municipal</span><span class="val">${esc(fmtCpfCnpj(company.cnpj))} ${company.im ? `· IM ${esc(company.im)}` : ''}</span></div>
      <div><span class="lbl">Endereço</span><span class="val">${esc(normalizeAddress(company))}, ${esc(company.neighborhood)}</span></div>
      <div><span class="lbl">Município / UF · Regime</span><span class="val">${esc(company.city)}/${esc(company.state)} · ${esc(simpLabel)}</span></div>
    </div>
  </div>

  <div class="section">
    <div class="sec-head">Tomador do Serviço</div>
    <div class="grid">
      <div><span class="lbl">Nome / Razão Social</span><span class="val">${esc(invoice.clientName || 'Não identificado')}</span></div>
      <div><span class="lbl">CPF / CNPJ</span><span class="val">${esc(fmtCpfCnpj(invoice.clientCpfCnpj))}</span></div>
      <div><span class="lbl">E-mail</span><span class="val">${esc(invoice.clientEmail || '—')}</span></div>
      <div><span class="lbl">Telefone</span><span class="val">${esc(invoice.clientPhone || '—')}</span></div>
    </div>
  </div>

  <div class="section">
    <div class="sec-head">Serviço Prestado</div>
    <div class="grid">
      <div><span class="lbl">Código Tributação Nacional (cTribNac)</span><span class="val">${esc(String(serviceCode).replace(/^(\d{2})(\d{2})(\d{2})$/, '$1.$2.$3'))}</span></div>
      <div><span class="lbl">NBS / Município de Incidência</span><span class="val">${esc(first.nbsCode || '—')} · ${esc(company.city)}/${esc(company.state)}</span></div>
    </div>
    <div class="desc-box"><span class="lbl">Discriminação do Serviço</span>${esc(desc)}</div>
  </div>

  <div class="section" style="border-bottom:none">
    <div class="sec-head">Tributação e Valores</div>
    <div class="grid">
      <div><span class="lbl">Valor do Serviço</span><span class="val">R$ ${esc(fmtMoney(invoice.totalProducts ?? totalValue))}</span></div>
      <div><span class="lbl">Desconto</span><span class="val">R$ ${esc(fmtMoney(invoice.discount || 0))}</span></div>
      <div><span class="lbl">Alíquota / Regime ISSQN</span><span class="val">${esc(issRate.toFixed(2))}% · Exigível (Não Retido)</span></div>
      <div><span class="lbl">Valor Líquido da NFS-e</span><span class="val" style="font-size:13px;color:#047857">R$ ${esc(fmtMoney(totalValue))}</span></div>
    </div>
  </div>

  <div class="footer">
    Consulte a autenticidade no Portal Nacional da NFS-e (www.nfse.gov.br/ConsultaPublica) pela chave de acesso ou pelo QR Code acima.
  </div>
</div>
</body>
</html>`;
}

function renderNfeA4Html({ invoice, company }) {
  const items = parseJsonField(invoice.items ?? invoice.itemsJson, []);
  const payments = parseJsonField(invoice.payments ?? invoice.paymentsJson, []);
  const transport = parseJsonField(invoice.transport ?? invoice.transportJson, {});
  const customer = invoice.customer || {};

  const key = String(invoice.accessKey || '');
  const barcodeSvg = /^\d{44}$/.test(key) ? generateCode128CSvg(key, { height: 42 }) : '';

  const totalProd = Number(invoice.totalProducts ?? items.reduce((s, i) => s + Number(i.total ?? (i.quantity || 1) * (i.unitPrice || 0)), 0));
  const totalDesc = Number(invoice.discount ?? 0);
  const totalFrete = Number(invoice.freight ?? transport.freight ?? 0);
  const totalNf = Number(invoice.totalValue ?? Math.max(0, totalProd - totalDesc + totalFrete));
  const totalBc = items.reduce((s, i) => s + Number(i.icmsBase || 0), 0);
  const totalIcms = items.reduce((s, i) => s + Number(i.icmsValue || 0), 0);
  const totalIpi = items.reduce((s, i) => s + Number(i.ipiValue || 0), 0);

  const custName = customer.name || invoice.clientName || 'CONSUMIDOR';
  const custDoc = customer.cpfCnpj || invoice.clientCpfCnpj || '';
  const custAddr = normalizeAddress(customer) || invoice.clientAddress || '—';
  const custNeighborhood = customer.neighborhood || '—';
  const custCep = fmtCep(customer.zipCode);
  const custCity = customer.city || '—';
  const custState = customer.state || '—';
  const custPhone = customer.phone || invoice.clientPhone || '—';
  const custIe = customer.ie || (customer.ieIndicator === '2' ? 'ISENTO' : '—');

  const itemsRows = items
    .map((it, idx) => {
      const qty = Number(it.quantity ?? it.qty ?? 1);
      const unitPrice = Number(it.unitPrice ?? it.sellingPrice ?? 0);
      const total = Number(it.total ?? qty * unitPrice);
      const csosnOrCst = String(company.taxRegime) === '3' ? (it.cstIcms || '00') : (it.csosn || '102');
      return `
      <tr>
        <td>${esc(it.code || idx + 1)}</td>
        <td>${esc(it.name || it.description)}</td>
        <td class="c">${esc(it.ncm || '00000000')}</td>
        <td class="c">${esc(it.origin ?? '0')}/${esc(csosnOrCst)}</td>
        <td class="c">${esc(it.cfop || '5102')}</td>
        <td class="c">${esc(it.unit || 'UN')}</td>
        <td class="r">${esc(fmtQty(qty))}</td>
        <td class="r">${esc(fmtMoney(unitPrice))}</td>
        <td class="r">${esc(fmtMoney(total))}</td>
        <td class="r">${esc(fmtMoney(it.icmsBase || 0))}</td>
        <td class="r">${esc(fmtMoney(it.icmsValue || 0))}</td>
      </tr>`;
    })
    .join('');

  const paymentsHtml = (payments.length ? payments : [{ tPag: '01', amount: totalNf }])
    .map((p) => `${paymentLabel(p)}: R$ ${fmtMoney(p.amount ?? p.vPag ?? totalNf)}`)
    .join(' &nbsp;|&nbsp; ');

  const modFreteText = MOD_FRETE_LABELS[String(transport.modFrete ?? (totalFrete > 0 ? '0' : '9'))] || '9 - Sem Transporte';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>DANFE NF-e ${esc(invoice.number)}</title>
<style>
  @page { size: A4 portrait; margin: 7mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, "Segoe UI", sans-serif; font-size: 8.5px; color: #111; margin: 0; padding: 0; }
  .page { width: 100%; max-width: 196mm; margin: 0 auto; }
  .stub { display: grid; grid-template-columns: 1fr 34mm; border: 1px solid #333; }
  .stub-left { display: grid; grid-template-rows: auto auto; border-right: 1px solid #333; }
  .stub-top { padding: 4px 6px; font-size: 7.5px; border-bottom: 1px solid #333; }
  .stub-bot { display: grid; grid-template-columns: 36mm 1fr; }
  .stub-bot > div { padding: 3px 5px; height: 26px; }
  .stub-bot > div:first-child { border-right: 1px solid #333; }
  .stub-right { text-align: center; padding: 5px; display: flex; flex-direction: column; justify-content: center; font-weight: 700; }
  .cut { border-top: 1px dashed #444; margin: 5px 0; }
  .head { display: grid; grid-template-columns: 78mm 34mm 1fr; border: 1px solid #333; }
  .head > div { padding: 5px 6px; }
  .head > div:not(:last-child) { border-right: 1px solid #333; }
  .emit-wrap { display: flex; gap: 6px; align-items: flex-start; }
  .emit-logo { max-width: 54px; max-height: 48px; object-fit: contain; }
  .danfe-box { text-align: center; }
  .danfe-title { font-size: 13px; font-weight: 800; }
  .es-box { display: flex; justify-content: center; align-items: center; gap: 6px; margin: 5px 0; font-size: 7.5px; }
  .es-digit { border: 1px solid #333; padding: 2px 6px; font-size: 11px; font-weight: 700; }
  .barcode svg { width: 100%; height: 38px; display: block; }
  .key-box { font-family: Consolas, monospace; font-size: 8.5px; font-weight: 700; text-align: center; margin-top: 3px; letter-spacing: 0.3px; }
  .row { display: grid; border-left: 1px solid #333; border-right: 1px solid #333; border-bottom: 1px solid #333; }
  .cell { padding: 2.5px 5px; min-height: 24px; }
  .cell:not(:last-child) { border-right: 1px solid #333; }
  .lbl { display: block; font-size: 6px; font-weight: 700; color: #444; text-transform: uppercase; margin-bottom: 1px; }
  .val { font-size: 8.5px; font-weight: 600; word-break: break-word; }
  .sec { font-size: 7.5px; font-weight: 700; text-transform: uppercase; margin: 5px 0 2px; }
  .cols-2 { grid-template-columns: 1.4fr 1fr; }
  .cols-3 { grid-template-columns: 1fr 1fr 1fr; }
  .cols-dest1 { grid-template-columns: 2.4fr 1fr 0.8fr; }
  .cols-dest2 { grid-template-columns: 1.8fr 1fr 0.6fr 0.8fr; }
  .cols-dest3 { grid-template-columns: 1.5fr 0.9fr 0.35fr 0.9fr 0.55fr; }
  .cols-tax1 { grid-template-columns: repeat(5, 1fr); }
  .cols-tax2 { grid-template-columns: repeat(5, 1fr) 1.2fr; }
  .cols-transp { grid-template-columns: 1.5fr 1fr 0.8fr 0.5fr; }
  table.items { width: 100%; border-collapse: collapse; border: 1px solid #333; font-size: 7.5px; }
  table.items th { background: #eceff2; border: 1px solid #333; padding: 3px 2px; font-size: 6.5px; text-transform: uppercase; }
  table.items td { border: 1px solid #666; padding: 2.5px 3px; vertical-align: top; }
  .c { text-align: center; }
  .r { text-align: right; }
  .b { font-weight: 700; }
  .shaded { background: #eceff2; }
  .adic { display: grid; grid-template-columns: 2fr 1fr; border: 1px solid #333; min-height: 54px; }
  .adic > div { padding: 4px 6px; }
  .adic > div:first-child { border-right: 1px solid #333; }
  .watermark { position: fixed; top: 45%; left: 50%; transform: translate(-50%, -50%) rotate(-35deg); font-size: 36px; font-weight: 800; color: rgba(185, 28, 28, 0.16); text-align: center; pointer-events: none; z-index: 99; white-space: nowrap; }
</style>
</head>
<body>
${watermarkHtml(invoice)}
<div class="page">
  <div class="stub">
    <div class="stub-left">
      <div class="stub-top">
        RECEBEMOS DE <strong>${esc(company.companyName || company.tradeName)}</strong> OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO.
        EMISSÃO: ${esc(fmtDateTime(invoice.issuedAt))} &nbsp;|&nbsp; VALOR TOTAL: R$ ${esc(fmtMoney(totalNf))} &nbsp;|&nbsp; DESTINATÁRIO: ${esc(custName)}
      </div>
      <div class="stub-bot">
        <div><span class="lbl">Data de Recebimento</span></div>
        <div><span class="lbl">Identificação e Assinatura do Recebedor</span></div>
      </div>
    </div>
    <div class="stub-right">
      <div style="font-size:11px">NF-e</div>
      <div>Nº ${esc(String(invoice.number).padStart(9, '0'))}</div>
      <div>SÉRIE ${esc(invoice.serie || 1)}</div>
    </div>
  </div>
  <div class="cut"></div>

  <div class="head">
    <div>
      <span class="lbl">Identificação do Emitente</span>
      <div class="emit-wrap">
        ${company.logoBase64 ? `<img class="emit-logo" src="${esc(company.logoBase64)}" alt="Logo">` : ''}
        <div>
          <div class="b" style="font-size:10px">${esc(company.companyName || company.tradeName)}</div>
          <div>${esc(normalizeAddress(company))}</div>
          <div>${esc(company.neighborhood)} - CEP ${esc(fmtCep(company.zipCode))}</div>
          <div>${esc(company.city)} - ${esc(company.state)} ${company.phone ? `· Fone: ${esc(company.phone)}` : ''}</div>
        </div>
      </div>
    </div>
    <div class="danfe-box">
      <div class="danfe-title">DANFE</div>
      <div style="font-size:7px">Documento Auxiliar da Nota Fiscal Eletrônica</div>
      <div class="es-box">
        <div style="text-align:left">0 - ENTRADA<br>1 - SAÍDA</div>
        <div class="es-digit">1</div>
      </div>
      <div class="b" style="font-size:9px">Nº ${esc(String(invoice.number).padStart(9, '0'))}</div>
      <div class="b">SÉRIE ${esc(invoice.serie || 1)}</div>
    </div>
    <div>
      <div class="barcode">${barcodeSvg}</div>
      <span class="lbl" style="margin-top:3px">Chave de Acesso</span>
      <div class="key-box">${esc(fmtAccessKey(key))}</div>
      <div style="font-size:6.5px;text-align:center;color:#444;margin-top:3px">
        Consulta de autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal
      </div>
    </div>
  </div>

  <div class="row cols-2">
    <div class="cell"><span class="lbl">Natureza da Operação</span><span class="val">${esc(invoice.natOp || 'VENDA DE MERCADORIA')}</span></div>
    <div class="cell"><span class="lbl">Protocolo de Autorização de Uso</span><span class="val">${esc(invoice.protocol || '—')}</span></div>
  </div>
  <div class="row cols-3">
    <div class="cell"><span class="lbl">Inscrição Estadual</span><span class="val">${esc(company.ie || 'ISENTO')}</span></div>
    <div class="cell"><span class="lbl">Inscrição Estadual do Subst. Tribut.</span><span class="val">—</span></div>
    <div class="cell"><span class="lbl">CNPJ</span><span class="val">${esc(fmtCpfCnpj(company.cnpj))}</span></div>
  </div>

  <div class="sec">Destinatário / Remetente</div>
  <div class="row cols-dest1" style="border-top:1px solid #333">
    <div class="cell"><span class="lbl">Nome / Razão Social</span><span class="val">${esc(custName)}</span></div>
    <div class="cell"><span class="lbl">CNPJ / CPF</span><span class="val">${esc(fmtCpfCnpj(custDoc))}</span></div>
    <div class="cell"><span class="lbl">Data da Emissão</span><span class="val">${esc(fmtDateTime(invoice.issuedAt).slice(0, 10))}</span></div>
  </div>
  <div class="row cols-dest2">
    <div class="cell"><span class="lbl">Endereço</span><span class="val">${esc(custAddr)}</span></div>
    <div class="cell"><span class="lbl">Bairro / Distrito</span><span class="val">${esc(custNeighborhood)}</span></div>
    <div class="cell"><span class="lbl">CEP</span><span class="val">${esc(custCep)}</span></div>
    <div class="cell"><span class="lbl">Data da Saída</span><span class="val">${esc(fmtDateTime(invoice.issuedAt).slice(0, 10))}</span></div>
  </div>
  <div class="row cols-dest3">
    <div class="cell"><span class="lbl">Município</span><span class="val">${esc(custCity)}</span></div>
    <div class="cell"><span class="lbl">Fone / Fax</span><span class="val">${esc(custPhone)}</span></div>
    <div class="cell"><span class="lbl">UF</span><span class="val">${esc(custState)}</span></div>
    <div class="cell"><span class="lbl">Inscrição Estadual</span><span class="val">${esc(custIe)}</span></div>
    <div class="cell"><span class="lbl">Hora Saída</span><span class="val">${esc(fmtDateTime(invoice.issuedAt).slice(11, 19) || '—')}</span></div>
  </div>

  <div class="sec">Fatura / Pagamento</div>
  <div class="row" style="border-top:1px solid #333;grid-template-columns:1fr">
    <div class="cell"><span class="lbl">Formas de Pagamento</span><span class="val">${paymentsHtml}</span></div>
  </div>

  <div class="sec">Cálculo do Imposto</div>
  <div class="row cols-tax1" style="border-top:1px solid #333">
    <div class="cell r"><span class="lbl">Base de Cálc. ICMS</span><span class="val">${esc(fmtMoney(totalBc))}</span></div>
    <div class="cell r"><span class="lbl">Valor do ICMS</span><span class="val">${esc(fmtMoney(totalIcms))}</span></div>
    <div class="cell r"><span class="lbl">Base de Cálc. ICMS ST</span><span class="val">0,00</span></div>
    <div class="cell r"><span class="lbl">Valor do ICMS ST</span><span class="val">0,00</span></div>
    <div class="cell r"><span class="lbl">Valor Total Produtos</span><span class="val">${esc(fmtMoney(totalProd))}</span></div>
  </div>
  <div class="row cols-tax2">
    <div class="cell r"><span class="lbl">Valor do Frete</span><span class="val">${esc(fmtMoney(totalFrete))}</span></div>
    <div class="cell r"><span class="lbl">Valor do Seguro</span><span class="val">0,00</span></div>
    <div class="cell r"><span class="lbl">Desconto</span><span class="val">${esc(fmtMoney(totalDesc))}</span></div>
    <div class="cell r"><span class="lbl">Outras Despesas</span><span class="val">0,00</span></div>
    <div class="cell r"><span class="lbl">Valor do IPI</span><span class="val">${esc(fmtMoney(totalIpi))}</span></div>
    <div class="cell r shaded"><span class="lbl">Valor Total da Nota</span><span class="val b">${esc(fmtMoney(totalNf))}</span></div>
  </div>

  <div class="sec">Transportador / Volumes Transportados</div>
  <div class="row cols-transp" style="border-top:1px solid #333">
    <div class="cell"><span class="lbl">Razão Social / Transportador</span><span class="val">${esc(transport.carrierName || '—')}</span></div>
    <div class="cell"><span class="lbl">Frete por Conta</span><span class="val">${esc(modFreteText)}</span></div>
    <div class="cell"><span class="lbl">CNPJ / CPF</span><span class="val">${esc(transport.carrierCpfCnpj ? fmtCpfCnpj(transport.carrierCpfCnpj) : '—')}</span></div>
    <div class="cell"><span class="lbl">UF</span><span class="val">${esc(transport.carrierState || '—')}</span></div>
  </div>

  <div class="sec">Dados dos Produtos / Serviços</div>
  <table class="items">
    <thead>
      <tr>
        <th style="width:12mm">Código</th>
        <th>Descrição do Produto / Serviço</th>
        <th style="width:15mm">NCM/SH</th>
        <th style="width:12mm">O/CST</th>
        <th style="width:10mm">CFOP</th>
        <th style="width:9mm">UN</th>
        <th style="width:14mm">Qtd.</th>
        <th style="width:15mm">Vl. Unit.</th>
        <th style="width:16mm">Vl. Total</th>
        <th style="width:14mm">BC ICMS</th>
        <th style="width:13mm">Vl. ICMS</th>
      </tr>
    </thead>
    <tbody>${itemsRows}</tbody>
  </table>

  <div class="sec">Dados Adicionais</div>
  <div class="adic">
    <div><span class="lbl">Informações Complementares</span><div style="white-space:pre-wrap;margin-top:2px">${esc(invoice.notes || 'Documento emitido pelo Emissor Fiscal.')}</div></div>
    <div><span class="lbl">Reservado ao Fisco</span></div>
  </div>
</div>
</body>
</html>`;
}

/**
 * 7. Renders print-ready HTML for NF-e A4 (55), NFC-e thermal (65), NFS-e A4 (NFSE), or CC-e A4.
 */
export function renderDanfeHtml({ invoice = {}, company = {}, fiscalConfig = {}, paperWidth, cce } = {}) {
  if (cce || invoice.docType === 'cce' || invoice.renderCce === true || invoice.cce) {
    return renderCceHtml({ invoice, company, cce });
  }
  const mod = String(invoice.model || '55').toUpperCase();
  if (mod === '65') {
    return renderNfceHtml({ invoice, company, fiscalConfig, paperWidth });
  }
  if (mod === 'NFSE') {
    return renderDanfseHtml({ invoice, company, fiscalConfig });
  }
  return renderNfeA4Html({ invoice, company });
}
