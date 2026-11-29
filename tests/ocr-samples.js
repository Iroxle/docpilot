'use strict';
/**
 * Test collection for text recognition in images: invented flyers, newspaper articles, screenshots and phone photos
 * with known font, size and colour. All names, places, prices and dates are invented.
 *
 * Each sample is drawn in the app (canvas, installed fonts) at its own resolution. Sizes are in image pixels.
 * runs: one paragraph each, { text (lines separated by \n), font, px, bold, italic, color, x, y (first baseline), lh,
 * edit: [old word, new word] (the word that is changed to check that the edited spot cannot be seen), or resize: factor
 * (the size is changed instead: 0.7 smaller, 1.3 larger), shadow: { dx, dy, color, blur } (a drop shadow of the letters
 * and their outline), outline: { width, color } (a band of this width around the letters) }.
 * bg: background ({ solid }, { gradient: [colors...], dir: 'v' | 'h' | 'd' }, { paper }, { texture }, { scene } like a
 * photo, { stripes: [a, b], period }, { dots: [background, dot], period, r }). shapes: other things in the picture
 * ({ name, x, y, w, h } or { circle, x, y, r }, with color). photo: applied after drawing, like a picture taken with a
 * phone (slight perspective, uneven light, noise, blur, JPEG).
 * Only faces that exist as their own file are used (no bold or italic made up by the browser).
 * Samples whose font is not installed (e.g. Windows fonts on a Mac) are skipped and listed in the report; the fonts
 * that come with DocPilot (assets/fonts) are loaded into the page for drawing (see bundledFaces in ocr-bench.js).
 */
const SAMPLES = [
  {
    id: 'flyer-bakery', kind: 'flyer', w: 1240, h: 900, bg: { solid: '#f6e7c8' },
    runs: [
      { text: 'Herbstmarkt Lindenhof', font: 'Century Gothic', px: 76, bold: true, color: '#7a2318', x: 80, y: 150, edit: ['Lindenhof', 'Birkenweg'] },
      { text: 'Frisches Brot, Kürbissuppe und Musik\nim Innenhof der alten Mühle.', font: 'Candara', px: 40, color: '#3b2a1e', x: 80, y: 260, lh: 52, edit: ['Musik', 'Tanz'] },
      { text: 'Samstag, 14. Oktober, 10 bis 17 Uhr', font: 'Candara', px: 40, bold: true, color: '#7a2318', x: 80, y: 420, edit: ['Samstag', 'Sonntag'] },
      { text: 'Eintritt frei · Kinderecke · Apfelpresse', font: 'Century Gothic', px: 34, bold: true, color: '#3b2a1e', x: 80, y: 520, edit: ['Kinderecke', 'Bastelecke'] },
    ],
  },
  {
    id: 'flyer-concert', kind: 'flyer', w: 1240, h: 900, bg: { gradient: ['#123a63', '#2e7fb8'], dir: 'v' },
    runs: [
      { text: 'Sommernacht am See', font: 'Bahnschrift', px: 84, color: '#ffffff', x: 70, y: 160, edit: ['Sommernacht', 'Mondnacht'] },
      { text: 'Open-Air-Konzert mit dem Orchester Talweid', font: 'Segoe UI Semibold', px: 38, color: '#e8f2fa', x: 70, y: 260, edit: ['Orchester', 'Ensemble'] },
      { text: 'Freitag, 21. Juni, ab 19.30 Uhr\nTickets ab 25 Franken an der Abendkasse', font: 'Segoe UI', px: 34, color: '#ffffff', x: 70, y: 360, lh: 46, edit: ['Abendkasse', 'Tageskasse'] },
    ],
  },
  {
    id: 'newspaper-serif', kind: 'newspaper', w: 1400, h: 1100, bg: { paper: '#f3f0e8' },
    runs: [
      { text: 'Neue Brücke verbindet zwei Quartiere', font: 'Georgia', px: 64, bold: true, color: '#111111', x: 70, y: 120, edit: ['Brücke', 'Strasse'] },
      { text: 'Nach drei Jahren Bauzeit ist die Fussgänger-\nbrücke über den Fluss eröffnet worden. Die\nGemeinde rechnet mit täglich rund 4000\nPassanten und weniger Verkehr im Zentrum.', font: 'Times New Roman', px: 36, color: '#1a1a1a', x: 70, y: 220, lh: 44, edit: ['Gemeinde', 'Stadt'] },
      { text: 'Die Kosten lagen mit 12,4 Millionen\nFranken leicht unter dem Budget. Am\nEröffnungsfest spielte die Musikschule.', font: 'Times New Roman', px: 36, color: '#1a1a1a', x: 740, y: 220, lh: 44, edit: ['Musikschule', 'Stadtmusik'] },
      { text: 'Von unserer Korrespondentin', font: 'Times New Roman', px: 30, italic: true, color: '#333333', x: 70, y: 470, edit: ['unserer', 'einer'] },
    ],
  },
  {
    id: 'newspaper-modern', kind: 'newspaper', w: 1400, h: 1000, bg: { paper: '#fbfaf7' },
    runs: [
      { text: 'Wetter: Föhn bringt warme Tage', font: 'Franklin Gothic Medium', px: 60, color: '#0d2a40', x: 70, y: 120, edit: ['warme', 'milde'] },
      { text: 'Bis Mitte Woche bleibt es sonnig und mild.\nIn den Alpentälern weht kräftiger Südwind,\nam Wochenende ziehen Wolken auf.', font: 'Constantia', px: 34, color: '#222222', x: 70, y: 220, lh: 44, edit: ['sonnig', 'heiter'] },
      { text: 'Höchstwerte 19 bis 23 Grad', font: 'Corbel', px: 34, bold: true, color: '#0d2a40', x: 70, y: 400, edit: ['Grad', 'Celsius'] },
    ],
  },
  {
    id: 'screenshot-light', kind: 'screenshot', w: 820, h: 300, bg: { solid: '#ffffff' },
    runs: [
      { text: 'Einstellungen speichern', font: 'Segoe UI', px: 20, bold: true, color: '#1b1b1b', x: 24, y: 44, edit: ['speichern', 'sichern'] },
      { text: 'Die Änderungen gelten ab dem nächsten Start.\nOffene Dokumente bleiben unverändert.', font: 'Segoe UI', px: 15, color: '#333333', x: 24, y: 84, lh: 21, edit: ['nächsten', 'folgenden'] },
      { text: 'Pfad: C:\\Daten\\Projekte\\Beispiel', font: 'Consolas', px: 14, color: '#5a5a5a', x: 24, y: 150, edit: ['Beispiel', 'Vorlage'] },
    ],
  },
  {
    id: 'screenshot-dark', kind: 'screenshot', w: 820, h: 260, bg: { solid: '#1f2328' },
    runs: [
      { text: 'Neue Nachricht von Team Nordlicht', font: 'Calibri', px: 20, bold: true, color: '#f0f0f0', x: 24, y: 42, edit: ['Nordlicht', 'Sonnenblick'] },
      { text: 'Treffen am Dienstag um 14 Uhr im Raum B2.\nBitte bringt die Entwürfe mit.', font: 'Calibri', px: 16, color: '#d6d6d6', x: 24, y: 80, lh: 22, edit: ['Dienstag', 'Mittwoch'] },
      { text: 'Gesendet vor 5 Minuten', font: 'Verdana', px: 12, color: '#9aa4ad', x: 24, y: 140, edit: ['Minuten', 'Stunden'] },
    ],
  },
  {
    id: 'letter-garamond', kind: 'print', w: 1300, h: 800, bg: { paper: '#fdfcf8' },
    runs: [
      { text: 'Einladung zur Vernissage', font: 'Garamond', px: 58, bold: true, color: '#202020', x: 80, y: 120, edit: ['Vernissage', 'Lesung'] },
      { text: 'Wir freuen uns, Sie zur Ausstellung „Licht\nund Schatten“ im Atelier am Mühlebach\neinzuladen. Ein Apéro wird offeriert.', font: 'Garamond', px: 40, color: '#202020', x: 80, y: 220, lh: 52, edit: ['Atelier', 'Kunsthaus'] },
      { text: 'Mit herzlichen Grüssen', font: 'Garamond', px: 40, italic: true, color: '#202020', x: 80, y: 420, edit: ['herzlichen', 'freundlichen'] },
    ],
  },
  {
    id: 'poster-slab', kind: 'flyer', w: 1240, h: 820, bg: { texture: '#e9eef2' },
    runs: [
      { text: 'FLOHMARKT', font: 'Rockwell', px: 110, bold: true, color: '#c0392b', x: 70, y: 170, edit: ['FLOHMARKT', 'TAUSCHTAG'] },
      { text: 'Festsaal Grünwies, Sonntag 9 bis 15 Uhr', font: 'Tw Cen MT', px: 46, color: '#1d2b36', x: 70, y: 270, edit: ['Sonntag', 'Samstag'] },
      { text: 'Standplätze gratis, Anmeldung erwünscht', font: 'Tw Cen MT', px: 40, italic: true, color: '#1d2b36', x: 70, y: 350, edit: ['gratis', 'günstig'] },
    ],
  },
  {
    id: 'menu-palatino', kind: 'print', w: 1200, h: 800, bg: { paper: '#fffdf6' },
    runs: [
      { text: 'Tagesmenü', font: 'Palatino Linotype', px: 64, bold: true, color: '#5b3a1a', x: 80, y: 120, edit: ['Tagesmenü', 'Mittagstisch'] },
      { text: 'Gemüsesuppe mit Kräutern\nRisotto mit Pilzen und Parmesan\nZitronentarte', font: 'Palatino Linotype', px: 40, color: '#2a2a2a', x: 80, y: 220, lh: 56, edit: ['Pilzen', 'Spargel'] },
      { text: 'CHF 24.50', font: 'Book Antiqua', px: 44, color: '#5b3a1a', x: 80, y: 430, edit: ['24.50', '26.80'] },
    ],
  },
  {
    id: 'screenshot-web', kind: 'screenshot', w: 900, h: 280, bg: { solid: '#f7f9fb' },
    runs: [
      { text: 'Bestellung bestätigt', font: 'Arial', px: 22, bold: true, color: '#0b6e4f', x: 24, y: 44, edit: ['bestätigt', 'erhalten'] },
      { text: 'Ihre Bestellnummer lautet 2048-77.\nDie Lieferung erfolgt in zwei bis drei Tagen.', font: 'Tahoma', px: 15, color: '#2b2b2b', x: 24, y: 84, lh: 22, edit: ['Lieferung', 'Zustellung'] },
      { text: 'Fragen? Schreiben Sie uns.', font: 'Trebuchet MS', px: 15, color: '#2b2b2b', x: 24, y: 150, edit: ['Fragen', 'Hinweise'] },
    ],
  },
  // Fonts that come with DocPilot (assets/fonts), so these samples also run on a Mac. Weights other than regular and
  // bold are families of their own, as in Word ("Montserrat SemiBold").
  {
    id: 'flyer-yoga', kind: 'flyer', w: 1240, h: 880, bg: { solid: '#eef5f1' },
    runs: [
      { text: 'Yoga im Park', font: 'Montserrat SemiBold', px: 84, color: '#1f5f57', x: 80, y: 150, edit: ['Park', 'Garten'] },
      { text: 'Jeden Mittwoch um 18 Uhr auf der Wiese\nbeim Rosengarten. Matten bitte mitbringen.', font: 'Montserrat Light', px: 38, color: '#28332f', x: 80, y: 260, lh: 54, edit: ['Mittwoch', 'Donnerstag'] },
      { text: 'Kostenlos und für alle Niveaus', font: 'Montserrat', px: 36, bold: true, color: '#1f5f57', x: 80, y: 430, edit: ['Kostenlos', 'Gratis'] },
    ],
  },
  {
    id: 'poster-festival', kind: 'flyer', w: 1240, h: 820, bg: { gradient: ['#2b1055', '#7597de'], dir: 'v' },
    runs: [
      { text: 'STADTFEST 2026', font: 'Bebas Neue', px: 140, color: '#ffffff', x: 70, y: 180, edit: ['STADTFEST', 'DORFFEST'] },
      { text: 'Drei Tage Musik, Essen und Markt', font: 'Oswald', px: 48, color: '#ffe9a8', x: 70, y: 280, edit: ['Markt', 'Kunst'] },
      { text: 'Freitag bis Sonntag auf dem Kirchplatz', font: 'Raleway', px: 40, color: '#ffffff', x: 70, y: 370, edit: ['Kirchplatz', 'Marktplatz'] },
    ],
  },
  {
    id: 'menu-bistro', kind: 'print', w: 1200, h: 820, bg: { paper: '#fbf7ee' },
    runs: [
      { text: 'Bistro Seeblick', font: 'Playfair Display', px: 74, bold: true, color: '#3b2314', x: 80, y: 130, edit: ['Seeblick', 'Uferweg'] },
      { text: 'Kürbissuppe mit gerösteten Kernen\nFelchenfilet mit Kräuterbutter\nSchokoladenmousse', font: 'Merriweather', px: 34, color: '#2a2a2a', x: 80, y: 230, lh: 54, edit: ['Kräuterbutter', 'Zitronenbutter'] },
      { text: 'Täglich ab 11.30 Uhr', font: 'Playfair Display', px: 42, italic: true, color: '#3b2314', x: 80, y: 440, edit: ['Täglich', 'Werktags'] },
    ],
  },
  {
    id: 'invite-garden', kind: 'print', w: 1200, h: 800, bg: { solid: '#fff8f1' },
    runs: [
      { text: 'Gartenfest', font: 'Dancing Script', px: 116, bold: true, color: '#8c2f5a', x: 80, y: 170, edit: ['Gartenfest', 'Sommerfest'] },
      { text: 'Samstag, 6. Juni, ab 15 Uhr\nim Garten hinter dem Gemeindehaus', font: 'Nunito', px: 38, color: '#333333', x: 80, y: 280, lh: 54, edit: ['Samstag', 'Sonntag'] },
      { text: 'Bitte gebt bis Ende Mai Bescheid', font: 'Nunito SemiBold', px: 34, color: '#8c2f5a', x: 80, y: 420, edit: ['Ende', 'Mitte'] },
    ],
  },
  {
    id: 'flyer-course', kind: 'flyer', w: 1240, h: 820, bg: { solid: '#ffffff' },
    runs: [
      { text: 'Programmierkurs für Kinder', font: 'Poppins SemiBold', px: 66, color: '#3d2c8d', x: 70, y: 140, edit: ['Kinder', 'Jugendliche'] },
      { text: 'In vier Nachmittagen zur ersten eigenen App.\nLaptops stellen wir zur Verfügung.', font: 'Open Sans', px: 34, color: '#333333', x: 70, y: 240, lh: 48, edit: ['vier', 'fünf'] },
      { text: 'Anmeldung bis 30. April', font: 'Poppins', px: 38, bold: true, color: '#3d2c8d', x: 70, y: 380, edit: ['April', 'Mai'] },
    ],
  },
  // Editing on difficult backgrounds: text made smaller (the freed area must show the background), larger (it must not
  // cover anything) or changed, on gradients, a photo and patterns. Fonts that also exist on a Mac.
  {
    id: 'edit-gradient', kind: 'edit', w: 1240, h: 820, bg: { gradient: ['#0f3057', '#00587a', '#7fb7be'], dir: 'v' },
    runs: [
      { text: 'Frühlingsfest im Park', font: 'Georgia', px: 80, bold: true, color: '#ffffff', x: 70, y: 150, resize: 0.7 },
      { text: 'Musik, Spiele und Essen für alle', font: 'Arial', px: 40, color: '#f2f2f2', x: 70, y: 250, resize: 1.3 },
      { text: 'Samstag, 18. April ab 11 Uhr', font: 'Verdana', px: 34, color: '#ffffff', x: 70, y: 430, edit: ['Samstag', 'Sonntag'] },
    ],
  },
  {
    id: 'edit-gradient-h', kind: 'edit', w: 1240, h: 700, bg: { gradient: ['#ff9a3c', '#c8366f'], dir: 'h' },
    runs: [
      { text: 'Sonderangebot', font: 'Arial', px: 90, bold: true, color: '#ffffff', x: 70, y: 170, resize: 0.65 },
      { text: 'Nur diese Woche: alle Pflanzen günstiger', font: 'Trebuchet MS', px: 38, color: '#ffffff', x: 70, y: 290, resize: 1.2 },
    ],
  },
  {
    id: 'edit-photo', kind: 'edit', w: 1240, h: 820, bg: { scene: true, seed: 4 },
    runs: [
      { text: 'Wanderung zum Bergsee', font: 'Arial', px: 72, bold: true, color: '#ffffff', x: 70, y: 130, resize: 0.7 },
      { text: 'Treffpunkt beim Bahnhof', font: 'Verdana', px: 44, bold: true, color: '#ffffff', x: 70, y: 640, resize: 1.25 },
      { text: 'Anmeldung bis Freitag', font: 'Verdana', px: 36, bold: true, color: '#ffffff', x: 70, y: 740, edit: ['Freitag', 'Montag'] },
    ],
  },
  {
    id: 'edit-stripes', kind: 'edit', w: 1240, h: 760, bg: { stripes: ['#f4f1e8', '#ddd5c0'], period: 18 },
    runs: [
      { text: 'Grosser Ausverkauf', font: 'Georgia', px: 76, bold: true, color: '#2b2b2b', x: 70, y: 150, resize: 0.7 },
      { text: 'Alles muss raus, solange Vorrat', font: 'Arial', px: 40, color: '#2b2b2b', x: 70, y: 260, resize: 1.25 },
      { text: 'Montag bis Samstag', font: 'Verdana', px: 32, color: '#2b2b2b', x: 70, y: 420, edit: ['Montag', 'Dienstag'] },
    ],
  },
  {
    id: 'edit-dots', kind: 'edit', w: 1240, h: 700, bg: { solid: '#fde9ef', dots: ['#fde9ef', '#f4b9ca'], period: 24, r: 6 },
    runs: [
      { text: 'Kindergeburtstag', font: 'Trebuchet MS', px: 80, bold: true, color: '#5a1f33', x: 70, y: 160, resize: 0.7 },
      { text: 'Wir feiern im Garten', font: 'Georgia', px: 44, color: '#5a1f33', x: 70, y: 280, resize: 1.3 },
    ],
  },
  {
    // Larger text that would run into the logo on the right and into the paragraph below.
    id: 'edit-crowded', kind: 'edit', w: 1240, h: 800, bg: { solid: '#ffffff' },
    shapes: [{ name: 'logo', x: 820, y: 55, w: 120, h: 95, color: '#0e7c86' }],
    runs: [
      { text: 'Jahresbericht 2025', font: 'Arial', px: 64, bold: true, color: '#1d2b36', x: 70, y: 120, resize: 1.5 },
      { text: 'Zusammenfassung der wichtigsten Zahlen\nund Ereignisse des Jahres', font: 'Georgia', px: 30, color: '#333333', x: 70, y: 190, lh: 40, resize: 0.8 },
    ],
  },
  // Text with a shadow or an outline: DocPilot finds the effects, removes them with the letters and gives the new text
  // the same ones. One paragraph per sample has none (to see that none are found where there are none).
  {
    id: 'fx-poster', kind: 'edit', w: 1240, h: 760, bg: { solid: '#1d3557' },
    runs: [
      { text: 'Sommerfest 2026', font: 'Impact', px: 96, color: '#ffffff', x: 70, y: 150, outline: { width: 5, color: '#000000' }, edit: ['2026', '2027'] },
      { text: 'Eintritt frei', font: 'Verdana', px: 54, bold: true, color: '#ffd400', x: 70, y: 300, shadow: { dx: 4, dy: 4, color: '#000000' }, edit: ['frei', 'gratis'] },
      { text: 'Musik und Grill ab 17 Uhr', font: 'Arial', px: 36, color: '#f1faee', x: 70, y: 420, edit: ['Grill', 'Tanz'] },
    ],
  },
  {
    id: 'fx-flyer', kind: 'edit', w: 1240, h: 760, bg: { gradient: ['#fff1d6', '#ffd29d'], dir: 'v' },
    runs: [
      { text: 'Grosser Flohmarkt', font: 'Georgia', px: 80, bold: true, color: '#c0392b', x: 70, y: 150, shadow: { dx: 5, dy: 5, color: '#8c8c8c' }, resize: 0.8 },
      { text: 'Jeden Samstag', font: 'Verdana', px: 50, bold: true, color: '#ffffff', x: 70, y: 280, outline: { width: 3, color: '#1d3557' }, shadow: { dx: 4, dy: 4, color: '#1d3557' }, edit: ['Samstag', 'Sonntag'] },
      { text: 'Auf dem Schulhausplatz', font: 'Trebuchet MS', px: 38, color: '#3d2c1e', x: 70, y: 400, edit: ['Schulhausplatz', 'Marktplatz'] },
    ],
  },
  {
    id: 'fx-sale', kind: 'edit', w: 1240, h: 700, bg: { solid: '#ffffff' },
    runs: [
      { text: 'SALE 50%', font: 'Arial Black', px: 110, color: '#e63946', x: 70, y: 170, outline: { width: 4, color: '#ffd166' }, shadow: { dx: 6, dy: 6, color: '#333333' }, edit: ['50%', '70%'] },
      { text: 'Nur heute im Laden', font: 'Segoe UI', px: 52, bold: true, color: '#1d3557', x: 70, y: 320, shadow: { dx: 5, dy: 5, color: '#9aa5b1', blur: 4 }, edit: ['heute', 'morgen'] },
      { text: 'Solange Vorrat', font: 'Georgia', px: 40, color: '#444444', x: 70, y: 440, edit: ['Vorrat', 'Lager'] },
    ],
  },
  {
    // In fonts that come with DocPilot (also on a Mac), like the app test.
    id: 'fx-banner', kind: 'edit', w: 1240, h: 600, bg: { solid: '#1d3557' },
    runs: [
      { text: 'Sommerfest 2027', font: 'Poppins', px: 96, bold: true, color: '#ffffff', x: 70, y: 170, outline: { width: 5, color: '#000000' }, edit: ['2027', '2028'] },
      { text: 'Eintritt frei', font: 'Montserrat', px: 60, bold: true, color: '#ffd400', x: 70, y: 330, shadow: { dx: 5, dy: 5, color: '#000000' }, edit: ['frei', 'gratis'] },
    ],
  },
  {
    id: 'fx-photo', kind: 'edit', w: 1240, h: 820, bg: { scene: true, seed: 9 },
    runs: [
      { text: 'Ausflug ins Grüne', font: 'Impact', px: 90, color: '#ffffff', x: 70, y: 150, outline: { width: 5, color: '#000000' }, edit: ['Grüne', 'Blaue'] },
      { text: 'Treffpunkt beim See', font: 'Verdana', px: 48, bold: true, color: '#ffffff', x: 70, y: 700, shadow: { dx: 3, dy: 3, color: '#000000' }, edit: ['See', 'Hafen'] },
    ],
  },
  { id: 'photo-flyer', kind: 'photo', base: 'flyer-bakery', photo: { seed: 7, tilt: 0.012, light: 0.22, noise: 6, blur: 0.8, jpeg: 0.82 } },
  { id: 'photo-newspaper', kind: 'photo', base: 'newspaper-serif', photo: { seed: 11, tilt: 0.01, light: 0.28, noise: 7, blur: 0.9, jpeg: 0.8 } },
  { id: 'photo-menu', kind: 'photo', base: 'menu-palatino', photo: { seed: 5, tilt: 0.008, light: 0.25, noise: 6, blur: 0.8, jpeg: 0.8 } },
  // A sheet photographed on a table with a phone: turned, in perspective, with the wood around it, light falling off and
  // a soft shadow across it. camera: how the sheet lies in front of the camera (degrees: pitch = top edge away from the
  // camera, yaw = turned to the side, roll = turned in the picture; f: focal length in pixels; cover: share of the photo's
  // width the sheet takes); the corners in the photo follow from it (see projectSheet).
  { id: 'table-flyer', kind: 'table', base: 'flyer-bakery', table: { seed: 3, W: 1600, H: 1200, camera: { f: 1500, pitch: 18, yaw: -6, roll: 3, cover: 0.74 }, wood: ['#8a6a4a', '#6f5336'], light: 0.22, shadow: 0.3, noise: 5, blur: 0.7, jpeg: 0.85 } },
  { id: 'table-menu', kind: 'table', base: 'menu-bistro', table: { seed: 8, W: 1600, H: 1200, camera: { f: 1400, pitch: 28, yaw: 4, roll: -2, cover: 0.72 }, wood: ['#b9b2a8', '#a59d92'], light: 0.25, shadow: 0.25, noise: 6, blur: 0.8, jpeg: 0.85 } },
  { id: 'table-course', kind: 'table', base: 'flyer-course', table: { seed: 13, W: 1600, H: 1200, camera: { f: 1600, pitch: 22, yaw: 12, roll: -5, cover: 0.7 }, wood: ['#4b3b2f', '#3a2d24'], light: 0.2, shadow: 0.3, noise: 5, blur: 0.7, jpeg: 0.85 } },
  { id: 'table-newspaper', kind: 'table', base: 'newspaper-serif', table: { seed: 21, W: 1600, H: 1300, camera: { f: 1500, pitch: 15, yaw: -3, roll: 2, cover: 0.8 }, wood: ['#9c7b55', '#83663f'], light: 0.25, shadow: 0.2, noise: 6, blur: 0.8, jpeg: 0.85 } },
];

/**
 * Corners (top left, top right, bottom right, bottom left) in the photo of a sheet w x h seen by a camera (see the
 * table samples): the sheet is turned in its plane (roll), tilted (pitch, yaw), placed so that it takes `cover` of the
 * photo's width, and projected with focal length f around the middle of the photo.
 */
function projectSheet(w, h, W, H, c) {
  const rad = Math.PI / 180;
  const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => {
    const cr = Math.cos(c.roll * rad); const sr = Math.sin(c.roll * rad);
    let X = x * cr - y * sr; let Y = x * sr + y * cr; let Z = 0;
    const cp = Math.cos(c.pitch * rad); const sp = Math.sin(c.pitch * rad);
    [Y, Z] = [Y * cp - Z * sp, Y * sp + Z * cp];
    const cy = Math.cos(c.yaw * rad); const sy = Math.sin(c.yaw * rad);
    [X, Z] = [X * cy + Z * sy, -X * sy + Z * cy];
    return [X, Y, Z];
  });
  // Distance at which the sheet takes `cover` of the photo's width.
  const dist = (c.f * w) / (c.cover * W);
  return pts.map(([X, Y, Z]) => [W / 2 + (c.f * X) / (dist - Z), H / 2 + (c.f * Y) / (dist - Z)]);
}

/** Full sample definitions (photos take the drawing of their base sample). */
function samples() {
  const byId = new Map(SAMPLES.map((s) => [s.id, s]));
  return SAMPLES.map((s) => {
    if (!s.base) return s;
    const base = byId.get(s.base);
    const table = s.table && { ...s.table, corners: s.table.corners || projectSheet(base.w, base.h, s.table.W, s.table.H, s.table.camera) };
    return { ...base, id: s.id, kind: s.kind, photo: s.photo, table };
  });
}

module.exports = { samples };
