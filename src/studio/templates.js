// DocPilot Studio: own templates and color palettes. Every template is drawn here from shapes and text in the fonts that
// come with DocPilot (so it looks the same on every computer); all names, firms and addresses are invented ("Seldwyla"
// is the town of Gottfried Keller's stories, which the QR-bill Style Guide of SIX uses as well). Pure: a template makes
// a design for a palette and a language.
import { MM, newDesign, newObject, newPage, placeBills } from './model.js';
import { TEXT_STYLE } from './rich.js';
import { newBill, qrReference } from './qrbill.js';

/** Palettes: ink (text), paper, main color, accent, soft (light areas). */
export const PALETTES = [
  { id: 'petrol', name: 'Petrol', ink: '#14292b', paper: '#ffffff', main: '#0e7c86', accent: '#f2a541', soft: '#e2f0f0' },
  { id: 'coral', name: 'Coral', ink: '#2b1d1b', paper: '#fffaf6', main: '#d9583b', accent: '#2f5d62', soft: '#f9e1d6' },
  { id: 'sage', name: 'Sage', ink: '#22302a', paper: '#fbfaf5', main: '#557a5f', accent: '#cf9a37', soft: '#e4ece1' },
  { id: 'midnight', name: 'Midnight', ink: '#141a2e', paper: '#ffffff', main: '#1e2b5e', accent: '#e3b23c', soft: '#e3e6f1' },
  { id: 'berry', name: 'Berry', ink: '#2a1424', paper: '#fff9fb', main: '#9c3769', accent: '#ee8b2d', soft: '#f5e0ea' },
  { id: 'lemon', name: 'Lemon', ink: '#1f2420', paper: '#fffdf3', main: '#2d6a4f', accent: '#f1c232', soft: '#fbf1c7' },
  { id: 'lavender', name: 'Lavender', ink: '#231f33', paper: '#fcfbff', main: '#685a9c', accent: '#df7a5e', soft: '#eae6f5' },
  { id: 'graphite', name: 'Graphite', ink: '#1b1b1b', paper: '#ffffff', main: '#3a3a3a', accent: '#d1495b', soft: '#ececec' },
];
export const ROLES = ['ink', 'paper', 'main', 'accent', 'soft'];
/** The colors a new empty design starts with (COLORS in model.js), as a palette. */
export const START_PALETTE = { id: '', name: 'Start', ink: '#181210', paper: '#ffffff', main: '#0e7c86', accent: '#e9724c', soft: '#8fb996' };
export const paletteOf = (id) => PALETTES.find((p) => p.id === id) || PALETTES[0];
const colorsOf = (p) => [...ROLES.map((r) => p[r]), '#ffffff', '#000000'].filter((c, i, l) => l.indexOf(c) === i);

/** Every color of a design that is one of palette a becomes the same role of palette b. */
export function recolor(design, a, b) {
  const map = new Map(ROLES.map((r) => [a[r].toLowerCase(), b[r]]));
  const c = (v) => (typeof v === 'string' && map.has(v.toLowerCase()) ? map.get(v.toLowerCase()) : v);
  const style = (s) => { if (!s) return; if ('color' in s) s.color = c(s.color); if (s.outline) s.outline.color = c(s.outline.color); if (s.shadow) s.shadow.color = c(s.shadow.color); };
  for (const p of design.pages) {
    for (const o of p.objects) {
      if ('fill' in o) o.fill = c(o.fill);
      if ('stroke' in o) o.stroke = c(o.stroke);
      style(o.style); for (const x of o.paras || []) style(x); for (const x of o.spans || []) style(x);
    }
  }
  for (const s of [...design.styles.para, ...design.styles.char]) style(s);
  const own = design.colors.filter((x) => !map.has(x.toLowerCase()) && !colorsOf(b).includes(x));
  design.colors = [...colorsOf(b), ...own];
  design.palette = b.id;
  return design;
}

// --- Building blocks (millimetres) -----------------------------------------------------------------------------------
const mm = (v) => v * MM;
const font = (family, size, more = {}) => ({ family, size, ...more });
/** A text frame. paras: one entry per paragraph ({ps: style, ...values}); the frame follows its text unless h is given. */
function text(t, x, y, w, paras, { h = 0, ...more } = {}) {
  const lines = t.split('\n'); const list = Array.isArray(paras) ? paras : lines.map(() => paras);
  return newObject('text', { text: t, x: mm(x), y: mm(y), w: mm(w), h: mm(h || 10), auto: !h, paras: lines.map((_, i) => ({ ...(list[i] || list[list.length - 1]) })), ...more });
}
const shape = (kind, x, y, w, h, fill, more = {}) => newObject('shape', { shape: kind, x: mm(x), y: mm(y), w: mm(w), h: mm(h), fill, stroke: null, ...more });
const line = (x, y, w, stroke, strokeW = 0.75, more = {}) => newObject('line', { x: mm(x), y: mm(y), w: mm(w), stroke, strokeW, ...more });
/** Named styles: [id, name, values]. */
const styles = (para, char = []) => ({ para: para.map(([id, name, v]) => ({ id, name, ...TEXT_STYLE, ...v })), char: char.map(([id, name, v]) => ({ id, name, ...v })) });

function design(w, h, p, objects, st, { bleed = 3, pages = null } = {}) {
  const d = newDesign({ width: mm(w), height: mm(h), bleed: mm(bleed) });
  d.styles = st; d.colors = colorsOf(p); d.palette = p.id;
  d.pages = (pages || [objects]).map((list) => ({ ...newPage(), objects: list }));
  placeBills(d);
  return d;
}

// --- Texts -----------------------------------------------------------------------------------------------------------
const T = {
  de: {
    flyer: ['Sommerfest im Lindenhof', 'Samstag, 21. Juni · ab 14 Uhr', 'Musik unter den Linden, Kinderecke, Grill und Kuchenbuffet. Alle aus dem Quartier sind herzlich willkommen, der Eintritt ist frei.', 'Programm', '14.00  Begrüssung im Hof\n15.30  Kinderzirkus «Seifenblase»\n18.00  Grill und Salatbuffet\n20.00  Konzert der Quartierband', 'Lindenhof · Lindenweg 12 · 8000 Seldwyla'],
    poster: ['JAZZ AM SEE', '12.–14. September', 'Drei Abende Musik am Ufer von Seldwyla', 'Freitag  Trio Abendrot\nSamstag  Seldwyla Big Band\nSonntag  Matinee mit Lina Sommer', 'Seebühne Seldwyla · Eintritt frei · Kollekte'],
    invite: ['Einladung', 'Wir feiern', 'Annas 40. Geburtstag', 'Samstag, 4. Oktober, ab 18 Uhr\nIm Gartenhaus am Rebweg 7, Seldwyla', 'Bitte gib bis zum 20. September Bescheid.'],
    menu: ['Speisekarte', 'Gasthaus zur Linde · Seldwyla', [['Vorspeisen', [['Kürbissuppe', 'mit gerösteten Kernen', '12.50'], ['Bunter Blattsalat', 'Hausdressing, Kräuter', '9.50']]], ['Hauptgänge', [['Kalbsgeschnetzeltes', 'Rösti, Rahmsauce', '38.00'], ['Gemüsecurry', 'Duftreis, Koriander', '26.00'], ['Felchenfilet', 'Kräuterbutter, Salzkartoffeln', '34.00']]], ['Desserts', [['Zwetschgenkuchen', 'mit Schlagrahm', '8.50'], ['Hausgemachte Glace', 'drei Kugeln', '9.00']]]], 'Alle Preise in CHF, inklusive Mehrwertsteuer.'],
    letter: ['Gartenwerk Seldwyla', 'Gärten · Terrassen · Pflege', 'Gartenwerk Seldwyla · Lindenweg 12 · 8000 Seldwyla', 'Frau\nSimone Beispiel\nRosenweg 3\n8001 Seldwyla', 'Seldwyla, 5. Dezember 2026', 'Offerte für Ihren Garten', 'Sehr geehrte Frau Beispiel\n\nVielen Dank für das freundliche Gespräch. Gerne senden wir Ihnen unsere Offerte für die Neugestaltung Ihres Gartens. Sie finden alle Arbeiten und Preise in der Beilage.\n\nFür Fragen sind wir jederzeit für Sie da.\n\nFreundliche Grüsse', 'Jonas Gärtner', 'Lindenweg 12 · 8000 Seldwyla · 044 000 00 00 · info@gartenwerk-seldwyla.example'],
    invoice: ['Rechnung', 'Rechnung Nr. 2026-041', 'Datum: 5. Dezember 2026', ['Beschreibung', 'Menge', 'Preis', 'Betrag'], [['Heckenschnitt', '6 h', '85.00', '510.00'], ['Rasen vertikutieren', '1', '240.00', '240.00'], ['Pflanzen und Material', '1', '378.40', '378.40']], 'Total CHF', 'Zahlbar innert 30 Tagen. Vielen Dank für Ihren Auftrag.', 'Rechnung 2026-041'],
    certificate: ['Zertifikat', 'Hiermit wird bestätigt, dass', 'Lea Muster', 'den Kurs «Gestalten mit DocPilot» mit Erfolg besucht hat.', 'Seldwyla, 5. Dezember 2026', 'Kursleitung', 'Schulleitung', 'Kursschule Seldwyla'],
    card: ['Lena Sommer', 'Grafik und Illustration', 'Atelier Sonnenhalde\nHaldenweg 4 · 8000 Seldwyla\n044 000 00 00\nlena@sonnenhalde.example'],
    label: ['Quittengelee', 'aus dem Hofgarten', 'Zutaten: Quitten, Zucker, Zitronensaft', '250 g', 'Mindestens haltbar bis 12/2027'],
    social: ['Herbstmarkt', 'Samstag · 8 bis 14 Uhr', 'Marktplatz Seldwyla', 'Äpfel, Käse, Brot und Blumen aus der Region'],
  },
  en: {
    flyer: ['Summer party at Lindenhof', 'Saturday, 21 June · from 2 pm', 'Music under the lime trees, a corner for children, barbecue and cake buffet. Everyone from the neighbourhood is welcome, admission is free.', 'Programme', '2.00 pm  Welcome in the courtyard\n3.30 pm  Children\'s circus\n6.00 pm  Barbecue and salads\n8.00 pm  Concert of the local band', 'Lindenhof · Lindenweg 12 · 8000 Seldwyla'],
    poster: ['JAZZ BY THE LAKE', '12–14 September', 'Three evenings of music on the shore of Seldwyla', 'Friday  Trio Abendrot\nSaturday  Seldwyla Big Band\nSunday  Matinee with Lina Sommer', 'Lake stage Seldwyla · free admission · collection'],
    invite: ['Invitation', 'Come and celebrate', 'Anna\'s 40th birthday', 'Saturday, 4 October, from 6 pm\nAt the garden house, Rebweg 7, Seldwyla', 'Please let us know by 20 September.'],
    menu: ['Menu', 'Inn at the Lime Tree · Seldwyla', [['Starters', [['Pumpkin soup', 'with roasted seeds', '12.50'], ['Mixed leaf salad', 'house dressing, herbs', '9.50']]], ['Main courses', [['Sliced veal', 'rösti, cream sauce', '38.00'], ['Vegetable curry', 'fragrant rice, coriander', '26.00'], ['Fillet of whitefish', 'herb butter, boiled potatoes', '34.00']]], ['Desserts', [['Plum cake', 'with whipped cream', '8.50'], ['Homemade ice cream', 'three scoops', '9.00']]]], 'All prices in CHF, VAT included.'],
    letter: ['Gartenwerk Seldwyla', 'Gardens · Terraces · Care', 'Gartenwerk Seldwyla · Lindenweg 12 · 8000 Seldwyla', 'Ms\nSimone Beispiel\nRosenweg 3\n8001 Seldwyla', 'Seldwyla, 5 December 2026', 'Quotation for your garden', 'Dear Ms Beispiel\n\nThank you for the pleasant conversation. We are happy to send you our quotation for redesigning your garden. You will find all work and prices enclosed.\n\nPlease do not hesitate to contact us with any questions.\n\nKind regards', 'Jonas Gärtner', 'Lindenweg 12 · 8000 Seldwyla · 044 000 00 00 · info@gartenwerk-seldwyla.example'],
    invoice: ['Invoice', 'Invoice no. 2026-041', 'Date: 5 December 2026', ['Description', 'Quantity', 'Price', 'Amount'], [['Hedge trimming', '6 h', '85.00', '510.00'], ['Lawn scarifying', '1', '240.00', '240.00'], ['Plants and material', '1', '378.40', '378.40']], 'Total CHF', 'Payable within 30 days. Thank you for your order.', 'Invoice 2026-041'],
    certificate: ['Certificate', 'This is to certify that', 'Lea Muster', 'has successfully completed the course "Designing with DocPilot".', 'Seldwyla, 5 December 2026', 'Course leader', 'Head of school', 'Course school Seldwyla'],
    card: ['Lena Sommer', 'Graphic design and illustration', 'Atelier Sonnenhalde\nHaldenweg 4 · 8000 Seldwyla\n044 000 00 00\nlena@sonnenhalde.example'],
    label: ['Quince jelly', 'from the farm garden', 'Ingredients: quinces, sugar, lemon juice', '250 g', 'Best before 12/2027'],
    social: ['Autumn market', 'Saturday · 8 am to 2 pm', 'Market square Seldwyla', 'Apples, cheese, bread and flowers from the region'],
  },
};

// --- Templates -------------------------------------------------------------------------------------------------------
const flyer = (p, t) => {
  const [title, when, intro, head, prog, foot] = t.flyer;
  const st = styles([['title', 'Title', font('Montserrat', 30, { bold: true, color: p.paper, line: 105 })], ['heading', 'Heading', font('Montserrat', 13, { bold: true, color: p.main, before: 6, after: 3, keep: true })],
    ['body', 'Body', font('Open Sans', 11, { color: p.ink, line: 145, after: 4 })], ['small', 'Small print', font('Open Sans', 8, { color: p.ink, line: 130 })]], [['strong', 'Strong', { bold: true }]]);
  return design(148, 210, p, [
    shape('rect', -3, -3, 154, 101, p.main),
    shape('ellipse', 92, -28, 82, 82, p.accent),
    shape('ellipse', 108, 66, 22, 22, p.soft, { opacity: 0.9 }),
    text(title, 12, 34, 105, { ps: 'title' }),
    text(when, 12, 72, 110, { family: 'Open Sans', size: 12, bold: true, color: p.paper }),
    text(intro, 12, 107, 124, { ps: 'body' }),
    shape('rect', 12, 136, 124, 46, p.soft, { radius: mm(3) }),
    text(`${head}\n${prog}`, 18, 140, 112, [{ ps: 'heading', before: 0 }, { ps: 'body', after: 1.5 }]),
    shape('star', 122, 131, 12, 12, p.accent),
    line(12, 191, 124, p.main, 0.75),
    text(foot, 12, 194, 124, { ps: 'small', align: 'center' }),
  ], st);
};
const poster = (p, t) => {
  const [title, when, sub, list, foot] = t.poster;
  const st = styles([['title', 'Title', font('Bebas Neue', 150, { color: p.paper, line: 82 })], ['heading', 'Heading', font('Oswald', 34, { bold: true, color: p.accent, line: 110 })],
    ['body', 'Body', font('Raleway', 20, { color: p.paper, line: 150 })], ['small', 'Small print', font('Raleway', 13, { color: p.paper, line: 130 })]]);
  return design(297, 420, p, [
    shape('rect', -3, -3, 303, 426, p.main),
    shape('ellipse', 150, 210, 230, 230, p.accent, { opacity: 0.9 }),
    shape('ellipse', 196, 256, 138, 138, p.main),
    shape('ellipse', 236, 296, 58, 58, p.paper),
    text(title.split(' ').join('\n'), 22, 26, 250, { ps: 'title' }),
    text(when, 22, 212, 160, { ps: 'heading' }),
    text(sub, 22, 232, 150, { ps: 'body' }),
    text(list, 22, 272, 160, { ps: 'body', bold: true, line: 175 }),
    line(22, 380, 253, p.paper, 1.5),
    text(foot, 22, 386, 253, { ps: 'small' }),
  ], st);
};
const invite = (p, t) => {
  const [title, lead, who, when, rsvp] = t.invite;
  const st = styles([['title', 'Title', font('Dancing Script', 40, { bold: true, color: p.main, align: 'center', line: 110 })], ['heading', 'Heading', font('Playfair Display', 17, { color: p.ink, align: 'center', line: 125 })],
    ['body', 'Body', font('Lato', 10.5, { color: p.ink, align: 'center', line: 150 })], ['small', 'Small print', font('Lato', 8.5, { italic: true, color: p.main, align: 'center' })]]);
  return design(148, 148, p, [
    shape('rect', -3, -3, 154, 154, p.soft),
    shape('rect', 7, 7, 134, 134, p.paper, { stroke: p.main, strokeW: 0.75 }),
    shape('star', 68, 15, 12, 12, p.accent),
    text(title, 14, 30, 120, { ps: 'title' }),
    text(lead, 14, 56, 120, { ps: 'body', size: 11, spacing: 2 }),
    text(who, 14, 64, 120, { ps: 'heading' }),
    line(56, 82, 36, p.accent, 1),
    text(when, 14, 88, 120, { ps: 'body' }),
    text(rsvp, 14, 118, 120, { ps: 'small' }),
  ], st);
};
const menu = (p, t) => {
  const [title, house, sections, foot] = t.menu;
  const st = styles([['title', 'Title', font('Playfair Display', 40, { color: p.main, align: 'center' })], ['heading', 'Heading', font('Playfair Display', 19, { italic: true, color: p.accent, align: 'center', keep: true })],
    ['body', 'Body', font('Lato', 13, { bold: true, color: p.ink })], ['small', 'Small print', font('Lato', 10, { color: p.ink, line: 130 })]]);
  const out = [shape('rect', -3, -3, 216, 303, p.paper), shape('rect', 12, 12, 186, 273, null, { stroke: p.main, strokeW: 0.5 }), text(title, 20, 26, 170, { ps: 'title' }), text(house, 20, 44, 170, { ps: 'small', align: 'center', spacing: 1.5 }), line(90, 54, 30, p.accent, 1)];
  let y = 66;
  for (const [head, dishes] of sections) {
    out.push(text(head, 30, y, 150, { ps: 'heading' })); y += 15;
    for (const [name, what, price] of dishes) {
      out.push(text(`${name}\n${what}`, 36, y, 116, [{ ps: 'body' }, { ps: 'small' }]), text(price, 148, y, 26, { ps: 'body', align: 'right' }));
      y += 17;
    }
    y += 9;
  }
  out.push(text(foot, 20, 268, 170, { ps: 'small', align: 'center', italic: true }));
  return design(210, 297, p, out, st);
};
const letterHead = (p, t, name, what) => [
  shape('rect', -3, -3, 216, 9, p.main),
  text(name, 20, 16, 120, { family: 'Raleway', size: 20, bold: true, color: p.main }),
  text(what, 20, 25.5, 120, { family: 'Raleway', size: 9, color: p.ink, spacing: 1 }),
  shape('ellipse', 176, 14, 14, 14, p.accent), shape('ellipse', 184, 20, 8, 8, p.main),
];
const letterStyles = (p) => styles([['title', 'Title', font('Raleway', 18, { bold: true, color: p.main })], ['heading', 'Heading', font('Raleway', 11, { bold: true, color: p.ink, after: 4 })],
  ['body', 'Body', font('Open Sans', 10, { color: p.ink, line: 140 })], ['small', 'Small print', font('Open Sans', 7.5, { color: p.ink, line: 130 })]]);
const letter = (p, t) => {
  const [name, what, sender, address, date, subject, body, sign, foot] = t.letter;
  return design(210, 297, p, [
    ...letterHead(p, t, name, what),
    text(sender, 118, 53, 82, { ps: 'small', size: 6.5, underline: true }),
    text(address, 118, 58, 82, { ps: 'body' }),
    text(date, 20, 98, 120, { ps: 'body' }),
    text(subject, 20, 110, 170, { ps: 'heading' }),
    text(body, 20, 122, 170, { ps: 'body' }),
    text(sign, 20, 200, 80, { ps: 'body' }),
    line(20, 280, 170, p.main, 0.5),
    text(foot, 20, 282.5, 170, { ps: 'small' }),
  ], letterStyles(p), { bleed: 0 });
};
const invoice = (p, t) => {
  const [title, no, date, heads, rows, totalLabel, terms, message] = t.invoice;
  const total = rows.reduce((s, r) => s + Number(r[3]), 0).toFixed(2);
  const show = (v) => v.replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  const [name, what] = t.letter; const col = (i, x, w, align) => text([heads[i], ...rows.map((r) => (i > 1 ? show(r[i]) : r[i]))].join('\n'), x, 118, w, [{ ps: 'small', bold: true, size: 8.5, align, after: 3 }, { ps: 'body', align, after: 2 }]);
  const bill = newBill({ lang: t === T.en ? 'en' : 'de', account: 'CH61 3199 9000 0123 4567 8', creditor: { name, street: 'Lindenweg', number: '12', zip: '8000', town: 'Seldwyla', country: 'CH' }, amount: total, debtor: { name: 'Simone Beispiel', street: 'Rosenweg', number: '3', zip: '8001', town: 'Seldwyla', country: 'CH' }, reference: qrReference('2026041'), message, cut: true });
  return design(210, 297, p, [
    ...letterHead(p, t, name, what),
    text(t.letter[2], 118, 46, 82, { ps: 'small', size: 6.5, underline: true }),
    text(t.letter[3], 118, 51, 82, { ps: 'body' }),
    text(title, 20, 80, 120, { ps: 'title' }),
    text(`${no}\n${date}`, 20, 92, 120, { ps: 'body' }),
    shape('rect', 20, 114, 170, 8.5, p.soft),
    col(0, 23, 80, 'left'), col(1, 104, 22, 'right'), col(2, 128, 28, 'right'), col(3, 158, 29, 'right'),
    line(20, 151, 170, p.main, 0.75),
    text(totalLabel, 104, 154, 52, { ps: 'body', bold: true, align: 'right' }), text(show(total), 158, 154, 29, { ps: 'body', bold: true, align: 'right' }),
    text(terms, 20, 168, 170, { ps: 'body' }),
    newObject('qrbill', { bill }),
  ], letterStyles(p), { bleed: 0 });
};
const certificate = (p, t) => {
  const [title, lead, who, what, date, left, right, school] = t.certificate;
  const st = styles([['title', 'Title', font('Playfair Display', 44, { color: p.main, align: 'center', spacing: 3 })], ['heading', 'Heading', font('Dancing Script', 40, { bold: true, color: p.ink, align: 'center' })],
    ['body', 'Body', font('Lato', 13, { color: p.ink, align: 'center', line: 145 })], ['small', 'Small print', font('Lato', 9.5, { color: p.ink, align: 'center' })]]);
  return design(297, 210, p, [
    shape('rect', -3, -3, 303, 216, p.paper),
    shape('rect', 10, 10, 277, 190, null, { stroke: p.main, strokeW: 3 }),
    shape('rect', 14, 14, 269, 182, null, { stroke: p.accent, strokeW: 0.75 }),
    text(title.toUpperCase(), 30, 34, 237, { ps: 'title' }),
    text(lead, 30, 62, 237, { ps: 'body' }),
    text(who, 30, 74, 237, { ps: 'heading' }),
    line(98, 96, 101, p.accent, 1),
    text(what, 50, 103, 197, { ps: 'body' }),
    shape('star', 138.5, 128, 20, 20, p.accent), shape('ellipse', 143, 132.5, 11, 11, p.main),
    text(date, 30, 152, 237, { ps: 'small' }),
    line(45, 178, 70, p.ink, 0.5), line(182, 178, 70, p.ink, 0.5),
    text(left, 45, 180, 70, { ps: 'small' }), text(right, 182, 180, 70, { ps: 'small' }),
    text(school, 30, 188.5, 237, { ps: 'small', italic: true, color: p.main }),
  ], st);
};
const card = (p, t) => {
  const [name, role, contact] = t.card;
  const st = styles([['title', 'Title', font('Montserrat', 12, { bold: true, color: p.ink })], ['heading', 'Heading', font('Montserrat', 7.5, { color: p.main, spacing: 0.6 })],
    ['body', 'Body', font('Open Sans', 6.8, { color: p.ink, line: 145 })], ['small', 'Small print', font('Open Sans', 6, { color: p.ink })]]);
  return design(85, 55, p, [
    shape('rect', -3, -3, 27, 61, p.main),
    shape('ellipse', 6, 8, 12, 12, p.accent),
    text(name.split(' ').map((w) => w[0]).join(''), 6, 10.6, 12, { family: 'Montserrat', size: 11, bold: true, color: p.main, align: 'center' }),
    text(name, 30, 10, 50, { ps: 'title' }),
    text(role, 30, 16.5, 50, { ps: 'heading' }),
    line(30, 24, 10, p.accent, 1),
    text(contact, 30, 29, 52, { ps: 'body' }),
  ], st);
};
const label = (p, t) => {
  const [name, from, what, weight, best] = t.label;
  const st = styles([['title', 'Title', font('Playfair Display', 22, { bold: true, color: p.main, align: 'center' })], ['heading', 'Heading', font('Dancing Script', 13, { color: p.ink, align: 'center' })],
    ['body', 'Body', font('Lato', 7, { color: p.ink, align: 'center', line: 135 })], ['small', 'Small print', font('Lato', 6, { color: p.ink, align: 'center' })]]);
  return design(99.1, 67.7, p, [
    shape('rect', -3, -3, 105.1, 73.7, p.soft),
    shape('ellipse', 6, 5, 87.1, 57.7, p.paper, { stroke: p.main, strokeW: 1 }),
    shape('star', 46.5, 9, 6, 6, p.accent),
    text(name, 12, 17, 75.1, { ps: 'title' }),
    text(from, 12, 28, 75.1, { ps: 'heading' }),
    text(what, 18, 37, 63.1, { ps: 'body' }),
    text(weight, 12, 45, 75.1, { ps: 'body', size: 9, bold: true, color: p.main }),
    text(best, 12, 51, 75.1, { ps: 'small' }),
  ], st);
};
const social = (p, t) => {
  const [title, when, where, what] = t.social; const s = 1080 / MM; // 1080 x 1080 points, the size of the picture in pixels
  const st = styles([['title', 'Title', font('Bebas Neue', 170, { color: p.paper, line: 90 })], ['heading', 'Heading', font('Poppins', 44, { bold: true, color: p.ink })],
    ['body', 'Body', font('Poppins', 32, { color: p.ink, line: 135 })], ['small', 'Small print', font('Poppins', 24, { color: p.ink })]]);
  const k = s / 100;
  return design(s, s, p, [
    shape('rect', 0, 0, s, s, p.soft),
    shape('rect', 0, 0, s, 52 * k, p.main),
    shape('ellipse', 62 * k, 30 * k, 48 * k, 48 * k, p.accent),
    text(title.toUpperCase(), 8 * k, 14 * k, 84 * k, { ps: 'title' }),
    text(when, 8 * k, 60 * k, 60 * k, { ps: 'heading' }),
    text(where, 8 * k, 68 * k, 60 * k, { ps: 'body' }),
    text(what, 8 * k, 80 * k, 52 * k, { ps: 'small' }),
  ], st, { bleed: 0 });
};

/** The templates: id, name, size as shown, and the function that makes the design. */
export const TEMPLATES = [
  ['flyer', 'Flyer', 'A5', flyer], ['poster', 'Poster', 'A3', poster], ['invite', 'Invitation', '148 × 148 mm', invite], ['menu', 'Menu', 'A4', menu],
  ['letter', 'Letter', 'A4', letter], ['invoice', 'Invoice with QR-bill', 'A4', invoice], ['certificate', 'Certificate', 'A4 landscape', certificate],
  ['card', 'Business card', '85 × 55 mm', card], ['label', 'Label', '99.1 × 67.7 mm', label], ['social', 'Social media picture', '1080 × 1080', social],
].map(([id, name, size, make]) => ({ id, name, size, make }));

/** A new design from a template; lang: 'de' or 'en' (the sample texts). */
export function fromTemplate(id, paletteId = 'petrol', lang = 'de') {
  const t = TEMPLATES.find((x) => x.id === id); if (!t) return null;
  return t.make(paletteOf(paletteId), T[lang] || T.de);
}
