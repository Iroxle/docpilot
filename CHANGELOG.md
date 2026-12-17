# Changelog

All notable changes to DocPilot are listed here, newest first.

## 1.5.0 (2026-12-17)

### Changed

- **A plainer look.** The home page starts with a short header and the main actions (Open file, Create PDF, Combine
  files, New design); files can still be dropped anywhere in the window. The recent files come first, then the tools,
  then Studio. All tool symbols are in one color instead of a color per group, buttons and panels have smaller
  rounded corners and lighter shadows, and the home page no longer fades in.

## 1.4.0 (2026-12-16)

### New

- **DocPilot Studio: design your own documents.** A new area for flyers, posters, cards and letters, offline like
  everything in DocPilot. "New design" (home page, File menu, Ctrl+N) starts with A3 to A6, Letter, business card, DL
  card, label, square or your own size, with bleed. On the page: text frames, images, shapes and lines; move, resize,
  turn, crop, align and distribute them, with guides, grid and snapping. Layers can be ordered, named, locked and
  hidden; objects can be grouped. Several pages, undo and redo.
- **A design is a normal PDF.** Every PDF program shows and prints it. Opened in DocPilot, it can be edited further in
  Studio; the home page marks such files with a pen. "Open as PDF" makes a copy to comment, sign or protect.
- **Text in DocPilot Studio.** Single words and paragraphs can have their own look. Paragraph and character styles are
  defined once; a change reaches all text that uses them. Text frames can have columns, and long text goes on in other
  frames and on new pages (the red mark at the corner of a full frame). Lists with bullets, dashes or numbers on several
  levels, words divided at the end of a line (German, English), headings that stay with their text, shadow and outline.
- **Templates in DocPilot Studio.** Ten templates of our own: flyer, poster, invitation, menu, letter, invoice with QR-bill,
  certificate, business card, label and social media picture, with sample texts in German or English and eight color
  palettes. The home page shows them; another palette can be chosen for an open design at any time.
- **Swiss QR-bill.** The payment part with receipt by the current rules of SIX (version 2.4): account, address, amount,
  QR reference or Creditor Reference, additional information, payer, in German, French, Italian, Romansh or English.
  DocPilot checks the details as they are typed (check digits, which account goes with which reference, allowed
  characters) and draws the Swiss QR Code only when they are complete. Amount and payer can be left empty to be filled
  in by hand. The next QR-bill starts with the same account holder.
- **Check for print in DocPilot Studio.** "Check" lists what a print shop would complain about or what would look
  wrong after cutting: text that does not fit into its frame, text at or over the edge of the page, colors and
  pictures that end at the edge instead of going on into the bleed, pictures with too few pixels for their size, fonts
  that are not installed, characters a font does not have, very thin lines and very small text, and a QR-bill that is
  not complete. A click on a point shows the object on the page.
- **Export from DocPilot Studio.** "Export" makes a **PDF for print** (with bleed and trim marks, black text and the
  QR code in black ink only, without the design data), a **PDF** to send or put online, or the pages as **PNG** or
  **JPEG** pictures at 72 to 600 dpi, with or without the bleed. Before exporting, DocPilot checks the design and asks
  if something should be fixed first.
- **Note about new versions.** When a newer version of DocPilot is out, a small note appears in the title bar, next to
  Open and Preferences ("Version 1.4.1 available"). A click opens the download page; the × hides the note until the
  version after it. There is no window and nothing is downloaded or installed by itself. DocPilot asks at startup, at
  most once a day, and sends nothing about you or your documents. "Check for updates" (Help menu, on a Mac in the
  DocPilot menu, and in the command search) asks right away; Preferences > General can turn the note off.

### Fixed

- **Smaller downloads.** In 1.3.0, the fonts that come with DocPilot were packed into the app twice. Now they are in
  it once: the downloads are about 6 to 13 MB smaller (depending on the file), and the installed app takes 27 MB less space.

## 1.3.0 (2026-11-29)

### New

- **Open images like PDFs.** PNG, JPEG, WebP and TIFF images (also TIFF files with several pages and fax TIFFs), as
  well as GIF and BMP, open with Open (Ctrl+O), a double-click, "Open with" and drag and drop. Their text is
  recognized right away and can be edited. **Save** writes the image again, in its own format and at its own
  resolution, with comments and stamps drawn in (GIF and BMP as PNG under a new name); **Save as** also offers PDF
  (keeps the recognized text) and the other image formats. Several pages are saved as one TIFF, or as one image per
  page in the other formats.
- **HEIC photos from an iPhone** open the same way. DocPilot uses the operating system to read them (on Windows the
  "HEIF Image Extensions" and "HEVC Video Extensions" from the Microsoft Store, on a Mac nothing extra) and turns them
  upright as the camera recorded them. After editing they are saved as JPEG next to the photo; the photo itself stays.
- **The font of text in images is recognized much better.** Instead of about a dozen common fonts, DocPilot compares
  all installed fonts with the letters in the image (their shape, proportions, stroke weight and slant), for each
  paragraph, including bold and italic. When you edit recognized text, the three best-fitting fonts appear to choose
  from; pointing at one shows the paragraph in that font right in the image.
- **No more patches where text in an image was changed.** When text in a picture is edited, made smaller or larger,
  the spot of the old letters is filled with the background as it continues: gradients run through smoothly, and
  stripes, dots, grain and the texture of a photo are carried on from nearby instead of a flat patch of color. If a
  spot still might show, DocPilot says so.
- **Larger text without damage.** Text that grows wraps before the next thing beside it (another paragraph, a picture,
  a logo, a line) instead of running into it, also in newspaper columns. If it still covers something, DocPilot warns
  right away (Ctrl+Z undoes it). While a paragraph is selected, dashed guide lines show how much free space there is
  around it, and the input field turns orange as soon as the text runs beyond it.
- **Show original.** A switch in the bar of "Edit PDF" (also under View, in the command search and with Ctrl+Shift+O)
  shows the document as it was opened, with the spots that changed since framed; editing pauses until you switch
  back. The frames are also shown while "Edit PDF" is open; they appear only on the screen, never in the file or the
  printout. Every change can still be undone with Ctrl+Z (⌘Z on a Mac), and the frames follow undo and redo. Pages
  that were moved, deleted or added since are taken into account.
- **12 free fonts come with DocPilot**: Montserrat, Roboto, Open Sans, Lato, Poppins, Playfair Display, Oswald,
  Raleway, Bebas Neue, Merriweather, Nunito and Dancing Script, in all their weights and with italics (Merriweather in
  its four main styles), under the SIL Open Font License. They are in the font list like installed fonts, and text in
  images set in them is recognized on every computer, also on a Mac.
- **Most similar font when the original is missing.** If the font of PDF text is not installed, the bar of "Edit PDF"
  names it ("Original: Gotham Book (not installed)") and changed text is set in the most similar font, also for widely
  used fonts by name (e.g. Montserrat for Gotham, Poppins for Futura, Playfair Display for Didot). For text in an image,
  DocPilot says when no installed font matches the letters exactly and offers the most similar ones.
- **Phone photos of a sheet are straightened.** When a photo (JPEG, HEIC, WebP) shows a sheet lying at an angle or in
  perspective on a table, a note offers to straighten it: the corners are found (and can be moved), the sheet becomes
  upright and rectangular in its real proportions, and uneven light and shadows are evened out while the colors stay.
  "Save" then writes a new image ("...-straightened"); the photo itself stays as it was.
- **Text with a shadow or an outline in images.** Headings and lines with a drop shadow or a colored outline (posters,
  flyers, sale signs) are read, and when you change such text, the shadow and the outline go with the old letters and
  the new text gets the same ones, in the same colors and the same size. The text itself stays one real text: search
  and copy find it once. "Shadow" and "Outline" in the bar of "Edit PDF" switch an effect off and on again.
- **Optional AI package.** Under Preferences > AI package, DocPilot can download an AI package once (about 56 MB). It
  reads text that the normal text recognition misses, such as a heading with an outline on a photo, and rebuilds the
  background on photos more naturally when text in an image is changed. It runs entirely on this computer, and it can
  be switched off or removed again. The parts come from their original sources (PaddleOCR from PaddlePaddle, MI-GAN
  from Picsart AI Research, ONNX Runtime from Microsoft); each file is checked before it is installed.

### Improved

- **Text recognition in images** reads large, bold headings on colored backgrounds, gradients and photos (they were
  often missed), keeps narrow newspaper columns apart, and no longer takes a logo or a colored square for a letter.
- **Font recognition in images** no longer puts fonts aside that also contain other scripts (such as Poppins with
  Devanagari or Merriweather): they were taken for fonts of another script and rarely chosen.
- **Very large headings in images** (posters, flyers) are read: a large area that the first reading left out or read
  as nonsense is read a second time, made smaller and prepared on its own, also white lettering on a dark gradient.
- **Changed text on a gradient** leaves no lighter or darker patch: the spot of the old letters follows the gradient in
  each color instead of taking one color.

### Fixed

- **Fonts in a weight of their own** (such as Calibri Light, Segoe UI Semibold, Arial Black, or Montserrat Medium and
  the other weights that come with DocPilot) stay as they are when text set in them is edited again. Before, DocPilot
  took them for the regular weight of their family, and changed text came out in it.

## 1.2.0 (2026-11-27)

### New

- **New look: tabs in the title bar.** One bar at the top holds the tabs, the menu (☰, also with Alt or F10) and a
  search field for all tools and commands (Ctrl+Shift+P); the window buttons match the light or dark appearance. On a
  Mac the three window buttons sit at the left of the bar and the menu stays in the macOS menu bar.
- **New home page:** drop a PDF on the large area or open one; recent files appear as pictures of their first page
  (the full path shows when the mouse rests on a picture, right-click to remove one); compact, colored tiles lead to
  the main tools.
- **Tools pane:** every tool group has a color of its own, a search field at the top filters groups and tools while
  typing (Enter runs the first one), and the pane slides in and out instead of disappearing at once.
- **Change or remove header and footer, watermark, background and Bates numbers.** When a document already has
  them, the tool offers Update (the dialog opens with the settings they were made with), Remove, or Add another.
  They are stored as marks of their own in the page, so removing them leaves the page content as it was.
  Watermarks can lie behind the page content.
- **Reverse pages** (Organize pages, also for the selected thumbnails) and **Set page boxes** (crop, bleed, trim,
  art and media box from margins, or back to their default) under Print production.
- **Export all images** (JPEG images unchanged, other images as PNG with their transparency, each image once) and
  **export as Markdown** (headings from the font size, bold and italic, lists and tables).
- **Print several pages per sheet** (2, 4, 6, 9 or 16, in rows or columns, with page borders), **booklets** (bound on
  the left or right, both sides or one side at a time), **custom scale** and **shrink oversized pages**, paper size,
  reverse order, and **print form fields only**.
- **Print production:** convert to grayscale (text, graphics, images, comments), fix hairlines (lines thinner than a
  printer holds get a chosen width), and printer marks (trim and bleed marks, registration targets, colour bars and
  page information; the page grows to make room, the trim box stays; can be updated or removed later).
- **Measure:** the measure tools snap to the end points, middles and crossings of the lines on the page, and to the
  lines themselves (can be turned off). Measurements can be exported as a CSV file.
- **Fill and sign:** new "Line" tool.
- **Create PDF from several files as separate PDFs**, one PDF per file in a chosen folder.
- **Reopen closed tab** (Ctrl+Shift+T), **Show in Explorer** (File menu and tab menu), **Search commands**
  (Ctrl+Shift+P: every tool and command by name), **search bookmarks**, **adjustable thumbnail size**, and the
  **fonts of the document** (type and embedding) in Document properties.
- **Recovery after a crash:** documents with unsaved changes are copied every few minutes (Preferences > Documents)
  and offered for recovery when DocPilot was not closed properly. Password-protected documents are not copied.
- **Accessibility:** "Automatically tag document" gives untagged PDFs a structure (headings and paragraphs from the
  size and weight of the text, figures, decoration marked as such, form fields and links). New Tags panel (change a
  tag's type and alternate text), "Alternate text for images" with a picture of every image, "Tag form fields and
  links", and a full accessibility check of 32 rules with a fix button where DocPilot has one.
- **Scan & OCR:** recognize text in several files at once (saved as searchable PDFs in a folder), enhance scanned
  pages (white paper, stronger contrast, fewer specks, or black and white; recognized text stays), straighten phone
  photos of documents (the sheet's corners are found and can be moved), and review recognized text: the uncertain
  words with their picture, to correct them.
- **Action wizard:** run a sequence of steps (recognize text, enhance scans, reduce file size, remove hidden
  information, flatten, watermark, header, footer, title, grayscale, hairlines, tagging, PDF/A) on several files.
  Six actions are built in; your own actions are saved.
- **XFA forms** are converted into normal pages and form fields with their data, so they can be filled in, saved and
  printed anywhere. DocPilot offers this when such a form is opened.

### Improved

- Finer details everywhere: the same rounded corners and spacing, softer shadows, thin scroll bars, a sidebar on the
  right that slides in and out, and panels without content (comments, bookmarks, attachments, layers, signatures,
  tags, search results) say what to do.
- Options that are blocked for security reasons (JavaScript in PDFs, macros in Office files) simply say "Blocked".
- Dark appearance: text on buttons in the accent color is dark, so it is easy to read.
- **Edit PDF: the text field looks like the result.** In a paragraph with columns or mixed formats (e.g. a bold
  label and its value), every part keeps its font, weight, size, color and place while typing, and the paragraph is
  set exactly as shown. Parts that stay unchanged keep their original glyphs (bullets, spacing). Select a word and
  press Bold, Italic or another format to change only that word; Ctrl+Z undoes typing in the field; Tab jumps to the
  next column.

### Fixed

- **Edit PDF: edited text no longer disappears.** In a document that had been edited and saved before, changing
  one line of a paragraph could remove the other lines of that paragraph.
- **Check boxes and radio buttons in PDF forms** show again whether they are checked, also right after a click. In
  1.1.0 they looked empty, although the value was saved. Page thumbnails show the current values of the form fields.
- Detect fields automatically: labels in letter-spaced type ("F U L L  N A M E") give the field name "FULL NAME".
- The page range fields showed the example in German ("z.B. 1-3, 5"), and Advanced search had a German option name.
- Sanitize document: the option for links was labelled "Left".

## 1.1.0 (2026-11-26)

### New

- **DocPilot for Mac.** Disk images for Macs with Apple silicon and with Intel processors (macOS 12 or later),
  with the same features as on Windows. Keyboard shortcuts use ⌘, the DocPilot menu works like in other Mac apps,
  Office files are converted with Microsoft Office for Mac, and "PDF from scanner" opens the macOS scanner window.
  The first start needs one confirmation in System Settings (see the README).
- **Real redaction.** "Apply redactions" removes the text, image pixels and graphics under the marks from the file
  and leaves the rest of the page as it was: text stays sharp, selectable and searchable instead of the page becoming
  an image. Images that are partly covered keep their uncovered part, comments, links and form fields over a mark go,
  and document information that repeats the removed text is removed too. Before anything changes, the result is
  checked twice (with DocPilot's own reader and with PDF.js); if anything is left under a mark, nothing is changed.
  New "Redaction properties": box colour (or no box), overlay text, its colour, size and alignment.
- **Reduce file size.** Images are reduced to the resolution at which the pages actually show them (Standard: 150 ppi,
  Mobile: 96 ppi, High quality: 300 ppi), black-and-white scans are stored as CCITT Group 4, and unused images,
  page thumbnails, invalid links and uncompressed data are cleaned up. "Advanced optimization" offers every setting,
  including discarding tags, form actions, print settings and links to other documents.

- **Forms calculate and format without JavaScript.** Number, percentage, date, time and special formats, value
  ranges and calculations (sum, product, average, minimum, maximum, and expressions such as "Quantity * Price") work
  while filling in, while JavaScript stays blocked. New under "Prepare form": Field properties (format, value range,
  calculation), Calculation order, Tab order, Date field, Image field (a click chooses the picture) and Text field
  table. Form data can be exported and imported as XFDF, FDF, XML, CSV, tab-delimited text and JSON.
- **Saving keeps the original.** Saving to the same file appends the changes and leaves the original bytes as they
  are. Signed documents can be filled in, commented and signed again: earlier signatures stay valid. New: Certify
  with a visible or invisible signature, choosing which changes stay allowed. The Signatures panel says for every
  signature what changed after it and whether that is permitted.
- **PDF/A checked and converted.** "Save as PDF/A" checks the document against PDF/A-2b or PDF/A-3b, fixes what can be
  fixed without changing the pages (identification, colour profile, scripts and actions, comment flags and
  appearances, image settings) and lists what remains, such as fonts that are not embedded. New: "Check PDF/A
  compliance" under Print production.

### Improved

- **Combine, insert, extract and split keep everything.** Bookmarks, links within the document (also to named
  destinations), form fields, layers, attachments and page labels come along. When combining, every file gets a
  bookmark with its own bookmarks below it, form fields with the same name in different files are renamed so they
  stay separate, and fonts and images that the files share are stored only once. Duplicated pages share their form
  fields with the original page.

### Fixed

- Text added with "Add text" on an existing line now stays its own text block and can be moved on its own
  (it was merged with the line when the Office font Aptos was not installed).
- Two submenus in the View menu are now labeled in English ("Show/Hide", "Pause/Resume").
- Form data export and import, "Reset form" and the field list recognise every field type again in the installed
  program.
- Edit PDF: a moved paragraph stays exactly as it was, in the same font, size and spacing. Before, it was set
  again in a similar installed font.
- Edit PDF: label and value columns (e.g. the details at the top of an invoice) are one block instead of frames
  inside each other. Moving them no longer leaves values behind or loses them, and changing a value keeps the font,
  size, weight and place of every cell.
- Edit PDF: hyphens, dashes, colons and parentheses that some PDFs (e.g. from Chrome) store without a character
  no longer turn into "?" when the text is edited.
- Edit PDF: new text placed on an existing line stays a block of its own in every font.

### Security

- Updated the built-in browser engine (Electron 45.5.0) with the latest security fixes.

## 1.0.2 (2026-11-24)

### New

- **Find and replace.** The find bar (Ctrl+F) has a "Replace with" row, also reachable with Ctrl+Shift+H.
  "Replace" changes the highlighted result, "Replace all" changes the whole document in a single undo step
  and reports what could not be replaced. Text is really replaced in the page content: font, size and color
  stay, and paragraphs reflow. It also works for recognized text in scans.
- **Detect form fields automatically.** Under "Prepare form", DocPilot finds lines, underscores, empty boxes,
  table cells, check boxes, radio buttons and signature lines, names the fields after their labels and shows
  them as a preview. Fields are only created after you confirm. Works for scanned forms too.
- **Real tables in exports.** Tables arrive in Word, Excel and PowerPoint as real tables, including merged cells
  and alignment. In Excel, numbers and dates are real values. Tables are detected from drawn lines and, for
  tables without lines, from the alignment of the text.
- **Skewed scans.** Skewed pages are straightened for text recognition, and the recognized text lies exactly
  over the image. "Straighten page" under "Scan & OCR" rotates the image itself straight, with a preview and an
  angle you can adjust by hand. A new preference straightens scans automatically when recognizing text.
- **Dark appearance.** Preferences > General > Appearance: Light (default), Dark or Same as Windows. PDF pages
  stay white like paper. The change takes effect immediately.
- **More ways to install.** Besides the MSI there is now a setup program that installs without administrator
  rights and a portable version that runs without installation. All three are on the releases page.

### Fixed

- A sticky note window no longer stays open after its document is closed.
- The "Match case" option in the find bar is now labeled in English.

See [FEATURES.md](FEATURES.md) for details and known limitations of the new features.

## 1.0.1 (2026-11-23)

First public release.

- View, edit, comment on and sign PDFs; forms, digital signatures, redaction, password protection.
- Export to Word, Excel, PowerPoint, images, HTML and text; create PDFs from images, Office files and the scanner.
- Offline text recognition (German, English, French, Italian) with editing of recognized text in the image.
- Clean recognition and editing of scans with tables, logos and image strips.
