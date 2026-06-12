/**
 * nav.js — Gedeelde navigatielogica voor alle pagina's
 *
 * Verantwoordelijkheden:
 *   1. Navbar transparant → solid bij scrollen
 *   2. Hamburger-menu (open/dicht) op mobiel
 *   3. Actieve-pagina markering op basis van huidige URL
 *   4. Fade-in animatie bij het laden van elke pagina
 */

'use strict';

(function () {

  // ── Initialiseer zodra de DOM geladen is ──────────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    initNavScroll();
    initHamburger();
    markActivePage();
    initPageFadeIn();
  });

  // ── 1. Navbar scroll-effect ───────────────────────────────────────────────
  // Bij laden is de navbar transparant (klasse 'nav--transparent').
  // Zodra de gebruiker meer dan 20px gescrolld heeft, krijgt hij 'nav--solid'.
  function initNavScroll() {
    const nav = document.querySelector('.site-nav');
    if (!nav) return;

    function onScroll() {
      if (window.scrollY > 20) {
        nav.classList.add('nav--solid');
        nav.classList.remove('nav--transparent');
      } else {
        nav.classList.add('nav--transparent');
        nav.classList.remove('nav--solid');
      }
    }

    // Direct aanroepen zodat de juiste klasse meteen al zit bij een pagina
    // die niet bovenaan begint (bijv. na een refresh mid-page)
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // ── 2. Hamburger-menu ─────────────────────────────────────────────────────
  function initHamburger() {
    const btn   = document.querySelector('.nav__hamburger');
    const menu  = document.querySelector('.nav__links');
    const lines = document.querySelectorAll('.hamburger-line');

    if (!btn || !menu) return;

    btn.addEventListener('click', () => {
      const isOpen = menu.classList.toggle('nav__links--open');
      btn.setAttribute('aria-expanded', isOpen);

      // Animeer de drie lijntjes naar een × (kruis)
      lines.forEach((line, i) => {
        line.classList.toggle('hamburger-line--active', isOpen);
      });
    });

    // Sluit menu als de gebruiker buiten de nav klikt
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.site-nav')) {
        menu.classList.remove('nav__links--open');
        btn.setAttribute('aria-expanded', 'false');
        lines.forEach(l => l.classList.remove('hamburger-line--active'));
      }
    });

    // Sluit menu bij het klikken op een link (handig op mobiel)
    menu.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', () => {
        menu.classList.remove('nav__links--open');
        lines.forEach(l => l.classList.remove('hamburger-line--active'));
      });
    });
  }

  // ── 3. Actieve pagina ─────────────────────────────────────────────────────
  // Vergelijk de href van elke navlink met de huidige paginanaam.
  function markActivePage() {
    const currentPage = window.location.pathname.split('/').pop() || 'index.html';
    const links = document.querySelectorAll('.nav__link');

    links.forEach(link => {
      const href = link.getAttribute('href');
      if (href === currentPage || (currentPage === '' && href === 'index.html')) {
        link.classList.add('nav__link--active');
        link.setAttribute('aria-current', 'page');
      }
    });
  }

  // ── 4. Pagina fade-in ─────────────────────────────────────────────────────
  // Voeg een klasse toe die een CSS-animatie activeert zodra de pagina geladen is.
  function initPageFadeIn() {
    document.body.classList.add('page--loaded');
  }

})();
