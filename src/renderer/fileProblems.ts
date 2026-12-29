// What the annotator is told about saved files that could not be used.
import type { AppState } from '../shared/api';

export function fileProblems(damaged: AppState['damaged'], unusable: AppState['unusable']): string[] {
  const texts: string[] = [];
  const has = (start: string): boolean => damaged.some((file) => file.startsWith(start));
  if (damaged.length) {
    texts.push([`Some saved files are damaged: ${damaged.join(', ')}. Where there was a backup copy it is used. The damaged files are not deleted.`,
      has('graphs/') && 'Check your latest answers. If a graph is missing from the list, import its diagram again.',
      has('sites.json') && 'The names and addresses of your websites were taken from the backup or from your graphs: check them with Edit. '
        + 'Example pages and starting states may be missing.',
      has('settings.json') && 'Check your name.'].filter(Boolean).join(' '));
  }
  const say = (why: 'locked' | 'newer', what: string, effect: string, many = false): void => {
    texts.push(why === 'newer'
      ? `${what} ${many ? 'were' : 'was'} made by a newer version of the app. This version does not open or change ${many ? 'them' : 'it'}: use the newer version.`
      : `${what} could not be read, probably because another program is using ${many ? 'them' : 'it'}. Nothing is lost or changed. ${effect} `
        + 'Close other programs that may do this, then restart the app.');
  };
  for (const why of ['locked', 'newer'] as const) {
    const these = unusable.filter((u) => u.why === why);
    const graphs = these.filter(({ file }) => file.startsWith('graphs/'));
    const many = graphs.length > 1;
    if (graphs.length) {
      say(why, `The saved file${many ? 's' : ''} of ${graphs.map(({ file, graph }) => (graph === undefined ? file : `"${graph}" (${file})`)).join(', ')}`,
        many ? 'These graphs are not in the list now. Do not import them again.' : 'This graph is not in the list now. Do not import it again.', many);
    }
  }
  for (const { file, why } of unusable) {
    if (file === 'sites.json') say(why, 'The list of your websites (sites.json)', 'Changes to websites cannot be saved now.');
    if (file === 'settings.json') say(why, 'The file with your name (settings.json)', 'Your name cannot be read or changed now.');
  }
  return texts;
}
