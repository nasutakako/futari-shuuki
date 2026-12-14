// VAPID 鍵ペア（P-256）をブラウザ内で生成する。生成した鍵はどこにも送信しない。
(function () {
  function b64url(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  document.getElementById('gen').addEventListener('click', async function () {
    var pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    var pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
    var jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    document.getElementById('pub').value = b64url(pub);
    document.getElementById('priv').value = jwk.d;
    document.getElementById('out').hidden = false;
  });
  document.querySelectorAll('[data-copy]').forEach(function (btn) {
    btn.addEventListener('click', async function () {
      var el = document.getElementById(btn.getAttribute('data-copy'));
      try {
        await navigator.clipboard.writeText(el.value);
        btn.textContent = 'コピーしました';
      } catch (e) {
        el.select();
      }
    });
  });
})();
