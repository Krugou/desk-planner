import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-semi-condensed/600.css';
import './style.css';
import { restore, setupLoaders } from './models';
import { Store } from './store';
import { UI } from './ui';
import { View } from './view';

const store = new Store();
const ui = new UI(document.getElementById('app')!, store);
try {
  const view = new View(document.getElementById('stage')!, () => store.layout);
  setupLoaders(view.renderer);
  const failed = await restore().catch(() => [] as string[]);
  ui.start(view);
  if (failed.length) ui.toast(`These saved models could not be read: ${failed.join(', ')}.`);
} catch (e) {
  console.error(e);
  document.getElementById('hint')!.textContent = 'The 3D view could not start. Check that WebGL is turned on in this browser.';
}
