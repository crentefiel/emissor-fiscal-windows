export const UF_TO_IBGE = {
  RO: '11',
  AC: '12',
  AM: '13',
  RR: '14',
  PA: '15',
  AP: '16',
  TO: '17',
  MA: '21',
  PI: '22',
  CE: '23',
  RN: '24',
  PB: '25',
  PE: '26',
  AL: '27',
  SE: '28',
  BA: '29',
  MG: '31',
  ES: '32',
  RJ: '33',
  SP: '35',
  PR: '41',
  SC: '42',
  RS: '43',
  MS: '50',
  MT: '51',
  GO: '52',
  DF: '53',
};

const ibgeMunicipiosCache = new Map();

export function onlyDigits(value) {
  return String(value ?? '').replace(/\D+/g, '');
}

export function isValidCpf(raw) {
  const cpf = onlyDigits(raw);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(cpf[i]) * (10 - i);
  }
  let d1 = (sum * 10) % 11;
  if (d1 === 10) d1 = 0;
  if (d1 !== Number(cpf[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(cpf[i]) * (11 - i);
  }
  let d2 = (sum * 10) % 11;
  if (d2 === 10) d2 = 0;
  return d2 === Number(cpf[10]);
}

export function isValidCnpj(raw) {
  const cnpj = onlyDigits(raw);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) {
    return false;
  }
  const calc = (base, weights) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      sum += Number(base[i]) * weights[i];
    }
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  const d1 = calc(cnpj, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(cnpj[12])) return false;
  const d2 = calc(cnpj, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(cnpj[13]);
}

function normalizeCityName(name) {
  return String(name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJson(url, timeoutMs = 8000) {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'EmissorFiscalWindows/1.0',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} em ${url}`);
  }
  return res.json();
}

async function getIbgeMunicipiosByUf(uf) {
  const upperUf = String(uf ?? '').trim().toUpperCase();
  if (!UF_TO_IBGE[upperUf]) return [];
  if (ibgeMunicipiosCache.has(upperUf)) {
    return ibgeMunicipiosCache.get(upperUf);
  }
  try {
    const list = await fetchJson(
      `https://servicodados.ibge.gov.br/api/v1/localidades/estados/${upperUf}/municipios`,
      8000
    );
    const mapped = Array.isArray(list)
      ? list.map((m) => ({
          id: String(m.id),
          name: m.nome,
          norm: normalizeCityName(m.nome),
        }))
      : [];
    ibgeMunicipiosCache.set(upperUf, mapped);
    return mapped;
  } catch {
    return [];
  }
}

export async function resolveCityCode(uf, cityName, zipCode) {
  const cleanCep = onlyDigits(zipCode);
  if (cleanCep.length === 8) {
    try {
      const cepData = await fetchJson(`https://viacep.com.br/ws/${cleanCep}/json/`, 5000);
      if (cepData && !cepData.erro && /^\d{7}$/.test(String(cepData.ibge || ''))) {
        return String(cepData.ibge);
      }
    } catch {
      // fallback to IBGE municipios API
    }
  }

  const target = normalizeCityName(cityName);
  if (!target || !uf) return '';
  const municipios = await getIbgeMunicipiosByUf(uf);
  const exact = municipios.find((m) => m.norm === target);
  if (exact) return exact.id;
  const partial = municipios.find((m) => m.norm.includes(target) || target.includes(m.norm));
  return partial ? partial.id : '';
}

export async function lookupCep(cep) {
  const clean = onlyDigits(cep);
  if (clean.length !== 8) {
    throw new Error('CEP inválido. Informe 8 dígitos.');
  }

  try {
    const data = await fetchJson(`https://viacep.com.br/ws/${clean}/json/`, 8000);
    if (data && !data.erro) {
      const state = String(data.uf || '').toUpperCase();
      const city = String(data.localidade || '').trim();
      let cityCode = /^\d{7}$/.test(String(data.ibge || '')) ? String(data.ibge) : '';
      if (!cityCode && state && city) {
        cityCode = await resolveCityCode(state, city, '');
      }
      return {
        zipCode: clean,
        street: String(data.logradouro || '').trim(),
        neighborhood: String(data.bairro || '').trim(),
        city,
        state,
        cityCode,
        stateCode: UF_TO_IBGE[state] || '',
      };
    }
  } catch {
    // fallback to BrasilAPI CEP
  }

  const br = await fetchJson(`https://brasilapi.com.br/api/cep/v2/${clean}`, 8000);
  const state = String(br.state || '').toUpperCase();
  const city = String(br.city || '').trim();
  const cityCode = await resolveCityCode(state, city, '');
  return {
    zipCode: clean,
    street: String(br.street || '').trim(),
    neighborhood: String(br.neighborhood || '').trim(),
    city,
    state,
    cityCode,
    stateCode: UF_TO_IBGE[state] || '',
  };
}

function buildPhone(ddd, num) {
  const d = onlyDigits(ddd);
  const n = onlyDigits(num);
  if (!n) return '';
  if (d && !n.startsWith(d)) return `${d}${n}`;
  return n;
}

async function finalizeCompanyResult(raw) {
  const state = String(raw.state || '').trim().toUpperCase();
  const stateCode = UF_TO_IBGE[state] || '';
  let cityCode = /^\d{7}$/.test(String(raw.cityCode || '')) ? String(raw.cityCode) : '';
  if (!cityCode && state) {
    cityCode = await resolveCityCode(state, raw.city, raw.zipCode);
  }
  return {
    cnpj: raw.cnpj,
    companyName: String(raw.companyName || '').trim(),
    tradeName: String(raw.tradeName || raw.companyName || '').trim(),
    ie: String(raw.ie || '').trim(),
    ieIndicator: raw.ie ? '1' : '9',
    cnae: onlyDigits(raw.cnae).slice(0, 7),
    taxRegime: raw.taxRegime || '1',
    phone: String(raw.phone || '').trim(),
    email: String(raw.email || '').trim(),
    zipCode: onlyDigits(raw.zipCode).slice(0, 8),
    street: String(raw.street || '').trim(),
    number: String(raw.number || '').trim() || 'S/N',
    complement: String(raw.complement || '').trim(),
    neighborhood: String(raw.neighborhood || '').trim(),
    city: String(raw.city || '').trim(),
    cityCode,
    state,
    stateCode,
  };
}

export async function lookupCnpj(cnpj) {
  const clean = onlyDigits(cnpj);
  if (clean.length !== 14) {
    throw new Error('CNPJ inválido. Informe 14 dígitos.');
  }
  if (!isValidCnpj(clean)) {
    throw new Error('CNPJ inválido. Verifique os dígitos verificadores informados.');
  }

  const errors = [];

  // 1. BrasilAPI
  try {
    const d = await fetchJson(`https://brasilapi.com.br/api/cnpj/v1/${clean}`, 8000);
    if (d && d.cnpj) {
      const streetType = String(d.descricao_tipo_de_logradouro || '').trim();
      const streetName = String(d.logradouro || '').trim();
      const street = streetType && streetName && !streetName.toUpperCase().startsWith(streetType.toUpperCase())
        ? `${streetType} ${streetName}`
        : streetName;
      let taxRegime = '3';
      if (d.opcao_pelo_mei === true) taxRegime = '4';
      else if (d.opcao_pelo_simples === true) taxRegime = '1';

      return await finalizeCompanyResult({
        cnpj: clean,
        companyName: d.razao_social,
        tradeName: d.nome_fantasia || d.razao_social,
        cnae: d.cnae_fiscal,
        taxRegime,
        phone: onlyDigits(d.ddd_telefone_1 || d.ddd_telefone_2 || ''),
        email: d.email || '',
        zipCode: d.cep,
        street,
        number: d.numero,
        complement: d.complemento,
        neighborhood: d.bairro,
        city: d.municipio,
        cityCode: d.codigo_municipio_ibge || '',
        state: d.uf,
      });
    }
  } catch (err) {
    errors.push(`BrasilAPI: ${err.message}`);
  }

  // 2. ReceitaWS
  try {
    const d = await fetchJson(`https://receitaws.com.br/v1/cnpj/${clean}`, 8000);
    if (d && d.status !== 'ERROR' && d.nome) {
      let taxRegime = '3';
      if (d.simei?.optante === true) taxRegime = '4';
      else if (d.simples?.optante === true) taxRegime = '1';

      return await finalizeCompanyResult({
        cnpj: clean,
        companyName: d.nome,
        tradeName: d.fantasia || d.nome,
        cnae: d.atividade_principal?.[0]?.code || '',
        taxRegime,
        phone: onlyDigits(d.telefone || '').slice(0, 11),
        email: d.email || '',
        zipCode: d.cep,
        street: d.logradouro,
        number: d.numero,
        complement: d.complemento,
        neighborhood: d.bairro,
        city: d.municipio,
        cityCode: '',
        state: d.uf,
      });
    }
  } catch (err) {
    errors.push(`ReceitaWS: ${err.message}`);
  }

  // 3. Publica CNPJ.ws
  try {
    const d = await fetchJson(`https://publica.cnpj.ws/cnpj/${clean}`, 8000);
    if (d && d.estabelecimento) {
      const est = d.estabelecimento;
      const streetType = String(est.tipo_logradouro || '').trim();
      const streetName = String(est.logradouro || '').trim();
      const street = streetType && streetName ? `${streetType} ${streetName}` : streetName;
      const state = est.estado?.sigla || '';
      const activeIe = Array.isArray(est.inscricoes_estaduais)
        ? est.inscricoes_estaduais.find((item) => item.ativo && item.estado?.sigla === state)
        : null;
      let taxRegime = '3';
      if (d.simples?.mei === 'Sim') taxRegime = '4';
      else if (d.simples?.simples === 'Sim') taxRegime = '1';

      return await finalizeCompanyResult({
        cnpj: clean,
        companyName: d.razao_social,
        tradeName: est.nome_fantasia || d.razao_social,
        ie: activeIe?.inscricao_estadual || '',
        cnae: est.atividade_principal?.id || '',
        taxRegime,
        phone: buildPhone(est.ddd1, est.telefone1),
        email: est.email || '',
        zipCode: est.cep,
        street,
        number: est.numero,
        complement: est.complemento,
        neighborhood: est.bairro,
        city: est.cidade?.nome || '',
        cityCode: est.cidade?.ibge_id || '',
        state,
      });
    }
  } catch (err) {
    errors.push(`CNPJ.ws: ${err.message}`);
  }

  throw new Error(`Não foi possível consultar o CNPJ ${clean} (${errors.join('; ')})`);
}
