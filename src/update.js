// Note about new versions: a quiet note in the title bar ("Version 1.3.2 available") that opens the release page.
// No window, no sound, nothing is installed. Checked once at startup (at most about once a day, see
// electron/update.js), or on request with "Check for updates" in the Help menu (Mac: DocPilot menu).
import { h, icon, toast, MAC } from './util.js';

export class Updates {
  constructor(app) { this.app = app; this.el = null; this.info = null; }

  /** At startup: a little later, so it does not compete with opening documents and preparing the fonts. */
  start(delay = 15000) {
    if (this.app.settings.updateCheck === false) return;
    setTimeout(() => { if (this.app.settings.updateCheck !== false) this.check(false).catch(() => {}); }, delay);
  }

  /** manual: asks GitHub even if it was asked today, and always says what came out. */
  async check(manual) {
    const r = await window.dp.updateCheck(!!manual).catch((e) => ({ error: e.message }));
    if (r.error) {
      if (manual) toast(`Could not check for updates. Please check the internet connection. (${r.error})`, 'err');
      return r;
    }
    if (r.newer && (manual || r.version !== this.app.settings.updateSkip)) {
      this.show(r);
      if (manual) toast(`DocPilot ${r.version} is available. You have version ${r.current}.`);
    } else {
      if (!r.newer) this.hide();
      if (manual) toast(`DocPilot is up to date (version ${r.current}).`, 'ok');
    }
    return r;
  }

  show(r) {
    this.info = r;
    this.el?.remove();
    const open = () => window.dp.updateOpen(r.url);
    this.el = h('div', { id: 'update-note', data: { version: r.version } },
      h('button', { class: 'un-open', type: 'button', title: `Open the download page of DocPilot ${r.version} (you have ${r.current})`, onclick: open },
        h('span', { class: 'un-dot', 'aria-hidden': 'true' }), `Version ${r.version} available`),
      h('button', { class: 'un-skip', type: 'button', title: 'Hide until there is a newer version', 'aria-label': 'Hide this note', onclick: () => this.skip(r.version) }, icon('x')));
    document.querySelector('#top-actions')?.prepend(this.el);
    this.app.fitTitlebar?.();
  }

  hide() {
    if (!this.el) return;
    this.el.remove(); this.el = null;
    this.app.fitTitlebar?.();
  }

  /** "Skip this version": the note comes back only for a version after it. */
  async skip(version) {
    this.app.settings.updateSkip = version;
    await this.app.saveSettings();
    this.hide();
    toast(`OK, the note appears again when there is a version after ${version}. "Check for updates" in the ${MAC ? 'DocPilot' : 'Help'} menu shows it any time.`);
  }
}
