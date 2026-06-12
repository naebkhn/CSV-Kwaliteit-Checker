/**
 * analyzer.js — Datakwaliteitsanalyse voor de CSV Datakwaliteit-Checker
 *
 * Dit bestand bevat ALLEEN pure functies: gegeven data → resultaat.
 * Er is geen enkel stukje DOM-code hier. Dat maakt de logica makkelijk te
 * testen (open de console, laad het bestand, roep analyzeCSV aan) en makkelijk
 * te hergebruiken (bijv. in een Web Worker).
 *
 * Opbouw:
 *   1. Type-detectie per cel en per kolom
 *   2. Kwaliteitschecks per kolom (volledigheid, uniciteit, consistentie, outliers)
 *   3. Score-berekening
 *   4. Hoofdfunctie analyzeCSV die alles samenvoegt
 */

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTEN & DREMPELWAARDEN
// Deze staan bij elkaar zodat je ze makkelijk kan aanpassen en uitleggen.
// Ze worden ook uitgelegd op methode.html.
// ─────────────────────────────────────────────────────────────────────────────

const THRESHOLDS = {
  // Boven dit % lege cellen trekken we punten af
  COMPLETENESS_WARNING: 0.05,   // 5%
  COMPLETENESS_CRITICAL: 0.20,  // 20%

  // Boven dit % duplicaten in een kolom is het verdacht
  UNIQUENESS_WARNING: 0.10,     // 10%
  UNIQUENESS_CRITICAL: 0.30,    // 30%

  // Boven dit % type-afwijkingen is de kolom inconsistent
  CONSISTENCY_WARNING: 0.02,    // 2%
  CONSISTENCY_CRITICAL: 0.10,   // 10%

  // IQR-multiplier: waarden verder dan dit keer de IQR buiten Q1/Q3 zijn outliers
  // 1.5 is de klassieke Tukey-definitie; 3.0 is voor extreme outliers.
  IQR_MULTIPLIER: 1.5,
};

// Gewichten voor de totaalscore (moeten optellen tot 1)
const SCORE_WEIGHTS = {
  completeness: 0.40,   // Volledigheid telt het zwaarst
  consistency:  0.30,   // Dan type-consistentie
  uniqueness:   0.20,   // Dan uniciteit (niet alle kolommen moeten uniek zijn)
  outliers:     0.10,   // Outliers wegen het minst
};

// ─────────────────────────────────────────────────────────────────────────────
// TYPE DETECTIE
// We detecteren het type per individele CEL, en bepalen daarna het KOLOM-type
// op basis van meerderheidstem (excl. lege cellen).
// ─────────────────────────────────────────────────────────────────────────────

// Reguliere expressies voor Nederlandse data-patronen.
// Waarom hier en niet inline? Zodat de regex maar eén keer gecompileerd wordt.
const PATTERNS = {
  // Nederlandse postcode: 4 cijfers, optionele spatie, 2 hoofdletters (bijv. 1234 AB of 1234AB)
  NL_POSTCODE: /^\d{4}\s?[A-Z]{2}$/i,

  // E-mailadres: globaal geaccepteerd patroon
  EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,

  // Telefoonnummer: NL-patronen — 06-nummer, vast nummer, internationaal +31
  // Spaties, koppeltekens en punten zijn toegestaan als scheidingsteken.
  PHONE: /^(\+31|0031|0)[- .]?(\d{2}[- .]?\d{7}|\d{3}[- .]?\d{6}|\d{4}[- .]?\d{5}|\d{10})$/,

  // Datum: veel voorkomende formaten. We proberen ook Date.parse() als fallback.
  DATE_ISO:    /^\d{4}-\d{2}-\d{2}(T[\d:.Z+-]*)?$/,
  DATE_NL:     /^\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}$/,
  DATE_SLASH:  /^\d{1,2}\/\d{1,2}\/\d{2,4}$/,

  // Getal: met punt OF komma als decimaalteken, optioneel min-teken
  // Punt als duizendtalscheider is ook geldig (bijv. 1.234,56)
  NUMBER: /^-?[\d.,]+$/,
};

/**
 * Detecteert het datatype van één celwaarde.
 * Volgorde is belangrijk: postcode/email/telefoon voor getal checken,
 * zodat "1234AB" niet als getal geklassificeerd wordt.
 *
 * @param {string} value - De celwaarde (rauwe string)
 * @returns {string} - 'leeg' | 'postcode' | 'email' | 'telefoon' | 'datum' | 'getal' | 'tekst'
 */
function detectCellType(value) {
  const v = value.trim();

  if (v === '' || v === '-' || v.toLowerCase() === 'null' || v.toLowerCase() === 'n/a' ||
      v.toLowerCase() === 'nvt' || v.toLowerCase() === 'n.v.t.') {
    return 'leeg';
  }

  if (PATTERNS.NL_POSTCODE.test(v)) return 'postcode';
  if (PATTERNS.EMAIL.test(v))       return 'email';
  if (PATTERNS.PHONE.test(v.replace(/\s/g, ''))) return 'telefoon';

  // Datum-check: probeer eerst regex, dan Date.parse als fallback
  if (PATTERNS.DATE_ISO.test(v) || PATTERNS.DATE_NL.test(v) || PATTERNS.DATE_SLASH.test(v)) {
    // Controleer of het ook echt een geldige datum is (bijv. 31-02 is ongeldig)
    const d = new Date(v.replace(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})/, '$3-$2-$1'));
    if (!isNaN(d.getTime())) return 'datum';
  }

  // Getal: vervang komma-decimaal door punt-decimaal voor parseFloat
  if (PATTERNS.NUMBER.test(v)) {
    // Onderscheid: "1.234" kan 1234 zijn (duizendpunt) of 1.234 (decimaal)
    // Heuristiek: als er meerdere punten OF een komma is, is het een getal
    const normalized = v.replace(/\./g, '').replace(',', '.');
    if (!isNaN(parseFloat(normalized))) return 'getal';
  }

  return 'tekst';
}

/**
 * Bepaalt het dominante type van een kolom op basis van alle niet-lege cellen.
 * Returns ook een overzicht van alle typetellingen (voor de consistentiecheck).
 *
 * @param {string[]} columnValues - Alle waarden in de kolom
 * @returns {{ dominantType: string, typeCounts: Object, nonEmptyCount: number }}
 */
function detectColumnType(columnValues) {
  const typeCounts = {};
  let nonEmptyCount = 0;

  for (const val of columnValues) {
    const type = detectCellType(val);
    if (type === 'leeg') continue;

    nonEmptyCount++;
    typeCounts[type] = (typeCounts[type] || 0) + 1;
  }

  if (nonEmptyCount === 0) {
    return { dominantType: 'leeg', typeCounts: {}, nonEmptyCount: 0 };
  }

  // Het meest voorkomende type wint
  const dominantType = Object.entries(typeCounts)
    .sort((a, b) => b[1] - a[1])[0][0];

  return { dominantType, typeCounts, nonEmptyCount };
}

// ─────────────────────────────────────────────────────────────────────────────
// KWALITEITSCHECKS PER KOLOM
// Elke check retourneert een genormaliseerde score van 0–100 (100 = perfect)
// plus een lijst van problematische rijen.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * CHECK 1: Volledigheid
 * Meet het percentage cellen dat leeg is (incl. whitespace-only, null, n/a).
 *
 * @param {string[]} values - Kolomwaarden
 * @returns {{ score: number, emptyCount: number, emptyRate: number, issues: Array }}
 */
function checkCompleteness(values) {
  const issues = [];
  let emptyCount = 0;

  values.forEach((val, rowIndex) => {
    if (detectCellType(val) === 'leeg') {
      emptyCount++;
      issues.push({
        rowIndex: rowIndex + 1, // +1 voor menselijk leesbare rijnummers (1-based)
        value: val,
        probleem: 'Leeg veld',
      });
    }
  });

  const emptyRate = emptyCount / values.length;

  // Score: 100 bij 0% leeg, lineair aflopend
  let score;
  if (emptyRate <= THRESHOLDS.COMPLETENESS_WARNING) {
    // Kleine aftrek voor lage leegte-percentages
    score = 100 - (emptyRate / THRESHOLDS.COMPLETENESS_WARNING) * 15;
  } else if (emptyRate <= THRESHOLDS.COMPLETENESS_CRITICAL) {
    score = 85 - ((emptyRate - THRESHOLDS.COMPLETENESS_WARNING) /
      (THRESHOLDS.COMPLETENESS_CRITICAL - THRESHOLDS.COMPLETENESS_WARNING)) * 40;
  } else {
    // Boven 20% leeg: score van 45 naar 0
    score = Math.max(0, 45 - ((emptyRate - THRESHOLDS.COMPLETENESS_CRITICAL) / 0.8) * 45);
  }

  return {
    score: Math.round(score),
    emptyCount,
    emptyRate,
    issues,
  };
}

/**
 * CHECK 2: Uniciteit
 * Meet het percentage dubbele waarden. Lege cellen worden NIET meegeteld
 * als duplicaten (een lege waarde is altijd leeg).
 *
 * @param {string[]} values - Kolomwaarden
 * @returns {{ score: number, duplicateCount: number, duplicateRate: number, issues: Array }}
 */
function checkUniqueness(values) {
  const seen = new Map(); // waarde → eerste rijnummer
  const issues = [];
  let duplicateCount = 0;

  values.forEach((val, rowIndex) => {
    if (detectCellType(val) === 'leeg') return; // Lege cellen overslaan

    const normalized = val.trim().toLowerCase();

    if (seen.has(normalized)) {
      duplicateCount++;
      issues.push({
        rowIndex: rowIndex + 1,
        value: val,
        probleem: `Duplicaat van rij ${seen.get(normalized)}`,
      });
    } else {
      seen.set(normalized, rowIndex + 1);
    }
  });

  const nonEmptyCount = values.filter(v => detectCellType(v) !== 'leeg').length;
  const duplicateRate = nonEmptyCount > 0 ? duplicateCount / nonEmptyCount : 0;

  let score;
  if (duplicateRate <= THRESHOLDS.UNIQUENESS_WARNING) {
    score = 100 - (duplicateRate / THRESHOLDS.UNIQUENESS_WARNING) * 20;
  } else if (duplicateRate <= THRESHOLDS.UNIQUENESS_CRITICAL) {
    score = 80 - ((duplicateRate - THRESHOLDS.UNIQUENESS_WARNING) /
      (THRESHOLDS.UNIQUENESS_CRITICAL - THRESHOLDS.UNIQUENESS_WARNING)) * 40;
  } else {
    score = Math.max(0, 40 - ((duplicateRate - THRESHOLDS.UNIQUENESS_CRITICAL) / 0.7) * 40);
  }

  return {
    score: Math.round(score),
    duplicateCount,
    duplicateRate,
    issues,
  };
}

/**
 * CHECK 3: Consistentie
 * Kijkt hoeveel cellen AFWIJKEN van het dominante type van de kolom.
 * Bijv: in een "getal"-kolom is "onbekend" een inconsistentie.
 *
 * @param {string[]} values - Kolomwaarden
 * @param {string} dominantType - Het type dat de kolom zou moeten bevatten
 * @returns {{ score: number, inconsistentCount: number, issues: Array }}
 */
function checkConsistency(values, dominantType) {
  // Lege kolommen en tekst-kolommen slaan we over — tekst kan alles bevatten
  if (dominantType === 'leeg' || dominantType === 'tekst') {
    return { score: 100, inconsistentCount: 0, issues: [] };
  }

  const issues = [];
  let inconsistentCount = 0;
  let nonEmptyCount = 0;

  values.forEach((val, rowIndex) => {
    const cellType = detectCellType(val);
    if (cellType === 'leeg') return;

    nonEmptyCount++;

    // Een cel is inconsistent als het type NIET overeenkomt met het kolomtype
    if (cellType !== dominantType) {
      inconsistentCount++;
      issues.push({
        rowIndex: rowIndex + 1,
        value: val,
        probleem: `Verwacht type '${dominantType}', gevonden '${cellType}'`,
      });
    }
  });

  const inconsistentRate = nonEmptyCount > 0 ? inconsistentCount / nonEmptyCount : 0;

  let score;
  if (inconsistentRate <= THRESHOLDS.CONSISTENCY_WARNING) {
    score = 100 - (inconsistentRate / THRESHOLDS.CONSISTENCY_WARNING) * 20;
  } else if (inconsistentRate <= THRESHOLDS.CONSISTENCY_CRITICAL) {
    score = 80 - ((inconsistentRate - THRESHOLDS.CONSISTENCY_WARNING) /
      (THRESHOLDS.CONSISTENCY_CRITICAL - THRESHOLDS.CONSISTENCY_WARNING)) * 40;
  } else {
    score = Math.max(0, 40 - ((inconsistentRate - THRESHOLDS.CONSISTENCY_CRITICAL) / 0.9) * 40);
  }

  return {
    score: Math.round(score),
    inconsistentCount,
    inconsistentRate,
    issues,
  };
}

/**
 * CHECK 4: Outlier-detectie (alleen voor getalkolommen)
 * Gebruikt de IQR-methode (Tukey's fences):
 *   Q1 = 25e percentiel, Q3 = 75e percentiel
 *   IQR = Q3 - Q1
 *   Outlier als: waarde < Q1 - 1.5*IQR  OF  waarde > Q3 + 1.5*IQR
 *
 * Waarom IQR en niet standaarddeviatie?
 * IQR is robuuster: de gemiddelde en standaarddeviatie worden zelf beïnvloed
 * door outliers, waardoor je ze niet goed kunt detecteren. IQR gebruikt medianen.
 *
 * @param {string[]} values - Kolomwaarden
 * @param {string} dominantType - Alleen uitvoeren als dit 'getal' is
 * @returns {{ score: number, outlierCount: number, negativeCount: number, issues: Array }}
 */
function checkOutliers(values, dominantType) {
  if (dominantType !== 'getal') {
    return { score: 100, outlierCount: 0, negativeCount: 0, issues: [], stats: null };
  }

  // Zet alle geldige getallen om naar floats
  const numericEntries = [];
  values.forEach((val, rowIndex) => {
    if (detectCellType(val) !== 'getal') return;
    const num = parseFloat(val.trim().replace(',', '.').replace(/\./g, (m, o, s) => {
      // Onderscheid duizendpunt van decimaalkomma: alleen het LAATSTE . is decimaal
      return o === s.lastIndexOf('.') ? '.' : '';
    }));
    if (!isNaN(num)) {
      numericEntries.push({ rowIndex: rowIndex + 1, value: val, num });
    }
  });

  if (numericEntries.length < 4) {
    // Te weinig datapunten voor betrouwbare IQR
    return { score: 100, outlierCount: 0, negativeCount: 0, issues: [], stats: null };
  }

  // Sorteer de getallen voor percentiel-berekening
  const sorted = numericEntries.map(e => e.num).sort((a, b) => a - b);
  const n = sorted.length;

  const q1 = percentile(sorted, 0.25);
  const q3 = percentile(sorted, 0.75);
  const iqr = q3 - q1;

  const lowerFence = q1 - THRESHOLDS.IQR_MULTIPLIER * iqr;
  const upperFence = q3 + THRESHOLDS.IQR_MULTIPLIER * iqr;

  const stats = {
    min: sorted[0],
    max: sorted[n - 1],
    median: percentile(sorted, 0.5),
    q1, q3, iqr, lowerFence, upperFence,
  };

  const issues = [];
  let outlierCount = 0;
  let negativeCount = 0;

  numericEntries.forEach(({ rowIndex, value, num }) => {
    const isOutlier = num < lowerFence || num > upperFence;
    const isNegative = num < 0;

    if (isNegative) negativeCount++;

    if (isOutlier) {
      outlierCount++;
      const richting = num < lowerFence ? 'te laag' : 'te hoog';
      issues.push({
        rowIndex,
        value,
        probleem: `Uitbijter (${richting}): waarde ${num} valt buiten [${lowerFence.toFixed(2)}, ${upperFence.toFixed(2)}]`,
      });
    } else if (isNegative && !isOutlier) {
      // Negatieve waarde die geen outlier is, maar wel verdacht kan zijn
      issues.push({
        rowIndex,
        value,
        probleem: `Negatieve waarde — controleer of dit klopt`,
      });
    }
  });

  // Score: begin bij 100, trek 5 punten af per outlier-percentage-punt boven 0
  const outlierRate = outlierCount / numericEntries.length;
  const score = Math.max(0, Math.round(100 - outlierRate * 200));

  return { score, outlierCount, negativeCount, issues, stats };
}

/**
 * Berekent een percentiel uit een GESORTEERDE array.
 * Gebruikt lineaire interpolatie (de meest voorkomende methode).
 *
 * @param {number[]} sorted - Gesorteerde array van getallen
 * @param {number} p - Percentiel als decimaal (bijv. 0.25 voor Q1)
 * @returns {number}
 */
function percentile(sorted, p) {
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  // Lineaire interpolatie tussen de twee omliggende waarden
  return sorted[lower] + (index - lower) * (sorted[upper] - sorted[lower]);
}

// ─────────────────────────────────────────────────────────────────────────────
// SCORE BEREKENING
// We berekenen eerst een score per kolom, dan een gewogen gemiddelde als
// totaalscore voor het hele bestand.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Berekent de gewogen eindscore voor één kolom (0–100).
 * @param {{ score: number }} completeness
 * @param {{ score: number }} uniqueness
 * @param {{ score: number }} consistency
 * @param {{ score: number }} outliers
 * @returns {number}
 */
function calcColumnScore(completeness, uniqueness, consistency, outliers) {
  return Math.round(
    completeness.score  * SCORE_WEIGHTS.completeness +
    uniqueness.score    * SCORE_WEIGHTS.uniqueness +
    consistency.score   * SCORE_WEIGHTS.consistency +
    outliers.score      * SCORE_WEIGHTS.outliers
  );
}

/**
 * Berekent de totaalscore voor het hele bestand als gemiddelde van alle kolomscores.
 * @param {number[]} columnScores
 * @returns {number}
 */
function calcTotalScore(columnScores) {
  if (columnScores.length === 0) return 0;
  const sum = columnScores.reduce((a, b) => a + b, 0);
  return Math.round(sum / columnScores.length);
}

/**
 * Vertaalt een score naar een niveau-label en kleurklasse.
 * @param {number} score - 0 tot 100
 * @returns {{ label: string, level: 'goed' | 'waarschuwing' | 'kritiek' }}
 */
function scoreToLevel(score) {
  if (score >= 80) return { label: 'Gezond',   level: 'goed' };
  if (score >= 50) return { label: 'Let op',   level: 'waarschuwing' };
  return              { label: 'Probleem',      level: 'kritiek' };
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPORT HELPER
// Genereert de inhoud voor het downloadbare kwaliteitsrapport CSV
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Bouwt de inhoud van het export-CSV op vanuit een analyse-rapport.
 * @param {Object} report - Resultaat van analyzeCSV
 * @returns {string} - CSV-string klaar voor download
 */
function buildExportCSV(report) {
  const lines = [
    'Rijnummer,Kolom,Probleem,Waarde',
  ];

  for (const col of report.columns) {
    const allIssues = [
      ...col.completeness.issues,
      ...col.uniqueness.issues,
      ...col.consistency.issues,
      ...col.outliers.issues,
    ];

    // Dedupliceer rijen die in meerdere checks voorkomen
    const seenRows = new Set();
    for (const issue of allIssues) {
      const key = `${issue.rowIndex}-${col.name}-${issue.probleem}`;
      if (seenRows.has(key)) continue;
      seenRows.add(key);

      // Zorg dat komma's in waarden gequoted worden
      const escapedValue = `"${String(issue.value).replace(/"/g, '""')}"`;
      const escapedProbleem = `"${issue.probleem.replace(/"/g, '""')}"`;
      lines.push(`${issue.rowIndex},"${col.name}",${escapedProbleem},${escapedValue}`);
    }
  }

  return lines.join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// HOOFD ANALYSE FUNCTIE — PUBLIEKE API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Analyseert een geparsed CSV-bestand en retourneert een volledig kwaliteitsrapport.
 *
 * @param {Object} parsed - Resultaat van parseCSV()
 * @param {Function} [onProgress] - Optionele callback: onProgress(percentage, bericht)
 * @returns {Object} rapport met totaalscore, kolomresultaten, statistieken en issues
 */
function analyzeCSV(parsed, onProgress = null) {
  const { headers, rows, totalRows, totalColumns } = parsed;

  const progress = (pct, msg) => { if (onProgress) onProgress(pct, msg); };

  progress(0, 'Analyse starten...');

  const columnResults = [];
  let totalIssueCount = 0;

  for (let colIndex = 0; colIndex < headers.length; colIndex++) {
    // Haal alle waarden voor deze kolom op (als platte array)
    const values = rows.map(row => row[colIndex] ?? '');

    // Voortgangsmelding per kolom (voor de voortgangsbalk in de UI)
    const pct = Math.round((colIndex / headers.length) * 90);
    progress(pct, `Analyseer kolom: ${headers[colIndex]}`);

    // Type detectie
    const { dominantType, typeCounts, nonEmptyCount } = detectColumnType(values);

    // Kwaliteitschecks (volgorde maakt niet uit, ze zijn onafhankelijk)
    const completeness = checkCompleteness(values);
    const uniqueness   = checkUniqueness(values);
    const consistency  = checkConsistency(values, dominantType);
    const outliers     = checkOutliers(values, dominantType);

    // Kolom-eindscore
    const score = calcColumnScore(completeness, uniqueness, consistency, outliers);
    const { label: scoreLabel, level: scoreLevel } = scoreToLevel(score);

    // Tel issues voor het statistieken-overzicht
    const colIssueCount = completeness.issues.length +
      uniqueness.issues.length +
      consistency.issues.length +
      outliers.issues.length;
    totalIssueCount += colIssueCount;

    // Stel de meest opvallende bevinding samen als korte samenvatting
    const summary = buildColumnSummary(completeness, uniqueness, consistency, outliers, colIssueCount);

    columnResults.push({
      name: headers[colIndex],
      index: colIndex,
      dominantType,
      typeCounts,
      nonEmptyCount,
      completeness,
      uniqueness,
      consistency,
      outliers,
      score,
      scoreLabel,
      scoreLevel,
      summary,
      totalIssues: colIssueCount,
    });
  }

  progress(92, 'Totaalscore berekenen...');

  const columnScores = columnResults.map(c => c.score);
  const totalScore = calcTotalScore(columnScores);
  const { label: totalLabel, level: totalLevel } = scoreToLevel(totalScore);

  // Hoeveel rijen zijn volledig schoon? (geen enkele issue in enige kolom)
  const rowsWithIssues = new Set();
  for (const col of columnResults) {
    const allIssues = [
      ...col.completeness.issues,
      ...col.uniqueness.issues,
      ...col.consistency.issues,
      ...col.outliers.issues,
    ];
    allIssues.forEach(i => rowsWithIssues.add(i.rowIndex));
  }
  const cleanRowCount = totalRows - rowsWithIssues.size;
  const cleanRowRate = totalRows > 0 ? cleanRowCount / totalRows : 1;

  progress(100, 'Klaar!');

  return {
    // Metadata
    totalRows,
    totalColumns,
    delimiter: parsed.delimiter,
    hasHeaders: parsed.hasHeaders,

    // Totaalscoring
    totalScore,
    totalLabel,
    totalLevel,

    // Per-kolom resultaten
    columns: columnResults,

    // Statistieken
    stats: {
      totalIssues: totalIssueCount,
      cleanRowCount,
      cleanRowRate,
      rowsWithIssueCount: rowsWithIssues.size,
    },

    // Export helper
    exportCSV: () => buildExportCSV({ columns: columnResults }),
  };
}

/**
 * Bouwt een korte, menselijk-leesbare samenvatting van de bevindingen voor een kolom.
 * Gebruikt als ondertitel op de scorecard.
 */
function buildColumnSummary(completeness, uniqueness, consistency, outliers, totalIssues) {
  if (totalIssues === 0) return 'Geen problemen gevonden';

  const parts = [];

  if (completeness.emptyCount > 0) {
    const pct = Math.round(completeness.emptyRate * 100);
    parts.push(`${pct}% leeg`);
  }
  if (uniqueness.duplicateCount > 0) {
    parts.push(`${uniqueness.duplicateCount} duplicaat${uniqueness.duplicateCount !== 1 ? 'en' : ''}`);
  }
  if (consistency.inconsistentCount > 0) {
    parts.push(`${consistency.inconsistentCount} type-afwijking${consistency.inconsistentCount !== 1 ? 'en' : ''}`);
  }
  if (outliers.outlierCount > 0) {
    parts.push(`${outliers.outlierCount} uitbijter${outliers.outlierCount !== 1 ? 's' : ''}`);
  }

  return parts.join(' · ');
}

// Exporteer naar globale scope (browser) of Web Worker
if (typeof window !== 'undefined') {
  window.CSVAnalyzer = { analyzeCSV, scoreToLevel, buildExportCSV, THRESHOLDS, SCORE_WEIGHTS };
} else if (typeof self !== 'undefined') {
  self.CSVAnalyzer = { analyzeCSV, scoreToLevel, buildExportCSV, THRESHOLDS, SCORE_WEIGHTS };
}
