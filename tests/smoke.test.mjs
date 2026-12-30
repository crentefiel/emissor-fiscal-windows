import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { buildAccessKey, buildNfseDpsXml } from '../src/fiscal/index.mjs';
import { dpapiProtect, dpapiUnprotect, runBridge } from '../src/server/bridge-client.mjs';
import { isValidCnpj, isValidCpf } from '../src/server/lookup.mjs';
import { APP_VERSION, createAppServer } from '../src/server/server.mjs';

let tempDir;
let server;
let baseUrl;

before(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'emissor-smoke-'));
  const dbPath = join(tempDir, 'test.sqlite');
  server = createAppServer({ dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

describe('Emissor Fiscal Windows - Smoke Tests', () => {
  it('responde em /api/health com versao esperada', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.version, APP_VERSION);
  });

  it('valida CPF/CNPJ e cadastra PF sem exigir Inscricao Estadual', async () => {
    assert.equal(isValidCpf('52998224725'), true);
    assert.equal(isValidCpf('11111111111'), false);
    assert.equal(isValidCnpj('11222333000181'), true);
    assert.equal(isValidCnpj('11111111111111'), false);

    const res = await fetch(`${baseUrl}/api/clients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cpfCnpj: '529.982.247-25',
        name: 'Cliente Pessoa Fisica Teste',
        ie: '123456',
        ieIndicator: '1',
        city: 'Brasilia',
        state: 'DF',
      }),
    });
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.client.personType, 'PF');
    assert.equal(data.client.ieIndicator, '9');
    assert.equal(data.client.ie, '');
  });

  it('cadastra produto e gera chave NF-e (44 digitos) e DPS NFS-e Nacional', async () => {
    const prodRes = await fetch(`${baseUrl}/api/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'PRD-001',
        name: 'Banner Lona Teste',
        itemType: 'product',
        unit: 'UN',
        sellingPrice: 50,
        stock: 10,
      }),
    });
    assert.equal(prodRes.status, 201);
    const prodData = await prodRes.json();
    assert.equal(prodData.ok, true);
    assert.equal(prodData.product.stock, 10);

    const key = buildAccessKey({
      cUF: '53',
      issuedAt: '2026-12-30T12:00:00-03:00',
      cnpj: '11222333000181',
      model: '55',
      serie: 1,
      number: 1,
      tpEmis: 1,
      cNF: '12345678',
    });
    assert.match(key, /^\d{44}$/);

    const dps = buildNfseDpsXml({
      environment: 'homologation',
      company: {
        cnpj: '11222333000181',
        companyName: 'Grafica Teste LTDA',
        cityCode: '5300108',
        taxRegime: '1',
      },
      customer: {
        cpfCnpj: '52998224725',
        name: 'Cliente Pessoa Fisica Teste',
      },
      items: [
        {
          name: 'Impressao Grafica',
          quantity: 1,
          unitPrice: 25,
          serviceCode: '130501',
        },
      ],
      serie: '1',
      number: 1,
    });
    assert.match(dps.xml, /^<\?xml version="1\.0" encoding="UTF-8"\?><DPS /);
    assert.match(dps.dpsId, /^DPS5300108211222333000181/);
  });

  it('FiscalBridge.exe realiza round-trip DPAPI e assina XML-DSig com PFX de teste', async () => {
    const secretSample = 'teste-local-dpapi-sem-segredo-real';
    const cipher = await dpapiProtect(secretSample);
    assert.ok(cipher && cipher.length > 10);
    const plain = await dpapiUnprotect(cipher);
    assert.equal(plain, secretSample);

    const cert = await runBridge({
      action: 'make-test-pfx',
      cn: 'EMPRESA TESTE LTDA:11222333000181',
      password: 'teste-fixture-password',
    });
    assert.ok(cert.pfxBase64 && cert.pfxBase64.length > 100);

    const sampleXml =
      '<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infDPS Id="DPS530010821122233300018100001000000000000001"><tpAmb>2</tpAmb></infDPS></DPS>';
    const signed = await runBridge({
      action: 'sign-xml',
      xml: sampleXml,
      tagToSign: 'infDPS',
      idAttribute: 'Id',
      algorithm: 'sha1',
      pfxBase64: cert.pfxBase64,
      password: 'teste-fixture-password',
    });
    assert.match(signed.signedXml, /<Signature /);
  });
});
