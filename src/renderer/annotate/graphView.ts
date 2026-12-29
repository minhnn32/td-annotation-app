import cytoscape from 'cytoscape';
import { verdict } from '../../core/answers';
import type { Graph } from '../../core/types';
import { button, h } from '../dom';
import { VERDICT } from './words';

export interface GraphPanel { element: HTMLElement; select(i: number): void; update(): void; destroy(): void }

const LINE = { correct: '#1f7a3a', wrong: '#c0311f', cannot_verify: '#b07800', open: '#9aa0a6' };
const NODE_HEIGHT = 24;
const MAX_LABEL = 28;

/** The end of a path tells more than its start. */
const short = (screen: string): string => (screen.length > MAX_LABEL ? `…${screen.slice(1 - MAX_LABEL)}` : screen);

const style: cytoscape.StylesheetJson = [
  { selector: 'node', style: { shape: 'round-rectangle', label: 'data(label)', width: 'data(width)', height: NODE_HEIGHT,
    'background-color': '#fff', 'border-width': 1, 'border-color': '#7d848c', 'font-size': 12, color: '#1f2328',
    'text-valign': 'center', 'text-halign': 'center' } },
  { selector: 'node.current', style: { 'background-color': '#1d5fbf', 'border-color': '#1d5fbf', color: '#fff' } },
  { selector: 'edge', style: { 'curve-style': 'bezier', 'control-point-step-size': 22, 'target-arrow-shape': 'triangle',
    'arrow-scale': 0.9, width: 1.6 } },
  ...Object.entries(LINE).map(([name, color]) => ({ selector: `edge.${name}`,
    style: { 'line-color': color, 'target-arrow-color': color } })),
  // not by colour alone
  { selector: 'edge.open', style: { 'line-style': 'dashed' } },
  { selector: 'edge.cannot_verify', style: { 'line-style': 'dotted', width: 2.4 } },
  { selector: 'edge.selected', style: { width: 4, 'arrow-scale': 1.2, 'z-index': 9, 'underlay-color': '#1d5fbf',
    'underlay-opacity': 0.25, 'underlay-padding': 4 } },
];

/** The diagram: the current screen with its neighbours, or everything. Clicking an arrow selects its transition. */
export function graphView(graph: Graph, onSelect: (i: number) => void): GraphPanel {
  let selected = -1;
  let full = false;
  let drawn = '';
  const canvas = h('div', { className: 'graph-canvas', role: 'img',
    'aria-label': 'Drawing of the diagram; the list below holds the same transitions' });
  const cy = cytoscape({ container: canvas, style, layout: { name: 'preset' }, minZoom: 0.1, maxZoom: 2.5, autoungrabify: true,
    boxSelectionEnabled: false, autounselectify: true });

  const fit = (): void => {
    cy.resize();
    cy.fit(undefined, 14);
    // two or three boxes would become huge
    if (cy.zoom() > 1.1) cy.zoom(1.1);
    cy.center();
  };

  /** Places the current screen in the middle, where it leads on the right, what only leads to it on the left. */
  const placeNeighbours = (current: string): void => {
    const targets = new Set(graph.transitions.filter((t) => t.origin === current).map((t) => t.destination));
    const sources = new Set(graph.transitions.filter((t) => t.destination === current).map((t) => t.origin)
      .filter((s) => !targets.has(s)));
    const column = (screens: Set<string>, side: number): void => [...screens].forEach((screen, k) => {
      cy.getElementById(screen).position({ x: side * 270, y: (k - (screens.size - 1) / 2) * (NODE_HEIGHT + 7) });
    });
    cy.getElementById(current).position({ x: 0, y: 0 });
    column(targets, 1);
    column(sources, -1);
  };

  const mark = (): void => {
    cy.batch(() => cy.edges().forEach((edge) => {
      const i = edge.data('index') as number;
      edge.classes([verdict(graph, i) ?? 'open', ...(i === selected ? ['selected'] : [])]);
    }));
  };

  const draw = (): void => {
    const current = graph.transitions[selected]?.origin;
    if (current === undefined) return;
    const wanted = full ? 'full' : `near ${current}`;
    if (wanted !== drawn) {
      drawn = wanted;
      const shown = graph.transitions.map((t, index) => ({ t, index }))
        .filter(({ t }) => full || t.origin === current || t.destination === current);
      const screens = new Set(shown.flatMap(({ t }) => [t.origin, t.destination]));
      cy.elements().remove();
      cy.add([
        ...[...screens].map((id) => ({ data: { id, label: short(id), width: short(id).length * 6.8 + 16 } })),
        ...shown.map(({ t, index }) => ({ data: { id: `transition ${index}`, index, source: t.origin, target: t.destination } })),
      ]);
      if (full) {
        cy.layout({ name: 'circle' }).run();
        cy.layout({ name: 'cose', animate: false, randomize: false, fit: false, nodeDimensionsIncludeLabels: true,
          nodeOverlap: 20, idealEdgeLength: () => 60, nodeRepulsion: () => 40_000, gravity: 2 }).run();
        // use the whole panel: the height is cheap, since the wide boxes fill the width first
        const { w, h: tall } = cy.nodes().boundingBox();
        const [across, down] = tall > w ? [tall, w] : [w, tall];
        const stretch = Math.max(1, (across * canvas.clientHeight) / (canvas.clientWidth * down));
        cy.nodes().positions((node) => {
          const { x, y } = node.position();
          return tall > w ? { x: y * 1.15, y: x * stretch } : { x: x * 1.15, y: y * stretch };
        });
      } else {
        placeNeighbours(current);
      }
      fit();
    }
    cy.nodes().forEach((node) => { node.toggleClass('current', node.id() === current); });
    mark();
  };

  cy.on('tap', 'edge', (event) => onSelect(event.target.data('index')));
  cy.on('mouseover', 'edge, node', (event) => {
    canvas.style.cursor = event.target.isEdge() ? 'pointer' : '';
    const t = graph.transitions[event.target.data('index')];
    canvas.title = t ? `${t.origin} → ${t.destination}` : event.target.id();
  });
  cy.on('mouseout', 'edge, node', () => { canvas.style.cursor = ''; canvas.title = ''; });

  const toggle = button('Full graph', () => {
    full = !full;
    toggle.setAttribute('aria-pressed', String(full));
    element.classList.toggle('full', full);
    draw();
  }, { 'aria-pressed': 'false', title: 'Show every screen. Use the mouse wheel to zoom and drag to move.' });

  const element = h('section', { className: 'graph', 'aria-label': 'Graph' },
    h('div', { className: 'graph-bar' },
      h('ul', { className: 'legend' }, ...Object.entries(VERDICT).map(([name, { text }]) =>
        h('li', { className: name }, text))),
      toggle),
    canvas);
  const resized = new ResizeObserver(fit);
  resized.observe(canvas);

  return {
    element,
    select(i) { selected = i; draw(); },
    update: mark,
    destroy() { resized.disconnect(); cy.destroy(); },
  };
}
