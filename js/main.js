/**
 * MushMash Character Creator — entry point.
 * Loads the asset library, restores the saved character and starts the UI.
 */
import { loadLibrary } from './assets.js';
import { Store } from './state.js';
import { App } from './ui.js';

const splash = document.getElementById('splash');
const bar = splash?.querySelector('.splash-bar span');

async function boot() {
  try {
    const lib = await loadLibrary(p => { if (bar) bar.style.width = `${Math.round(p * 100)}%`; });
    const store = new Store(lib);
    const app = new App(lib, store);
    app.start();
    // Small, explicit hook for automated tests and debugging in the console.
    window.MushMash = { lib, store, app };
    document.body.classList.add('is-ready');
    splash?.classList.add('is-hidden');
    setTimeout(() => splash?.remove(), 600);
  } catch (err) {
    console.error(err);
    const fileProtocol = location.protocol === 'file:';
    splash?.classList.add('is-error');
    const msg = splash?.querySelector('.splash-msg');
    if (msg) {
      msg.innerHTML = fileProtocol
        ? 'MushMash needs to be opened through a web server (browsers block local file loading).<br>Run <code>npm start</code> (or <code>python3 -m http.server</code>) in the project folder and open the address it prints.'
        : `Something went wrong loading the asset library.<br><code>${String(err.message || err).replace(/</g, '&lt;')}</code>`;
    }
  }
}

boot();
