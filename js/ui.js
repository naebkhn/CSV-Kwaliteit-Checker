/**
 * ui.js — Alle DOM-manipulatie, animaties en interacties voor tool.html
 *
 * Verantwoordelijkheden:
 *   1. Canvas animated background (zwevende datapunten / grid)
 *   2. Drag & drop zone met glow, ripple-effect
 *   3. Voortgangsbalk + scan-lijn animatie
 *   4. Analyse aanroepen via Web Worker (of fallback direct)
 *   5. Circulaire gauge met count-up animatie
 *   6. Scorecard stagger-animatie met count-up getallen
 *   7. Uitklapbare detail-tabellen
 *   8. Export naar CSV
 *   9. Demo-CSV met bewuste fouten laden
 */

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// 1. CANVAS ANIMATED BACKGROUND
// Zweevende datapunten met verbindende lijnen — subtiel, mag niet afleiden.
// ─────────────────────────────────────────────────────────────────────────────

(function initCanvas() {
  const canvas = document.getElementById('bg-canvas');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  let width, height;
  let particles = [];
  let animFrameId;
  let isVisible = true;

  // Stel canvas-grootte in op het venster
  function resize() {
    width  = canvas.width  = window.innerWidth;
    height = canvas.height = window.innerHeight;
  }

  // Maak de initiële set deeltjes aan
  function createParticles() {
    const count = Math.floor((width * height) / 14000); // dichtheid op basis van oppervlak
    particles = Array.from({ length: count }, () => ({
      x:   Math.random() * width,
      y:   Math.random() * height,
      vx:  (Math.random() - 0.5) * 0.3,   // trage horizontale beweging
      vy:  (Math.random() - 0.5) * 0.3,   // trage verticale beweging
      r:   Math.random() * 1.5 + 0.5,     // straal 0.5–2px
      opacity: Math.random() * 0.4 + 0.1,
    }));
  }

  // Teken één frame
  function draw() {
    ctx.clearRect(0, 0, width, height);

    // Teken verbindende lijnen tussen deeltjes die dicht bij elkaar zijn
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < 100) {
          // Lijn wordt doorzichtiger naar mate de afstand groter is
          const alpha = (1 - dist / 100) * 0.08;
          ctx.beginPath();
          ctx.strokeStyle = `rgba(59, 130, 246, ${alpha})`;
          ctx.lineWidth = 0.5;
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.stroke();
        }
      }
    }

    // Teken de deeltjes zelf
    for (const p of particles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(59, 130, 246, ${p.opacity})`;
      ctx.fill();
    }
  }

  // Update de posities van alle deeltjes
  function update() {
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;

      // Stuit af tegen de randen (zachte terugkeer)
      if (p.x < 0 || p.x > width)  p.vx *= -1;
      if (p.y < 0 || p.y > height) p.vy *= -1;
    }
  }

  // Animatielus met requestAnimationFrame
  function loop() {
    if (isVisible) {
      update();
      draw();
    }
    animFrameId = requestAnimationFrame(loop);
  }

  // Pauze als de tab niet zichtbaar is (bespaart CPU/accu)
  document.addEventListener('visibilitychange', () => {
    isVisible = !document.hidden;
  });

  window.addEventListener('resize', () => {
    resize();
    createParticles(); // herverdeel deeltjes na resize
  });

  resize();
  createParticles();
  loop();
})();

// ─────────────────────────────────────────────────────────────────────────────
// 2. DRAG & DROP ZONE
// ─────────────────────────────────────────────────────────────────────────────

const dropZone   = document.getElementById('drop-zone');
const fileInput  = document.getElementById('file-input');

// Voorkom standaard browser-gedrag: we willen zelf het droppen afhandelen
['dragenter', 'dragover', 'dragleave', 'drop'].forEach(evt => {
  dropZone.addEventListener(evt, e => { e.preventDefault(); e.stopPropagation(); });
  document.body.addEventListener(evt, e => { e.preventDefault(); e.stopPropagation(); });
});

// Visuele feedback bij drag-over
dropZone.addEventListener('dragenter', () => dropZone.classList.add('drop-zone--drag-over'));
dropZone.addEventListener('dragover',  () => dropZone.classList.add('drop-zone--drag-over'));
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drop-zone--drag-over'));

// Verwerk het gedropt bestand
dropZone.addEventListener('drop', (e) => {
  dropZone.classList.remove('drop-zone--drag-over');

  const file = e.dataTransfer.files[0];
  if (!file) return;

  // Ripple-animatie op de droplocatie
  triggerRipple(e.clientX - dropZone.getBoundingClientRect().left,
                e.clientY - dropZone.getBoundingClientRect().top);

  processFile(file);
});

// Klik op de drop-zone → open bestandskiezer
dropZone.addEventListener('click', (e) => {
  if (e.target.closest('button')) return; // laat knoppen hun eigen handler afhandelen
  fileInput.click();
});

// Klassieke file picker
fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) processFile(file);
  fileInput.value = ''; // reset zodat hetzelfde bestand nogmaals gekozen kan worden
});

/**
 * Maakt een cirkelend ripple-effect op de opgegeven x/y positie binnen de drop-zone.
 */
function triggerRipple(x, y) {
  const ripple = document.createElement('div');
  ripple.className = 'ripple';
  const size = Math.max(dropZone.offsetWidth, dropZone.offsetHeight);
  ripple.style.cssText = `
    width: ${size}px; height: ${size}px;
    left: ${x - size / 2}px; top: ${y - size / 2}px;
  `;
  dropZone.appendChild(ripple);
  ripple.addEventListener('animationend', () => ripple.remove());
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. DEMO CSV
// Een demo-bestand met vastgoeddata en bewuste fouten:
// lege postcodes, dubbele IDs, negatieve bedragen, type-afwijkingen
// ─────────────────────────────────────────────────────────────────────────────

document.getElementById('btn-demo')?.addEventListener('click', () => {
  const demoCSV = [
    'ID;Straat;Postcode;Plaats;Huurprijs;Oppervlakte;Email huurder;Mutatiedatum',
    '1001;Kerkstraat 12;1234 AB;Amsterdam;850;68;jan.de.vries@email.nl;2024-01-15',
    '1002;Molenweg 5;;Utrecht;920;75;p.bakker@bedrijf.nl;2024-02-01',
    '1003;Dorpsstraat 88;3456CD;Rotterdam;1100;90;info@niet-valide;2024-01-20',
    '1004;Nieuwe Laan 3;2345 BC;Den Haag;-200;55;s.jansen@mail.nl;2024-03-10',
    '1001;Kerkstraat 12;1234 AB;Amsterdam;850;68;jan.de.vries@email.nl;2024-01-15',
    '1005;Vlietweg 7;;Leiden;780;62;;2024-02-28',
    '1006;Beatrixlaan 22;5678 EF;Eindhoven;onbekend;80;m.visser@corp.nl;2024-04-05',
    '1007;Stationsplein 1;9012 GH;Groningen;1250;110;r.wolters@nl.nl;15-05-2024',
    '1008;Parkweg 45;1234 AB;Amsterdam;975;72;t.smit@gmail.com;2024-05-20',
    '1009;Koninginneweg 8;;Haarlem;860;65;a.berg@mail.nl;2024-06-01',
    '1010;Industrieweg 3;7890 IJ;Tilburg;5500;900;facility@groot.nl;2024-06-15',
    '1011;Rozenstraat 19;2345BC;Amsterdam;890;70;k.mulder@online.nl;',
    '1012;Westzeedijk 100;N/A;Rotterdam;1050;85;c.dekker@port.nl;2024-07-01',
    '1013;Laan 40;4567 KL;Utrecht;940;78;f.hoek@edu.nl;2024-07-15',
    '1013;Laan 40;4567 KL;Utrecht;940;78;f.hoek@edu.nl;2024-07-15',
  ].join('\n');

  // Zet de string om naar een File-object zodat we dezelfde processFile-flow kunnen gebruiken
  const blob = new Blob([demoCSV], { type: 'text/csv' });
  const file = new File([blob], 'vastgoed_demo.csv', { type: 'text/csv' });
  processFile(file);
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. BESTANDSVERWERKING: lezen → analyseren → renderen
// ─────────────────────────────────────────────────────────────────────────────

let currentReport = null; // bewaar het rapport voor de export-knop

/**
 * Leest een bestand, valideert het, en start de analyse-pipeline.
 */
function processFile(file) {
  // Validatie 1: bestand moet een CSV-extensie of text-type hebben
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext !== 'csv' && ext !== 'txt' && !file.type.startsWith('text/')) {
    showError(`Dit lijkt geen CSV-bestand te zijn (bestandstype: ${file.type || ext}). Kies een .csv bestand.`);
    return;
  }

  // Validatie 2: bestand mag niet te groot zijn (browser-geheugen)
  if (file.size > 50 * 1024 * 1024) { // 50 MB
    showError('Het bestand is groter dan 50 MB. Probeer een kleiner bestand, of splits het op.');
    return;
  }

  hideError();
  hideResults();
  showProgress(0, `Bestand inlezen: ${file.name}`);

  const reader = new FileReader();
  reader.onload = (e) => {
    const text = e.target.result;
    startAnalysis(text, file.name);
  };
  reader.onerror = () => showError('Kon het bestand niet lezen. Probeer het opnieuw.');
  reader.readAsText(file, 'UTF-8');
}

/**
 * Start de eigenlijke analyse — via Web Worker als die beschikbaar is,
 * anders direct in de hoofdthread (met een risico op UI-freeze bij grote bestanden).
 */
function startAnalysis(text, filename) {
  // Toon de scan-lijn animatie voor visueel effect
  showScanLine();

  // Minimale vertraging zodat de scan-animatie zichtbaar is
  setTimeout(() => {
    if (typeof Worker !== 'undefined') {
      runWithWorker(text, filename);
    } else {
      runDirectly(text, filename);
    }
  }, 400);
}

/**
 * Analyse via Web Worker (aanbevolen — UI blijft responsief).
 */
function runWithWorker(text, filename) {
  const worker = new Worker('js/worker.js');

  worker.onmessage = (e) => {
    const { type, percentage, message, report, message: errMsg } = e.data;

    if (type === 'progress') {
      showProgress(percentage, message);

    } else if (type === 'done') {
      worker.terminate();
      hideScanLine();
      currentReport = report;
      // Voeg exportCSV functie terug toe (kan niet via postMessage)
      currentReport.exportCSV = () => window.CSVAnalyzer.buildExportCSV(report);
      renderResults(report, filename);

    } else if (type === 'error') {
      worker.terminate();
      hideScanLine();
      hideProgress();
      showError(errMsg);
    }
  };

  worker.onerror = (e) => {
    worker.terminate();
    hideScanLine();
    // Fallback: probeer het direct
    console.warn('Worker mislukt, val terug op directe verwerking:', e);
    runDirectly(text, filename);
  };

  worker.postMessage({ type: 'analyze', text });
}

/**
 * Directe analyse in de hoofdthread (fallback als Worker niet beschikbaar is).
 */
function runDirectly(text, filename) {
  try {
    showProgress(10, 'CSV verwerken...');
    const parsed = window.CSVParser.parseCSV(text);

    showProgress(20, 'Analyse starten...');
    const report = window.CSVAnalyzer.analyzeCSV(parsed, (pct, msg) => {
      showProgress(20 + Math.round(pct * 0.75), msg);
    });

    hideScanLine();
    currentReport = report;
    renderResults(report, filename);

  } catch (err) {
    hideScanLine();
    hideProgress();
    showError(err.message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. VOORTGANG & SCAN LIJN
// ─────────────────────────────────────────────────────────────────────────────

const progressContainer = document.getElementById('progress-container');
const progressFill      = document.getElementById('progress-fill');
const progressMsg       = document.getElementById('progress-msg');
const progressPct       = document.getElementById('progress-pct');
const scanLine          = document.getElementById('scan-line');

function showProgress(pct, message) {
  progressContainer.classList.add('visible');
  progressFill.style.width = `${pct}%`;
  if (progressMsg) progressMsg.textContent = message;
  if (progressPct) progressPct.textContent = `${pct}%`;
}

function hideProgress() {
  progressContainer.classList.remove('visible');
}

function showScanLine() {
  scanLine.classList.add('active');
}

function hideScanLine() {
  // Wacht tot de animatie afgelopen is voordat we hem verbergen
  setTimeout(() => scanLine.classList.remove('active'), 900);
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. RESULTATEN RENDEREN
// ─────────────────────────────────────────────────────────────────────────────

const resultsSection = document.getElementById('results-section');

function hideResults() {
  if (resultsSection) resultsSection.style.display = 'none';
}

function showResults() {
  if (resultsSection) {
    resultsSection.style.display = 'block';
    // Scroll smooth naar de resultaten
    setTimeout(() => {
      resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  }
}

/**
 * Vult alle resultaat-elementen in met de rapport-data en start de animaties.
 */
function renderResults(report, filename) {
  hideProgress();
  showResults();

  // Bestandsnaam bovenaan tonen
  const fileLabel = document.getElementById('file-label');
  if (fileLabel) fileLabel.textContent = filename;

  // Statistieken
  animateCount('stat-rows',   report.totalRows);
  animateCount('stat-cols',   report.totalColumns);
  animateCount('stat-issues', report.stats.totalIssues);
  animateCount('stat-clean',  Math.round(report.stats.cleanRowRate * 100), '%');

  // Gauge
  renderGauge(report.totalScore, report.totalLevel);

  // Totaallabel
  const statusEl = document.getElementById('gauge-status');
  if (statusEl) {
    statusEl.textContent = report.totalLabel;
    statusEl.className = `gauge-status level--${report.totalLevel}`;
  }

  // Kolom-scorecards
  renderCards(report.columns);
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. CIRCULAIRE GAUGE MET ANIMATIE
// ─────────────────────────────────────────────────────────────────────────────

function renderGauge(score, level) {
  const svg        = document.getElementById('gauge-svg');
  const fillCircle = document.getElementById('gauge-fill');
  const scoreEl    = document.getElementById('gauge-score');

  if (!svg || !fillCircle || !scoreEl) return;

  // De cirkel heeft een bepaalde omtrek. We animeren stroke-dashoffset van
  // volledige omtrek (= leeg) naar de offset die overeenkomt met de score.
  const radius     = fillCircle.r.baseVal.value;
  const circumference = 2 * Math.PI * radius;

  // Start: volledig "leeg" (offset = volledige omtrek)
  fillCircle.style.strokeDasharray  = circumference;
  fillCircle.style.strokeDashoffset = circumference;

  // Kleur bepaalt op basis van eindscore, maar animeer van rood → oranje → groen
  // tijdens het vullen. We gebruiken CSS transition op stroke, en zetten de
  // eindkleur na een korte vertraging.
  fillCircle.style.stroke = '#ef4444'; // begin: rood

  // Score-teller begint bij 0 en telt op
  let currentDisplayed = 0;

  // Kleine delay zodat de kaart al zichtbaar is vóór de animatie start
  setTimeout(() => {
    // Animeer de dashoffset naar de score-positie
    const targetOffset = circumference - (score / 100) * circumference;
    fillCircle.style.strokeDashoffset = targetOffset;

    // Animeer de kleur mee: rood → oranje → groen afhankelijk van score
    setTimeout(() => {
      const color = level === 'goed' ? '#22c55e' : level === 'waarschuwing' ? '#f59e0b' : '#ef4444';
      fillCircle.style.stroke = color;
    }, 800); // halverwege de animatie van kleur wisselen

    // Count-up animatie voor het getal in het midden
    animateCounter(scoreEl, 0, score, 1400);
  }, 300);
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. SCORECARD RENDERING + STAGGER ANIMATIE
// ─────────────────────────────────────────────────────────────────────────────

function renderCards(columns) {
  const grid = document.getElementById('cards-grid');
  if (!grid) return;

  grid.innerHTML = ''; // verwijder eventuele vorige resultaten

  columns.forEach((col, i) => {
    const card = buildCardElement(col);
    grid.appendChild(card);

    // Stagger: elke kaart 60ms later zichtbaar — geeft een golf-effect
    setTimeout(() => {
      card.style.transition = `opacity 0.4s ease, transform 0.4s ease`;
      card.classList.add('card-visible');

      // Start de volledigheids-balk animatie nadat de kaart zichtbaar is
      setTimeout(() => {
        const bar = card.querySelector('.completeness-bar__fill');
        if (bar) {
          const completeness = (col.completeness.nonEmptyCount ?? 0) /
            Math.max(col.completeness.emptyCount + (col.completeness.nonEmptyCount ?? 0), 1);
          // completionRate = 1 - emptyRate
          const rate = 1 - col.completeness.emptyRate;
          bar.style.width = `${Math.round(rate * 100)}%`;
        }
      }, 200);

    }, 100 + i * 60);
  });
}

/**
 * Bouwt het DOM-element voor één scorecard (inclusief de verborgen detail-tabel).
 */
function buildCardElement(col) {
  const levelClass = `level--${col.scoreLevel}`;

  // Alle issues samenvoegen voor de detail-tabel
  const allIssues = [
    ...col.completeness.issues.map(i => ({ ...i, check: 'Volledigheid' })),
    ...col.uniqueness.issues.map(i => ({ ...i, check: 'Uniciteit' })),
    ...col.consistency.issues.map(i => ({ ...i, check: 'Consistentie' })),
    ...col.outliers.issues.map(i => ({ ...i, check: 'Outlier' })),
  ].sort((a, b) => a.rowIndex - b.rowIndex);

  // Dedupliceer op rijnummer + probleem (een cel kan in meerdere checks voorkomen)
  const seen = new Set();
  const uniqueIssues = allIssues.filter(i => {
    const key = `${i.rowIndex}-${i.probleem}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const card = document.createElement('div');
  card.className = `score-card bg-${col.scoreLevel}`;

  card.innerHTML = `
    <div class="score-card__header">
      <span class="score-card__name" title="${escapeHtml(col.name)}">${escapeHtml(col.name)}</span>
      <span class="score-card__score-num ${levelClass}" id="score-num-${col.index}">0</span>
    </div>
    <div class="score-card__body">
      <div class="score-card__type">
        <span class="type-badge">${typeIcon(col.dominantType)} ${col.dominantType}</span>
      </div>
      <p class="score-card__summary">${escapeHtml(col.summary)}</p>
      <div class="completeness-bar">
        <div class="completeness-bar__label">
          <span>Volledigheid</span>
          <span>${Math.round((1 - col.completeness.emptyRate) * 100)}%</span>
        </div>
        <div class="completeness-bar__track">
          <div class="completeness-bar__fill completeness-bar__fill--${col.scoreLevel}"></div>
        </div>
      </div>
    </div>
    <div class="score-card__footer">
      <span>${uniqueIssues.length === 0 ? '✓ Geen problemen' : `${uniqueIssues.length} issue${uniqueIssues.length !== 1 ? 's' : ''} gevonden`}</span>
      <i class="score-card__expand-icon">▾</i>
    </div>

    <!-- Detail tabel (ingeklapt) -->
    <div class="detail-panel" id="detail-${col.index}">
      <div class="detail-panel__inner">
        ${buildDetailTable(uniqueIssues)}
      </div>
    </div>
  `;

  // Count-up animatie voor het score-getal
  setTimeout(() => {
    const numEl = card.querySelector(`#score-num-${col.index}`);
    if (numEl) animateCounter(numEl, 0, col.score, 900);
  }, 200 + col.index * 60);

  // Uitklap-gedrag: klik op de kaart (maar niet op de detail-tabel zelf)
  card.addEventListener('click', (e) => {
    if (e.target.closest('.detail-panel')) return;
    toggleDetailPanel(card, col.index);
  });

  return card;
}

/**
 * Klapt de detail-tabel van een scorecard open of dicht.
 */
function toggleDetailPanel(card, colIndex) {
  const panel = document.getElementById(`detail-${colIndex}`);
  if (!panel) return;

  const isOpen = panel.classList.toggle('open');
  card.classList.toggle('expanded', isOpen);
}

/**
 * Bouwt de HTML voor de detail-tabel met foutieve rijen.
 */
function buildDetailTable(issues) {
  if (issues.length === 0) {
    return `<div class="detail-panel__empty">✓ Alle waarden in deze kolom zijn in orde</div>`;
  }

  const rows = issues.slice(0, 200).map(i => `
    <tr>
      <td class="rij-num">${i.rowIndex}</td>
      <td class="waarde" title="${escapeHtml(String(i.value))}">${escapeHtml(String(i.value) || '(leeg)')}</td>
      <td class="probleem">${escapeHtml(i.probleem)}</td>
    </tr>
  `).join('');

  const moreNote = issues.length > 200
    ? `<tr><td colspan="3" style="text-align:center;color:var(--clr-text-3);padding:8px">
        … en nog ${issues.length - 200} meer issues (download het rapport voor een compleet overzicht)
       </td></tr>`
    : '';

  return `
    <table class="detail-table">
      <thead>
        <tr>
          <th>Rij</th>
          <th>Waarde</th>
          <th>Probleem</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
        ${moreNote}
      </tbody>
    </table>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. EXPORT
// ─────────────────────────────────────────────────────────────────────────────

document.getElementById('btn-export')?.addEventListener('click', () => {
  if (!currentReport) return;

  const csv = window.CSVAnalyzer.buildExportCSV(currentReport);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `kwaliteitsrapport_${new Date().toISOString().slice(0,10)}.csv`;
  link.click();

  // Ruim de object-URL op (anders leakt geheugen)
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ─────────────────────────────────────────────────────────────────────────────
// 10. FOUTMELDING
// ─────────────────────────────────────────────────────────────────────────────

function showError(message) {
  const box = document.getElementById('error-box');
  const msg = document.getElementById('error-msg');
  if (!box || !msg) return;
  msg.textContent = message;
  box.classList.add('visible');
}

function hideError() {
  document.getElementById('error-box')?.classList.remove('visible');
}

// ─────────────────────────────────────────────────────────────────────────────
// HULPFUNCTIES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Animeert een getal-element van startwaarde naar eindwaarde.
 * Gebruikt requestAnimationFrame voor vloeiende animatie.
 */
function animateCounter(element, from, to, duration) {
  const start = performance.now();
  function step(now) {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    // Easing: cubic-bezier-achtig (ease-out)
    const eased = 1 - Math.pow(1 - progress, 3);
    element.textContent = Math.round(from + (to - from) * eased);
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/**
 * Zoekt een element op ID en animeert zijn tekstinhoud van 0 naar value.
 * Optioneel: voeg een suffix toe (bijv. '%').
 */
function animateCount(id, value, suffix = '') {
  const el = document.getElementById(id);
  if (!el) return;
  const start = performance.now();
  const duration = 1000;
  function step(now) {
    const progress = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.round(value * eased) + suffix;
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/**
 * Geeft een emoji-icoon voor elk datatype.
 */
function typeIcon(type) {
  const icons = {
    getal:    '🔢',
    datum:    '📅',
    email:    '📧',
    postcode: '📮',
    telefoon: '📞',
    tekst:    '📝',
    leeg:     '⬜',
  };
  return icons[type] || '❓';
}

/**
 * Escapet HTML-speciale tekens om XSS te voorkomen.
 * ALTIJD gebruiken bij het injecteren van gebruikersdata in innerHTML.
 */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}
