import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, openSync, closeSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';

import { PDF_PROFILE_DIR } from '../server/paths.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

let renderQueue = Promise.resolve();

function findEdgeExe() {
  for (const p of EDGE_PATHS) {
    if (existsSync(p)) return p;
  }
  throw new Error('Microsoft Edge (msedge.exe) não encontrado para gerar PDF.');
}

function toFileUrl(filePath) {
  const normalized = resolve(filePath).replace(/\\/g, '/');
  return encodeURI(`file:///${normalized}`);
}

function safeUnlink(filePath) {
  try {
    unlinkSync(filePath);
  } catch {
    // ignore cleanup errors
  }
}

function verifyPdfFile(pdfPath) {
  if (!existsSync(pdfPath)) {
    throw new Error(`Arquivo PDF não foi gerado em ${pdfPath}`);
  }
  const fd = openSync(pdfPath, 'r');
  try {
    const buf = Buffer.alloc(5);
    const read = readSync(fd, buf, 0, 5, 0);
    if (read < 5 || buf.toString('ascii') !== '%PDF-') {
      throw new Error(`Arquivo gerado não possui cabeçalho %PDF- válido: ${pdfPath}`);
    }
  } finally {
    closeSync(fd);
  }
}

function applyPaperOverrides(html, { landscape, paperType } = {}) {
  const rules = [];
  if (paperType === '80mm') rules.push('size: 80mm auto; margin: 2mm;');
  else if (paperType === '58mm') rules.push('size: 58mm auto; margin: 2mm;');
  else if (landscape) rules.push('size: A4 landscape;');

  if (rules.length === 0) return html;
  const styleTag = `<style>@page { ${rules.join(' ')} }</style>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', `${styleTag}</head>`);
  }
  return `${styleTag}${html}`;
}

async function renderHtmlToPdfInternal({ html, outputPdfPath, landscape = false, paperType } = {}) {
  if (!html) throw new Error('HTML obrigatório para gerar PDF.');
  if (!outputPdfPath) throw new Error('outputPdfPath obrigatório para gerar PDF.');

  const edgeExe = findEdgeExe();
  const absOut = resolve(outputPdfPath);
  mkdirSync(dirname(absOut), { recursive: true });
  mkdirSync(PDF_PROFILE_DIR, { recursive: true });

  const tempHtmlPath = resolve(tmpdir(), `emissor-danfe-${randomUUID()}.html`);
  const finalHtml = applyPaperOverrides(String(html), { landscape, paperType });

  try {
    writeFileSync(tempHtmlPath, finalHtml, 'utf8');
    const fileUrl = toFileUrl(tempHtmlPath);

    await new Promise((resolveRun, rejectRun) => {
      const child = spawn(
        edgeExe,
        [
          '--headless',
          '--disable-gpu',
          '--no-pdf-header-footer',
          '--no-first-run',
          `--user-data-dir=${PDF_PROFILE_DIR}`,
          `--print-to-pdf=${absOut}`,
          fileUrl,
        ],
        {
          stdio: 'ignore',
          windowsHide: true,
        }
      );

      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill();
        } catch {
          // ignore kill errors
        }
        rejectRun(new Error('Tempo limite excedido (45s) ao gerar PDF com Microsoft Edge.'));
      }, 45000);

      child.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectRun(err);
      });

      child.once('exit', (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          resolveRun();
        } else {
          rejectRun(new Error(`Microsoft Edge encerrou com erro ao gerar PDF (code=${code}, signal=${signal}).`));
        }
      });
    });

    verifyPdfFile(absOut);
    return absOut;
  } finally {
    safeUnlink(tempHtmlPath);
  }
}

/**
 * 8. Renders HTML to PDF using headless Microsoft Edge with an isolated pdf-profile.
 * Serialized via an internal queue to prevent profile lock conflicts.
 */
export function renderHtmlToPdf(options) {
  const run = renderQueue.then(() => renderHtmlToPdfInternal(options));
  renderQueue = run.catch(() => {});
  return run;
}
