/**
 * Official Brazilian SEFAZ (NF-e 55 / NFC-e 65, 4.00) and NFS-e Nacional (SEFIN/ADN) endpoints,
 * 27-UF IBGE codes, UTC civil offsets, and NFC-e QR Code / Consulta URLs.
 */

export const WSDL_NS = 'http://www.portalfiscal.inf.br/nfe/wsdl';
export const NFE_NS = 'http://www.portalfiscal.inf.br/nfe';
export const NFSE_NS = 'http://www.sped.fazenda.gov.br/nfse';

export const UF_TABLE = {
  AC: { cUF: '12', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-05:00', svc: 'SVCAN' },
  AL: { cUF: '27', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  AM: { cUF: '13', authorizer55: 'AM',   authorizer65: 'AM',   utcOffset: '-04:00', svc: 'SVCRS' },
  AP: { cUF: '16', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  BA: { cUF: '29', authorizer55: 'BA',   authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCRS' },
  CE: { cUF: '23', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  DF: { cUF: '53', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  ES: { cUF: '32', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  GO: { cUF: '52', authorizer55: 'GO',   authorizer65: 'GO',   utcOffset: '-03:00', svc: 'SVCRS' },
  MA: { cUF: '21', authorizer55: 'SVAN', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCRS' },
  MG: { cUF: '31', authorizer55: 'MG',   authorizer65: 'MG',   utcOffset: '-03:00', svc: 'SVCAN' },
  MS: { cUF: '50', authorizer55: 'MS',   authorizer65: 'MS',   utcOffset: '-04:00', svc: 'SVCRS' },
  MT: { cUF: '51', authorizer55: 'MT',   authorizer65: 'MT',   utcOffset: '-04:00', svc: 'SVCRS' },
  PA: { cUF: '15', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  PB: { cUF: '25', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  PE: { cUF: '26', authorizer55: 'PE',   authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCRS' },
  PI: { cUF: '22', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  PR: { cUF: '41', authorizer55: 'PR',   authorizer65: 'PR',   utcOffset: '-03:00', svc: 'SVCRS' },
  RJ: { cUF: '33', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  RN: { cUF: '24', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  RO: { cUF: '11', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-04:00', svc: 'SVCAN' },
  RR: { cUF: '14', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-04:00', svc: 'SVCAN' },
  RS: { cUF: '43', authorizer55: 'RS',   authorizer65: 'RS',   utcOffset: '-03:00', svc: 'SVCAN' },
  SC: { cUF: '42', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  SE: { cUF: '28', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
  SP: { cUF: '35', authorizer55: 'SP',   authorizer65: 'SP',   utcOffset: '-03:00', svc: 'SVCAN' },
  TO: { cUF: '17', authorizer55: 'SVRS', authorizer65: 'SVRS', utcOffset: '-03:00', svc: 'SVCAN' },
};

const SOAP_OPS = {
  NfeStatusServico: { op: 'NFeStatusServico4', method: 'nfeStatusServicoNF', version: '4.00' },
  NfeAutorizacao: { op: 'NFeAutorizacao4', method: 'nfeAutorizacaoLote', version: '4.00' },
  NfeRetAutorizacao: { op: 'NFeRetAutorizacao4', method: 'nfeRetAutorizacaoLote', version: '4.00' },
  NfeConsultaProtocolo: { op: 'NFeConsultaProtocolo4', method: 'nfeConsultaNF', version: '4.00' },
  NfeInutilizacao: { op: 'NFeInutilizacao4', method: 'nfeInutilizacaoNF', version: '4.00' },
  RecepcaoEvento: { op: 'NFeRecepcaoEvento4', method: 'nfeRecepcaoEvento', version: '1.00' },
};

function makeAuthMap(urls) {
  const out = {};
  for (const [service, url] of Object.entries(urls)) {
    const meta = SOAP_OPS[service];
    out[service] = {
      url,
      version: meta.version,
      soapAction: `${WSDL_NS}/${meta.op}/${meta.method}`,
    };
  }
  return out;
}

export const ENDPOINTS_55 = {
  AM: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homnfe.sefaz.am.gov.br/services2/services/NfeStatusServico4',
      NfeAutorizacao: 'https://homnfe.sefaz.am.gov.br/services2/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://homnfe.sefaz.am.gov.br/services2/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homnfe.sefaz.am.gov.br/services2/services/NfeConsulta4',
      NfeInutilizacao: 'https://homnfe.sefaz.am.gov.br/services2/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://homnfe.sefaz.am.gov.br/services2/services/RecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefaz.am.gov.br/services2/services/NfeStatusServico4',
      NfeAutorizacao: 'https://nfe.sefaz.am.gov.br/services2/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.sefaz.am.gov.br/services2/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.sefaz.am.gov.br/services2/services/NfeConsulta4',
      NfeInutilizacao: 'https://nfe.sefaz.am.gov.br/services2/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://nfe.sefaz.am.gov.br/services2/services/RecepcaoEvento4',
    }),
  },
  BA: {
    2: makeAuthMap({
      NfeStatusServico: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeStatusServico4/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeAutorizacao4/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      NfeInutilizacao: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeInutilizacao4/NFeInutilizacao4.asmx',
      RecepcaoEvento: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefaz.ba.gov.br/webservices/NFeStatusServico4/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfe.sefaz.ba.gov.br/webservices/NFeAutorizacao4/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe.sefaz.ba.gov.br/webservices/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe.sefaz.ba.gov.br/webservices/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      NfeInutilizacao: 'https://nfe.sefaz.ba.gov.br/webservices/NFeInutilizacao4/NFeInutilizacao4.asmx',
      RecepcaoEvento: 'https://nfe.sefaz.ba.gov.br/webservices/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    }),
  },
  GO: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeStatusServico4',
      NfeAutorizacao: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeStatusServico4',
      NfeAutorizacao: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeRecepcaoEvento4',
    }),
  },
  MG: {
    2: makeAuthMap({
      NfeStatusServico: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeStatusServico4',
      NfeAutorizacao: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeStatusServico4',
      NfeAutorizacao: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeRecepcaoEvento4',
    }),
  },
  MS: {
    2: makeAuthMap({
      NfeStatusServico: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeStatusServico4',
      NfeAutorizacao: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeInutilizacao4',
      RecepcaoEvento: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefaz.ms.gov.br/ws/NFeStatusServico4',
      NfeAutorizacao: 'https://nfe.sefaz.ms.gov.br/ws/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.sefaz.ms.gov.br/ws/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.sefaz.ms.gov.br/ws/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfe.sefaz.ms.gov.br/ws/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfe.sefaz.ms.gov.br/ws/NFeRecepcaoEvento4',
    }),
  },
  MT: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/NfeStatusServico4',
      NfeAutorizacao: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/NfeConsulta4',
      NfeInutilizacao: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/RecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/NfeStatusServico4',
      NfeAutorizacao: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/NfeConsulta4',
      NfeInutilizacao: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/RecepcaoEvento4',
    }),
  },
  PE: {
    2: makeAuthMap({
      NfeStatusServico: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeStatusServico4',
      NfeAutorizacao: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeStatusServico4',
      NfeAutorizacao: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeRecepcaoEvento4',
    }),
  },
  PR: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeStatusServico4',
      NfeAutorizacao: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeInutilizacao4',
      RecepcaoEvento: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefa.pr.gov.br/nfe/NFeStatusServico4',
      NfeAutorizacao: 'https://nfe.sefa.pr.gov.br/nfe/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.sefa.pr.gov.br/nfe/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.sefa.pr.gov.br/nfe/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfe.sefa.pr.gov.br/nfe/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfe.sefa.pr.gov.br/nfe/NFeRecepcaoEvento4',
    }),
  },
  RS: {
    2: makeAuthMap({
      NfeStatusServico: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefazrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfe.sefazrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe.sefazrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe.sefazrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfe.sefazrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfe.sefazrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
  },
  SP: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx',
      NfeAutorizacao: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx',
      NfeRetAutorizacao: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx',
      NfeConsultaProtocolo: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx',
      NfeInutilizacao: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx',
      NfeAutorizacao: 'https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx',
      NfeInutilizacao: 'https://nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
    }),
  },
  SVAN: {
    2: makeAuthMap({
      NfeStatusServico: 'https://hom.sefazvirtual.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://hom.sefazvirtual.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://hom.sefazvirtual.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://hom.sefazvirtual.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      NfeInutilizacao: 'https://hom.sefazvirtual.fazenda.gov.br/NFeInutilizacao4/NFeInutilizacao4.asmx',
      RecepcaoEvento: 'https://hom.sefazvirtual.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://www.sefazvirtual.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://www.sefazvirtual.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://www.sefazvirtual.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://www.sefazvirtual.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      NfeInutilizacao: 'https://www.sefazvirtual.fazenda.gov.br/NFeInutilizacao4/NFeInutilizacao4.asmx',
      RecepcaoEvento: 'https://www.sefazvirtual.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    }),
  },
  SVRS: {
    2: makeAuthMap({
      NfeStatusServico: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfe-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfe.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfe.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfe.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
  },
  SVCAN: {
    2: makeAuthMap({
      NfeStatusServico: 'https://hom.svc.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://hom.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://hom.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://hom.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      RecepcaoEvento: 'https://hom.svc.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://www.svc.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://www.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://www.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://www.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      RecepcaoEvento: 'https://www.svc.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    }),
  },
  SVCRS: {
    2: makeAuthMap({
      NfeStatusServico: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      RecepcaoEvento: 'https://nfe-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfe.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfe.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfe.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      RecepcaoEvento: 'https://nfe.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
  },
};

export const ENDPOINTS_65 = {
  AM: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homnfce.sefaz.am.gov.br/nfce-services/services/NfeStatusServico4',
      NfeAutorizacao: 'https://homnfce.sefaz.am.gov.br/nfce-services/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://homnfce.sefaz.am.gov.br/nfce-services/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homnfce.sefaz.am.gov.br/nfce-services/services/NfeConsulta4',
      NfeInutilizacao: 'https://homnfce.sefaz.am.gov.br/nfce-services/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://homnfce.sefaz.am.gov.br/nfce-services/services/RecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.sefaz.am.gov.br/nfce-services/services/NfeStatusServico4',
      NfeAutorizacao: 'https://nfce.sefaz.am.gov.br/nfce-services/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://nfce.sefaz.am.gov.br/nfce-services/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfce.sefaz.am.gov.br/nfce-services/services/NfeConsulta4',
      NfeInutilizacao: 'https://nfce.sefaz.am.gov.br/nfce-services/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://nfce.sefaz.am.gov.br/nfce-services/services/RecepcaoEvento4',
    }),
  },
  GO: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeStatusServico4',
      NfeAutorizacao: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeStatusServico4',
      NfeAutorizacao: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeRecepcaoEvento4',
    }),
  },
  MG: {
    2: makeAuthMap({
      NfeStatusServico: 'https://hnfce.fazenda.mg.gov.br/nfce/services/NFeStatusServico4',
      NfeAutorizacao: 'https://hnfce.fazenda.mg.gov.br/nfce/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://hnfce.fazenda.mg.gov.br/nfce/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://hnfce.fazenda.mg.gov.br/nfce/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://hnfce.fazenda.mg.gov.br/nfce/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://hnfce.fazenda.mg.gov.br/nfce/services/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.fazenda.mg.gov.br/nfce/services/NFeStatusServico4',
      NfeAutorizacao: 'https://nfce.fazenda.mg.gov.br/nfce/services/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfce.fazenda.mg.gov.br/nfce/services/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfce.fazenda.mg.gov.br/nfce/services/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfce.fazenda.mg.gov.br/nfce/services/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfce.fazenda.mg.gov.br/nfce/services/NFeRecepcaoEvento4',
    }),
  },
  MS: {
    2: makeAuthMap({
      NfeStatusServico: 'https://hom.nfce.sefaz.ms.gov.br/ws/NFeStatusServico4',
      NfeAutorizacao: 'https://hom.nfce.sefaz.ms.gov.br/ws/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://hom.nfce.sefaz.ms.gov.br/ws/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://hom.nfce.sefaz.ms.gov.br/ws/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://hom.nfce.sefaz.ms.gov.br/ws/NFeInutilizacao4',
      RecepcaoEvento: 'https://hom.nfce.sefaz.ms.gov.br/ws/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.sefaz.ms.gov.br/ws/NFeStatusServico4',
      NfeAutorizacao: 'https://nfce.sefaz.ms.gov.br/ws/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfce.sefaz.ms.gov.br/ws/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfce.sefaz.ms.gov.br/ws/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfce.sefaz.ms.gov.br/ws/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfce.sefaz.ms.gov.br/ws/NFeRecepcaoEvento4',
    }),
  },
  MT: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homologacao.sefaz.mt.gov.br/nfcews/services/NfeStatusServico4',
      NfeAutorizacao: 'https://homologacao.sefaz.mt.gov.br/nfcews/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://homologacao.sefaz.mt.gov.br/nfcews/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homologacao.sefaz.mt.gov.br/nfcews/services/NfeConsulta4',
      NfeInutilizacao: 'https://homologacao.sefaz.mt.gov.br/nfcews/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://homologacao.sefaz.mt.gov.br/nfcews/services/RecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.sefaz.mt.gov.br/nfcews/services/NfeStatusServico4',
      NfeAutorizacao: 'https://nfce.sefaz.mt.gov.br/nfcews/services/NfeAutorizacao4',
      NfeRetAutorizacao: 'https://nfce.sefaz.mt.gov.br/nfcews/services/NfeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfce.sefaz.mt.gov.br/nfcews/services/NfeConsulta4',
      NfeInutilizacao: 'https://nfce.sefaz.mt.gov.br/nfcews/services/NfeInutilizacao4',
      RecepcaoEvento: 'https://nfce.sefaz.mt.gov.br/nfcews/services/RecepcaoEvento4',
    }),
  },
  PR: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeStatusServico4',
      NfeAutorizacao: 'https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeInutilizacao4',
      RecepcaoEvento: 'https://homologacao.nfce.sefa.pr.gov.br/nfce/NFeRecepcaoEvento4',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.sefa.pr.gov.br/nfce/NFeStatusServico4',
      NfeAutorizacao: 'https://nfce.sefa.pr.gov.br/nfce/NFeAutorizacao4',
      NfeRetAutorizacao: 'https://nfce.sefa.pr.gov.br/nfce/NFeRetAutorizacao4',
      NfeConsultaProtocolo: 'https://nfce.sefa.pr.gov.br/nfce/NFeConsultaProtocolo4',
      NfeInutilizacao: 'https://nfce.sefa.pr.gov.br/nfce/NFeInutilizacao4',
      RecepcaoEvento: 'https://nfce.sefa.pr.gov.br/nfce/NFeRecepcaoEvento4',
    }),
  },
  RS: {
    2: makeAuthMap({
      NfeStatusServico: 'https://nfce-homologacao.sefazrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfce-homologacao.sefazrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfce-homologacao.sefazrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfce-homologacao.sefazrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfce-homologacao.sefazrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfce-homologacao.sefazrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.sefazrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfce.sefazrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfce.sefazrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfce.sefazrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfce.sefazrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfce.sefazrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
  },
  SP: {
    2: makeAuthMap({
      NfeStatusServico: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeConsultaProtocolo4.asmx',
      NfeInutilizacao: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeInutilizacao4.asmx',
      RecepcaoEvento: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeRecepcaoEvento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.fazenda.sp.gov.br/ws/NFeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfce.fazenda.sp.gov.br/ws/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfce.fazenda.sp.gov.br/ws/NFeConsultaProtocolo4.asmx',
      NfeInutilizacao: 'https://nfce.fazenda.sp.gov.br/ws/NFeInutilizacao4.asmx',
      RecepcaoEvento: 'https://nfce.fazenda.sp.gov.br/ws/NFeRecepcaoEvento4.asmx',
    }),
  },
  SVRS: {
    2: makeAuthMap({
      NfeStatusServico: 'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfce-homologacao.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfce-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
    1: makeAuthMap({
      NfeStatusServico: 'https://nfce.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      NfeAutorizacao: 'https://nfce.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      NfeRetAutorizacao: 'https://nfce.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      NfeConsultaProtocolo: 'https://nfce.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      NfeInutilizacao: 'https://nfce.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      RecepcaoEvento: 'https://nfce.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    }),
  },
};

export const NFCE_URLS = {
  AC: {
    2: { qrCode: 'http://www.hml.sefaznet.ac.gov.br/nfce/qrcode', urlChave: 'http://www.hml.sefaznet.ac.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.sefaznet.ac.gov.br/nfce/qrcode', urlChave: 'http://www.sefaznet.ac.gov.br/nfce/consulta' },
  },
  AL: {
    2: { qrCode: 'http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp', urlChave: 'http://www.sefaz.al.gov.br/nfce/consulta' },
    1: { qrCode: 'http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp', urlChave: 'http://www.sefaz.al.gov.br/nfce/consulta' },
  },
  AM: {
    2: { qrCode: 'https://sistemas.sefaz.am.gov.br/nfceweb-hom/consultarNFCe.jsp', urlChave: 'http://www.sefaz.am.gov.br/nfce/consulta' },
    1: { qrCode: 'https://sistemas.sefaz.am.gov.br/nfceweb/consultarNFCe.jsp', urlChave: 'http://www.sefaz.am.gov.br/nfce/consulta' },
  },
  AP: {
    2: { qrCode: 'https://www.sefaz.ap.gov.br/nfcehml/nfce.php', urlChave: 'https://www.sefaz.ap.gov.br/nfcehml/consulta' },
    1: { qrCode: 'https://www.sefaz.ap.gov.br/nfce/nfcep.php', urlChave: 'https://www.sefaz.ap.gov.br/nfce/consulta' },
  },
  BA: {
    2: { qrCode: 'http://hnfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx', urlChave: 'http://hinternet.sefaz.ba.gov.br/nfce/consulta' },
    1: { qrCode: 'http://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx', urlChave: 'http://www.sefaz.ba.gov.br/nfce/consulta' },
  },
  CE: {
    2: { qrCode: 'http://nfceh.sefaz.ce.gov.br/pages/ShowNFCe.html', urlChave: 'http://nfceh.sefaz.ce.gov.br/pages/consultaNota.jsf' },
    1: { qrCode: 'http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html', urlChave: 'http://nfce.sefaz.ce.gov.br/pages/consultaNota.jsf' },
  },
  DF: {
    2: { qrCode: 'http://dec.fazenda.df.gov.br/ConsultarNFCe.aspx', urlChave: 'http://www.fazenda.df.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.fazenda.df.gov.br/nfce/qrcode', urlChave: 'http://www.fazenda.df.gov.br/nfce/consulta' },
  },
  ES: {
    2: { qrCode: 'http://homologacao.sefaz.es.gov.br/ConsultaNFCe/qrcode.aspx', urlChave: 'http://homologacao.sefaz.es.gov.br/ConsultaNFCe' },
    1: { qrCode: 'http://app.sefaz.es.gov.br/ConsultaNFCe/qrcode.aspx', urlChave: 'http://app.sefaz.es.gov.br/ConsultaNFCe' },
  },
  GO: {
    2: { qrCode: 'https://nfewebhomolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe', urlChave: 'https://www.sefaz.go.gov.br/nfce/consulta' },
    1: { qrCode: 'https://nfeweb.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe', urlChave: 'https://www.sefaz.go.gov.br/nfce/consulta' },
  },
  MA: {
    2: { qrCode: 'http://www.hom.nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp', urlChave: 'http://www.sefaz.ma.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.nfce.sefaz.ma.gov.br/portal/consultarNFCe.jsp', urlChave: 'http://www.sefaz.ma.gov.br/nfce/consulta' },
  },
  MG: {
    2: { qrCode: 'https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml', urlChave: 'https://hnfce.fazenda.mg.gov.br/portalnfce' },
    1: { qrCode: 'https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml', urlChave: 'https://nfce.fazenda.mg.gov.br/portalnfce' },
  },
  MS: {
    2: { qrCode: 'http://www.dfe.ms.gov.br/nfce/qrcode', urlChave: 'http://www.dfe.ms.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.dfe.ms.gov.br/nfce/qrcode', urlChave: 'http://www.dfe.ms.gov.br/nfce/consulta' },
  },
  MT: {
    2: { qrCode: 'http://homologacao.sefaz.mt.gov.br/nfce/consultanfce', urlChave: 'http://homologacao.sefaz.mt.gov.br/nfce/consultanfce' },
    1: { qrCode: 'http://www.sefaz.mt.gov.br/nfce/consultanfce', urlChave: 'http://www.sefaz.mt.gov.br/nfce/consultanfce' },
  },
  PA: {
    2: { qrCode: 'https://appnfc.sefa.pa.gov.br/portal-homologacao/view/consultas/nfce/nfceForm.seam', urlChave: 'https://appnfc.sefa.pa.gov.br/portal-homologacao/view/consultas/nfce/nfceForm.seam' },
    1: { qrCode: 'https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/nfceForm.seam', urlChave: 'https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/nfceForm.seam' },
  },
  PB: {
    2: { qrCode: 'http://www.sefaz.pb.gov.br/nfcehom', urlChave: 'http://www.sefaz.pb.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.sefaz.pb.gov.br/nfce', urlChave: 'http://www.sefaz.pb.gov.br/nfce/consulta' },
  },
  PE: {
    2: { qrCode: 'http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta', urlChave: 'http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta' },
    1: { qrCode: 'http://nfce.sefaz.pe.gov.br/nfce/consulta', urlChave: 'http://nfce.sefaz.pe.gov.br/nfce/consulta' },
  },
  PI: {
    2: { qrCode: 'http://www.sefaz.pi.gov.br/nfce/qrcode', urlChave: 'http://www.sefaz.pi.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.sefaz.pi.gov.br/nfce/qrcode', urlChave: 'http://www.sefaz.pi.gov.br/nfce/consulta' },
  },
  PR: {
    2: { qrCode: 'http://www.fazenda.pr.gov.br/nfce/qrcode', urlChave: 'http://www.fazenda.pr.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.fazenda.pr.gov.br/nfce/qrcode', urlChave: 'http://www.fazenda.pr.gov.br/nfce/consulta' },
  },
  RJ: {
    2: { qrCode: 'http://www4.fazenda.rj.gov.br/consultaNFCe/QRCode', urlChave: 'http://www.fazenda.rj.gov.br/nfce/consulta' },
    1: { qrCode: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode', urlChave: 'http://www.fazenda.rj.gov.br/nfce/consulta' },
  },
  RN: {
    2: { qrCode: 'http://hom.nfce.set.rn.gov.br/consultarNFCe.aspx', urlChave: 'http://www.set.rn.gov.br/nfce/consulta' },
    1: { qrCode: 'http://nfce.set.rn.gov.br/consultarNFCe.aspx', urlChave: 'http://www.set.rn.gov.br/nfce/consulta' },
  },
  RO: {
    2: { qrCode: 'http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp', urlChave: 'http://www.sefin.ro.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp', urlChave: 'http://www.sefin.ro.gov.br/nfce/consulta' },
  },
  RR: {
    2: { qrCode: 'http://200.174.88.103:8080/nfce/servlet/qrcode', urlChave: 'https://www.sefaz.rr.gov.br/nfce/consulta' },
    1: { qrCode: 'https://www.sefaz.rr.gov.br/servlet/qrcode', urlChave: 'https://www.sefaz.rr.gov.br/nfce/consulta' },
  },
  RS: {
    2: { qrCode: 'https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx', urlChave: 'https://www.sefaz.rs.gov.br/nfce/consulta' },
    1: { qrCode: 'https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx', urlChave: 'https://www.sefaz.rs.gov.br/nfce/consulta' },
  },
  SC: {
    2: { qrCode: 'https://hom.sat.sef.sc.gov.br/nfce/consulta', urlChave: 'https://hom.sat.sef.sc.gov.br/nfce/consulta' },
    1: { qrCode: 'https://sat.sef.sc.gov.br/nfce/consulta', urlChave: 'https://sat.sef.sc.gov.br/nfce/consulta' },
  },
  SE: {
    2: { qrCode: 'http://www.hom.nfe.se.gov.br/nfce/qrcode', urlChave: 'http://www.hom.nfe.se.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.nfce.se.gov.br/nfce/qrcode', urlChave: 'http://www.nfce.se.gov.br/nfce/consulta' },
  },
  SP: {
    2: { qrCode: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode', urlChave: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta' },
    1: { qrCode: 'https://www.nfce.fazenda.sp.gov.br/qrcode', urlChave: 'https://www.nfce.fazenda.sp.gov.br/consulta' },
  },
  TO: {
    2: { qrCode: 'http://homologacao.sefaz.to.gov.br/nfce/qrcode', urlChave: 'http://homologacao.sefaz.to.gov.br/nfce/consulta' },
    1: { qrCode: 'http://www.sefaz.to.gov.br/nfce/qrcode', urlChave: 'http://www.sefaz.to.gov.br/nfce/consulta' },
  },
};

export const NFSE_ENDPOINTS = {
  production: {
    sefinBase: 'https://sefin.nfse.gov.br/sefinnacional',
    adnBase: 'https://adn.nfse.gov.br',
    publicLookupBase: 'https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=',
  },
  homologation: {
    sefinBase: 'https://sefin.producaorestrita.nfse.gov.br/sefinnacional',
    adnBase: 'https://adn.producaorestrita.nfse.gov.br',
    publicLookupBase: 'https://www.producaorestrita.nfse.gov.br/ConsultaPublica/?tpc=1&chave=',
  },
};

export function normalizeUf(uf) {
  const code = String(uf || '').trim().toUpperCase();
  if (!UF_TABLE[code]) {
    throw new Error(`UF inválida ou não suportada: "${uf}"`);
  }
  return code;
}

export function getUfByCode(cUF) {
  const code = String(cUF || '').trim();
  for (const [uf, info] of Object.entries(UF_TABLE)) {
    if (info.cUF === code) return uf;
  }
  throw new Error(`Código IBGE da UF desconhecido: "${cUF}"`);
}

export function tpAmbOf(environment) {
  return environment === 'production' || environment === '1' || environment === 1 ? 1 : 2;
}

/**
 * Formats a Date in the civil timezone of the given UF (Brazil has no DST since 2019).
 */
export function dhEmiFor(uf, date = new Date()) {
  const code = normalizeUf(uf);
  const offset = UF_TABLE[code].utcOffset;
  const hours = Number(offset.slice(0, 3));
  const shifted = new Date(date.getTime() + hours * 3_600_000);
  return `${shifted.toISOString().slice(0, 19)}${offset}`;
}

export function brasiliaDateTime(date = new Date()) {
  const shifted = new Date(date.getTime() - 3 * 3_600_000);
  return `${shifted.toISOString().slice(0, 19)}-03:00`;
}

export function resolveSefazEndpoint({ model, environment, uf, service, tpEmis = 1 }) {
  const code = normalizeUf(uf);
  const info = UF_TABLE[code];
  const tpAmb = tpAmbOf(environment);
  const mod = String(model) === '65' ? 65 : 55;

  let authority;
  if (mod === 55 && (tpEmis === 6 || tpEmis === 7 || tpEmis === '6' || tpEmis === '7')) {
    authority = String(tpEmis) === '6' ? 'SVCAN' : 'SVCRS';
  } else {
    authority = mod === 65 ? info.authorizer65 : info.authorizer55;
  }

  const table = mod === 65 ? ENDPOINTS_65 : ENDPOINTS_55;
  const endpoint = table[authority]?.[tpAmb]?.[service];
  if (!endpoint) {
    throw new Error(
      `Endpoint SEFAZ não configurado para UF=${code}, modelo=${mod}, tpAmb=${tpAmb}, serviço=${service}`
    );
  }
  return { authority, tpAmb, model: mod, ...endpoint };
}

export function resolveNfceUrls({ uf, environment }) {
  const code = normalizeUf(uf);
  const tpAmb = tpAmbOf(environment);
  const urls = NFCE_URLS[code]?.[tpAmb];
  if (!urls) {
    throw new Error(`URLs de QR Code NFC-e não configuradas para UF=${code}`);
  }
  return urls;
}
