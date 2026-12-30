import { gunzipSync, gzipSync } from 'node:zlib';
import {
  NFSE_ENDPOINTS,
  NFE_NS,
  UF_TABLE,
  getUfByCode,
  normalizeUf,
  resolveSefazEndpoint,
  tpAmbOf,
} from './endpoints.mjs';
import {
  buildCancelEventXml,
  buildCceEventXml,
  buildInutilizacaoXml,
  buildNfceQrCode,
  buildNfeXml,
  injectNfceSuplIntoSignedXml,
} from './nfe-xml.mjs';
import { buildNfseCancelEventXml, buildNfseDpsXml } from './nfse-xml.mjs';

const SOAP12_NS = 'http://www.w3.org/2003/05/soap-envelope';

function stripXmlDecl(xml) {
  return String(xml || '').replace(/^\s*<\?xml[^?]*\?>\s*/i, '').trim();
}

function unescapeXmlText(text) {
  return String(text || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function extractTagValue(xml, tagName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tagName}>`, 'i');
  const m = re.exec(String(xml || ''));
  return m ? unescapeXmlText(m[1].trim()) : '';
}

export function extractTagXml(xml, tagName) {
  const open = `<${tagName}`;
  const str = String(xml || '');
  let from = 0;
  for (;;) {
    const start = str.indexOf(open, from);
    if (start < 0) return '';
    const nextChar = str.charAt(start + open.length);
    if (!/\w/.test(nextChar)) {
      const end = str.indexOf(`</${tagName}>`, start + open.length);
      if (end < 0) return '';
      return str.slice(start, end + tagName.length + 3);
    }
    from = start + 1;
  }
}

export function buildSoapEnvelope(soapAction, bodyXml) {
  const wsdlNs = soapAction.slice(0, soapAction.lastIndexOf('/'));
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    `<soap12:Envelope xmlns:soap12="${SOAP12_NS}">` +
    '<soap12:Body>' +
    `<nfeDadosMsg xmlns="${wsdlNs}">${stripXmlDecl(bodyXml)}</nfeDadosMsg>` +
    '</soap12:Body>' +
    '</soap12:Envelope>'
  );
}

export function extractSoapBodyResult(soapXml) {
  const bodyMatch = /<(?:[\w-]+:)?Body\b[^>]*>([\s\S]*)<\/(?:[\w-]+:)?Body>/i.exec(String(soapXml || ''));
  if (!bodyMatch) return String(soapXml || '');
  let inner = bodyMatch[1].trim();
  for (let depth = 0; depth < 4; depth++) {
    const m = /^<(?:[\w-]+:)?([\w-]+)\b[^>]*>([\s\S]*)<\/(?:[\w-]+:)?\1>$/.exec(inner);
    if (!m) return inner;
    if (/^(ret|proc)/i.test(m[1])) return inner;
    if (m[1] === 'Fault') {
      const reason = extractTagValue(inner, 'Text') || extractTagValue(inner, 'faultstring') || inner;
      throw new Error(`SEFAZ SOAP Fault: ${reason}`);
    }
    inner = m[2].trim();
  }
  return inner;
}

async function sendSoap({ endpoint, bodyXml, pfxBase64, pfxPassword, bridgeRunner, timeoutMs = 30000 }) {
  if (!bridgeRunner) throw new Error('bridgeRunner não informado.');
  const envelope = buildSoapEnvelope(endpoint.soapAction, bodyXml);
  const res = await bridgeRunner({
    action: 'mtls-request',
    url: endpoint.url,
    method: 'POST',
    contentType: `application/soap+xml; charset=utf-8; action="${endpoint.soapAction}"`,
    body: envelope,
    pfxBase64,
    password: pfxPassword,
    timeoutMs,
  });

  if (Number(res.statusCode) >= 400 && !res.responseBody) {
    throw new Error(`SEFAZ retornou HTTP ${res.statusCode} sem corpo de resposta.`);
  }
  const innerXml = extractSoapBodyResult(res.responseBody || '');
  return { statusCode: res.statusCode, rawResponse: res.responseBody || '', innerXml };
}

function ensureXmlNs(xml, ns = NFE_NS) {
  if (!xml) return '';
  if (/^<[\w-]+\b[^>]*\sxmlns=/.test(xml)) return xml;
  return xml.replace(/^(<[\w-]+)/, `$1 xmlns="${ns}"`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeNfseJson(rawText) {
  try {
    const json = JSON.parse(rawText || '{}');
    for (const [k, v] of Object.entries(json)) {
      if (k.endsWith('XmlGZipB64') && typeof v === 'string' && v.length > 0) {
        try {
          json[k.replace('GZipB64', '')] = gunzipSync(Buffer.from(v, 'base64')).toString('utf8');
        } catch {
          // ignore invalid gzip
        }
      }
    }
    return json;
  } catch {
    return { raw: String(rawText || '').slice(0, 2000) };
  }
}

function extractNfseError(json, statusCode) {
  const list = json?.erros ?? json?.Erros ?? json?.erro ?? [];
  const arr = Array.isArray(list) ? list : list ? [list] : [];
  if (arr.length > 0) {
    const first = arr[0];
    const code = String(first.Codigo ?? first.codigo ?? `HTTP_${statusCode}`);
    const desc = String(first.Descricao ?? first.descricao ?? first.Mensagem ?? 'Rejeição NFS-e');
    const comp = first.Complemento ? ` (${first.Complemento})` : '';
    return { code, message: `${desc}${comp}` };
  }
  return {
    code: `HTTP_${statusCode}`,
    message: typeof json?.raw === 'string' && json.raw ? json.raw : `Erro HTTP ${statusCode} na API NFS-e Nacional`,
  };
}

/**
 * 1. Builds and digitally signs NF-e (55), NFC-e (65), or NFS-e Nacional (NFSE).
 */
export async function buildAndSignInvoice({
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
  pfxBase64,
  pfxPassword,
  bridgeRunner,
  natOp,
  discount = 0,
  freight = 0,
}) {
  const mod = String(model || '55').toUpperCase();
  if (!pfxBase64) {
    throw new Error('Certificado Digital A1 não configurado. Configure o certificado nas Configurações.');
  }
  if (typeof bridgeRunner !== 'function') {
    throw new Error('bridgeRunner é obrigatório para assinar o documento fiscal.');
  }

  if (mod === 'NFSE') {
    const built = buildNfseDpsXml({
      environment,
      company,
      fiscalConfig,
      customer,
      items,
      notes,
      serie: String(serie || '1'),
      number,
      discount,
    });
    const signRes = await bridgeRunner({
      action: 'sign-xml',
      xml: built.xml,
      tagToSign: 'infDPS',
      idAttribute: 'Id',
      algorithm: 'sha256',
      pfxBase64,
      password: pfxPassword ?? '',
    });
    return {
      accessKey: built.accessKey,
      xmlSigned: signRes.signedXml,
      qrCodeUrl: built.qrCodeUrl,
      totals: built.totals,
      resolvedItems: built.resolvedItems,
      cNF: '',
    };
  }

  const built = buildNfeXml({
    model: mod === '65' ? '65' : '55',
    environment,
    company,
    fiscalConfig,
    customer,
    items,
    payments,
    transport,
    notes,
    serie,
    number,
    natOp,
    discount,
    freight,
  });

  const signRes = await bridgeRunner({
    action: 'sign-xml',
    xml: built.xml,
    tagToSign: 'infNFe',
    idAttribute: 'Id',
    algorithm: 'sha1',
    pfxBase64,
    password: pfxPassword ?? '',
  });

  let xmlSigned = signRes.signedXml;
  let qrCodeUrl = '';

  if (mod === '65') {
    const uf = normalizeUf(company.state || 'SP');
    const qrInfo = buildNfceQrCode({
      accessKey: built.accessKey,
      environment,
      uf,
      csc: fiscalConfig.nfceCsc,
      cscId: fiscalConfig.nfceCscId,
    });
    qrCodeUrl = qrInfo.qrCodeUrl;
    xmlSigned = injectNfceSuplIntoSignedXml(xmlSigned, qrInfo.qrCodeUrl, qrInfo.urlChave);
  }

  return {
    accessKey: built.accessKey,
    xmlSigned,
    qrCodeUrl,
    totals: built.totals,
    resolvedItems: built.resolvedItems,
    cNF: built.cNF,
  };
}

/**
 * 2. Transmits signed XML to SEFAZ (55/65) or SEFIN Nacional (NFSE).
 */
export async function transmitInvoice({
  model = '55',
  environment = 'homologation',
  uf,
  company = {},
  signedXml,
  accessKey,
  lotId,
  pfxBase64,
  pfxPassword,
  bridgeRunner,
}) {
  const mod = String(model || '55').toUpperCase();
  if (!signedXml) throw new Error('XML assinado não informado para transmissão.');
  if (!pfxBase64) throw new Error('Certificado A1 não informado para transmissão.');
  if (typeof bridgeRunner !== 'function') throw new Error('bridgeRunner é obrigatório.');

  if (mod === 'NFSE') {
    const tpAmb = tpAmbOf(environment);
    const envKey = tpAmb === 1 ? 'production' : 'homologation';
    const sefinBase = NFSE_ENDPOINTS[envKey].sefinBase;
    const dpsXmlGZipB64 = gzipSync(Buffer.from(signedXml, 'utf8')).toString('base64');

    const res = await bridgeRunner({
      action: 'mtls-request',
      url: `${sefinBase}/nfse`,
      method: 'POST',
      contentType: 'application/json',
      headers: { Accept: 'application/json' },
      body: JSON.stringify({ dpsXmlGZipB64 }),
      pfxBase64,
      password: pfxPassword ?? '',
      timeoutMs: 35000,
    });

    const json = decodeNfseJson(res.responseBody);
    const chaveAcesso = String(json.chaveAcesso || accessKey || '');
    const nfseXml = json.nfseXml || '';
    const nfseNumber = nfseXml ? extractTagValue(nfseXml, 'nNFSe') : '';

    if (Number(res.statusCode) >= 200 && Number(res.statusCode) < 300 && chaveAcesso) {
      return {
        authorized: true,
        status: 'authorized',
        cStat: '100',
        xMotivo: 'NFS-e autorizada pela Sefin Nacional',
        protocol: chaveAcesso,
        authorizedXml: nfseXml || signedXml,
        rawResponse: res.responseBody || '',
        accessKey: chaveAcesso,
        nfseNumber,
      };
    }

    const err = extractNfseError(json, res.statusCode);
    return {
      authorized: false,
      status: Number(res.statusCode) >= 500 ? 'error' : 'rejected',
      cStat: err.code,
      xMotivo: err.message,
      protocol: '',
      authorizedXml: '',
      rawResponse: res.responseBody || '',
      accessKey: chaveAcesso,
      nfseNumber: '',
    };
  }

  // NF-e (55) / NFC-e (65)
  const resolvedUf = normalizeUf(uf || company.state || getUfByCode(String(accessKey || '').slice(0, 2)));
  const idLote = String(lotId || Date.now()).replace(/\D/g, '').padStart(15, '0').slice(-15);
  const nfeBody = stripXmlDecl(signedXml);
  const enviNFe =
    `<enviNFe xmlns="${NFE_NS}" versao="4.00">` +
    `<idLote>${idLote}</idLote>` +
    `<indSinc>1</indSinc>` +
    `${nfeBody}` +
    `</enviNFe>`;

  const authEndpoint = resolveSefazEndpoint({
    model: mod,
    environment,
    uf: resolvedUf,
    service: 'NfeAutorizacao',
  });

  let soapRes = await sendSoap({
    endpoint: authEndpoint,
    bodyXml: enviNFe,
    pfxBase64,
    pfxPassword: pfxPassword ?? '',
    bridgeRunner,
  });

  let answerXml = soapRes.innerXml;
  let lotCStat = extractTagValue(answerXml, 'cStat');
  let lotXMotivo = extractTagValue(answerXml, 'xMotivo');

  // Poll NFeRetAutorizacao4 when SEFAZ returns 103 (Lote recebido) or 105 (Lote em processamento)
  if (lotCStat === '103' || lotCStat === '105') {
    const nRec = extractTagValue(answerXml, 'nRec');
    if (nRec) {
      const retEndpoint = resolveSefazEndpoint({
        model: mod,
        environment,
        uf: resolvedUf,
        service: 'NfeRetAutorizacao',
      });
      const tpAmb = tpAmbOf(environment);
      const consReci =
        `<consReciNFe xmlns="${NFE_NS}" versao="4.00">` +
        `<tpAmb>${tpAmb}</tpAmb>` +
        `<nRec>${nRec}</nRec>` +
        `</consReciNFe>`;

      for (let attempt = 0; attempt < 3; attempt++) {
        const tMed = Number(extractTagValue(answerXml, 'tMed')) || 2;
        await sleep(Math.min(5000, Math.max(1200, tMed * 1000)));
        soapRes = await sendSoap({
          endpoint: retEndpoint,
          bodyXml: consReci,
          pfxBase64,
          pfxPassword: pfxPassword ?? '',
          bridgeRunner,
        });
        answerXml = soapRes.innerXml;
        lotCStat = extractTagValue(answerXml, 'cStat');
        lotXMotivo = extractTagValue(answerXml, 'xMotivo');
        if (lotCStat !== '105' && lotCStat !== '103') break;
      }
    }
  }

  const protNFeXml = extractTagXml(answerXml, 'protNFe');
  const infProtXml = extractTagXml(protNFeXml, 'infProt');
  const finalCStat = extractTagValue(infProtXml, 'cStat') || lotCStat || '';
  const finalXMotivo = extractTagValue(infProtXml, 'xMotivo') || lotXMotivo || '';
  const nProt = extractTagValue(infProtXml, 'nProt') || '';
  const chNFe = extractTagValue(infProtXml, 'chNFe') || accessKey || '';

  if (finalCStat === '100' || finalCStat === '150') {
    const cleanProt = ensureXmlNs(protNFeXml, NFE_NS);
    const authorizedXml =
      `<?xml version="1.0" encoding="utf-8"?>` +
      `<nfeProc versao="4.00" xmlns="${NFE_NS}">${nfeBody}${cleanProt}</nfeProc>`;
    return {
      authorized: true,
      status: 'authorized',
      cStat: finalCStat,
      xMotivo: finalXMotivo,
      protocol: nProt,
      authorizedXml,
      rawResponse: soapRes.rawResponse,
      accessKey: chNFe,
      nfseNumber: '',
    };
  }

  const status = finalCStat === '103' || finalCStat === '105' ? 'processing' : 'rejected';
  return {
    authorized: false,
    status,
    cStat: finalCStat,
    xMotivo: finalXMotivo || 'Nota rejeitada pela SEFAZ',
    protocol: nProt,
    authorizedXml: '',
    rawResponse: soapRes.rawResponse,
    accessKey: chNFe,
    nfseNumber: '',
  };
}

/**
 * 3. Checks SEFAZ or NFS-e Nacional availability.
 */
export async function checkSefazStatus({
  model = '55',
  environment = 'homologation',
  uf = 'SP',
  company = {},
  pfxBase64,
  pfxPassword,
  bridgeRunner,
}) {
  const mod = String(model || '55').toUpperCase();
  if (!pfxBase64) throw new Error('Certificado Digital A1 não configurado.');
  if (typeof bridgeRunner !== 'function') throw new Error('bridgeRunner é obrigatório.');

  if (mod === 'NFSE') {
    const tpAmb = tpAmbOf(environment);
    const envKey = tpAmb === 1 ? 'production' : 'homologation';
    const sefinBase = NFSE_ENDPOINTS[envKey].sefinBase;
    const cMun = String(company?.cityCode || '3550308').replace(/\D/g, '').padStart(7, '0').slice(0, 7);
    const res = await bridgeRunner({
      action: 'mtls-request',
      url: `${sefinBase}/parametros_municipais/${cMun}/convenio`,
      method: 'GET',
      headers: { Accept: 'application/json' },
      pfxBase64,
      password: pfxPassword ?? '',
      timeoutMs: 20000,
    });
    const code = Number(res.statusCode) || 0;
    const ok = code > 0 && code < 500;
    return {
      ok,
      cStat: String(code),
      xMotivo: ok
        ? `Serviço NFS-e Nacional em operação (HTTP ${code})`
        : `Falha ao consultar NFS-e Nacional (HTTP ${code})`,
      environment: envKey,
      uf: normalizeUf(uf || company?.state || 'SP'),
    };
  }

  const code = normalizeUf(uf || company?.state || 'SP');
  const tpAmb = tpAmbOf(environment);
  const cUF = UF_TABLE[code].cUF;
  const endpoint = resolveSefazEndpoint({
    model: mod,
    environment,
    uf: code,
    service: 'NfeStatusServico',
  });

  const consStatServ =
    `<consStatServ xmlns="${NFE_NS}" versao="4.00">` +
    `<tpAmb>${tpAmb}</tpAmb>` +
    `<cUF>${cUF}</cUF>` +
    `<xServ>STATUS</xServ>` +
    `</consStatServ>`;

  const soapRes = await sendSoap({
    endpoint,
    bodyXml: consStatServ,
    pfxBase64,
    pfxPassword: pfxPassword ?? '',
    bridgeRunner,
    timeoutMs: 20000,
  });

  const cStat = extractTagValue(soapRes.innerXml, 'cStat');
  const xMotivo = extractTagValue(soapRes.innerXml, 'xMotivo');
  return {
    ok: cStat === '107',
    cStat,
    xMotivo: xMotivo || (cStat === '107' ? 'Serviço em Operação' : 'Resposta inesperada da SEFAZ'),
    environment: tpAmb === 1 ? 'production' : 'homologation',
    uf: code,
  };
}

/**
 * 4. Cancels an authorized NF-e (55), NFC-e (65), or NFS-e Nacional (NFSE).
 */
export async function cancelInvoice({
  model = '55',
  environment = 'homologation',
  uf,
  company = {},
  accessKey,
  protocol,
  justification,
  seqEvent = 1,
  reasonCode = '2',
  pfxBase64,
  pfxPassword,
  bridgeRunner,
}) {
  const mod = String(model || '55').toUpperCase();
  if (!pfxBase64) throw new Error('Certificado A1 não configurado.');
  if (!accessKey) throw new Error('Chave de acesso obrigatória para cancelamento.');
  if (typeof bridgeRunner !== 'function') throw new Error('bridgeRunner é obrigatório.');

  if (mod === 'NFSE') {
    const tpAmb = tpAmbOf(environment);
    const envKey = tpAmb === 1 ? 'production' : 'homologation';
    const sefinBase = NFSE_ENDPOINTS[envKey].sefinBase;
    const rawXml = buildNfseCancelEventXml({
      environment,
      company,
      accessKey,
      reasonCode,
      justification,
    });
    const signRes = await bridgeRunner({
      action: 'sign-xml',
      xml: rawXml,
      tagToSign: 'infPedReg',
      idAttribute: 'Id',
      algorithm: 'sha256',
      pfxBase64,
      password: pfxPassword ?? '',
    });
    const pedidoRegistroEventoXmlGZipB64 = gzipSync(Buffer.from(signRes.signedXml, 'utf8')).toString('base64');
    const res = await bridgeRunner({
      action: 'mtls-request',
      url: `${sefinBase}/nfse/${accessKey}/eventos`,
      method: 'POST',
      contentType: 'application/json',
      headers: { Accept: 'application/json' },
      body: JSON.stringify({ pedidoRegistroEventoXmlGZipB64 }),
      pfxBase64,
      password: pfxPassword ?? '',
      timeoutMs: 30000,
    });
    const json = decodeNfseJson(res.responseBody);
    const ok = Number(res.statusCode) >= 200 && Number(res.statusCode) < 300;
    if (ok) {
      return {
        ok: true,
        cStat: '135',
        xMotivo: 'Cancelamento de NFS-e registrado com sucesso',
        protocol: String(json.nProt || json.idEvento || accessKey),
        eventXml: json.eventoXml || signRes.signedXml,
      };
    }
    const err = extractNfseError(json, res.statusCode);
    return {
      ok: false,
      cStat: err.code,
      xMotivo: err.message,
      protocol: '',
      eventXml: signRes.signedXml,
    };
  }

  const resolvedUf = normalizeUf(uf || company.state || getUfByCode(String(accessKey).slice(0, 2)));
  const rawXml = buildCancelEventXml({
    accessKey,
    cnpj: company.cnpj,
    uf: resolvedUf,
    environment,
    protocol,
    justification,
    seqEvent,
  });

  const signRes = await bridgeRunner({
    action: 'sign-xml',
    xml: rawXml,
    tagToSign: 'infEvento',
    idAttribute: 'Id',
    algorithm: 'sha1',
    pfxBase64,
    password: pfxPassword ?? '',
  });

  const endpoint = resolveSefazEndpoint({
    model: mod,
    environment,
    uf: resolvedUf,
    service: 'RecepcaoEvento',
  });

  const soapRes = await sendSoap({
    endpoint,
    bodyXml: signRes.signedXml,
    pfxBase64,
    pfxPassword: pfxPassword ?? '',
    bridgeRunner,
  });

  const retEvento = extractTagXml(soapRes.innerXml, 'retEvento');
  const infRet = extractTagXml(retEvento, 'infEvento');
  const cStat = extractTagValue(infRet, 'cStat') || extractTagValue(soapRes.innerXml, 'cStat');
  const xMotivo = extractTagValue(infRet, 'xMotivo') || extractTagValue(soapRes.innerXml, 'xMotivo');
  const nProt = extractTagValue(infRet, 'nProt');
  const ok = ['135', '136', '155'].includes(cStat);

  const evento = extractTagXml(signRes.signedXml, 'evento');
  const eventXml =
    ok && evento && retEvento
      ? `<?xml version="1.0" encoding="utf-8"?><procEventoNFe xmlns="${NFE_NS}" versao="1.00">${evento}${retEvento}</procEventoNFe>`
      : signRes.signedXml;

  return { ok, cStat, xMotivo, protocol: nProt, eventXml };
}

/**
 * 5. Sends Carta de Correção (CC-e, event 110110) for NF-e 55.
 */
export async function sendCartaCorrecao({
  environment = 'homologation',
  uf,
  company = {},
  accessKey,
  correctionText,
  seqEvent = 1,
  pfxBase64,
  pfxPassword,
  bridgeRunner,
}) {
  if (!pfxBase64) throw new Error('Certificado A1 não configurado.');
  if (!accessKey) throw new Error('Chave de acesso obrigatória para Carta de Correção.');
  if (typeof bridgeRunner !== 'function') throw new Error('bridgeRunner é obrigatório.');

  const resolvedUf = normalizeUf(uf || company.state || getUfByCode(String(accessKey).slice(0, 2)));
  const rawXml = buildCceEventXml({
    accessKey,
    cnpj: company.cnpj,
    uf: resolvedUf,
    environment,
    correctionText,
    seqEvent,
  });

  const signRes = await bridgeRunner({
    action: 'sign-xml',
    xml: rawXml,
    tagToSign: 'infEvento',
    idAttribute: 'Id',
    algorithm: 'sha1',
    pfxBase64,
    password: pfxPassword ?? '',
  });

  const endpoint = resolveSefazEndpoint({
    model: '55',
    environment,
    uf: resolvedUf,
    service: 'RecepcaoEvento',
  });

  const soapRes = await sendSoap({
    endpoint,
    bodyXml: signRes.signedXml,
    pfxBase64,
    pfxPassword: pfxPassword ?? '',
    bridgeRunner,
  });

  const retEvento = extractTagXml(soapRes.innerXml, 'retEvento');
  const infRet = extractTagXml(retEvento, 'infEvento');
  const cStat = extractTagValue(infRet, 'cStat') || extractTagValue(soapRes.innerXml, 'cStat');
  const xMotivo = extractTagValue(infRet, 'xMotivo') || extractTagValue(soapRes.innerXml, 'xMotivo');
  const nProt = extractTagValue(infRet, 'nProt');
  const ok = ['135', '136'].includes(cStat);

  const evento = extractTagXml(signRes.signedXml, 'evento');
  const eventXml =
    ok && evento && retEvento
      ? `<?xml version="1.0" encoding="utf-8"?><procEventoNFe xmlns="${NFE_NS}" versao="1.00">${evento}${retEvento}</procEventoNFe>`
      : signRes.signedXml;

  return { ok, cStat, xMotivo, protocol: nProt, eventXml };
}

/**
 * 6. Inutilizes a sequence range of NF-e (55) or NFC-e (65) numbers at SEFAZ.
 */
export async function inutilizarNumeracao({
  model = '55',
  environment = 'homologation',
  uf,
  company = {},
  serie = 1,
  startNumber = 1,
  endNumber = 1,
  justification,
  pfxBase64,
  pfxPassword,
  bridgeRunner,
}) {
  const mod = String(model) === '65' ? '65' : '55';
  if (!pfxBase64) throw new Error('Certificado A1 não configurado.');
  if (typeof bridgeRunner !== 'function') throw new Error('bridgeRunner é obrigatório.');

  const resolvedUf = normalizeUf(uf || company.state || 'SP');
  const built = buildInutilizacaoXml({
    model: mod,
    environment,
    uf: resolvedUf,
    cnpj: company.cnpj,
    serie,
    startNumber,
    endNumber,
    justification,
  });

  const signRes = await bridgeRunner({
    action: 'sign-xml',
    xml: built.xml,
    tagToSign: 'infInut',
    idAttribute: 'Id',
    algorithm: 'sha1',
    pfxBase64,
    password: pfxPassword ?? '',
  });

  const endpoint = resolveSefazEndpoint({
    model: mod,
    environment,
    uf: resolvedUf,
    service: 'NfeInutilizacao',
  });

  const soapRes = await sendSoap({
    endpoint,
    bodyXml: signRes.signedXml,
    pfxBase64,
    pfxPassword: pfxPassword ?? '',
    bridgeRunner,
  });

  const retInut = extractTagXml(soapRes.innerXml, 'retInutNFe');
  const infInut = extractTagXml(retInut, 'infInut');
  const cStat = extractTagValue(infInut, 'cStat') || extractTagValue(soapRes.innerXml, 'cStat');
  const xMotivo = extractTagValue(infInut, 'xMotivo') || extractTagValue(soapRes.innerXml, 'xMotivo');
  const nProt = extractTagValue(infInut, 'nProt');
  const ok = cStat === '102';

  const inutNFe = extractTagXml(signRes.signedXml, 'inutNFe');
  const inutXml =
    ok && inutNFe && retInut
      ? `<?xml version="1.0" encoding="utf-8"?><ProcInutNFe xmlns="${NFE_NS}" versao="4.00">${inutNFe}${retInut}</ProcInutNFe>`
      : signRes.signedXml;

  return { ok, cStat, xMotivo, protocol: nProt, inutXml };
}
