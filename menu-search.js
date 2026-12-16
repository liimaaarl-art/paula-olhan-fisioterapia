(() => {
  const field = document.getElementById('menu-search');
  const nav = document.getElementById('nav');
  const empty = document.getElementById('menu-search-empty');
  if (!field || !nav || !empty) return;

  const normalize = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const filter = () => {
    const query = normalize(field.value);
    const words = query ? query.split(/\s+/) : [];
    let matches = 0;
    for (const item of nav.querySelectorAll(':scope > button')) {
      const label = normalize(item.textContent);
      item.hidden = !words.every(word => label.includes(word));
      if (!item.hidden) matches++;
    }
    const message = words.length && !matches ? 'Nenhuma opção encontrada.' : '';
    if (empty.textContent !== message) empty.textContent = message;
  };

  field.addEventListener('input', filter);
  new MutationObserver(filter).observe(nav, { childList: true });
  filter();
})();
