const f = document.getElementById('f'),
  pw = document.getElementById('pw'),
  btn = document.getElementById('btn');
f.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (btn.disabled || !pw.value) return;
  btn.disabled = true;
  btn.textContent = '校验中…';
  try {
    const data = new TextEncoder().encode(f.n.value + ':' + pw.value);
    const buf = await crypto.subtle.digest('SHA-256', data);
    f.p.value = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    f.submit();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = '登录';
    document.querySelector('#error').textContent = '无法完成校验，请使用支持 HTTPS 的浏览器重试。';
  }
});
