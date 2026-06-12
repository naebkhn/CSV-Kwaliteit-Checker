/**
 * worker.js — Web Worker voor zware CSV-verwerking
 *
 * Waarom een Web Worker?
 * JavaScript is single-threaded. Als we een bestand van 100.000 rijen in de
 * hoofdthread analyseren, bevriest de browser-UI volledig totdat het klaar is —
 * scrolls, animaties, knoppen: alles staat stil. Een Web Worker draait in een
 * aparte thread, waardoor de UI vloeiend blijft.
 *
 * Communicatie gaat via postMessage / onmessage (geen gedeeld geheugen).
 * De worker ontvangt: { type: 'analyze', text: '...' }
 * De worker stuurt terug:
 *   { type: 'progress', percentage: 42, message: 'Analyseer kolom: Naam' }
 *   { type: 'done', report: { ... } }
 *   { type: 'error', message: '...' }
 */

'use strict';

// Importeer parser en analyzer via importScripts (de Web Worker API voor scripts).
// Dit werkt hetzelfde als een <script>-tag, maar dan in de worker-context.
importScripts('parser.js', 'analyzer.js');

// Luister naar berichten van de hoofdthread
self.onmessage = function(event) {
  const { type, text } = event.data;

  if (type !== 'analyze') return;

  try {
    // Stap 1: parsen
    self.postMessage({ type: 'progress', percentage: 5, message: 'CSV verwerken...' });
    const parsed = self.CSVParser.parseCSV(text);

    // Stap 2: analyseren met voortgangsrapportage
    self.postMessage({ type: 'progress', percentage: 15, message: 'Analyse starten...' });

    const report = self.CSVAnalyzer.analyzeCSV(parsed, (pct, message) => {
      // Schaal de analyse-voortgang van 15% naar 95%
      const scaledPct = 15 + Math.round(pct * 0.80);
      self.postMessage({ type: 'progress', percentage: scaledPct, message });
    });

    // Stap 3: klaar — stuur het rapport terug.
    // Let op: functies zijn NIET overdraagbaar via postMessage (ze worden niet geserialiseerd).
    // Daarom verwijderen we exportCSV hier en sturen we de ruwe data mee.
    const { exportCSV, ...serializableReport } = report;

    self.postMessage({ type: 'done', report: serializableReport });

  } catch (err) {
    self.postMessage({ type: 'error', message: err.message });
  }
};
