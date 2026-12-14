'use strict';

const menuButton = document.querySelector('.menu-toggle');
const mobile = matchMedia('(max-width: 49rem)');
const main = document.querySelector('main');
const footer = document.querySelector('footer');

function setMenu(open) {
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
  main.inert = open;
  footer.inert = open;
}

menuButton.hidden = false;
menuButton.addEventListener('click', () => {
  setMenu(menuButton.getAttribute('aria-expanded') !== 'true');
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuButton.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menuButton.focus();
  }
});

document.querySelector('.header').addEventListener('click', event => {
  if (event.target.closest('a')) setMenu(false);
});
document.querySelector('.skip').addEventListener('click', () => setMenu(false));
mobile.addEventListener('change', () => setMenu(false));
window.addEventListener('pageshow', () => setMenu(false));

const jaguar = document.querySelector('.jaguar');
const art = document.querySelector('.art');
const tilt = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');

jaguar.disabled = false;
jaguar.title = 'Ver jaguar lineal';
jaguar.addEventListener('click', () => {
  const showLines = jaguar.getAttribute('aria-pressed') !== 'true';
  jaguar.setAttribute('aria-pressed', String(showLines));
  jaguar.title = showLines ? 'Ver jaguar de obsidiana' : 'Ver jaguar lineal';
});

function resetTilt() {
  jaguar.style.removeProperty('--yaw');
  jaguar.style.removeProperty('--pitch');
}

art.addEventListener('pointermove', event => {
  if (mobile.matches || !tilt.matches || event.pointerType === 'touch') return;
  const rect = art.getBoundingClientRect();
  const horizontal = (event.clientX - rect.left) / rect.width - 0.5;
  const vertical = (event.clientY - rect.top) / rect.height - 0.5;
  jaguar.style.setProperty('--yaw', horizontal * 18 + 'deg');
  jaguar.style.setProperty('--pitch', -vertical * 12 + 'deg');
});

art.addEventListener('pointerleave', resetTilt);
art.addEventListener('pointercancel', resetTilt);
tilt.addEventListener('change', resetTilt);
mobile.addEventListener('change', resetTilt);
window.addEventListener('blur', resetTilt);

const channels = document.querySelector('.channels');
channels.addEventListener('toggle', () => {
  if (channels.open) channels.scrollIntoView({ block: 'nearest' });
});
