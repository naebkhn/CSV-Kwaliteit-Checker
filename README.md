# CSV Data Quality Checker

A portfolio web-app that lets you drag and drop a CSV file and instantly receive a visual data quality report — entirely in your browser, with zero data upload.

> **Inspired by** a real data quality project I worked on at a housing corporation, where data migrations frequently failed due to missing postal codes, duplicate IDs, and invalid field formats in resident and property datasets.

---

## What problem does it solve?

Data migrations and everyday business data are full of silent errors:

- Empty fields that downstream systems expect to be populated
- Duplicate records that corrupt aggregations and joins
- Type inconsistencies ("unknown" in a numeric column) that break ETL pipelines
- Statistical outliers that indicate data entry mistakes

This tool makes those issues visible in seconds — before they cause damage in production.

---

## Privacy first

**Everything runs client-side.** Your data never leaves your browser.

- No server, no API calls, no file upload
- No analytics scripts, no cookies, no tracking
- The only external dependency is the Inter typeface from Google Fonts (removable)

You can safely load sensitive business data — employee records, financial exports, customer databases.

---

## Features

| Feature | Details |
|---|---|
| **Drag & drop** | Plus a classic file picker and a demo button |
| **Auto-delimiter detection** | Comma, semicolon, tab — sampled from the first 10 lines |
| **Header detection** | Heuristic: >50% text-like cells in row 1 = headers |
| **Type detection** | Number, date, email, Dutch postal code, phone, text |
| **Completeness check** | % empty / null / whitespace cells per column |
| **Uniqueness check** | Duplicate detection per column |
| **Consistency check** | Cells that deviate from the column's dominant type |
| **Outlier detection** | IQR method (Tukey's fences) on numeric columns |
| **Total score 0–100** | Weighted average of column scores with three levels |
| **Detail tables** | Click a scorecard → see the exact row numbers and values |
| **Export** | Download a quality report as CSV |
| **Large files** | Web Worker keeps the UI responsive for 100k+ rows |
| **Responsive** | Mobile-friendly, hamburger menu |

---

## Techniques used

### Custom CSV parser (`js/parser.js`)
- RFC 4180-compliant: handles quoted fields, commas inside quotes, `""` escape sequences
- Removes Excel's UTF-8 BOM (`0xFEFF`)
- Normalises `\r\n`, `\n`, and legacy `\r` line endings
- Auto-detects delimiter by counting occurrences outside quoted strings

### IQR outlier detection (`js/analyzer.js → checkOutliers`)
Standard deviation is influenced by outliers themselves, making it unreliable for outlier detection. The IQR method uses quartiles (medians), which are robust:

```
Q1 = 25th percentile
Q3 = 75th percentile
IQR = Q3 − Q1
Lower fence = Q1 − 1.5 × IQR
Upper fence = Q3 + 1.5 × IQR
```

Values outside [lower, upper] are flagged as outliers.

### Web Worker (`js/worker.js`)
JavaScript is single-threaded. Parsing 100k rows blocks the UI. The Web Worker runs `parser.js` + `analyzer.js` in a separate thread and sends progress messages back via `postMessage`, so animations and buttons remain responsive during analysis.

### Canvas animation (`js/ui.js → initCanvas`)
Floating particle network using `requestAnimationFrame`. Pauses when the browser tab is hidden (`visibilitychange`) to save CPU and battery.

### Animated SVG gauge (`js/ui.js → renderGauge`)
A circular progress indicator built with SVG `stroke-dashoffset` animation. The stroke colour transitions from red → orange → green as the score fills in, using CSS `transition` on the `stroke` property.

### Scroll-reveal (`index.html → IntersectionObserver`)
Feature cards animate in as they enter the viewport. Uses the native `IntersectionObserver` API with a graceful fallback for older browsers.

### Scoring formula

```
Column score = 
  completeness  × 0.40
  + consistency × 0.30
  + uniqueness  × 0.20
  + outliers    × 0.10

Total score = average of all column scores
```

| Score | Level |
|---|---|
| 80–100 | ✅ Healthy |
| 50–79  | ⚠️ Warning |
| 0–49   | ❌ Problem |

---

## Pages

| Page | Description |
|---|---|
| `index.html` | Landing page: hero, animated background, scroll-reveal feature cards, CTA |
| `tool.html` | The tool itself: drag & drop, analysis, animated gauge, scorecards, detail tables |
| `methode.html` | Methodology: explains every check, threshold, and the scoring formula |

---

## Run locally

No build step, no dependencies to install. Just open the files in a browser.

**Option 1 — Direct (simplest)**
```
Open index.html in your browser
```
Note: the Web Worker requires files to be served over HTTP. The tool falls back to in-thread analysis if workers are unavailable (no crash, just potential UI freeze for very large files).

**Option 2 — Local HTTP server (recommended)**
```bash
# Python
python3 -m http.server 8080

# Node.js (npx)
npx serve .

# PHP
php -S localhost:8080
```
Then open `http://localhost:8080`.

---

## Project structure

```
csv-kwaliteit-checker/
├── index.html          Landing page
├── tool.html           The tool
├── methode.html        Methodology explanation
├── css/
│   └── style.css       Shared stylesheet (all pages)
└── js/
    ├── parser.js       RFC 4180 CSV parser, delimiter & header detection
    ├── analyzer.js     Quality checks: completeness, uniqueness, consistency, outliers
    ├── worker.js       Web Worker wrapper — keeps the UI responsive
    ├── ui.js           DOM rendering, animations, gauge, drag & drop
    └── nav.js          Shared navigation: scroll effect, hamburger menu, active page
```

---

## Screenshots

> *(Add screenshots here)*

---

## Author

**Nabil Naebkhill** — [github.com/nabilnaebkhill](https://github.com/nabilnaebkhill)
