// Runs in every page of the website, apart from the page's own scripts, which cannot see or call it.
import { ipcRenderer } from 'electron';
import { SITE_ANSWER, SITE_GUARD, SITE_HOVER, SITE_LINK, SITE_PROBLEM, SITE_REQUEST, SITE_STEP, type SiteRequest } from '../shared/api';
import { answerRequest } from './locate';
import { startRecorder } from './recorder';

// always on: the guard must work without recording, and the main process takes steps only while recording
const hover = startRecorder({
  step: (step) => ipcRenderer.send(SITE_STEP, step),
  // tells a page the annotator went to from one the website sent them to
  link: (url) => ipcRenderer.send(SITE_LINK, url),
  allow: (name) => ipcRenderer.sendSync(SITE_GUARD, name) === true,
  problem: (problem) => ipcRenderer.send(SITE_PROBLEM, problem),
});
ipcRenderer.on(SITE_HOVER, hover);
ipcRenderer.on(SITE_REQUEST, (_event, id: number, request: SiteRequest) => {
  // null: the page could not be looked at
  void answerRequest(request).catch(() => null).then((answer) => ipcRenderer.send(SITE_ANSWER, id, answer));
});
