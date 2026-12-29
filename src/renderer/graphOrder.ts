import type { AppState, GraphSummary } from '../shared/api';

/** Graphs in the order of My graphs: by website name, then as imported. */
export function inListOrder(graphs: GraphSummary[], sites: AppState['sites']): GraphSummary[] {
  const name = (g: GraphSummary): string => sites.find((s) => s.id === g.siteId)?.name ?? '';
  return [...graphs].sort((a, b) => name(a).localeCompare(name(b)) || a.siteId.localeCompare(b.siteId));
}

/** The next graph that still has to be done, going round; undefined when there is no other one. */
export function nextGraph({ graphs, sites }: AppState, fingerprint: string): GraphSummary | undefined {
  const all = inListOrder(graphs.filter((g) => !g.hidden || g.fingerprint === fingerprint), sites);
  const at = all.findIndex((g) => g.fingerprint === fingerprint);
  return [...all.slice(at + 1), ...all.slice(0, Math.max(at, 0))]
    .find((g) => g.status === 'todo' || g.status === 'in_progress');
}
