// Export results and Combine results: the files behind them.
import { app, type BrowserWindow } from 'electron';
import { basename, join } from 'node:path';
import type { Library } from '../core/library';
import { combine, exportResults, MAX_RESULTS_BYTES, resultsFileName, toCsv, toScoresCsv, type Combined,
  type InputFile } from '../core/results';
import { RESULTS_CHANNELS, type CombineView } from '../shared/api';
import { chooseOpen, chooseSave } from './dialogs';
import { readResultsFile, writeOut } from './files';
import { handle } from './ipc';

const inDocuments = (name: string): string => join(app.getPath('documents'), name);

export function registerResultsIpc(win: BrowserWindow, library: Library): void {
  /** The files chosen for combining, kept until "Start over" or the end of the app. */
  let chosen: (InputFile & { path: string })[] = [];

  const view = (): CombineView => {
    const { rows: _, ...rest } = combine(chosen);
    return rest;
  };

  /** Files from two computers often have the same name: the second is shown as "name (2)". */
  const freeName = (path: string): string => {
    const name = basename(path);
    let shown = name;
    for (let n = 2; chosen.some((f) => f.path !== path && f.fileName === shown); n++) shown = `${name} (${n})`;
    return shown;
  };

  const saveCsv = async (title: string, name: string, text: (combined: Combined) => string): Promise<string | null> => {
    const combined = combine(chosen);
    if (!combined.rows.length) throw new Error('there are no answers to save');
    const path = await chooseSave(win, { title, defaultPath: inDocuments(name),
      filters: [{ name: 'CSV (.csv)', extensions: ['csv'] }] });
    if (!path) return null;
    await writeOut(path, text(combined));
    return path;
  };

  handle(win, RESULTS_CHANNELS, {
    export: async (fingerprints) => {
      const { annotator, installation, graphs, sites } = library.toExport(fingerprints);
      const now = new Date();
      const { file, skipped } = exportResults(annotator, graphs, sites, now.toISOString(), installation);
      const count = file.graphs.length;
      if (!count) {
        throw new Error(`nothing can be exported: ${skipped.map(({ name, reason }) => `"${name}" (${reason})`).join(', ')}`);
      }
      // indented, so that people can look through it before they share it
      let text = JSON.stringify(file, null, 2);
      if (Buffer.byteLength(text) > MAX_RESULTS_BYTES) text = JSON.stringify(file);
      if (Buffer.byteLength(text) > MAX_RESULTS_BYTES) {
        throw new Error('these graphs make a file larger than 50 MB: export fewer graphs at a time');
      }
      // Windows shows only the title of a save dialog, so the number is in it too
      const many = `${count} ${count === 1 ? 'graph' : 'graphs'}`;
      const path = await chooseSave(win, { title: `Export results: ${many}`, message: `${many} will be saved in this file`,
        defaultPath: inDocuments(resultsFileName(annotator, now)),
        filters: [{ name: 'Results (.json)', extensions: ['json'] }] });
      if (!path) return null;
      await writeOut(path, text);
      return { graphs: count, path, skipped };
    },
    get: () => view(),
    add: async () => {
      const paths = await chooseOpen(win, { title: 'Add results files', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Results (.json)', extensions: ['json'] }] });
      for (const path of paths) {
        const file = { path, fileName: freeName(path), ...await readResultsFile(path) };
        // chosen again: what the file holds now replaces what it held
        const at = chosen.findIndex((f) => f.path === path);
        if (at < 0) chosen.push(file);
        else chosen[at] = file;
      }
      return view();
    },
    clear: () => {
      chosen = [];
      return view();
    },
    saveAnswers: () => saveCsv('Save answers', 'combined-answers.csv', ({ rows }) => toCsv(rows)),
    saveScores: () => saveCsv('Save scores', 'combined-scores.csv', ({ scores }) => toScoresCsv(scores)),
  });
}
