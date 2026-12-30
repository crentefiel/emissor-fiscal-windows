import { accessSync, constants, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_BASE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const BASE_DIR = process.env.EMISSOR_BASE_DIR
  ? resolve(process.env.EMISSOR_BASE_DIR)
  : DEFAULT_BASE_DIR;

function isProtectedProgramFilesPath(dirPath) {
  const normalized = resolve(dirPath).toLowerCase();
  const candidates = [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432,
  ]
    .filter(Boolean)
    .map((p) => resolve(p).toLowerCase());
  return candidates.some((pf) => normalized === pf || normalized.startsWith(`${pf}\\`));
}

function canUseAsStorageRoot(dirPath) {
  if (isProtectedProgramFilesPath(dirPath)) return false;
  try {
    const testDataDir = join(dirPath, 'data');
    mkdirSync(testDataDir, { recursive: true });
    accessSync(testDataDir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveStorageRoot() {
  if (process.env.EMISSOR_STORAGE_DIR) {
    return resolve(process.env.EMISSOR_STORAGE_DIR);
  }
  if (canUseAsStorageRoot(BASE_DIR)) {
    return BASE_DIR;
  }
  return join(process.env.LOCALAPPDATA || homedir(), 'EmissorFiscal');
}

export const STORAGE_ROOT = resolveStorageRoot();

export const DATA_DIR = process.env.EMISSOR_DATA_DIR
  ? resolve(process.env.EMISSOR_DATA_DIR)
  : join(STORAGE_ROOT, 'data');

export const DEFAULT_DB_PATH = join(DATA_DIR, 'emissor.sqlite');
export const PDF_PROFILE_DIR = join(DATA_DIR, 'pdf-profile');
export const NOTAS_XML_DIR = join(STORAGE_ROOT, 'Notas', 'XML');
export const NOTAS_PDF_DIR = join(STORAGE_ROOT, 'Notas', 'PDF');
export const UI_DIR = join(BASE_DIR, 'src', 'ui');
export const BRIDGE_EXE_PATH = process.env.FISCAL_BRIDGE_PATH
  ? resolve(process.env.FISCAL_BRIDGE_PATH)
  : join(BASE_DIR, 'bin', 'FiscalBridge.exe');
