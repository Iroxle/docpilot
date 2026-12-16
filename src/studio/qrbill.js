// DocPilot Studio: the Swiss QR-bill (payment part with receipt) by the Swiss Implementation Guidelines for the QR-bill of
// SIX, version 2.4 (valid since 14 November 2026), and its Style Guide. Pure: the data, its checks, the content of the
// Swiss QR Code and the parts of the payment part as plain objects (text, line, shape and the code itself), which the
// screen and the PDF draw like any other object. Lengths in points from the top left corner of the payment part.
import qrcode from 'qrcode-generator';

const MM = 72 / 25.4;
/** Receipt and payment part together: the width of an A4 page, 105 mm high. */
export const BILL_W = 210 * MM; export const BILL_H = 105 * MM;

/** Headings in the languages of the guidelines (Annex C). */
export const LANGS = [['de', 'Deutsch'], ['fr', 'Français'], ['it', 'Italiano'], ['rm', 'Rumantsch'], ['en', 'English']];
const WORDS = {
  de: ['Zahlteil', 'Empfangsschein', 'Konto / Zahlbar an', 'Referenz', 'Zusätzliche Informationen', 'Zahlbar durch', 'Zahlbar durch (Name/Adresse)', 'Währung', 'Betrag', 'Annahmestelle', 'Vor der Einzahlung abzutrennen'],
  fr: ['Section paiement', 'Récépissé', 'Compte / Payable à', 'Référence', 'Informations supplémentaires', 'Payable par', 'Payable par (nom/adresse)', 'Monnaie', 'Montant', 'Point de dépôt', 'A détacher avant le versement'],
  it: ['Sezione pagamento', 'Ricevuta', 'Conto / Pagabile a', 'Riferimento', 'Informazioni supplementari', 'Pagabile da', 'Pagabile da (nome/indirizzo)', 'Valuta', 'Importo', 'Punto di accettazione', 'Da staccare prima del versamento'],
  rm: ['Part da pajament', 'Quittanza', 'Conto / Da pajar a', 'Referenza', 'Infurmaziuns supplementaras', 'Da pajar da', 'Da pajar da (num/adressa)', 'Valuta', 'Import', 'Post da recepziun', 'Da distatgar avant che pajar'],
  en: ['Payment part', 'Receipt', 'Account / Payable to', 'Reference', 'Additional information', 'Payable by', 'Payable by (name/address)', 'Currency', 'Amount', 'Acceptance point', 'Separate before paying in'],
};
const KEYS = ['payment', 'receipt', 'account', 'reference', 'info', 'payableBy', 'payableByBlank', 'currency', 'amount', 'acceptance', 'separate'];
export const words = (lang) => Object.fromEntries(KEYS.map((k, i) => [k, (WORDS[lang] || WORDS.de)[i]]));

const ADDRESS = { name: '', street: '', number: '', zip: '', town: '', country: 'CH' };
/** A new QR-bill: the creditor's account and address, and what is left empty is filled in by hand. */
export const newBill = (o = {}) => ({ lang: 'de', account: '', creditor: { ...ADDRESS }, currency: 'CHF', amount: '', debtor: { ...ADDRESS }, reference: '', message: '', billing: '', cut: true, ...o });

// --- Checks -----------------------------------------------------------------------------------------------------------
/** Characters allowed in the Swiss QR Code (4.1.1): Basic Latin, Latin-1 Supplement, Latin Extended-A, Ș ș Ț ț and €. */
export function allowedText(s) {
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (!((c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0x17f) || (c >= 0x218 && c <= 0x21b) || c === 0x20ac)) return false;
  }
  return true;
}
const compact = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();
/** ISO 7064 modulo 97 of a text of digits and letters (A = 10 ... Z = 35). */
function mod97(s) {
  let r = 0;
  for (const ch of s) { const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55); for (const d of v) r = (r * 10 + Number(d)) % 97; }
  return r;
}
export function validIban(iban) {
  const s = compact(iban);
  return /^(CH|LI)\d{2}[0-9A-Z]{17}$/.test(s) && mod97(s.slice(4) + s.slice(0, 4)) === 1;
}
/** A QR-IBAN: its institution identification is 30000 to 31999. */
export const isQrIban = (iban) => { const iid = Number(compact(iban).slice(4, 9)); return iid >= 30000 && iid <= 31999; };
const TABLE = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
/** Check digit of a QR reference: modulo 10 recursive (Annex B). */
export function mod10(digits) { let c = 0; for (const d of digits) c = TABLE[(c + Number(d)) % 10]; return (10 - c) % 10; }
export function validQrReference(ref) { const s = compact(ref); return /^\d{27}$/.test(s) && !/^0+$/.test(s) && mod10(s.slice(0, 26)) === Number(s[26]); }
/** A QR reference from up to 26 digits (an invoice number, for example): filled up with zeros at the front, with its check digit. */
export function qrReference(number) { const d = String(number).replace(/\D/g, '').slice(-26).padStart(26, '0'); return d + mod10(d); }
/** Creditor Reference by ISO 11649: RF, two check digits, up to 21 letters or digits. */
export function validCreditorReference(ref) { const s = compact(ref); return /^RF\d{2}[0-9A-Z]{1,21}$/.test(s) && mod97(s.slice(4) + s.slice(0, 4)) === 1; }
export function creditorReference(text) { const s = compact(text).replace(/[^0-9A-Z]/g, '').slice(0, 21); const c = 98 - mod97(`${s}RF00`); return `RF${String(c).padStart(2, '0')}${s}`; }
/** The kind of reference that goes with the account: QRR, SCOR or NON. */
export const referenceType = (b) => (isQrIban(b.account) ? 'QRR' : compact(b.reference) ? 'SCOR' : 'NON');
/** The amount as it goes into the code ("1949.75"), '' for none, or null if it cannot be one. */
export function amountValue(a) {
  const s = String(a ?? '').replace(/['’\s]/g, '').replace(/,(\d{1,2})$/, '.$1');
  if (!s) return '';
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const v = Number(s);
  return v >= 0.01 && v <= 999999999.99 ? v.toFixed(2) : null;
}
const hasAddress = (a) => !!a && ['name', 'street', 'number', 'zip', 'town'].some((k) => String(a[k] || '').trim());

/** What is wrong with a bill: [{field, text}], empty if it may be paid with. */
export function checkBill(b) {
  const out = []; const bad = (field, text) => out.push({ field, text });
  const iban = compact(b.account);
  if (!iban) bad('account', 'The account (IBAN) is missing.');
  else if (!validIban(iban)) bad('account', 'The IBAN is not valid. Only Swiss and Liechtenstein IBANs (CH, LI) can be used.');
  const address = (a, who, need) => {
    if (!need && !hasAddress(a)) return;
    const len = [['name', 'name', 70], ['street', 'street', 70], ['number', 'building number', 16], ['zip', 'postcode', 16], ['town', 'town', 35]];
    for (const [k, label, max] of len) {
      const v = String(a?.[k] || '').trim();
      if (!v && (k === 'name' || k === 'zip' || k === 'town')) bad(`${who}.${k}`, `The ${label} of ${who === 'creditor' ? 'the account holder' : 'the payer'} is missing.`);
      else if (v.length > max) bad(`${who}.${k}`, `The ${label} can have at most ${max} characters.`);
      else if (!allowedText(v)) bad(`${who}.${k}`, `The ${label} contains characters that a QR-bill cannot carry.`);
    }
    if (!/^[A-Z]{2}$/.test(String(a?.country || ''))) bad(`${who}.country`, 'The country is a code of two letters, for example CH.');
  };
  address(b.creditor, 'creditor', true);
  address(b.debtor, 'debtor', false);
  if (!['CHF', 'EUR'].includes(b.currency)) bad('currency', 'Only CHF and EUR are possible.');
  if (amountValue(b.amount) === null) bad('amount', 'The amount must be between 0.01 and 999 999 999.99, with at most two decimals. Leave it empty to have it filled in by hand.');
  const ref = compact(b.reference);
  if (iban && validIban(iban)) {
    if (isQrIban(iban)) {
      if (b.currency === 'EUR') bad('account', 'A QR-IBAN can only be used for invoices in CHF.');
      if (!validQrReference(ref)) bad('reference', ref ? 'The QR reference is not valid: 27 digits, the last one a check digit.' : 'A QR-IBAN needs a QR reference (27 digits).');
    } else if (ref && !validCreditorReference(ref)) bad('reference', /^\d{27}$/.test(ref) ? 'A QR reference needs a QR-IBAN. With this IBAN, use a reference that starts with RF, or none.' : 'The reference is not valid. With this IBAN it must be a Creditor Reference (RF and two check digits) or empty.');
  }
  const msg = String(b.message || ''); const bill = String(b.billing || '');
  if (msg.length + bill.length > 140) bad('message', 'Additional information and billing information can have at most 140 characters together.');
  if (!allowedText(msg)) bad('message', 'The additional information contains characters that a QR-bill cannot carry.');
  if (bill && (!bill.startsWith('//') || !allowedText(bill))) bad('billing', 'Billing information starts with // and the code of its rules.');
  return out;
}

/** The content of the Swiss QR Code (4.2.2), lines separated by a line feed. */
export function payload(b) {
  const a = (x) => (hasAddress(x) ? ['S', x.name, x.street, x.number, x.zip, x.town, x.country].map((v) => String(v || '').trim()) : ['', '', '', '', '', '', '']);
  const type = referenceType(b); const ref = type === 'NON' ? '' : compact(b.reference);
  const lines = ['SPC', '0200', '1', compact(b.account), ...a(b.creditor), '', '', '', '', '', '', '', amountValue(b.amount) || '', b.currency, ...a(b.debtor), type, ref, String(b.message || '').trim(), 'EPD'];
  if (b.billing) lines.push(b.billing.trim());
  return lines.join('\n');
}

/** The modules of the code: an array of rows of true (dark) and false, smallest version with error correction M. */
export function qrModules(text) {
  const q = qrcode(0, 'M');
  // The code carries UTF-8: the library takes every character of the string as one byte.
  q.addData(String.fromCharCode(...new TextEncoder().encode(text)), 'Byte');
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (__, c) => q.isDark(r, c)));
}

// --- Printing ---------------------------------------------------------------------------------------------------------
const group = (s, first, size) => { const out = [s.slice(0, first)]; for (let i = first; i < s.length; i += size) out.push(s.slice(i, i + size)); return out.filter(Boolean).join(' '); };
export const showAccount = (iban) => group(compact(iban), 4, 4);
export function showReference(b) { const s = compact(b.reference); return referenceType(b) === 'QRR' ? group(s, 2, 5) : group(s, 4, 4); }
export function showAmount(a) { const v = amountValue(a); if (!v) return ''; const [i, d] = v.split('.'); return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${d}`; }
const addressLines = (a) => {
  const street = [a.street, a.number].map((v) => String(v || '').trim()).filter(Boolean).join(' ');
  const town = `${a.country && a.country !== 'CH' ? `${a.country}-` : ''}${String(a.zip || '').trim()} ${String(a.town || '').trim()}`.trim();
  return [String(a.name || '').trim(), street, town].filter(Boolean);
};

const FONT = 'Arial';
/**
 * A text frame of the payment part: blocks of [heading, values], a blank line between them. sizes: [heading, value,
 * line spacing] in points.
 */
function textPart(id, x, y, w, h, blocks, [hs, vs, lead], align = 'left') {
  const lines = []; const paras = [];
  blocks.forEach(([head, values], i) => {
    lines.push(head); paras.push({ size: hs, bold: true, line: (lead / hs) * 100, before: i ? lead : 0 });
    for (const v of values) { lines.push(v); paras.push({ size: vs, bold: false, line: (lead / vs) * 100 }); }
  });
  return { id, type: 'text', x, y, w, h, rot: 0, opacity: 1, text: lines.join('\n'), paras, valign: 'top', auto: false, cols: 1, gap: 0, style: { family: FONT, size: vs, bold: false, italic: false, underline: false, color: '#000000', spacing: 0, outline: null, shadow: null, align, line: 100, before: 0, after: 0, indent: 0, first: 0, list: '', level: 0, hyphens: '', keep: false } };
}
const line = (id, x, y, w, rot, dash = 'solid', strokeW = 0.75) => ({ id, type: 'line', x, y, w, h: 0, rot, opacity: 1, stroke: '#000000', strokeW, dash });
/** A line from (x1, y1) to (x2, y2): a line object turns around its middle. */
const segment = (id, x1, y1, x2, y2, dash, strokeW) => { const len = Math.hypot(x2 - x1, y2 - y1); return line(id, (x1 + x2) / 2 - len / 2, (y1 + y2) / 2, len, (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI, dash, strokeW); };
const rect = (id, x, y, w, h, fill) => ({ id, type: 'shape', shape: 'rect', x, y, w, h, rot: 0, opacity: 1, fill, stroke: null, strokeW: 0, dash: 'solid', radius: 0 });
/** The corner marks of a field to fill in by hand: 3 mm long, 0.75 pt. */
function corners(id, x, y, w, h) {
  const a = 3 * MM; const t = 0.375; const out = [];
  // Each arm reaches over the corner by half the line width, so that the corner is closed.
  for (const [cx, cy, sx, sy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    out.push(segment(`${id}${out.length}`, cx - sx * t, cy, cx + sx * a, cy), segment(`${id}${out.length + 1}`, cx, cy - sy * t, cx, cy + sy * a));
  }
  return out;
}
/** Scissors, drawn with lines and rings, 4 mm long; turned for the line between receipt and payment part. */
function scissors(id, cx, cy, vertical) {
  const p = (x, y) => (vertical ? [cx - y, cy + x] : [cx + x, cy + y]); const u = MM;
  const out = [];
  for (const [k, sy] of [[0, -1], [1, 1]]) {
    const [rx, ry] = p(-1.4 * u, sy * 0.75 * u);
    out.push({ id: `${id}r${k}`, type: 'shape', shape: 'ellipse', x: rx - 0.55 * u, y: ry - 0.55 * u, w: 1.1 * u, h: 1.1 * u, rot: 0, opacity: 1, fill: '#ffffff', stroke: '#000000', strokeW: 0.5, dash: 'solid', radius: 0 });
    const [ax, ay] = p(-0.9 * u, sy * 0.45 * u); const [bx, by] = p(2 * u, -sy * 0.55 * u);
    out.push(segment(`${id}b${k}`, ax, ay, bx, by, 'solid', 0.6));
  }
  return out;
}

/**
 * The parts of the payment part with receipt, as plain objects in page coordinates: at (x, y), normally the bottom of an
 * A4 page. o.valid: the data can be put into a Swiss QR Code (else the place of the code stays empty, see checkBill).
 * shrink: the values of the payment part are set smaller (10, 9 or 8 pt) when they do not fit.
 */
export function billParts(b, x0, y0, id = 'bill', { shrink = 0 } = {}) {
  const w = words(b.lang); const m = (v) => v * MM; const at = (x, y) => [x0 + m(x), y0 + m(y)];
  const parts = []; const add = (o) => { parts.push(o); return o; };
  const amount = showAmount(b.amount); const debtor = hasAddress(b.debtor); const type = referenceType(b);
  const errors = checkBill(b);
  // Receipt: title, information, amount, acceptance point (Style Guide: 6 pt headings, 8 pt values, 9 pt line spacing).
  add(textPart(`${id}:rt`, ...at(5, 5), m(52), m(7), [[w.receipt, []]], [11, 11, 11]));
  const rBlocks = [[w.account, [showAccount(b.account), ...addressLines(b.creditor)]]];
  if (type !== 'NON') rBlocks.push([w.reference, [showReference(b)]]);
  // A payer to fill in by hand: heading and field at the bottom of the section, the other blocks above.
  if (debtor) rBlocks.push([w.payableBy, addressLines(b.debtor)]);
  add(textPart(`${id}:ri`, ...at(5, 12), m(52), m(debtor ? 56 : 28), rBlocks, [6, 8, 9]));
  if (!debtor) { add(textPart(`${id}:rq`, ...at(5, 40.5), m(52), m(3.5), [[w.payableByBlank, []]], [6, 8, 9])); parts.push(...corners(`${id}:rd`, ...at(5, 44), m(52), m(20))); }
  // Style Guide: the field for the amount stands beside the headings, at the right edge of the receipt.
  add(textPart(`${id}:ra`, ...at(5, 68), m(12.5), m(14), [[w.currency, [b.currency]]], [6, 8, 11]));
  add(textPart(`${id}:rb`, ...at(17.5, 68), m(39.5), m(14), [[w.amount, amount ? [amount] : []]], [6, 8, 11]));
  if (!amount) parts.push(...corners(`${id}:rm`, ...at(27, 68), m(30), m(10)));
  add(textPart(`${id}:rp`, ...at(5, 82), m(52), m(18), [[w.acceptance, []]], [6, 6, 8], 'right'));
  // Payment part: title, code, amount, information (8 pt headings, 10 pt values, 11 pt line spacing).
  add(textPart(`${id}:pt`, ...at(67, 5), m(46), m(7), [[w.payment, []]], [11, 11, 11]));
  if (!errors.length) {
    const [qx, qy] = at(67, 17);
    add({ id: `${id}:qr`, type: 'qr', x: qx, y: qy, w: m(46), h: m(46), rot: 0, opacity: 1, cells: qrModules(payload(b)) });
    // The Swiss cross: 7 x 7 mm, white border, black square, white cross (proportions of the Swiss flag).
    const [cx, cy] = at(90, 40); const s = m(7); const k = m(6); const u = k / 32;
    add(rect(`${id}:c0`, cx - s / 2, cy - s / 2, s, s, '#ffffff'));
    add(rect(`${id}:c1`, cx - k / 2, cy - k / 2, k, k, '#000000'));
    add(rect(`${id}:c2`, cx - 3 * u, cy - 10 * u, 6 * u, 20 * u, '#ffffff'));
    add(rect(`${id}:c3`, cx - 10 * u, cy - 3 * u, 20 * u, 6 * u, '#ffffff'));
  }
  add(textPart(`${id}:pa`, ...at(67, 68), m(15), m(22), [[w.currency, [b.currency]]], [8, 10, 13]));
  add(textPart(`${id}:pb`, ...at(82, 68), m(31), m(22), [[w.amount, amount ? [amount] : []]], [8, 10, 13]));
  // The field for the amount reaches from beside the currency to the information section (Style Guide).
  if (!amount) parts.push(...corners(`${id}:pm`, ...at(78, 72), m(40), m(15)));
  const pBlocks = [[w.account, [showAccount(b.account), ...addressLines(b.creditor)]]];
  if (type !== 'NON') pBlocks.push([w.reference, [showReference(b)]]);
  const info = [String(b.message || '').trim(), String(b.billing || '').trim()].filter(Boolean);
  if (info.length) pBlocks.push([w.info, info]);
  if (debtor) pBlocks.push([w.payableBy, addressLines(b.debtor)]);
  const size = [[8, 10, 11], [7, 9, 10], [6, 8, 9]][Math.min(2, shrink)];
  add(textPart(`${id}:pi`, ...at(118, 5), m(87), m(debtor ? 85 : 51), pBlocks, size));
  if (!debtor) { add(textPart(`${id}:pq`, ...at(118, 56.5), m(87), m(4.5), [[w.payableByBlank, []]], size)); parts.push(...corners(`${id}:pd`, ...at(118, 61), m(65), m(25))); }
  // Lines along which the parts are cut off, with scissors (3.7): for a PDF or plain paper. Not on perforated paper.
  if (b.cut) {
    parts.push(line(`${id}:l0`, x0, y0, m(210), 0, 'dash', 0.5));
    const [vx, vy] = at(62, 52.5); parts.push({ ...line(`${id}:l1`, vx - m(52.5), vy, m(105), 90, 'dash', 0.5) });
    parts.push(...scissors(`${id}:s0`, ...at(9, 0), false), ...scissors(`${id}:s1`, ...at(62, 9), true));
  }
  return { parts, errors };
}
