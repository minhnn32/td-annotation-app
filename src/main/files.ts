// Reads and writes the files the annotator chooses. No Electron here.
import { randomUUID } from 'node:crypto';
import { readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isIgnored, type ImportFile } from '../core/importPlan';
import { MAX_RESULTS_BYTES, type InputFile } from '../core/results';

const MAX_BYTES = 20 * 1024 * 1024;
const AT_ONCE = 16;

async function readOne(path: string, relPath: string): Promise<ImportFile> {
  // planImport drops ignored files, so their content is never needed
  if (isIgnored(relPath)) return { relPath, text: '' };
  const fail = (readError: string): ImportFile => ({ relPath, text: null, readError });
  try {
    const info = await stat(path);
    if (!info.isFile()) return fail('the file could not be read: it is not an ordinary file');
    if (info.size > MAX_BYTES) return fail('the file is larger than 20 MB');
    return { relPath, text: await readFile(path, 'utf8') };
  } catch (e) {
    return fail(`the file could not be read (${(e as NodeJS.ErrnoException).code ?? e})`);
  }
}

async function readAll(found: { path: string; relPath: string }[]): Promise<ImportFile[]> {
  const files: ImportFile[] = [];
  for (let i = 0; i < found.length; i += AT_ONCE) {
    files.push(...await Promise.all(found.slice(i, i + AT_ONCE).map((f) => readOne(f.path, f.relPath))));
  }
  return files;
}

export const readChosenFiles = (paths: string[]): Promise<ImportFile[]> =>
  readAll(paths.map((path) => ({ path, relPath: basename(path) })));

/** All files of a folder and its subfolders; links to folders are not followed. */
export async function readFolder(root: string): Promise<{ files: ImportFile[]; unreadableFolders: string[] }> {
  const found: { path: string; relPath: string }[] = [];
  const unreadableFolders: string[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      unreadableFolders.push(prefix || basename(root));
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path, `${prefix}${entry.name}/`);
      else found.push({ path, relPath: prefix + entry.name });
    }
  };
  await walk(root, '');
  // the files of the folder itself first, so that of two equal names the outer one keeps it
  found.sort((a, b) => a.relPath.split('/').length - b.relPath.split('/').length);
  return { files: await readAll(found), unreadableFolders };
}

export async function readResultsFile(path: string): Promise<Pick<InputFile, 'text' | 'error'>> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return { text: null, error: 'the file could not be read: it is not an ordinary file' };
    if (info.size > MAX_RESULTS_BYTES) return { text: null, error: 'the file is larger than 50 MB' };
    return { text: await readFile(path, 'utf8') };
  } catch (e) {
    return { text: null, error: `the file could not be read (${(e as NodeJS.ErrnoException).code ?? e})` };
  }
}

/** Writes beside the file first, so that a file already there is never left half written. The name beside it is
 * random, so that it cannot be a file of the annotator's. */
export async function writeOut(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, text, { flag: 'wx' });
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw new Error(`the file could not be saved (${(e as NodeJS.ErrnoException).code ?? e}): close it if it is open in `
      + 'another program, or choose another folder');
  }
}
