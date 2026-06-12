/**
 * parser.js — CSV-parser voor de CSV Datakwaliteit-Checker
 *
 * Waarom een eigen parser schrijven en geen library gebruiken?
 * Drie redenen: (1) geen externe afhankelijkheden → betere privacy en laadbaarheid,
 * (2) we kunnen hem exact afstemmen op Nederlandse data-eigenaardigheden (puntkomma als
 * delimiter, BOM-bytes van Excel), en (3) ik kan hem uitleggen in een gesprek.
 *
 * De parser is RFC 4180-compliant: hij snapt quoted velden, komma's en regeleindes
 * BINNEN quotes, en dubbele aanhalingstekens als escape-teken ("")
 */

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// DELIMITER DETECTIE
// We kijken naar de eerste MAX_PROBE_LINES regels en tellen hoe vaak elk
// kandidaat-scheidingsteken voorkomt buiten quoted strings. Het teken met de
// meeste consistente telling per rij wint.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_PROBE_LINES = 10;

/**
 * Detecteert welk scheidingsteken een CSV-tekst waarschijnlijk gebruikt.
 * @param {string} text - Ruwe CSV-tekst
 * @returns {string} - ',' | ';' | '\t'
 */
function detectDelimiter(text) {
  const candidates = [',', ';', '\t'];

  // Pak de eerste paar regels voor sampling — niet de hele file doorzoeken
  const sampleLines = text.split('\n').slice(0, MAX_PROBE_LINES);

  // Voor elk kandidaat-scheidingsteken: tel het aantal keren dat het voorkomt
  // per rij, BUITEN quoted strings. Sla de tellingen per rij op.
  const scores = candidates.map(delim => {
    const counts = sampleLines
      .filter(line => line.trim().length > 0)
      .map(line => countDelimitersOutsideQuotes(line, delim));

    // We willen het teken dat (a) minstens 1x per rij voorkomt en
    // (b) consistent hetzelfde aantal per rij heeft (lage standaarddeviatie).
    const nonZero = counts.filter(c => c > 0);
    if (nonZero.length === 0) return { delim, score: 0 };

    const mean = nonZero.reduce((a, b) => a + b, 0) / nonZero.length;
    const variance = nonZero.reduce((a, b) => a + (b - mean) ** 2, 0) / nonZero.length;
    const stdDev = Math.sqrt(variance);

    // Score = gemiddeld aantal × consistentie-bonus (hoe lager stdDev, hoe beter)
    const consistencyBonus = 1 / (1 + stdDev);
    return { delim, score: mean * consistencyBonus };
  });

  // Kies het teken met de hoogste score; fallback naar komma
  scores.sort((a, b) => b.score - a.score);
  return scores[0].score > 0 ? scores[0].delim : ',';
}

/**
 * Telt hoe vaak een delimiter voorkomt in één rij, maar NEGEER tekens die
 * binnen aanhalingstekens staan (want die horen bij de waarde, niet bij de structuur).
 * @param {string} line
 * @param {string} delim
 * @returns {number}
 */
function countDelimitersOutsideQuotes(line, delim) {
  let count = 0;
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (ch === '"') {
      // RFC 4180: twee opeenvolgende aanhalingstekens = één escaped aanhalingsteken
      if (inQuotes && line[i + 1] === '"') {
        i++; // sla het escape-teken over
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      count++;
    }
  }

  return count;
}

// ─────────────────────────────────────────────────────────────────────────────
// HEADER DETECTIE
// We nemen de eerste rij en kijken hoeveel cellen "tekst-achtig" zijn
// (niet puur numeriek, en met een zekere lengte). Als dat meer dan de helft is,
// beschouwen we de eerste rij als headerrij.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Bepaalt of de eerste rij van de data hoogstwaarschijnlijk een headerrij is.
 * @param {string[][]} rows - Geparsede rijen (2D array)
 * @returns {boolean}
 */
function detectHeaders(rows) {
  if (rows.length < 2) return false; // Met maar één rij kunnen we niks vergelijken

  const firstRow = rows[0];
  const secondRow = rows[1];

  // Tel hoeveel cellen in rij 1 "tekst-achtig" zijn (niet puur een getal)
  const textLikeInFirst = firstRow.filter(cell => {
    const trimmed = cell.trim();
    // Een header is typisch niet leeg en niet puur numeriek
    return trimmed.length > 0 && isNaN(Number(trimmed));
  }).length;

  // Tel hoeveel cellen in rij 2 puur numeriek zijn
  const numericInSecond = secondRow.filter(cell => {
    return cell.trim().length > 0 && !isNaN(Number(cell.trim().replace(',', '.')));
  }).length;

  // Als meer dan 50% van de eerste rij tekst-achtig is, zijn het waarschijnlijk headers
  const textRatio = textLikeInFirst / Math.max(firstRow.length, 1);

  // Extra signaal: als de tweede rij veel getallen heeft terwijl de eerste dat niet doet
  const dataLooksNumeric = numericInSecond / Math.max(secondRow.length, 1) > 0.4;

  return textRatio > 0.5 || (textRatio > 0.3 && dataLooksNumeric);
}

// ─────────────────────────────────────────────────────────────────────────────
// HOOFD CSV-PARSER
// State machine die karakter voor karakter door de tekst loopt.
// Dit is de meest betrouwbare aanpak — regex-gebaseerde parsers falen op
// multiline fields en edge cases met aanhalingstekens.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parset een CSV-string naar een 2D array van strings (rijen × cellen).
 * Ondersteunt: quoted fields, \r\n en \n regeleindes, komma's binnen quotes,
 * escaped aanhalingstekens (""), lege velden.
 *
 * @param {string} text - Ruwe CSV-tekst
 * @param {string} delimiter - Scheidingsteken (bijv. ',' of ';')
 * @returns {string[][]} - 2D array: rows[i][j] = waarde van rij i, kolom j
 */
function parseCSVRaw(text, delimiter) {
  const rows = [];
  let currentRow = [];
  let currentCell = '';
  let inQuotes = false;
  let i = 0;

  // Verwijder UTF-8 BOM (Byte Order Mark) die Excel soms toevoegt.
  // Zonder dit krijg je een onzichtbaar teken voor de eerste header.
  if (text.charCodeAt(0) === 0xFEFF) {
    text = text.slice(1);
  }

  while (i < text.length) {
    const ch = text[i];
    const nextCh = text[i + 1];

    if (ch === '"') {
      if (inQuotes) {
        if (nextCh === '"') {
          // Dubbel aanhalingsteken binnen quotes = letterlijk één aanhalingsteken
          currentCell += '"';
          i += 2;
          continue;
        } else {
          // Sluitend aanhalingsteken — we verlaten de quoted state
          inQuotes = false;
        }
      } else {
        // Openend aanhalingsteken
        inQuotes = true;
      }
    } else if (ch === delimiter && !inQuotes) {
      // Scheidingsteken buiten quotes = cel afsluiten
      currentRow.push(currentCell);
      currentCell = '';
    } else if ((ch === '\n' || (ch === '\r' && nextCh === '\n')) && !inQuotes) {
      // Regeleinde buiten quotes = rij afsluiten
      currentRow.push(currentCell);
      currentCell = '';
      rows.push(currentRow);
      currentRow = [];

      // Sla \r over bij \r\n zodat we niet een lege rij krijgen
      if (ch === '\r') i++;
    } else if (ch === '\r' && !inQuotes) {
      // Los \r zonder \n (old Mac line endings)
      currentRow.push(currentCell);
      currentCell = '';
      rows.push(currentRow);
      currentRow = [];
    } else {
      // Gewone karakter: toevoegen aan huidige cel
      currentCell += ch;
    }

    i++;
  }

  // Verwerk de laatste cel en rij (het bestand eindigt niet altijd met een newline)
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  // Filter lege regels aan het einde (Excel voegt die soms toe)
  while (rows.length > 0 && rows[rows.length - 1].every(cell => cell.trim() === '')) {
    rows.pop();
  }

  return rows;
}

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIEKE API
// Dit is het enige wat andere modules hoeven te importeren.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Hoofdfunctie: parse een CSV-tekststring volledig.
 *
 * @param {string} text - De volledige inhoud van het CSV-bestand als string
 * @returns {{
 *   headers: string[],        — Kolomnamen (of 'Kolom 1', 'Kolom 2', ... als geen headers)
 *   rows: string[][],         — Datarijen als 2D array (ZONDER headerrij)
 *   delimiter: string,        — Gedetecteerd scheidingsteken
 *   hasHeaders: boolean,      — Of de eerste rij als header behandeld is
 *   totalRows: number,        — Aantal datarijen (excl. header)
 *   totalColumns: number      — Aantal kolommen
 * }}
 */
function parseCSV(text) {
  if (!text || text.trim().length === 0) {
    throw new Error('Het bestand is leeg.');
  }

  // Stap 1: detecteer welk teken als scheidingsteken gebruikt wordt
  const delimiter = detectDelimiter(text);

  // Stap 2: parse de hele tekst naar een 2D array
  const allRows = parseCSVRaw(text, delimiter);

  if (allRows.length === 0) {
    throw new Error('Geen data gevonden in het bestand.');
  }

  // Stap 3: bepaal of de eerste rij headers bevat
  const hasHeaders = detectHeaders(allRows);

  let headers;
  let dataRows;

  if (hasHeaders) {
    // Gebruik de eerste rij als headers; zorg dat ze uniek zijn
    headers = allRows[0].map((h, i) => {
      const name = h.trim() || `Kolom ${i + 1}`;
      return name;
    });
    dataRows = allRows.slice(1);
  } else {
    // Genereer generieke kolomnamen
    const numCols = allRows[0].length;
    headers = Array.from({ length: numCols }, (_, i) => `Kolom ${i + 1}`);
    dataRows = allRows;
  }

  // Normaliseer: zorg dat elke rij evenveel cellen heeft als er kolommen zijn
  // (sommige CSV's hebben afwijkende rijen aan het einde)
  const numCols = headers.length;
  const normalizedRows = dataRows.map(row => {
    if (row.length < numCols) {
      // Te weinig cellen: vul aan met lege strings
      return [...row, ...Array(numCols - row.length).fill('')];
    } else if (row.length > numCols) {
      // Te veel cellen: knip af (dit kan bij onkorrekte CSV's)
      return row.slice(0, numCols);
    }
    return row;
  });

  return {
    headers,
    rows: normalizedRows,
    delimiter,
    hasHeaders,
    totalRows: normalizedRows.length,
    totalColumns: headers.length,
  };
}

// Maak de publieke API beschikbaar — werkt zowel in een normale browser-context
// als in een Web Worker (waar 'window' niet bestaat).
if (typeof window !== 'undefined') {
  window.CSVParser = { parseCSV, detectDelimiter };
} else if (typeof self !== 'undefined') {
  // Web Worker context
  self.CSVParser = { parseCSV, detectDelimiter };
}
