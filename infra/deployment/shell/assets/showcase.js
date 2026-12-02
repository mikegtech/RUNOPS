const find = (attribute) => document.querySelector(`[data-showcase-${attribute}]`);
const menu = find('menu');
const navigation = find('navigation');
const assistant = find('assistant');
const run = find('run');

menu.addEventListener('click', () => {
  menu.setAttribute('aria-expanded', String(navigation.classList.toggle('is-open')));
});
find('assistant-open').addEventListener('click', () => assistant.showModal());
find('assistant-close').addEventListener('click', () => assistant.close());
find('assistant-preset').addEventListener('click', () => {
  find('assistant-reply').hidden = false;
});
run.addEventListener('click', () => {
  find('result').hidden = false;
  run.disabled = true;
  run.textContent = 'Simulated investigation complete';
});

const path = location.pathname.replace(/\/$/, '') || '/';
for (const link of navigation.querySelectorAll('a')) {
  if (link.pathname === path) link.setAttribute('aria-current', 'page');
}
