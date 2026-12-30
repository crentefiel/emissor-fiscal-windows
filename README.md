# Emissor Fiscal Windows

Aplicativo desktop para Windows focado na emissão ágil de **NF-e (Modelo 55)**, **NFC-e (Modelo 65)** e **NFS-e Padrão Nacional**, com controle completo de produtos/estoque, cadastro de clientes (CPF/CNPJ + busca automática de CEP/IBGE) e armazenamento seguro do **Certificado Digital A1 (`.pfx`/`.p12`)** protegido por criptografia **Windows DPAPI** local.

## Download do Instalador (Windows x64)

Baixe o instalador oficial com **Node.js 24 LTS embutido** (não requer instalar Node.js nem dependências extras):

- **[Baixar Emissor-Fiscal-Setup-1.0.0.exe](https://github.com/crentefiel/emissor-fiscal-windows/releases/latest/download/Emissor-Fiscal-Setup-1.0.0.exe)**
- Todas as versões e checksums (`SHA256SUMS.txt`): [Releases](https://github.com/crentefiel/emissor-fiscal-windows/releases)

> A desinstalação preserva automaticamente as pastas `data/` e `Notas/`, garantindo que seu banco SQLite, certificado A1 e notas fiscais emitidas não sejam apagados.

## Funcionalidades

- **NF-e (55) e NFC-e (65):** geração e assinatura XML-DSig com certificado A1, transmissão mTLS direta para a SEFAZ, eventos de Cancelamento, Carta de Correção (CC-e) e Inutilização de numeração.
- **NFS-e Padrão Nacional:** emissão via DPS assinada para a Sefin Nacional (ideal para serviços gráficos e empresas sem Inscrição Estadual/CF-DF).
- **Certificado Digital A1 protegido localmente:** upload único do `.pfx`/`.p12` com senha criptografada via **Windows DPAPI** (vinculada exclusivamente ao seu usuário Windows).
- **Produtos & Controle Completo de Estoque:** movimentações automáticas na emissão e estorno no cancelamento, alerta de estoque mínimo e configuração tributária (NCM, CEST, CFOP interno/interestadual, CSOSN/CST, ISS).
- **Clientes (CPF e CNPJ):** consulta automática de CNPJ/CEP/código IBGE, reconhecimento automático de CPF (Pessoa Física) com **Isenção/Não Contribuinte (`indIEDest = 9`)** sem exigir Inscrição Estadual.
- **DANFE / DANFSe em PDF & WhatsApp:** renderização local via Microsoft Edge headless (sem serviços externos) e cópia rápida da imagem da nota para a área de transferência do Windows.
- **Exportação Mensal para o Contador:** gera arquivo `.zip` com XMLs, PDFs e resumo `CSV`.
- **Importador SIGE Lite (somente leitura):** migração assistida de cadastros a partir de um banco `data.sqlite` local do SIGE Lite.

## Arquitetura (Zero Dependências Externas)

- **`EmissorFiscal.exe` (`native/EmissorLauncher.cs`):** launcher nativo Win32/C# que inicializa o servidor local em `127.0.0.1:45820`, prioriza o `runtime/node.exe` empacotado, abre a janela desktop dedicada no Microsoft Edge e encerra o servidor com segurança quando a janela fecha.
- **`bin/FiscalBridge.exe` (`native/FiscalBridge.cs`):** ponte nativa .NET Framework 4.x para DPAPI, inspeção PFX, assinatura XML-DSig, requisições mTLS SEFAZ/Sefin Nacional e área de transferência.
- **`src/server/`:** servidor HTTP local em Node.js (`node:sqlite`, `node:http`, `node:zlib`), zero pacotes npm.
- **`src/fiscal/`:** builders XML NF-e/NFC-e/NFS-e, endpoints SEFAZ, DANFE/DANFSe HTML, códigos SVG (código de barras/QR Code) e exportador PDF.
- **`src/ui/`:** interface web local responsiva servida em `127.0.0.1`.

## Privacidade e Segurança

- **100% local:** nenhum dado de cliente, produto, certificado A1, logo ou nota fiscal é enviado para servidores de terceiros — a comunicação externa ocorre apenas para as APIs públicas de consulta cadastral (CNPJ/CEP) e para os webservices oficiais da SEFAZ / Sefin Nacional quando você emite ou consulta notas.
- Arquivos sensíveis (`data/`, `Notas/`, `*.sqlite*`, `*.pfx`, `*.p12`) são ignorados por padrão no `.gitignore`.

## Requisitos para Compilar a partir do Código-Fonte

- Windows 10/11 x64
- .NET Framework 4.x (`csc.exe`, já incluso no Windows)
- Node.js `>= 22.5.0` (testado com Node.js 24 LTS)
- NSIS 3.x (opcional, apenas para gerar o instalador `.exe` localmente)

```powershell
# 1. Compilar executáveis nativos (FiscalBridge.exe e EmissorFiscal.exe)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1

# 2. Executar testes automatizados (usa banco SQLite temporário isolado)
node --test tests/smoke.test.mjs

# 3. Iniciar localmente em modo desenvolvimento
node src/server/server.mjs
```

## Licença

Distribuído sob a licença [MIT](LICENSE). Copyright (c) 2026 David Ferreira.
