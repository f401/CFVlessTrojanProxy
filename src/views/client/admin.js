(() => {
  const query = document.querySelector('#lookup');
  const status = document.querySelector('#status');
  const users = [...document.querySelectorAll('tbody tr')].filter(row => row.cells.length > 1);
  function filterUsers() {
    const text = query.value.trim().toLowerCase();
    let matches = 0;
    for (const row of users) {
      const state = row.classList.contains('off') ? 'off' : 'on';
      const found = [row.cells[0], row.cells[2]].some(cell => cell.textContent.toLowerCase().includes(text));
      row.hidden = !found || (status.value !== 'all' && status.value !== state);
      if (!row.hidden) matches++;
    }
    document.querySelector('#matches').textContent = text || status.value !== 'all' ? '匹配 ' + matches + ' 个用户' : '';
  }
  query.addEventListener('input', filterUsers);
  status.addEventListener('change', filterUsers);
  document.addEventListener('click', async event => {
    const button = event.target.closest('button[data-copy]');
    if (!button || button.disabled) return;
    const label = button.textContent;
    button.disabled = true;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = '已复制';
      setTimeout(() => { button.textContent = label; button.disabled = false; }, 1200);
    } catch {
      button.disabled = false;
      window.prompt('请手动复制订阅地址', button.dataset.copy);
    }
  });
})();
