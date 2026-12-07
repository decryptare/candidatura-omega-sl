const config = require('../config');

const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:radial-gradient(ellipse at top,#3a1d0c 0%,#120c0a 55%,#0a0709 100%);font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#ece7e4}
.card{width:100%;max-width:460px;background:#1a1416;border:1px solid #2e2427;border-radius:18px;padding:36px 32px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5)}
.logo{width:88px;height:88px;border-radius:20px;box-shadow:0 8px 30px rgba(249,115,22,.35)}
h1{margin:18px 0 8px;font-size:24px;color:#fff}
p{margin:0 0 16px;line-height:1.55;color:#c9c0bc;font-size:15px}
.btn{display:inline-block;margin-top:6px;padding:13px 28px;border-radius:10px;background:#f97316;color:#1a0d05;font-weight:700;text-decoration:none;font-size:15px}
.btn:hover{background:#fb923c}
.small{margin-top:18px;font-size:12px;line-height:1.5;color:#8d827e}
.ok{color:#4ade80}
.err{color:#f87171}
`;

const layout = (title, body) => `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} • ${escapeHtml(config.serverName)}</title>
<link rel="icon" href="/logo.png">
<style>${STYLE}</style>
</head>
<body>
<main class="card">
<img class="logo" src="/logo.png" alt="">
${body}
</main>
</body>
</html>`;

const successPage = (username) =>
  layout(
    'Verifica completata',
    `<h1 class="ok">✅ Verifica completata</h1>
<p>Ciao <b>${escapeHtml(username)}</b>, ora hai accesso a <b>${escapeHtml(config.serverName)}</b>.<br>Puoi chiudere questa pagina e tornare su Discord.</p>
<div class="small">Puoi revocare l'accesso in qualsiasi momento da Discord → Impostazioni → App autorizzate.</div>`
  );

const messagePage = (title, text, { retry = true } = {}) =>
  layout(
    title,
    `<h1 class="err">${escapeHtml(title)}</h1>
<p>${escapeHtml(text)}</p>
${retry ? '<a class="btn" href="/login">Riprova</a>' : ''}`
  );

module.exports = { successPage, messagePage, escapeHtml };
