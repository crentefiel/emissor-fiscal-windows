import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { BRIDGE_EXE_PATH } from './paths.mjs';

const execFileAsync = promisify(execFile);

export { BRIDGE_EXE_PATH };

function safeUnlink(filePath) {
  try {
    unlinkSync(filePath);
  } catch {
    // ignore cleanup errors
  }
}

/**
 * Executes FiscalBridge.exe passing a JSON request file and reading the JSON response file.
 * Cleans up temp files in finally and throws a clear Error if !res.ok.
 */
export async function runBridge(reqObj, options = {}) {
  const id = randomUUID();
  const tempDir = tmpdir();
  const reqPath = join(tempDir, `emissor-req-${id}.json`);
  const resPath = join(tempDir, `emissor-res-${id}.json`);

  const baseTimeout = Number(reqObj?.timeoutMs) > 0 ? Number(reqObj.timeoutMs) + 15000 : 45000;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : baseTimeout;

  try {
    writeFileSync(reqPath, JSON.stringify(reqObj ?? {}), 'utf8');

    await execFileAsync(BRIDGE_EXE_PATH, ['--req', reqPath, '--res', resPath], {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 20 * 1024 * 1024,
    });

    const raw = readFileSync(resPath, 'utf8').replace(/^\uFEFF/, '');
    const res = JSON.parse(raw);

    if (!res || res.ok === false) {
      throw new Error(res?.error || `FiscalBridge falhou na ação "${reqObj?.action || 'desconhecida'}".`);
    }

    return res;
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw new Error(`FiscalBridge.exe não encontrado em ${BRIDGE_EXE_PATH}`);
    }
    throw err;
  } finally {
    safeUnlink(reqPath);
    safeUnlink(resPath);
  }
}

export async function dpapiProtect(plainText) {
  const res = await runBridge({ action: 'dpapi-protect', plainText: String(plainText ?? '') });
  return res.cipherBase64;
}

export async function dpapiUnprotect(cipherBase64) {
  if (!cipherBase64) return '';
  const res = await runBridge({ action: 'dpapi-unprotect', cipherBase64: String(cipherBase64) });
  return res.plainText;
}
