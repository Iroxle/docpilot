// DocPilot Studio: choosing a template, with its palette and the language of the sample texts.
import { h } from '../util.js';
import { TEMPLATES, PALETTES, fromTemplate } from './templates.js';
import { StudioDoc } from './doc.js';
import { pagePicture } from './render.js';

/** A picture of the first page of a template; drawn again when its fonts have arrived. */
export function templatePicture(id, palette, lang, fonts, height) {
  const box = h('span', { class: 'st-tpic' });
  const doc = new StudioDoc({ name: '', design: fromTemplate(id, palette, lang) });
  let pending = false;
  const draw = () => { pending = false; box.replaceChildren(pagePicture(doc, 0, fonts, ready, height)); };
  const ready = () => { if (!pending) { pending = true; requestAnimationFrame(draw); } };
  draw();
  return box;
}

/** o: {fonts, palette, lang, preset: id of a template}. Returns {id, palette, lang} or null. */
export function templateDialog({ fonts, palette = 'petrol', lang = 'de', preset = null }) {
  return new Promise((res) => {
    let chosen = preset || TEMPLATES[0].id;
    const tiles = h('div', { class: 'st-templates' });
    const swatches = h('div', { class: 'st-palettes', role: 'radiogroup', 'aria-label': 'Colors' });
    const language = h('select', { 'aria-label': 'Language of the sample texts', data: { field: 'lang' } }, [['de', 'Deutsch'], ['en', 'English']].map(([v, l]) => h('option', { value: v, selected: v === lang }, l)));
    const draw = () => {
      tiles.replaceChildren(...TEMPLATES.map((t) => h('button', { class: `st-template ${t.id === chosen ? 'on' : ''}`, type: 'button', 'aria-pressed': String(t.id === chosen), data: { template: t.id }, onclick: () => { chosen = t.id; draw(); }, ondblclick: () => close({ id: t.id, palette, lang }) },
        templatePicture(t.id, palette, lang, fonts, 104), h('b', {}, t.name), h('small', {}, t.size))));
      swatches.replaceChildren(...PALETTES.map((p) => h('button', { class: `st-palette ${p.id === palette ? 'on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(p.id === palette), title: p.name, data: { palette: p.id }, onclick: () => { palette = p.id; draw(); } },
        ['main', 'accent', 'soft', 'ink'].map((r) => h('i', { style: { background: p[r] } })))));
    };
    language.addEventListener('change', () => { lang = language.value; draw(); });
    const close = (r) => { scrim.remove(); res(r); };
    const form = h('form', { style: { display: 'contents' }, onsubmit: (e) => { e.preventDefault(); close({ id: chosen, palette, lang }); } },
      h('h3', {}, 'New design from a template'),
      h('div', { class: 'b' }, tiles, h('div', { class: 'st-tpl-opts' }, h('span', { class: 'lbl' }, 'Colors'), swatches, h('label', { class: 'lang' }, 'Sample texts', language)),
        h('p', { class: 'st-hint' }, 'All names, firms and addresses in the templates are invented. Change them to your own.')),
      h('div', { class: 'f' }, h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'btn primary', type: 'submit', 'data-ok': '1' }, 'Create')));
    const scrim = h('div', { class: 'scrim' }, h('div', { class: 'dlg st-gallery', role: 'dialog', 'aria-label': 'New design from a template' }, form));
    scrim.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(null); });
    document.body.append(scrim); draw();
    setTimeout(() => scrim.querySelector('.st-template.on')?.focus(), 10);
  });
}
