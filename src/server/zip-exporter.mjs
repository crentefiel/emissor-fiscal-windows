import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, d.getFullYear());
  const dosTime =
    ((d.getHours() & 0x1f) << 11) |
    ((d.getMinutes() & 0x3f) << 5) |
    ((Math.floor(d.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((d.getMonth() + 1) & 0x0f) << 5) |
    (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds a standard PKZIP buffer from memory entries using zlib deflateRawSync.
 * @param {Array<{ name: string, data: Buffer | string, mtime?: Date }>} entries
 */
export function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = String(entry.name || 'file').replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    const crc = crc32(rawBuf);
    const useDeflate = rawBuf.length > 0;
    const compressed = useDeflate ? deflateRawSync(rawBuf) : rawBuf;
    const method = useDeflate ? 8 : 0;
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime);

    // Local File Header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed 2.0
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compressed);

    // Central Directory Header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function csvCell(value) {
  const s = String(value ?? '').replace(/"/g, '""').replace(/[\r\n]+/g, ' ');
  return `"${s}"`;
}

function fmtMoney(val) {
  return Number(val || 0).toFixed(2).replace('.', ',');
}

export function exportMonthZip({ invoices = [], month = '' }) {
  const entries = [];
  const usedNames = new Set();
  let filesIncluded = 0;

  const addFileIfExists = (folder, filePath) => {
    if (!filePath || !existsSync(filePath)) return;
    let entryName = `${folder}/${basename(filePath)}`;
    if (usedNames.has(entryName)) {
      entryName = `${folder}/${filesIncluded}_${basename(filePath)}`;
    }
    usedNames.add(entryName);
    const st = statSync(filePath);
    entries.push({
      name: entryName,
      data: readFileSync(filePath),
      mtime: st.mtime,
    });
    filesIncluded++;
  };

  const csvRows = [
    [
      'Modelo',
      'Ambiente',
      'Serie',
      'Numero',
      'Status',
      'DataEmissao',
      'ChaveAcesso',
      'NumeroNFSe',
      'Protocolo',
      'ClienteNome',
      'ClienteCpfCnpj',
      'ValorProdutos',
      'Desconto',
      'Frete',
      'ValorTotal',
      'cStat',
      'Motivo',
    ].join(';'),
  ];

  for (const inv of invoices) {
    addFileIfExists('XML', inv.xmlPath);
    addFileIfExists('XML', inv.cceXmlPath);
    addFileIfExists('PDF', inv.pdfPath);
    addFileIfExists('PDF', inv.ccePdfPath);

    csvRows.push(
      [
        csvCell(inv.model),
        csvCell(inv.environment),
        csvCell(inv.serie),
        csvCell(inv.number),
        csvCell(inv.status),
        csvCell(inv.issuedAt || inv.createdAt),
        csvCell(inv.accessKey),
        csvCell(inv.nfseNumber),
        csvCell(inv.protocol),
        csvCell(inv.clientName),
        csvCell(inv.clientCpfCnpj),
        csvCell(fmtMoney(inv.totalProducts)),
        csvCell(fmtMoney(inv.discount)),
        csvCell(fmtMoney(inv.freight)),
        csvCell(fmtMoney(inv.totalValue)),
        csvCell(inv.cStat),
        csvCell(inv.xMotivo),
      ].join(';')
    );
  }

  const label = (month || 'todas').replace(/[^0-9A-Za-z_-]/g, '');
  const csvName = `Resumo_Contador_${label}.csv`;
  entries.push({
    name: csvName,
    data: Buffer.from('\uFEFF' + csvRows.join('\r\n'), 'utf8'),
    mtime: new Date(),
  });

  const buffer = buildZipBuffer(entries);
  return {
    buffer,
    filename: `Notas_Fiscais_${label}.zip`,
    count: invoices.length,
    filesIncluded,
  };
}
