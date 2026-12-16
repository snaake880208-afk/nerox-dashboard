// === KONFIGURÁCIÓ ===
const SUPABASE_URL = 'https://sgalihaphhgeirzlrszc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_q1q_4CluyZb-IpwqzZq0hA_jkYfAwcs';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// PWA Service Worker & Telepítés
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
}
let deferredPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    document.getElementById('install-btn').classList.remove('hidden');
});
document.getElementById('install-btn').addEventListener('click', async () => {
    if (deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt = null;
    }
});

// Autentikáció
async function checkAuth() {
    const { data: { session } } = await sb.auth.getSession();
    if (session) {
        document.getElementById('auth-screen').classList.add('hidden');
        document.getElementById('app-screen').classList.remove('hidden');
        document.getElementById('user-display').textContent = session.user.email;
        loadAllData();
    }
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
        const errEl = document.getElementById('login-error');
        errEl.textContent = 'Hibás belépési adatok: ' + error.message;
        errEl.classList.remove('hidden');
    } else {
        checkAuth();
    }
});

async function logout() {
    await sb.auth.signOut();
    location.reload();
}

// Adatok betöltése
async function loadAllData() {
    const [projectsRes, financesRes, assetsRes, logsRes, driveRes] = await Promise.all([
        sb.from('nerox_projects').select('*').order('created_at', { ascending: false }),
        sb.from('nerox_finances').select('*').order('transaction_date', { ascending: false }),
        sb.from('nerox_assets').select('*').order('asset_code', { ascending: true }),
        sb.from('nerox_ai_logs').select('*').neq('log_type', 'drive_audit').order('created_at', { ascending: false }).limit(20),
        sb.from('nerox_ai_logs').select('*').eq('log_type', 'drive_audit').order('created_at', { ascending: false }).limit(6)
    ]);

    renderProjects(projectsRes.data || []);
    renderFinances(financesRes.data || []);
    renderAssets(assetsRes.data || []);
    renderLogs(logsRes.data || []);
    renderDriveLogs(driveRes.data || []);
}

function renderProjects(projects) {
    const active = projects.filter(p => p.status !== 'Lezárva');
    const quotes = projects.filter(p => p.status === 'Árajánlat kiküldve');
    document.getElementById('kpi-active-projects').textContent = active.length + ' db';
    document.getElementById('kpi-open-quotes').textContent = quotes.length + ' függő ajánlat';

    const html = projects.map(p => `
        <div class="p-3 bg-slate-900/80 border border-slate-800 rounded-lg flex justify-between items-center">
            <div>
                <div class="font-semibold text-white">${p.client_name} – ${p.service_type}</div>
                <div class="text-xs text-slate-400">${p.address || 'Nincs cím'}</div>
            </div>
            <div class="flex items-center gap-2">
                <select onchange="sb.from('nerox_projects').update({ status: this.value }).eq('id', '${p.id}').then(() => loadAllData())" class="text-xs bg-slate-800 border border-slate-700 text-teal-300 rounded px-2 py-1 cursor-pointer">
                    ${['Érdeklődés', 'Árajánlat kiküldve', 'Ütemezve', 'Folyamatban', 'Kész / Számlázandó', 'Lezárva'].map(s => '<option value="' + s + '" ' + (p.status === s ? 'selected' : '') + '>' + s + '</option>').join('')}
                </select>
                <div class="text-right font-bold text-slate-200 whitespace-nowrap">${Number(p.estimated_price).toLocaleString('hu-HU')} Ft</div>
            </div>
        </div>
    `).join('') || '<p class="text-slate-500 text-sm">Még nincs rögzített munka.</p>';

    document.getElementById('overview-projects-list').innerHTML = html;
    document.getElementById('full-projects-list').innerHTML = html;
}

function renderFinances(finances) {
    let income = 0, expense = 0;
    finances.forEach(f => {
        if (f.type === 'income') income += Number(f.amount);
        else expense += Number(f.amount);
    });
    const balance = income - expense;
    document.getElementById('kpi-balance').textContent = balance.toLocaleString('hu-HU') + ' Ft';
    document.getElementById('kpi-income-expense').textContent = `+${income.toLocaleString('hu-HU')} / -${expense.toLocaleString('hu-HU')} Ft`;

    document.getElementById('finances-table-body').innerHTML = finances.map(f => `
        <tr>
            <td class="p-3 text-slate-400">${f.transaction_date}</td>
            <td class="p-3 font-medium">${f.category}</td>
            <td class="p-3 text-slate-300">${f.description || '-'}</td>
            <td class="p-3 text-slate-400">${f.payment_method}</td>
            <td class="p-3 text-right font-bold ${f.type === 'income' ? 'text-emerald-400' : 'text-rose-400'}">
                ${f.type === 'income' ? '+' : '-'}${Number(f.amount).toLocaleString('hu-HU')} Ft
            </td>
        </tr>
    `).join('');
}

function renderAssets(assets) {
    const ok = assets.filter(a => a.status === 'Üzemképes').length;
    const warn = assets.filter(a => a.status !== 'Üzemképes').length;
    document.getElementById('kpi-assets-ok').textContent = ok + ' üzemképes';
    document.getElementById('kpi-assets-warn').textContent = warn + ' figyelmet igényel';

    document.getElementById('full-assets-list').innerHTML = assets.map(a => `
        <div class="glass-card p-4">
            <div class="flex justify-between items-start">
                <span class="px-2 py-0.5 bg-slate-800 text-teal-400 font-mono text-xs rounded">${a.asset_code}</span>
                <span class="text-xs px-2 py-0.5 rounded ${a.status === 'Üzemképes' ? 'bg-emerald-950 text-emerald-400' : 'bg-amber-950 text-amber-400'}">${a.status}</span>
            </div>
            <div class="font-bold mt-2">${a.name}</div>
            <div class="flex justify-between items-center mt-3 pt-2 border-t border-slate-800">
                <span class="text-xs text-slate-400">Üzemóra: <strong class="text-slate-200">${a.operating_hours || 0}</strong> óra</span>
                <div class="flex items-center gap-1.5">
                    <button onclick="incrementOperatingHours('${a.id}', ${(a.operating_hours || 0) + 1})" class="text-xs px-2 py-1 bg-teal-600/30 hover:bg-teal-600/50 text-teal-300 border border-teal-500/30 rounded transition cursor-pointer" title="+1 üzemóra">+1 óra</button>
                    <button onclick="resetAssetMaintenance('${a.id}', '${a.asset_code}')" class="text-xs px-2 py-1 bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 border border-emerald-500/30 rounded transition cursor-pointer" title="Karbantartás kész: üzemóra nullázása és státusz üzemkészre állítása"><i class="fa-solid fa-wrench mr-1"></i>Szervizelve</button>
                </div>
            </div>
        </div>
    `).join('');
}

async function incrementOperatingHours(id, newHours) {
    const { error } = await sb.from('nerox_assets').update({ operating_hours: newHours }).eq('id', id);
    if (error) {
        console.error('Hiba az üzemóra növelésekor:', error);
        alert('Nem sikerült frissíteni az üzemórát: ' + error.message);
    } else {
        loadAllData();
    }
}

async function resetAssetMaintenance(id, assetCode) {
    if (!confirm(`Biztosan elvégezted a karbantartást a(z) ${assetCode} gépen?\nAz üzemóra nullázódik és a gép státusza 'Üzemképes' lesz.`)) return;
    const { error } = await sb.from('nerox_assets').update({ operating_hours: 0, status: 'Üzemképes' }).eq('id', id);
    if (error) {
        console.error('Hiba a karbantartás rögzítésekor:', error);
        alert('Nem sikerült a karbantartás rögzítése: ' + error.message);
    } else {
        await sb.from('nerox_ai_logs').insert([{
            agent_name: 'Redqueen',
            log_type: 'info',
            message: `${assetCode} karbantartása elvégezve. Üzemóra nullázva, eszköz újra üzemkész állapotban.`
        }]);
        loadAllData();
    }
}

function renderLogs(logs) {
    const alerts = logs.filter(l => l.log_type === 'alert' && !l.is_resolved);
    document.getElementById('top-alert-text').textContent = alerts.length > 0
        ? alerts[0].message
        : 'Minden rendszer és gép üzemkész. Nincs aktív riasztás.';

    const html = logs.map(l => `
        <div class="p-3 bg-slate-900/80 border border-slate-800 rounded-lg flex items-start gap-3">
            <span class="px-2 py-0.5 rounded text-xs font-bold ${l.agent_name === 'Yarvis' ? 'bg-teal-900 text-teal-300' : 'bg-purple-900 text-purple-300'}">
                ${l.agent_name}
            </span>
            <div class="flex-1 text-xs md:text-sm text-slate-200">${l.message}</div>
        </div>
    `).join('');

    document.getElementById('overview-ai-logs').innerHTML = html;
    document.getElementById('full-ai-logs').innerHTML = html;
}

function renderDriveLogs(driveLogs) {
    const container = document.getElementById('drive-logs-list');
    if (!container) return;

    if (!driveLogs || driveLogs.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-sm">Még nincs rögzített Google Drive elemzés.</p>';
        return;
    }

    container.innerHTML = driveLogs.map(item => {
        const dateStr = new Date(item.created_at).toLocaleString('hu-HU', {
            month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
        });
        return `
            <div class="p-3.5 rounded-lg bg-slate-900/70 border border-slate-800 flex flex-col gap-1">
                <div class="flex items-center justify-between text-xs text-slate-400">
                    <span class="font-semibold text-emerald-400">Yarvis Drive Audit</span>
                    <span>${dateStr}</span>
                </div>
                <p class="text-sm text-slate-200 leading-relaxed">${item.message}</p>
            </div>
        `;
    }).join('');
}

// Űrlap mentések
document.getElementById('project-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await sb.from('nerox_projects').insert([{
        client_name: document.getElementById('p-client').value,
        service_type: document.getElementById('p-service').value,
        address: document.getElementById('p-address').value,
        estimated_price: document.getElementById('p-price').value || 0,
        status: document.getElementById('p-status').value
    }]);
    closeModal('project-modal');
    e.target.reset();
    loadAllData();
});

document.getElementById('finance-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await sb.from('nerox_finances').insert([{
        type: document.getElementById('f-type').value,
        category: document.getElementById('f-category').value,
        amount: document.getElementById('f-amount').value,
        description: document.getElementById('f-desc').value
    }]);
    closeModal('finance-modal');
    e.target.reset();
    loadAllData();
});

document.getElementById('asset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await sb.from('nerox_assets').insert([{
        asset_code: document.getElementById('a-code').value,
        name: document.getElementById('a-name').value,
        status: document.getElementById('a-status').value
    }]);
    closeModal('asset-modal');
    e.target.reset();
    loadAllData();
});

// Navigáció és Modalok
function switchTab(tab) {
    document.querySelectorAll('.tab-section').forEach(el => el.classList.add('hidden'));
    document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('nav-active', 'text-white'));
    document.getElementById('section-' + tab).classList.remove('hidden');
    document.getElementById('tab-' + tab).classList.add('nav-active');
}
function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

checkAuth();
