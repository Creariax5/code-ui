const on = document.getElementById('on'), s = document.getElementById('s');
chrome.storage.local.get({ enabled: true }).then((v) => { on.checked = v.enabled; show(); });
on.onchange = () => { chrome.storage.local.set({ enabled: on.checked }); show(); };
function show() { s.textContent = on.checked ? 'Actif : Claude peut agir quand tu lui demandes depuis code.claudeforge.app.' : 'Désactivé : Claude ne peut rien faire ici.'; }
