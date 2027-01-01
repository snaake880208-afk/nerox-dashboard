// === KONFIGURÁCIÓ ===
const SUPABASE_URL = 'https://sgalihaphhgeirzlrszc.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_q1q_4CluyZb-IpwqzZq0hA_jkYfAwcs';
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const PROJECT_STATUS_ORDER = ['Érdeklődés', 'Árajánlat kiküldve', 'Ütemezve', 'Folyamatban', 'Kész / Számlázandó', 'Lezárva'];

// === NEROX PROJEKT KERESŐ, PÉNZÜGYI SZŰRŐ ÉS CSV EXPORT FUNKCIÓK ===
window.filterProjectsByKeyword = function(keyword) {
    const term = (keyword || '').toLowerCase().trim();
    const rows = document.querySelectorAll('#projects-table-body tr, #projects-container tr, .project-card, [data-project-id]');
    rows.forEach(row => {
        if (row.parentElement?.tagName === 'THEAD') return;
        const text = row.innerText.toLowerCase();
        row.style.display = (!term || text.includes(term)) ? '' : 'none';
    });
};

window.filterFinancesByType = function(type) {
    const rows = document.querySelectorAll('#finances-table-body tr, #finances-container tr, [data-finance-id]');
    rows.forEach(row => {
        if (row.parentElement?.tagName === 'THEAD') return;
        const text = row.innerText.toLowerCase();
        if (!type || type === 'all') {
            row.style.display = '';
        } else if (type === 'income') {
            row.style.display = (text.includes('bevétel') || text.includes('bevetel') || row.classList.contains('text-emerald-400') || row.classList.contains('bg-emerald-950/20')) ? '' : 'none';
        } else if (type === 'expense') {
            row.style.display = (text.includes('kiadás') || text.includes('kiadas') || row.classList.contains('text-rose-400') || row.classList.contains('bg-rose-950/20')) ? '' : 'none';
        }
    });
};

window.exportDataToCSV = function(tableId, filename) {
    const table = document.getElementById(tableId) || document.querySelector(`table[data-export="${tableId}"]`) || document.querySelector(`#${tableId} table`);
    if (!table) {
        alert('Nincs elérhető táblázat az exportáláshoz.');
        return;
    }
    const rows = table.querySelectorAll('tr');
    const csvData = [];
    rows.forEach(row => {
        if (row.style.display === 'none') return;
        const cols = row.querySelectorAll('th, td');
        const rowArr = [];
        cols.forEach(col => {
            let val = col.innerText.replace(/\r?\n|\r/g, ' ').replace(/"/g, '""').trim();
            rowArr.push(`"${val}"`);
        });
        if (rowArr.length > 0) csvData.push(rowArr.join(';'));
    });
    if (!csvData.length) {
        alert('Nincs exportálható adat a megadott táblában.');
        return;
    }
    const blob = new Blob(["\uFEFF" + csvData.join("\r\n")], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename || 'nerox_export.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
};

// Eszköz karbantartásának rögzítése, üzemóra nullázása és szerviz dátum megújítása
window.recordAssetMaintenance = async function(assetId, assetName) {
    const label = assetName ? `(${assetName})` : '';
    if (!confirm(`Biztosan elvégezted a karbantartást erre a gépre: ${label}?\n\nEz a művelet nullázza az üzemórát és üzemkész státuszba állítja a gépet.`)) {
        return;
    }
    try {
        const todayStr = new Date().toISOString().split('T')[0];
        const nextDate = new Date();
        nextDate.setDate(nextDate.getDate() + 90);
        const nextDateStr = nextDate.toISOString().split('T')[0];

        const { error } = await sb
            .from('nerox_assets')
            .update({
                status: 'üzemkész',
                operating_hours: 0,
                last_maintenance_date: todayStr,
                next_maintenance_date: nextDateStr,
                updated_at: new Date().toISOString()
            })
            .eq('id', assetId);

        if (error) throw error;

        await sb.from('nerox_ai_logs').insert({
            agent_name: 'Redqueen',
            log_type: 'info',
            message: `${assetName || assetId} karbantartása elvégezve a dashboardról. Üzemóra nullázva, eszköz újra üzemkész állapotban.`
        }).catch(() => {});

        if (typeof showToast === 'function') {
            showToast(`Karbantartás rögzítve: ${assetName || assetId}`, 'success');
        } else {
            alert(`Sikeres karbantartás rögzítés: ${assetName || assetId}`);
        }
        if (typeof loadAssets === 'function') loadAssets();
        if (typeof loadAllData === 'function') loadAllData();
    } catch (err) {
        console.error('Hiba a karbantartás rögzítésekor:', err);
        alert('Nem sikerült rögzíteni a karbantartást: ' + (err.message || err));
    }
};

// Gép üzemóra rögzítése terepmunka után és intervallum-ellenőrzés
window.addAssetHours = async function(assetId, assetName) {
    const input = prompt(`Hány üzemórát dolgozott a gép (${assetName || assetId})?`, '2');
    if (!input) return;
    const addedHours = parseFloat(input.replace(',', '.'));
    if (isNaN(addedHours) || addedHours <= 0) {
        alert('Érvénytelen óraszám!');
        return;
    }
    try {
        const { data: asset, error: fetchErr } = await sb
            .from('nerox_assets')
            .select('operating_hours, maintenance_interval_hours')
            .eq('id', assetId)
            .single();
        if (fetchErr) throw fetchErr;

        const currentHours = Number(asset?.operating_hours || 0);
        const newHours = Math.round((currentHours + addedHours) * 10) / 10;
        const interval = Number(asset?.maintenance_interval_hours || 100);

        const { error: updateErr } = await sb
            .from('nerox_assets')
            .update({
                operating_hours: newHours,
                updated_at: new Date().toISOString()
            })
            .eq('id', assetId);
        if (updateErr) throw updateErr;

        let isOverdue = newHours >= interval;
        if (isOverdue) {
            await sb.from('nerox_ai_logs').insert({
                agent_name: 'Redqueen',
                log_type: 'alert',
                message: `SZERVIZ FIGYELMEZTETÉS: ${assetName || assetId} elérte a karbantartási üzemóra limitet (${newHours} h / limit: ${interval} h)!`
            }).catch(() => {});
        }

        const msg = `+${addedHours} h rögzítve (${newHours} h összesen).` + (isOverdue ? ` ⚠️ FIGYELEM: Szerviz szükséges (limit: ${interval} h)!` : '');
        if (typeof showToast === 'function') {
            showToast(msg, isOverdue ? 'warning' : 'success');
        } else {
            alert(msg);
        }
        if (typeof loadAssets === 'function') loadAssets();
        if (typeof loadAllData === 'function') loadAllData();
    } catch (err) {
        console.error('Hiba az üzemóra rögzítésekor:', err);
        alert('Nem sikerült rögzíteni az üzemórát: ' + (err.message || err));
    }
};

// Munka státuszának gyors egykattintásos léptetése (előre / hátra)
window.advanceProjectStatus = async function(projectId, currentStatus) {
    const idx = PROJECT_STATUS_ORDER.indexOf(currentStatus);
    if (idx === -1) {
        alert('Ismeretlen aktuális státusz: ' + currentStatus);
        return;
    }
    if (idx >= PROJECT_STATUS_ORDER.length - 1) {
        alert('A munka már a legutolsó státuszban van (' + currentStatus + ').');
        return;
    }
    const nextStatus = PROJECT_STATUS_ORDER[idx + 1];
    if (!confirm(`Biztosan átlépteted a projektet a következő státuszba?\n\n"${currentStatus}" ➔ "${nextStatus}"`)) {
        return;
    }
    try {
        const { error } = await sb
            .from('nerox_projects')
            .update({ status: nextStatus, updated_at: new Date().toISOString() })
            .eq('id', projectId);
        if (error) throw error;
        
        await sb.from('nerox_ai_logs').insert({
            agent_name: 'Redqueen',
            log_type: 'info',
            message: `Projekt (#${projectId.substring(0, 8)}) státusza sikeresen léptetve: ${nextStatus}`
        }).catch(() => {});

        if (typeof showToast === 'function') {
            showToast(`Státusz frissítve: ${nextStatus}`, 'success');
        } else {
            alert(`Sikeres státuszváltás: ${nextStatus}`);
        }
        if (typeof loadProjects === 'function') loadProjects();
        if (typeof loadAllData === 'function') loadAllData();
    } catch (err) {
        console.error('Hiba a státusz léptetésekor:', err);
        alert('Nem sikerült módosítani a státuszt: ' + (err.message || err));
    }
};

window.revertProjectStatus = async function(projectId, currentStatus) {
    const idx = PROJECT_STATUS_ORDER.indexOf(currentStatus);
    if (idx <= 0) {
        alert('A munka már a kezdeti státuszban van (' + currentStatus + ').');
        return;
    }
    const prevStatus = PROJECT_STATUS_ORDER[idx - 1];
    if (!confirm(`Biztosan visszalépteted a projektet az előző státuszba?\n\n"${currentStatus}" ➔ "${prevStatus}"`)) {
        return;
    }
    try {
        const { error } = await sb
            .from('nerox_projects')
            .update({ status: prevStatus, updated_at: new Date().toISOString() })
            .eq('id', projectId);
        if (error) throw error;

        if (typeof showToast === 'function') {
            showToast(`Státusz visszaléptetve: ${prevStatus}`, 'info');
        } else {
            alert(`Státusz visszaléptetve: ${prevStatus}`);
        }
        if (typeof loadProjects === 'function') loadProjects();
        if (typeof loadAllData === 'function') loadAllData();
    } catch (err) {
        console.error('Hiba a státusz visszaléptetésekor:', err);
        alert('Nem sikerült visszaléptetni a státuszt: ' + (err.message || err));
    }
};
// Cset üzenetküldő függvény (nerox_messages)
window.sendMessage = async function(text, notifyAll = false) {
    if (!text || !text.trim()) return;
    try {
        const { data, error } = await sb.from('nerox_messages').insert({
            text: text.trim(),
            message: text.trim(),
            notify_all: notifyAll,
            created_at: new Date().toISOString()
        });
        if (error) throw error;
        return data;
    } catch (err) {
        console.error('Hiba az üzenet küldésekor:', err);
    }
};
window.sendChatMessage = window.sendMessage;

// PWA Service Worker & Telepítés
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
}
let deferredPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
});

window.installNeroxApp = async () => {
    if (deferredPrompt) {
        deferredPrompt.prompt();
        try {
            const choiceResult = await deferredPrompt.userChoice;
            if (choiceResult && choiceResult.outcome === 'accepted') {
                deferredPrompt = null;
            }
        } catch (err) {
            deferredPrompt = null;
        }
    } else {
        alert("A telepítéshez kattints a böngésző menüjére (⋮), majd válaszd az 'Alkalmazás telepítése' vagy 'Hozzáadás a kezdőképernyőhöz' lehetőséget.");
    }
};

document.getElementById('install-btn')?.addEventListener('click', () => window.installNeroxApp());
document.getElementById('btn-install-app')?.addEventListener('click', () => window.installNeroxApp());

// Autentikáció
async function checkAuth() {
    const { data: { session } } = await sb.auth.getSession();
    if (session) {
        document.getElementById('auth-screen').classList.add('hidden');
        document.getElementById('app-screen').classList.remove('hidden');
        document.getElementById('user-display').textContent = session.user.email;
        loadAllData();
        initChatUnreadNotification(session);
    }
}

// === CHAT OLVASATLAN ÜZENET JELVÉNY / ÉRTESÍTŐ ===
let chatRealtimeChannel = null;

function getChatButton() {
    return document.getElementById('chat-toggle-btn')
        || document.getElementById('chat-btn')
        || document.getElementById('chat-toggle')
        || document.getElementById('chat-button')
        || document.getElementById('chat-icon')
        || document.querySelector('button[onclick*="Chat"]')
        || document.querySelector('button[onclick*="chat"]')
        || document.querySelector('.fa-comments')?.closest('button')
        || document.querySelector('.fa-message')?.closest('button')
        || document.querySelector('.fa-comment')?.closest('button')
        || document.querySelector('button.fixed.bottom-4.right-4')
        || document.querySelector('button.fixed.bottom-5.right-5')
        || document.querySelector('button.fixed.bottom-6.right-6');
}

function getChatWindow() {
    return document.getElementById('chat-window')
        || document.getElementById('chat-modal')
        || document.getElementById('chat-container')
        || document.getElementById('chat-box')
        || document.getElementById('chat-panel')
        || document.querySelector('[id*="chat"][class*="fixed"]');
}

function isChatClosed() {
    const win = getChatWindow();
    if (!win) return true;
    return win.classList.contains('hidden') || win.style.display === 'none' || win.getAttribute('aria-hidden') === 'true';
}

function showChatBadge() {
    const btn = getChatButton();
    if (!btn) return;

    if (getComputedStyle(btn).position === 'static') {
        btn.style.position = 'relative';
    }

    let badge = document.getElementById('chat-unread-badge');
    if (!badge) {
        badge = document.createElement('span');
        badge.id = 'chat-unread-badge';
        badge.className = 'absolute -top-1 -right-1 flex h-4 w-4 z-50 pointer-events-none';
        badge.innerHTML = `
            <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
            <span class="relative inline-flex rounded-full h-4 w-4 bg-rose-600 border-2 border-slate-900 text-[9px] font-bold text-white items-center justify-center">!</span>
        `;
        btn.appendChild(badge);
    }
    badge.classList.remove('hidden');
    badge.style.display = 'flex';
}

function removeChatBadge() {
    const badge = document.getElementById('chat-unread-badge');
    if (badge) {
        badge.classList.add('hidden');
        badge.style.display = 'none';
    }
    if (window._latestMsgTimestamp) {
        localStorage.setItem('nerox_last_read_msg', window._latestMsgTimestamp);
    }
}

async function checkUnreadChatMessages() {
    try {
        if (!sb) return;
        const { data, error } = await sb
            .from('nerox_messages')
            .select('id, created_at')
            .order('created_at', { ascending: false })
            .limit(1);
        if (error || !data || data.length === 0) return;

        const latestMsg = data[0];
        window._latestMsgTimestamp = latestMsg.created_at;
        const lastRead = localStorage.getItem('nerox_last_read_msg');

        if (isChatClosed()) {
            if (!lastRead || new Date(latestMsg.created_at) > new Date(lastRead)) {
                showChatBadge();
            } else {
                removeChatBadge();
            }
        } else {
            localStorage.setItem('nerox_last_read_msg', latestMsg.created_at);
            removeChatBadge();
        }
    } catch (e) {
        console.error('Olvasatlan chat üzenetek ellenőrzési hiba:', e);
    }
}

function initChatUnreadNotification(session) {
    const myEmail = (session?.user?.email || '').toLowerCase();
    const myName = myEmail.split('@')[0];

    // Eseményfigyelők csatolása a chatablak megnyitásának érzékelésére
    document.addEventListener('click', (e) => {
        const btn = getChatButton();
        if (btn && (btn === e.target || btn.contains(e.target))) {
            setTimeout(() => {
                if (!isChatClosed()) {
                    removeChatBadge();
                }
            }, 50);
        }
    });

    const win = getChatWindow();
    if (win) {
        const observer = new MutationObserver(() => {
            if (!isChatClosed()) {
                removeChatBadge();
            }
        });
        observer.observe(win, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    }

    ['toggleChat', 'openChat', 'toggleChatModal'].forEach(fnName => {
        if (typeof window[fnName] === 'function') {
            const orig = window[fnName];
            window[fnName] = function(...args) {
                const res = orig.apply(this, args);
                setTimeout(() => {
                    if (!isChatClosed()) {
                        removeChatBadge();
                    }
                }, 50);
                return res;
            };
        }
    });

    // Supabase Realtime feliratkozás a nerox_messages táblára
    if (!chatRealtimeChannel && sb) {
        try {
            chatRealtimeChannel = sb.channel('nerox_messages_unread_channel')
                .on('postgres_changes', {
                    event: 'INSERT',
                    schema: 'public',
                    table: 'nerox_messages'
                }, (payload) => {
                    const msg = payload?.new;
                    if (!msg) return;

                    const sender = (msg.sender || msg.sender_name || msg.sender_email || msg.created_by || '').toLowerCase();
                    const isOwn = (myEmail && sender.includes(myEmail)) ||
                                  (myName && sender.includes(myName)) ||
                                  msg.is_own === true ||
                                  msg.user_id === session?.user?.id;

                    if (!isOwn && isChatClosed()) {
                        showChatBadge();
                    }
                })
                .subscribe();
        } catch (err) {
            console.error('Realtime chat channel hiba:', err);
        }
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
    const [projectsRes, financesRes, assetsRes, logsRes, driveRes, tasksRes, consumablesRes, flightLogsRes, customersRes, taxDeadlinesRes] = await Promise.all([
        sb.from('nerox_projects').select('*').order('created_at', { ascending: false }),
        sb.from('nerox_finances').select('*').order('transaction_date', { ascending: false }),
        sb.from('nerox_assets').select('*').order('asset_code', { ascending: true }),
        sb.from('nerox_ai_logs').select('*').neq('log_type', 'drive_audit').order('created_at', { ascending: false }).limit(20),
        sb.from('nerox_ai_logs').select('*').eq('log_type', 'drive_audit').order('created_at', { ascending: false }).limit(6),
        sb.from('nerox_tasks').select('*').order('created_at', { ascending: false }),
        sb.from('nerox_consumables').select('*').order('name', { ascending: true }),
        sb.from('nerox_flight_logs').select('*').order('flight_date', { ascending: false }),
        sb.from('nerox_customers').select('*').order('name', { ascending: true }),
        sb.from('nerox_tax_deadlines').select('*').order('due_date', { ascending: true })
    ]);

    if (taxDeadlinesRes?.error) {
        console.error('Hiba a nerox_tax_deadlines lekérdezésekor:', taxDeadlinesRes.error);
    }
    cachedTaxDeadlines = taxDeadlinesRes?.data || [];
    if (typeof renderTaxDeadlines === 'function') {
        renderTaxDeadlines();
    }

    if (customersRes?.error) {
        console.error('Hiba a nerox_customers lekérdezésekor:', customersRes.error);
    }
    cachedCustomers = customersRes?.data || [];
    if (typeof renderCustomers === 'function') {
        renderCustomers();
    }

    if (flightLogsRes?.error) {
        console.error('Hiba a nerox_flight_logs lekérdezésekor:', flightLogsRes.error);
    }
    if (typeof renderFlightLogs === 'function') {
        renderFlightLogs(flightLogsRes?.data || []);
    }

// === REPÜLÉSI & HŐKAMERA NAPLÓ (ORION) MEGJELENÍTÉSE ===
function renderFlightLogs(logs) {
    const container = document.getElementById('flightLogsContainer');
    const totalHoursEl = document.getElementById('flight-total-hours');
    const totalCountEl = document.getElementById('flight-total-count');
    const totalBatteryEl = document.getElementById('flight-total-battery');

    const flightList = Array.isArray(logs) ? logs : [];

    let totalMinutes = 0;
    let totalBattery = 0;

    flightList.forEach(log => {
        const mins = parseFloat(log.duration_minutes || log.flight_duration_minutes || (log.duration_hours ? Number(log.duration_hours) * 60 : 0)) || 0;
        totalMinutes += mins;
        totalBattery += parseInt(log.battery_cycles || log.battery_cycle || log.battery_count || 0, 10) || 0;
    });

    const totalHours = totalMinutes / 60;

    if (totalHoursEl) totalHoursEl.textContent = `${totalHours.toFixed(1)} óra`;
    if (totalCountEl) totalCountEl.textContent = `${flightList.length} db`;
    if (totalBatteryEl) totalBatteryEl.textContent = `${totalBattery} ciklus`;

    if (!container) return;

    if (flightList.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-sm py-2">Még nincs rögzített drónrepülés a naplóban.</p>';
        return;
    }

    container.innerHTML = flightList.map(item => {
        const dateStr = item.flight_date || item.created_at
            ? new Date(item.flight_date || item.created_at).toLocaleDateString('hu-HU', {
                year: 'numeric', month: 'short', day: 'numeric'
            }) : '-';
        const pilot = item.pilot || item.pilot_name || item.operator || 'Pilóta';
        const drone = item.drone_model || item.drone || 'DJI Orion';
        const purpose = item.purpose || item.mission_type || item.notes || 'Hőkamerás / fotó felmérés';
        const mins = parseFloat(item.duration_minutes || item.flight_duration_minutes || (item.duration_hours ? Number(item.duration_hours) * 60 : 0)) || 0;
        const cycles = item.battery_cycles || item.battery_cycle || item.battery_count || 0;
        const location = item.location || item.address || '';

        return `
            <div class="p-3 bg-slate-900/80 border border-slate-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-bold text-white text-sm flex items-center gap-1.5">
                            <i class="fa-solid fa-plane-departure text-teal-400 text-xs"></i>
                            ${drone}
                        </span>
                        <span class="text-xs px-2 py-0.5 rounded bg-teal-950/60 text-teal-300 border border-teal-500/40 font-mono">${mins} perc</span>
                        <span class="text-xs px-2 py-0.5 rounded bg-indigo-950/60 text-indigo-300 border border-indigo-500/40">${cycles} akku-ciklus</span>
                    </div>
                    <div class="text-xs text-slate-300 mt-1">${purpose}</div>
                    <div class="text-[11px] text-slate-500 flex items-center gap-3 mt-1 flex-wrap">
                        <span><i class="fa-regular fa-calendar mr-1"></i>${dateStr}</span>
                        <span><i class="fa-solid fa-user-astronaut mr-1 text-slate-400"></i>${pilot}</span>
                        ${location ? `<span><i class="fa-solid fa-location-dot mr-1 text-slate-400"></i>${location}</span>` : ''}
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

    if (consumablesRes?.error) {
        console.error('Hiba a nerox_consumables lekérdezésekor:', consumablesRes.error);
    }
    if (typeof renderConsumables === 'function') {
        renderConsumables(consumablesRes?.data || []);
    }

    const allTasks = tasksRes?.data || [];
    if (typeof renderProjects === 'function') { renderProjects(projectsRes.data || []); }

// === MUNKÁK ÉS PROJEKTEK GYORS STÁTUSZLÉPTETÉSE ÉS MEGJELENÍTÉSE ===

window.quickAdvanceProjectStatus = async function(projectId, currentStatus) {
    const currentIndex = PROJECT_STATUS_ORDER.indexOf(currentStatus);
    const nextStatus = currentIndex >= 0 && currentIndex < PROJECT_STATUS_ORDER.length - 1 
        ? PROJECT_STATUS_ORDER[currentIndex + 1] 
        : PROJECT_STATUS_ORDER[0];

    if (!confirm(`Biztosan módosítani szeretnéd a munka státuszát?\n${currentStatus} ➔ ${nextStatus}`)) {
        return;
    }

    try {
        const { error } = await sb
            .from('nerox_projects')
            .update({ status: nextStatus, updated_at: new Date().toISOString() })
            .eq('id', projectId);

        if (error) {
            alert('Hiba a státusz frissítésekor: ' + error.message);
            return;
        }

        await sb.from('nerox_ai_logs').insert([{
            agent_name: 'Redqueen',
            log_type: 'info',
            message: `Munka státusza léptetve: ${currentStatus} ➔ ${nextStatus}`,
            is_resolved: true
        }]).catch(() => {});

        loadAllData();
    } catch (e) {
        console.error('Hiba a státusz léptetésekor:', e);
    }
};

window.deleteProject = async function(projectId, clientName) {
    if (!confirm(`Biztosan törölni szeretnéd ezt a munkát?\nÜgyfél: ${clientName}`)) {
        return;
    }
    try {
        const { error } = await sb.from('nerox_projects').delete().eq('id', projectId);
        if (error) {
            alert('Hiba a törlés során: ' + error.message);
            return;
        }
        loadAllData();
    } catch (e) {
        console.error('Hiba a munka törlésekor:', e);
    }
};

function renderProjects(projects) {
    const container = document.getElementById('full-projects-list');
    const overviewContainer = document.getElementById('overview-projects-list');
    const activeKpi = document.getElementById('kpi-active-projects');
    const quotesKpi = document.getElementById('kpi-open-quotes');

    const projectList = Array.isArray(projects) ? projects : [];

    const activeList = projectList.filter(p => p.status !== 'Lezárva' && p.status !== 'Kész / Számlázandó');
    const quotesList = projectList.filter(p => p.status === 'Árajánlat kiküldve' || p.status === 'Érdeklődés');

    if (activeKpi) activeKpi.textContent = `${activeList.length} db`;
    if (quotesKpi) quotesKpi.textContent = `${quotesList.length} függő ajánlat`;

    if (overviewContainer) {
        if (projectList.length === 0) {
            overviewContainer.innerHTML = '<p class="text-slate-500 text-sm">Még nincs felvett munka.</p>';
        } else {
            overviewContainer.innerHTML = projectList.slice(0, 5).map(p => {
                const dateStr = p.created_at ? new Date(p.created_at).toLocaleDateString('hu-HU') : '-';
                const priceStr = p.estimated_price ? `${Number(p.estimated_price).toLocaleString('hu-HU')} Ft` : 'Egyeztetés alatt';
                return `
                    <div class="p-2.5 bg-slate-900/80 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
                        <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-2 flex-wrap">
                                <span class="font-bold text-white text-sm">${p.client_name || 'Névtelen'}</span>
                                <span class="text-xs px-2 py-0.5 rounded bg-teal-950/60 text-teal-300 border border-teal-500/40">${p.service_type || 'Szolgáltatás'}</span>
                                <span class="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">${p.status || 'Érdeklődés'}</span>
                            </div>
                            <div class="text-[11px] text-slate-400 mt-1">${p.address || 'Helyszín nincs megadva'} • ${dateStr}</div>
                        </div>
                        <div class="text-right flex-shrink-0">
                            <span class="text-xs font-bold text-teal-400 font-mono">${priceStr}</span>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    if (!container) return;

    if (projectList.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-sm py-4 col-span-full">Még nincs rögzített munka a rendszerben.</p>';
        return;
    }

    container.innerHTML = projectList.map(p => {
        const dateStr = p.created_at ? new Date(p.created_at).toLocaleDateString('hu-HU') : '-';
        const priceStr = p.estimated_price ? `${Number(p.estimated_price).toLocaleString('hu-HU')} Ft` : 'Nincs megadva';
        const areaStr = p.area_sqm ? `${p.area_sqm} m²` : '';
        const escapedClient = (p.client_name || '').replace(/'/g, "\\'");
        const escapedStatus = (p.status || 'Érdeklődés').replace(/'/g, "\\'");

        const curIdx = PROJECT_STATUS_ORDER.indexOf(p.status || 'Érdeklődés');
        const nextStatus = curIdx >= 0 && curIdx < PROJECT_STATUS_ORDER.length - 1 ? PROJECT_STATUS_ORDER[curIdx + 1] : 'Érdeklődés';

        let badgeColor = 'bg-slate-800 text-slate-300 border-slate-700';
        if (p.status === 'Folyamatban') badgeColor = 'bg-sky-950/80 text-sky-300 border-sky-500/40';
        else if (p.status === 'Ütemezve') badgeColor = 'bg-indigo-950/80 text-indigo-300 border-indigo-500/40';
        else if (p.status === 'Árajánlat kiküldve') badgeColor = 'bg-amber-950/80 text-amber-300 border-amber-500/40';
        else if (p.status === 'Kész / Számlázandó' || p.status === 'Lezárva') badgeColor = 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40';

        return `
            <div class="glass-card p-4 flex flex-col justify-between gap-3 transition hover:border-slate-700">
                <div>
                    <div class="flex items-start justify-between gap-2 mb-2">
                        <div class="flex items-center gap-2 flex-wrap">
                            <span class="font-bold text-white text-base">${p.client_name || 'Névtelen ügyfél'}</span>
                            <span class="text-xs px-2 py-0.5 rounded font-semibold border ${badgeColor}">${p.status || 'Érdeklődés'}</span>
                            ${p.priority && p.priority !== 'Normál' ? `<span class="text-xs px-2 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-500/40">${p.priority}</span>` : ''}
                        </div>
                        <button onclick="deleteProject('${p.id}', '${escapedClient}')" class="text-slate-500 hover:text-rose-400 p-1 text-xs transition cursor-pointer" title="Munka törlése">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>

                    <div class="text-xs text-teal-400 font-medium mb-1">
                        <i class="fa-solid fa-screwdriver-wrench mr-1"></i>${p.service_type || 'Tisztítás'} ${areaStr ? `(${areaStr})` : ''}
                    </div>

                    ${p.address ? `
                        <div class="text-xs text-slate-300 mb-1 flex items-center justify-between gap-1.5 bg-slate-900/60 p-2 rounded border border-slate-800">
                            <span class="truncate flex items-center gap-1.5" title="${p.address}">
                                <i class="fa-solid fa-location-dot text-teal-400 shrink-0"></i>
                                <span class="truncate">${p.address}</span>
                            </span>
                            <a href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.address)}" target="_blank" rel="noopener noreferrer" class="shrink-0 text-[10px] px-2 py-1 rounded bg-teal-950/70 hover:bg-teal-900 text-teal-300 border border-teal-500/40 flex items-center gap-1 font-medium transition cursor-pointer" title="Útvonaltervezés Google Térképpel">
                                <i class="fa-solid fa-diamond-turn-right text-teal-400"></i> Útvonal
                            </a>
                        </div>
                    ` : ''}

                    <div class="flex items-center justify-between text-xs text-slate-400 mt-2 pt-2 border-t border-slate-800">
                        <span><i class="fa-regular fa-calendar mr-1"></i>${dateStr}</span>
                        <span class="font-bold text-white font-mono text-sm">${priceStr}</span>
                    </div>
                </div>

                <div class="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                    <button onclick="quickAdvanceProjectStatus('${p.id}', '${escapedStatus}')" class="flex-1 py-1.5 px-3 rounded-lg bg-teal-600/20 hover:bg-teal-600/40 text-teal-300 border border-teal-500/40 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer" title="Státusz léptetése">
                        <i class="fa-solid fa-forward-step"></i>
                        <span>Léptetés ide: <strong>${nextStatus}</strong></span>
                    </button>
                    <button onclick="copyProjectWorksheet('${p.id}')" class="py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 hover:text-white border border-slate-700 text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer" title="Munkalap másolása a brigádnak (WhatsApp / SMS / Vágólap)">
                        <i class="fa-regular fa-clipboard"></i>
                        <span>Munkalap</span>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}
    window.cachedFinances = financesRes.data || [];
    if (typeof renderFinances === 'function') { renderFinances(financesRes.data || []); }
    if (typeof ensureFinanceFilters === 'function') { ensureFinanceFilters(); }
    if (typeof applyFinanceFilters === 'function') { applyFinanceFilters(); }
    if (typeof updateFinanceMonthSummary === 'function') { updateFinanceMonthSummary(window.cachedFinances); }

// === PÉNZÜGYI HAVI ÖSSZESÍTŐ KÁRTYÁK FRISSÍTÉSE (TRANSACTION_DATE ALAPJÁN) ===
function updateFinanceMonthSummary(customItems) {
    let items = customItems;
    if (!items || !Array.isArray(items)) {
        items = window.cachedFinances || [];
    }
    if (!Array.isArray(items)) items = [];

    const monthInput = document.getElementById('finance-month-filter');
    const selectedMonth = monthInput ? monthInput.value.trim() : '';

    // Ha van kiválasztott hónap, transaction_date alapján szűrünk, egyébként minden tételből
    const filteredItems = items.filter(row => {
        if (!selectedMonth) return true;
        const d = (row.transaction_date || row.created_at || '').slice(0, 7);
        return d === selectedMonth;
    });

    let totalIncome = 0;
    let totalExpense = 0;
    const expenseByCategory = {};

    filteredItems.forEach(row => {
        const rawAmount = Number(row.amount) || 0;
        const type = (row.type || '').toLowerCase();
        const cat = (row.category || 'Egyéb').trim();

        if (type === 'income' || (!type && rawAmount > 0)) {
            totalIncome += Math.abs(rawAmount);
        } else if (type === 'expense' || (!type && rawAmount < 0)) {
            const amt = Math.abs(rawAmount);
            totalExpense += amt;
            expenseByCategory[cat] = (expenseByCategory[cat] || 0) + amt;
        }
    });

    const netBalance = totalIncome - totalExpense;

    // Legnagyobb összegű kiadási kategória megkeresése
    let topCatName = '-';
    let topCatAmount = 0;
    for (const [cat, amt] of Object.entries(expenseByCategory)) {
        if (amt > topCatAmount) {
            topCatAmount = amt;
            topCatName = cat;
        }
    }

    const incEl = document.getElementById('month-kpi-income');
    const expEl = document.getElementById('month-kpi-expense');
    const netEl = document.getElementById('month-kpi-net');
    const topEl = document.getElementById('month-kpi-top-expense');

    if (incEl) incEl.textContent = `${Math.round(totalIncome).toLocaleString('hu-HU')} Ft`;
    if (expEl) expEl.textContent = `${Math.round(totalExpense).toLocaleString('hu-HU')} Ft`;
    if (netEl) {
        netEl.textContent = `${netBalance >= 0 ? '+' : ''}${Math.round(netBalance).toLocaleString('hu-HU')} Ft`;
        netEl.className = netBalance >= 0 ? 'text-lg font-bold text-emerald-400 mt-0.5' : 'text-lg font-bold text-rose-400 mt-0.5';
    }
    if (topEl) {
        if (topCatAmount > 0) {
            topEl.textContent = `${topCatName} (${Math.round(topCatAmount).toLocaleString('hu-HU')} Ft)`;
            topEl.title = `${topCatName}: ${Math.round(topCatAmount).toLocaleString('hu-HU')} Ft`;
        } else {
            topEl.textContent = '-';
            topEl.title = '';
        }
    }

    // Áttekintés kártyák frissítése
    const kpiBalanceEl = document.getElementById('kpi-balance');
    const kpiIncExpEl = document.getElementById('kpi-income-expense');
    if (kpiBalanceEl) kpiBalanceEl.textContent = `${netBalance >= 0 ? '+' : ''}${Math.round(netBalance).toLocaleString('hu-HU')} Ft`;
    if (kpiIncExpEl) kpiIncExpEl.textContent = `+${Math.round(totalIncome).toLocaleString('hu-HU')} Ft / -${Math.round(totalExpense).toLocaleString('hu-HU')} Ft`;
}

// Függvény aliasok és globális elérhetőség
window.updateFinanceMonthSummary = updateFinanceMonthSummary;
window.updateFinanceCards = updateFinanceMonthSummary;
window.updateFinanceSummary = updateFinanceMonthSummary;
window.renderFinanceSummary = updateFinanceMonthSummary;

// Hónapszűrő eseménykezelők felülírása és bekötése
const _origOnFinanceMonthChange = window.onFinanceMonthChange;
window.onFinanceMonthChange = function(val) {
    if (typeof _origOnFinanceMonthChange === 'function') {
        try { _origOnFinanceMonthChange(val); } catch (e) {}
    } else if (typeof applyFinanceFilters === 'function') {
        try { applyFinanceFilters(); } catch (e) {}
    }
    updateFinanceMonthSummary();
};

const _origClearFinanceMonthFilter = window.clearFinanceMonthFilter;
window.clearFinanceMonthFilter = function() {
    const monthInput = document.getElementById('finance-month-filter');
    if (monthInput) monthInput.value = '';
    if (typeof _origClearFinanceMonthFilter === 'function') {
        try { _origClearFinanceMonthFilter(); } catch (e) {}
    } else if (typeof applyFinanceFilters === 'function') {
        try { applyFinanceFilters(); } catch (e) {}
    }
    updateFinanceMonthSummary();
};

// Eseményfigyelők inicializálása hónapváltáshoz és új pénzügyi tétel mentéséhez
function initFinanceSummaryWatchers() {
    const monthInput = document.getElementById('finance-month-filter');
    if (monthInput && !monthInput.dataset.summaryBound) {
        monthInput.dataset.summaryBound = 'true';
        monthInput.addEventListener('change', () => updateFinanceMonthSummary());
        monthInput.addEventListener('input', () => updateFinanceMonthSummary());
    }
    const finForm = document.getElementById('finance-form');
    if (finForm && !finForm.dataset.summaryBound) {
        finForm.dataset.summaryBound = 'true';
        finForm.addEventListener('submit', () => {
            setTimeout(() => {
                if (typeof loadAllData === 'function') loadAllData();
                else updateFinanceMonthSummary();
            }, 700);
        });
    }
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFinanceSummaryWatchers);
} else {
    initFinanceSummaryWatchers();
}
setTimeout(initFinanceSummaryWatchers, 600);
    // Supabase lekérdezési hibák ellenőrzése és naplózása
    if (projectsRes.error) console.error('Hiba a nerox_projects lekérdezésekor:', projectsRes.error);
    if (financesRes.error) console.error('Hiba a nerox_finances lekérdezésekor:', financesRes.error);
    if (logsRes.error) console.error('Hiba a nerox_ai_logs lekérdezésekor:', logsRes.error);
    if (driveRes.error) console.error('Hiba a Drive audit lekérdezésekor:', driveRes.error);
    if (tasksRes.error) console.error('Hiba a nerox_tasks lekérdezésekor:', tasksRes.error);

    if (assetsRes.error) {
        console.error('Hiba a nerox_assets lekérdezésekor:', assetsRes.error);
        const assetsContainer = document.getElementById('full-assets-list');
        if (assetsContainer) {
            assetsContainer.innerHTML = `
                <div class="col-span-full p-4 rounded-xl bg-rose-950/80 border border-rose-500/50 text-rose-200 text-sm flex items-center gap-3 shadow-lg">
                    <i class="fa-solid fa-circle-exclamation text-rose-400 text-2xl flex-shrink-0"></i>
                    <div>
                        <div class="font-bold text-white text-base">Hiba történt az eszközök betöltésekor!</div>
                        <div class="text-xs text-rose-300 mt-1">${assetsRes.error.message || 'Adatbázis hiba a nerox_assets tábla elérésekor.'}</div>
                    </div>
                </div>
            `;
        }
    } else {
        if (typeof renderAssets === 'function') { renderAssets(assetsRes.data || []); }
    }
    if (typeof renderLogs === 'function') { renderLogs(logsRes.data || []); }
    if (typeof renderDriveLogs === 'function') { renderDriveLogs(driveRes.data || []); }
    if (typeof renderCompliance === 'function') { renderCompliance(allTasks, logsRes.data || []); }
    if (typeof renderTasks === 'function') { renderTasks(allTasks); }
    if (typeof renderMaintenanceAlerts === 'function') { renderMaintenanceAlerts(assetsRes.data || []); }
    if (typeof loadWeatherWidget === 'function') { loadWeatherWidget(); }
    if (typeof loadFuelLogs === 'function') { loadFuelLogs(); }
    if (typeof updateAfaProgress === 'function') updateAfaProgress(financesRes.data);
    if (typeof loadLaunchChecklist === 'function') { loadLaunchChecklist(); }
}

// ==========================================================================
// === CÉGALAPÍTÁS ELLENŐRZŐLISTA (NEROX_LAUNCH_CHECKLIST) LOGIKA ===
// ==========================================================================
let allLaunchItems = [];

async function loadLaunchChecklist() {
    try {
        const { data, error } = await sb
            .from('nerox_launch_checklist')
            .select('id, created_at, title, category, status, is_done, assigned_to, due_date, completed_at, doc_url, notes, sort_order')
            .order('sort_order', { ascending: true })
            .order('due_date', { ascending: true });

        if (error) {
            console.error('Hiba a nerox_launch_checklist lekérdezésekor:', error);
            return;
        }

        allLaunchItems = data || [];
        updateLaunchProgress(allLaunchItems);
        populateLaunchCategoryFilter(allLaunchItems);
        renderLaunchChecklist();
    } catch (err) {
        console.error('Váratlan hiba a loadLaunchChecklist futásakor:', err);
    }
}

function updateLaunchProgress(items) {
    const total = items.length;
    const doneCount = items.filter(i => i.is_done || i.status === 'Kész').length;
    const percent = total > 0 ? Math.round((doneCount / total) * 100) : 0;

    const textEl = document.getElementById('launch-progress-text');
    const percentEl = document.getElementById('launch-progress-percent');
    const barEl = document.getElementById('launch-progress-bar');

    if (textEl) textEl.textContent = `${doneCount} / ${total} feladat kész`;
    if (percentEl) percentEl.textContent = `${percent}%`;
    if (barEl) {
        barEl.style.width = `${percent}%`;
    }
}

function populateLaunchCategoryFilter(items) {
    const catSelect = document.getElementById('launch-filter-category');
    if (!catSelect) return;
    const currentVal = catSelect.value;
    const categories = Array.from(new Set(items.map(i => (i.category || '').trim()).filter(Boolean))).sort();
    
    const existingOptions = Array.from(catSelect.options).map(o => o.value);
    categories.forEach(cat => {
        if (!existingOptions.includes(cat)) {
            const opt = document.createElement('option');
            opt.value = cat;
            opt.textContent = cat;
            catSelect.appendChild(opt);
        }
    });
    if (currentVal) catSelect.value = currentVal;
}

function renderLaunchChecklist() {
    const container = document.getElementById('launch-checklist-container');
    if (!container) return;

    const catFilter = document.getElementById('launch-filter-category')?.value || 'all';
    const statusFilter = document.getElementById('launch-filter-status')?.value || 'all';

    let filtered = allLaunchItems.filter(item => {
        if (catFilter && catFilter !== 'all' && catFilter !== '' && item.category !== catFilter) {
            return false;
        }
        if (statusFilter && statusFilter !== 'all' && statusFilter !== '') {
            if (statusFilter === 'Kész' && !item.is_done && item.status !== 'Kész') return false;
            if (statusFilter === 'Függőben' && (item.is_done || item.status === 'Kész')) return false;
            if (statusFilter !== 'Kész' && statusFilter !== 'Függőben' && item.status !== statusFilter) return false;
        }
        return true;
    });

    if (filtered.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-sm py-8 text-center col-span-full">Nincs megjeleníthető feladat a kiválasztott szűrés alapján.</p>';
        return;
    }

    const todayStr = new Date().toISOString().split('T')[0];

    container.innerHTML = filtered.map(item => {
        const isDone = Boolean(item.is_done || item.status === 'Kész');
        const isOverdue = Boolean(!isDone && item.due_date && item.due_date < todayStr);

        // Státusz badge: Kész = zöld, Folyamatban = kék, Várakozik = sárga/narancs, Függőben = szürke
        let statusBadge = '';
        const st = (item.status || (isDone ? 'Kész' : 'Függőben')).trim();
        if (st === 'Kész' || isDone) {
            statusBadge = '<span class="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-950/80 text-emerald-300 border border-emerald-500/40">Kész</span>';
        } else if (st === 'Folyamatban') {
            statusBadge = '<span class="px-2 py-0.5 rounded text-xs font-semibold bg-sky-950/80 text-sky-300 border border-sky-500/40">Folyamatban</span>';
        } else if (st === 'Várakozik') {
            statusBadge = '<span class="px-2 py-0.5 rounded text-xs font-semibold bg-amber-950/80 text-amber-300 border border-amber-500/40">Várakozik</span>';
        } else {
            statusBadge = `<span class="px-2 py-0.5 rounded text-xs font-semibold bg-slate-800 text-slate-400 border border-slate-700">${st || 'Függőben'}</span>`;
        }

        const dueDisplay = item.due_date 
            ? `<span class="${isOverdue ? 'text-rose-400 font-semibold' : 'text-slate-400'} flex items-center gap-1">
                 <i class="fa-regular fa-calendar text-[11px]"></i>
                 ${item.due_date} ${isOverdue ? '<span class="text-[10px] uppercase font-bold tracking-wider text-rose-500">(Lejárt!)</span>' : ''}
               </span>`
            : '';

        const docBtn = item.doc_url ? `
            <a href="${item.doc_url}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg bg-teal-950/60 hover:bg-teal-900/80 text-teal-300 border border-teal-500/40 transition">
                <i class="fa-solid fa-file-lines"></i> Dokumentum megnyitása
            </a>
        ` : '';

        const notesHtml = item.notes ? `
            <div class="text-xs text-slate-400 mt-2 bg-slate-950/50 p-2.5 rounded-lg border border-slate-800/80 leading-relaxed">
                <i class="fa-regular fa-comment-dots mr-1.5 text-slate-500"></i>${item.notes}
            </div>
        ` : '';

        return `
            <div class="glass-card p-4 flex flex-col justify-between gap-3 transition hover:border-slate-700 ${isDone ? 'opacity-75 bg-slate-900/40' : ''}">
                <div>
                    <div class="flex items-start justify-between gap-2 mb-2">
                        <div class="flex items-center gap-2 flex-wrap">
                            <input type="checkbox" ${isDone ? 'checked' : ''} onchange="toggleLaunchItemDone('${item.id}', this.checked)" class="w-4 h-4 rounded accent-teal-500 bg-slate-800 border-slate-700 cursor-pointer flex-shrink-0" title="Készre jelölés">
                            ${item.category ? `<span class="px-2 py-0.5 rounded text-[11px] font-medium bg-slate-800/90 text-teal-300 border border-slate-700">${item.category}</span>` : ''}
                            ${statusBadge}
                        </div>
                        <button onclick="editLaunchItem('${item.id}')" class="text-xs px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition flex items-center gap-1 cursor-pointer" title="Szerkesztés">
                            <i class="fa-solid fa-pen-to-square text-[11px]"></i> Szerkesztés
                        </button>
                    </div>

                    <div class="text-sm font-semibold ${isDone ? 'line-through text-slate-400' : 'text-white'} break-words">
                        ${item.title || 'Névtelen feladat'}
                    </div>

                    <div class="flex flex-wrap items-center gap-3 text-xs mt-2 text-slate-400">
                        ${item.assigned_to ? `<span class="flex items-center gap-1"><i class="fa-solid fa-user text-slate-500 text-[10px]"></i> ${item.assigned_to}</span>` : ''}
                        ${dueDisplay}
                    </div>

                    ${notesHtml}
                </div>

                ${docBtn ? `<div class="pt-2 border-t border-slate-800/60 flex items-center justify-between">${docBtn}</div>` : ''}
            </div>
        `;
    }).join('');
}

async function toggleLaunchItemDone(id, isDone) {
    try {
        const todayStr = new Date().toISOString().split('T')[0];
        const updateData = {
            is_done: isDone,
            status: isDone ? 'Kész' : 'Függőben',
            completed_at: isDone ? todayStr : null
        };

        const { error } = await sb
            .from('nerox_launch_checklist')
            .update(updateData)
            .eq('id', id);

        if (error) {
            console.error('Hiba az állapot frissítésekor:', error);
            alert('Hiba történt az állapot mentésekor: ' + error.message);
        }
        await loadLaunchChecklist();
    } catch (err) {
        console.error('Váratlan hiba a toggleLaunchItemDone futásakor:', err);
    }
}

function getLaunchFormElement() {
    return document.getElementById('launch-item-form') ||
           document.getElementById('launch-form') ||
           document.querySelector('#launch-item-modal form');
}

function findLaunchField(fieldName) {
    const modal = document.getElementById('launch-item-modal');
    if (!modal) return null;
    const candidates = [
        `launch-item-${fieldName}`,
        `launch-${fieldName}`,
        `l-${fieldName}`,
        `item-${fieldName}`,
        fieldName
    ];
    for (const id of candidates) {
        const el = document.getElementById(id);
        if (el && modal.contains(el)) return el;
    }
    return modal.querySelector(`[name="${fieldName}"]`);
}

function openNewLaunchItemModal() {
    const form = getLaunchFormElement();
    if (form) form.reset();
    let idEl = findLaunchField('id');
    if (idEl) idEl.value = '';
    
    if (typeof openModal === 'function') {
        openModal('launch-item-modal');
    } else {
        document.getElementById('launch-item-modal')?.classList.remove('hidden');
    }
}

function editLaunchItem(id) {
    const item = allLaunchItems.find(i => String(i.id) === String(id));
    if (!item) return;

    let idEl = findLaunchField('id');
    if (!idEl) {
        const form = getLaunchFormElement();
        if (form) {
            idEl = document.createElement('input');
            idEl.type = 'hidden';
            idEl.id = 'launch-item-id';
            form.appendChild(idEl);
        }
    }
    if (idEl) idEl.value = item.id;

    const titleEl = findLaunchField('title');
    if (titleEl) titleEl.value = item.title || '';

    const catEl = findLaunchField('category');
    if (catEl) catEl.value = item.category || '';

    const statusEl = findLaunchField('status');
    if (statusEl) statusEl.value = item.status || (item.is_done ? 'Kész' : 'Függőben');

    const assignedEl = findLaunchField('assigned_to') || findLaunchField('assigned');
    if (assignedEl) assignedEl.value = item.assigned_to || '';

    const dueEl = findLaunchField('due_date') || findLaunchField('due');
    if (dueEl) dueEl.value = item.due_date || '';

    const docEl = findLaunchField('doc_url') || findLaunchField('doc');
    if (docEl) docEl.value = item.doc_url || '';

    const notesEl = findLaunchField('notes');
    if (notesEl) notesEl.value = item.notes || '';

    const sortEl = findLaunchField('sort_order') || findLaunchField('sort');
    if (sortEl) sortEl.value = item.sort_order ?? 0;

    if (typeof openModal === 'function') {
        openModal('launch-item-modal');
    } else {
        document.getElementById('launch-item-modal')?.classList.remove('hidden');
    }
}

async function handleLaunchFormSubmit(e) {
    if (e) e.preventDefault();
    try {
        const idEl = findLaunchField('id');
        const id = idEl ? idEl.value.trim() : '';

        const titleEl = findLaunchField('title');
        const catEl = findLaunchField('category');
        const statusEl = findLaunchField('status');
        const assignedEl = findLaunchField('assigned_to') || findLaunchField('assigned');
        const dueEl = findLaunchField('due_date') || findLaunchField('due');
        const docEl = findLaunchField('doc_url') || findLaunchField('doc');
        const notesEl = findLaunchField('notes');
        const sortEl = findLaunchField('sort_order') || findLaunchField('sort');

        const title = titleEl ? titleEl.value.trim() : '';
        if (!title) {
            alert('A megnevezés megadása kötelező!');
            return;
        }

        const statusVal = statusEl ? statusEl.value : 'Függőben';
        const isDone = statusVal === 'Kész';
        const todayStr = new Date().toISOString().split('T')[0];

        const payload = {
            title: title,
            category: catEl ? catEl.value.trim() : '',
            status: statusVal,
            is_done: isDone,
            completed_at: isDone ? todayStr : null,
            assigned_to: assignedEl && assignedEl.value.trim() ? assignedEl.value.trim() : null,
            due_date: dueEl && dueEl.value ? dueEl.value : null,
            doc_url: docEl && docEl.value.trim() ? docEl.value.trim() : null,
            notes: notesEl && notesEl.value.trim() ? notesEl.value.trim() : null,
            sort_order: sortEl && sortEl.value !== '' ? parseInt(sortEl.value, 10) : 0
        };

        let resError = null;
        if (id) {
            const { error } = await sb.from('nerox_launch_checklist').update(payload).eq('id', id);
            resError = error;
        } else {
            const { error } = await sb.from('nerox_launch_checklist').insert([payload]);
            resError = error;
        }

        if (resError) {
            console.error('Hiba a checklist tétel mentésekor:', resError);
            alert('Hiba történt a mentés során: ' + resError.message);
            return;
        }

        if (typeof closeModal === 'function') {
            closeModal('launch-item-modal');
        } else {
            document.getElementById('launch-item-modal')?.classList.add('hidden');
        }

        const form = getLaunchFormElement();
        if (form) form.reset();
        if (idEl) idEl.value = '';

        await loadLaunchChecklist();
    } catch (err) {
        console.error('Váratlan hiba a checklist form mentésekor:', err);
    }
}

function initLaunchChecklistListeners() {
    const catFilter = document.getElementById('launch-filter-category');
    if (catFilter && !catFilter.dataset.bound) {
        catFilter.dataset.bound = 'true';
        catFilter.addEventListener('change', renderLaunchChecklist);
    }

    const statusFilter = document.getElementById('launch-filter-status');
    if (statusFilter && !statusFilter.dataset.bound) {
        statusFilter.dataset.bound = 'true';
        statusFilter.addEventListener('change', renderLaunchChecklist);
    }

    const addBtn = document.getElementById('btn-add-launch-item');
    if (addBtn && !addBtn.dataset.bound) {
        addBtn.dataset.bound = 'true';
        addBtn.addEventListener('click', openNewLaunchItemModal);
    }

    const form = getLaunchFormElement();
    if (form && !form.dataset.bound) {
        form.dataset.bound = 'true';
        form.addEventListener('submit', handleLaunchFormSubmit);
    }

    const launchTabBtn = document.getElementById('tab-launch');
    if (launchTabBtn && !launchTabBtn.dataset.bound) {
        launchTabBtn.dataset.bound = 'true';
        launchTabBtn.addEventListener('click', () => {
            loadLaunchChecklist();
        });
    }
}

// Globális elérés biztosítása
window.loadLaunchChecklist = loadLaunchChecklist;
window.toggleLaunchItemDone = toggleLaunchItemDone;
window.editLaunchItem = editLaunchItem;
window.openNewLaunchItemModal = openNewLaunchItemModal;
window.renderLaunchChecklist = renderLaunchChecklist;

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLaunchChecklistListeners);
} else {
    initLaunchChecklistListeners();
}
setTimeout(initLaunchChecklistListeners, 600);

// === GÖRDÜLŐ ÉVES BEVÉTEL / ÁFA-KERET FIGYELŐ (FISCUS) ===
async function updateAfaProgress(financesData) {
    try {
        let items = financesData;
        if (!items || !Array.isArray(items)) {
            if (typeof sb !== 'undefined') {
                const { data, error } = await sb.from('nerox_finances').select('*');
                if (!error && data) {
                    items = data;
                }
            }
        }
        if (!Array.isArray(items)) items = [];

        const limit = 18000000;
        let totalIncome = 0;

        items.forEach(item => {
            const cat = (item.category || '').trim().toLowerCase();
            const desc = (item.description || item.desc || '').toLowerCase();
            // Kizárva a tőkebefizetések: category === 'Tőke' vagy leírásban 'Indulótőke'
            if (cat === 'tőke' || desc.includes('indulótőke')) {
                return;
            }
            const amount = parseFloat(item.amount) || 0;
            const isIncome = item.type === 'income' || (amount > 0 && item.type !== 'expense');
            if (isIncome) {
                totalIncome += Math.abs(amount);
            }
        });

        const rawPct = limit > 0 ? (totalIncome / limit) * 100 : 0;
        const widthPct = Math.min(100, Math.max(0, rawPct));
        const formattedIncome = Math.round(totalIncome).toLocaleString('hu-HU') + ' Ft';
        const formattedLimit = Number(limit).toLocaleString('hu-HU') + ' Ft';

        const textEl = document.getElementById('afaProgressText');
        if (textEl) {
            textEl.textContent = `${formattedIncome} / ${formattedLimit} (${rawPct.toFixed(1)}%)`;
        }

        const barEl = document.getElementById('afaProgressBar');
        if (barEl) {
            barEl.style.width = widthPct + '%';
            if (rawPct >= 95) {
                barEl.className = 'bg-rose-500 h-2.5 rounded-full transition-all duration-300';
            } else if (rawPct >= 80) {
                barEl.className = 'bg-amber-500 h-2.5 rounded-full transition-all duration-300';
            } else {
                barEl.className = 'bg-teal-500 h-2.5 rounded-full transition-all duration-300';
            }
        }
    } catch (err) {
        console.error('Hiba az ÁFA-keret progress számításakor:', err);
    }
}

// Új pénzügyi tétel mentésekor is lefusson az ÁFA-keret kalkuláció
document.getElementById('finance-form')?.addEventListener('submit', () => {
    setTimeout(() => {
        if (typeof updateAfaProgress === 'function') updateAfaProgress();
    }, 600);
});

function ensureMaintenanceAlertsCard() {
    if (document.getElementById('overview-maintenance-card')) return;
    const overviewSection = document.getElementById('section-overview');
    if (!overviewSection) return;
    const gridTwoCol = overviewSection.querySelector('.grid.grid-cols-1.lg\\:grid-cols-2');
    const card = document.createElement('div');
    card.id = 'overview-maintenance-card';
    card.className = 'glass-card p-4 border border-amber-500/30';
    card.innerHTML = `
        <div class="flex justify-between items-center mb-3">
            <div class="flex items-center gap-2">
                <i class="fa-solid fa-wrench text-amber-400"></i>
                <h2 class="font-bold text-sm uppercase tracking-wider text-slate-300">Esedékes Gép- és Eszközkarbantartás</h2>
            </div>
            <div class="flex items-center gap-2">
                <span id="maintenance-alerts-count" class="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">0 gép</span>
                <button onclick="switchTab('assets')" class="text-xs text-amber-400 hover:underline">Eszközpark</button>
            </div>
        </div>
        <div id="overview-maintenance-list" class="space-y-2 text-sm"></div>
    `;
    if (gridTwoCol) {
        overviewSection.insertBefore(card, gridTwoCol);
    } else {
        overviewSection.appendChild(card);
    }
}

function renderMaintenanceAlerts(assets) {
    ensureMaintenanceAlertsCard();
    const listEl = document.getElementById('overview-maintenance-list');
    const countEl = document.getElementById('maintenance-alerts-count');
    if (!listEl) return;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const in30Days = new Date(today);
    in30Days.setDate(in30Days.getDate() + 30);
    in30Days.setHours(23, 59, 59, 999);

    const alertAssets = (assets || []).filter(a => {
        if (a.status === 'Karbantartásra vár' || a.status === 'Szervizben') return true;
        if (a.next_service_hours && a.operating_hours && a.operating_hours >= a.next_service_hours) return true;
        if (a.next_service_date) {
            const d = new Date(a.next_service_date);
            return d <= in30Days;
        }
        return false;
    }).sort((a, b) => {
        const da = a.next_service_date ? new Date(a.next_service_date) : new Date(9999, 0, 1);
        const db = b.next_service_date ? new Date(b.next_service_date) : new Date(9999, 0, 1);
        return da - db;
    });

    if (countEl) countEl.textContent = `${alertAssets.length} gép`;

    if (!alertAssets.length) {
        listEl.innerHTML = '<p class="text-slate-500 text-xs py-1">Minden eszköz és jármű üzemkész, nincs esedékes szerviz a következő 30 napban.</p>';
        return;
    }

    listEl.innerHTML = alertAssets.map(a => {
        let badgeHtml = '';
        if (a.status === 'Karbantartásra vár' || a.status === 'Szervizben') {
            badgeHtml = `<span class="text-[11px] px-2 py-0.5 rounded bg-rose-950/60 text-rose-300 border border-rose-500/40 font-semibold">${a.status}</span>`;
        } else if (a.next_service_date) {
            const d = new Date(a.next_service_date);
            const diffDays = Math.ceil((d - today) / (1000 * 60 * 60 * 24));
            if (diffDays < 0) {
                badgeHtml = `<span class="text-[11px] px-2 py-0.5 rounded bg-rose-950/60 text-rose-300 border border-rose-500/40 font-semibold">${Math.abs(diffDays)} napja lejárt!</span>`;
            } else if (diffDays === 0) {
                badgeHtml = `<span class="text-[11px] px-2 py-0.5 rounded bg-amber-950/60 text-amber-300 border border-amber-500/40 font-semibold">Ma esedékes!</span>`;
            } else {
                badgeHtml = `<span class="text-[11px] px-2 py-0.5 rounded bg-amber-950/60 text-amber-300 border border-amber-500/40 font-semibold">${diffDays} nap múlva</span>`;
            }
        } else if (a.next_service_hours && a.operating_hours >= a.next_service_hours) {
            badgeHtml = `<span class="text-[11px] px-2 py-0.5 rounded bg-rose-950/60 text-rose-300 border border-rose-500/40 font-semibold">Üzemóra elérve (${a.operating_hours}/${a.next_service_hours}h)</span>`;
        }

        const dateStr = a.next_service_date ? new Date(a.next_service_date).toLocaleDateString('hu-HU') : 'Nincs dátum';
        const hoursStr = a.next_service_hours ? `${a.operating_hours || 0} / ${a.next_service_hours} óra` : '';
        const escapedCode = (a.asset_code || '').replace(/'/g, "\\'");
        const escapedName = (a.name || '').replace(/'/g, "\\'");

        return `
            <div class="p-2.5 bg-slate-900/80 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-bold text-white text-xs md:text-sm font-mono">${a.asset_code}</span>
                        <span class="text-xs text-slate-300 truncate">${a.name}</span>
                        ${badgeHtml}
                    </div>
                    <div class="text-[11px] text-slate-400 flex items-center gap-2 mt-1">
                        <span><i class="fa-regular fa-calendar mr-1"></i>${dateStr}</span>
                        ${hoursStr ? `<span>• <i class="fa-solid fa-clock mr-1"></i>${hoursStr}</span>` : ''}
                        ${a.category ? `<span class="text-slate-500">• ${a.category}</span>` : ''}
                    </div>
                </div>
                <div class="flex items-center gap-2 flex-shrink-0">
                    <button onclick="quickCompleteMaintenance('${a.id}', '${escapedCode}', '${escapedName}')" class="px-2.5 py-1.5 bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 border border-emerald-500/40 rounded-lg text-xs font-medium transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap" title="Szerviz elvégzése, üzemóra nullázása és naplózása">
                        <i class="fa-solid fa-check"></i>
                        <span class="hidden sm:inline">Szerviz kész</span>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

async function quickCompleteMaintenance(assetId, assetCode, assetName) {
    if (!confirm(`Rögzíted a(z) ${assetCode} (${assetName}) karbantartásának elvégzését?\n\nEz visszaállítja az állapotot 'Üzemképes'-re, nullázza az üzemórát, 90 nappal előre ütemezi a következő szervizt és bejegyzést készít az AI naplóba.`)) {
        return;
    }

    const nextDate = new Date();
    nextDate.setDate(nextDate.getDate() + 90);
    const nextDateStr = nextDate.toISOString().split('T')[0];

    const { error: assetErr } = await sb.from('nerox_assets').update({
        status: 'Üzemképes',
        operating_hours: 0,
        next_service_date: nextDateStr,
        updated_at: new Date().toISOString()
    }).eq('id', assetId);

    if (assetErr) {
        alert('Hiba a karbantartás mentésekor: ' + assetErr.message);
        return;
    }

    await sb.from('nerox_ai_logs').insert([{
        agent_name: 'Redqueen',
        log_type: 'info',
        message: `${assetCode} (${assetName}) karbantartása elvégezve. Üzemóra nullázva, következő esedékesség: ${nextDateStr}. Eszköz újra üzemkész állapotban.`,
        is_resolved: true
    }]).catch(err => console.error('Naplózási hiba:', err));

    alert(`✅ ${assetCode} karbantartása sikeresen elmentve!\nKövetkező tervezett szerviz: ${nextDateStr}`);
    loadAllData();
}

async function loadFuelLogs() {
    try {
        const { data, error } = await sb.from('nerox_fuel_logs').select('*').order('created_at', { ascending: false }).limit(25);
        renderFuelLogs(!error && data ? data : []);
    } catch (e) {
        console.error('Fuel logs lekérdezési hiba:', e);
        renderFuelLogs([]);
    }
}

function renderFuelLogs(fuelLogs) {
    const container = document.getElementById('fuel-logs-list');
    if (!container) return;

    if (!fuelLogs || fuelLogs.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-sm">Még nincs rögzített tankolás.</p>';
        return;
    }

    container.innerHTML = fuelLogs.map(item => {
        const dateStr = item.created_at ? new Date(item.created_at).toLocaleString('hu-HU', {
            month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
        }) : '-';
        const costStr = Number(item.cost || 0).toLocaleString('hu-HU');
        const mileageStr = item.mileage ? `${Number(item.mileage).toLocaleString('hu-HU')} km` : '';
        const notesStr = item.notes ? `<div class="text-xs text-slate-400 mt-0.5"><i class="fa-solid fa-route mr-1 text-slate-500"></i>${item.notes}</div>` : '';

        return `
            <div class="p-3 bg-slate-900/80 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-semibold text-white text-sm">${item.vehicle || 'Jármű'}</span>
                        <span class="text-xs px-2 py-0.5 rounded bg-teal-950/60 text-teal-300 border border-teal-500/40">${item.liters || 0} liter</span>
                        ${mileageStr ? `<span class="text-xs text-slate-400 font-mono">${mileageStr}</span>` : ''}
                    </div>
                    ${notesStr}
                    <div class="text-[11px] text-slate-500 mt-1">${dateStr}</div>
                </div>
                <div class="text-right flex-shrink-0">
                    <span class="text-sm font-bold text-rose-400 font-mono">-${costStr} Ft</span>
                </div>
            </div>
        `;
    }).join('');
}

// Tankolás mentése és automatikus költségkönyvelése
document.getElementById('fuel-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const vehicle = document.getElementById('fuel-vehicle')?.value || 'Ismeretlen';
        const liters = parseFloat(document.getElementById('fuel-liters')?.value) || 0;
        const cost = parseInt(document.getElementById('fuel-cost')?.value, 10) || 0;
        const mileageVal = document.getElementById('fuel-mileage')?.value;
        const mileage = mileageVal ? parseInt(mileageVal, 10) : null;
        const notes = document.getElementById('fuel-notes')?.value || '';

        const { error: fuelError } = await sb.from('nerox_fuel_logs').insert([{
            vehicle,
            liters,
            cost,
            mileage,
            notes
        }]);

        if (fuelError) {
            console.error('Hiba a nerox_fuel_logs mentésekor:', fuelError);
            alert('Hiba a tankolás rögzítésekor: ' + fuelError.message);
            return;
        }

        const todayStr = new Date().toISOString().split('T')[0];
        const desc = `Tankolás: ${vehicle} (${liters}L)${notes ? ' - ' + notes : ''}`;
        const { error: finError } = await sb.from('nerox_finances').insert([{
            type: 'expense',
            category: 'Üzemanyag',
            amount: cost,
            description: desc,
            transaction_date: todayStr,
            payment_method: 'Átutalás'
        }]);

        if (finError) {
            console.error('Hiba a nerox_finances automatikus könyvelésekor:', finError);
            alert('A tankolás bejegyezve, de a pénzügyi tétel könyvelése sikertelen: ' + finError.message);
        } else {
            alert('✅ Tankolás és Cash-Flow tétel sikeresen rögzítve!');
        }

        e.target.reset();
        await loadAllData();
        if (typeof loadFuelLogs === 'function') {
            await loadFuelLogs();
        }
    } catch (err) {
        console.error('Váratlan hiba a tankolás mentése során:', err);
        alert('Váratlan hiba történt a mentés során: ' + (err.message || err));
    }
});

// === KISZÁLLÁSI & ÜZEMANYAG-KALKULÁTOR LOGIKA ===
function calcTravelCost() {
    const getVal = (ids, def) => {
        for (const id of ids) {
            const el = document.getElementById(id);
            if (el && el.value !== '') return parseFloat(el.value) || 0;
        }
        return def;
    };

    const setTxt = (ids, val) => {
        const formatted = Math.round(val).toLocaleString('hu-HU') + ' Ft';
        for (const id of ids) {
            const el = document.getElementById(id);
            if (el) el.textContent = formatted;
        }
    };

    const distance = getVal(['travel-distance', 'travel-km', 'calc-travel-distance'], 100);
    const consumption = getVal(['travel-consumption', 'travel-avg-cons', 'calc-travel-cons'], 9.5);
    const fuelPrice = getVal(['travel-fuel-price', 'travel-fuel-cost-per-l', 'calc-travel-fuel-price'], 620);
    const toll = getVal(['travel-toll', 'travel-vignette', 'calc-travel-toll'], 0);
    const travelTime = getVal(['travel-time', 'travel-hours', 'calc-travel-time'], 2);
    const crew = getVal(['travel-crew', 'travel-crew-size', 'calc-travel-crew'], 2);
    const hourlyRate = getVal(['travel-hourly-rate', 'travel-rate', 'calc-travel-hourly-rate'], 5000);
    const margin = getVal(['travel-margin', 'travel-margin-pct', 'calc-travel-margin'], 30);

    // Számítások
    const fuelCost = (distance / 100) * consumption * fuelPrice;
    const laborCost = travelTime * crew * hourlyRate;
    const totalCost = fuelCost + toll + laborCost;
    const offerPrice = totalCost * (1 + margin / 100);

    setTxt(['travel-fuel-cost', 'out-travel-fuel-cost', 'travel-res-fuel'], fuelCost);
    setTxt(['travel-labor-cost', 'out-travel-labor-cost', 'travel-res-labor'], laborCost);
    setTxt(['travel-total-cost', 'travel-cost-total', 'out-travel-total-cost', 'travel-res-total'], totalCost);
    setTxt(['travel-offer-price', 'travel-price-total', 'out-travel-offer-price', 'travel-res-offer'], offerPrice);
}

function initTravelCalculator() {
    const inputIds = [
        'travel-distance', 'travel-km', 'calc-travel-distance',
        'travel-consumption', 'travel-avg-cons', 'calc-travel-cons',
        'travel-fuel-price', 'travel-fuel-cost-per-l', 'calc-travel-fuel-price',
        'travel-toll', 'travel-vignette', 'calc-travel-toll',
        'travel-time', 'travel-hours', 'calc-travel-time',
        'travel-crew', 'travel-crew-size', 'calc-travel-crew',
        'travel-hourly-rate', 'travel-rate', 'calc-travel-hourly-rate',
        'travel-margin', 'travel-margin-pct', 'calc-travel-margin'
    ];

    inputIds.forEach(id => {
        const el = document.getElementById(id);
        if (el && !el.dataset.travelBound) {
            el.dataset.travelBound = 'true';
            el.addEventListener('input', calcTravelCost);
            el.addEventListener('change', calcTravelCost);
        }
    });
    calcTravelCost();
}

document.addEventListener('DOMContentLoaded', initTravelCalculator);
setTimeout(initTravelCalculator, 500);

// ==========================================================================
// === YARVIS ÉBRESZTŐSZAVAS HANGFIGYELŐ & BESZÉDFELISMERÉS (VOICE AI) ===
// ==========================================================================
const YARVIS_VOICE_API = 'https://yarvis-1mvz.onrender.com/api/voice';
const YARVIS_WAKE_WORDS = ['yarvis', 'jarvis', 'járvis', 'yárvis', 'dzsárvis', 'džárvis', 'jarviz', 'charlvis', 'zi charlvis', 'ziervice', 'charlize', 'zi charlize', 'csárvis', 'csárlvis', 'dzsárviz', 'járviz', 'járbis', 'yárbis'];

let yarvisRecognition = null;
let isVoiceActive = false;
let isAwaitingCommand = false;
let activeModeTimeout = null;
let isSpeakingOrProcessing = false;

function updateVoiceUI(state) {
    const btn = document.getElementById('btn-yarvis-voice');
    const icon = document.getElementById('yarvis-voice-icon');
    const label = document.getElementById('yarvis-voice-label');
    if (!btn || !icon) return;

    btn.classList.remove('bg-emerald-600', 'bg-amber-600', 'bg-indigo-600', 'bg-slate-800', 'hover:bg-emerald-500', 'hover:bg-amber-500', 'hover:bg-indigo-500', 'hover:bg-slate-700', 'border-emerald-500', 'border-amber-500', 'border-indigo-500', 'border-slate-700', 'text-emerald-200', 'text-amber-200', 'text-indigo-200', 'text-slate-300', 'animate-pulse');
    icon.className = 'fa-solid';

    switch (state) {
        case 'listening':
            btn.classList.add('bg-emerald-600/30', 'border-emerald-500/60', 'text-emerald-300', 'hover:bg-emerald-600/50');
            icon.classList.add('fa-microphone', 'text-emerald-400');
            if (label) label.textContent = 'Yarvis (Figyel)';
            break;
        case 'active':
            btn.classList.add('bg-amber-600/40', 'border-amber-500', 'text-amber-200', 'animate-pulse');
            icon.classList.add('fa-ear-listen', 'text-amber-300');
            if (label) label.textContent = 'Yarvis (Parancsra vár...)';
            break;
        case 'processing':
            btn.classList.add('bg-indigo-600/40', 'border-indigo-500', 'text-indigo-200');
            icon.classList.add('fa-spinner', 'fa-spin', 'text-indigo-300');
            if (label) label.textContent = 'Yarvis (Feldolgozás...)';
            break;
        case 'speaking':
            btn.classList.add('bg-teal-600/40', 'border-teal-500', 'text-teal-200', 'animate-pulse');
            icon.classList.add('fa-volume-high', 'text-teal-300');
            if (label) label.textContent = 'Yarvis (Beszél)';
            break;
        case 'off':
        default:
            btn.classList.add('bg-slate-800', 'border-slate-700', 'text-slate-300', 'hover:bg-slate-700');
            icon.classList.add('fa-microphone-slash');
            if (label) label.textContent = 'Yarvis';
            break;
    }
}

function speakHungarian(text, onDone) {
    if (!('speechSynthesis' in window)) {
        console.warn('SpeechSynthesis nem támogatott ebben a böngészőben.');
        if (onDone) onDone();
        return;
    }
    window.speechSynthesis.cancel();
    isSpeakingOrProcessing = true;

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'hu-HU';
    utterance.rate = 1.05;
    utterance.pitch = 1.0;

    const voices = window.speechSynthesis.getVoices();
    const huVoice = voices.find(v => v.lang && (v.lang.toLowerCase().startsWith('hu') || v.lang.includes('HU')));
    if (huVoice) {
        utterance.voice = huVoice;
    }

    utterance.onend = () => {
        isSpeakingOrProcessing = false;
        if (onDone) onDone();
    };
    utterance.onerror = (e) => {
        console.error('SpeechSynthesis hiba:', e);
        isSpeakingOrProcessing = false;
        if (onDone) onDone();
    };

    window.speechSynthesis.speak(utterance);
}

function enterActiveMode() {
    isAwaitingCommand = true;
    updateVoiceUI('active');

    speakHungarian('Figyelek.', () => {
        if (isVoiceActive && isAwaitingCommand) {
            updateVoiceUI('active');
        }
    });

    if (activeModeTimeout) clearTimeout(activeModeTimeout);
    activeModeTimeout = setTimeout(() => {
        if (isAwaitingCommand) {
            isAwaitingCommand = false;
            if (isVoiceActive) {
                updateVoiceUI('listening');
            }
        }
    }, 10000);
}

function extractCommandAfterWakeWord(transcript) {
    if (!transcript) return '';
    const lower = transcript.toLowerCase();

    for (const wake of YARVIS_WAKE_WORDS) {
        const idx = lower.indexOf(wake);
        if (idx !== -1) {
            const rawCmd = transcript.slice(idx + wake.length).trim();
            const cleanCmd = rawCmd.replace(/^[,:\s\-]+/, '').trim();
            return cleanCmd;
        }
    }
    return '';
}

async function sendToYarvisVoice(commandText) {
    if (!commandText || !commandText.trim()) return;
    isSpeakingOrProcessing = true;
    updateVoiceUI('processing');

    const userEmail = document.getElementById('user-display')?.textContent || 'Web User';

    try {
        const response = await fetch(YARVIS_VOICE_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/' },
            body: JSON.stringify({
                text: commandText.trim(),
                user: userEmail
            })
        });

        if (!response.ok) {
            throw new Error(`HTTP hiba: ${response.status}`);
        }

        const data = await response.json();
        const replyText = data.reply || data.response || data.message || 'Parancs végrehajtva.';

        updateVoiceUI('speaking');
        speakHungarian(replyText, () => {
            isSpeakingOrProcessing = false;
            if (isVoiceActive) {
                updateVoiceUI('listening');
            } else {
                updateVoiceUI('off');
            }
        });
    } catch (err) {
        console.error('Yarvis Voice API hiba:', err);
        const errMsg = 'Sajnálom, hiba történt a válaszadás során.';
        updateVoiceUI('speaking');
        speakHungarian(errMsg, () => {
            isSpeakingOrProcessing = false;
            if (isVoiceActive) {
                updateVoiceUI('listening');
            } else {
                updateVoiceUI('off');
            }
        });
    }
}

function initVoiceRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        console.warn('SpeechRecognition API nem érhető el ebben a böngészőben.');
        return null;
    }

    if (yarvisRecognition) return yarvisRecognition;

    const recognition = new SpeechRecognition();
    recognition.lang = 'hu-HU';
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
        if (isSpeakingOrProcessing) return;

        const lastResult = event.results[event.results.length - 1];
        if (!lastResult || !lastResult[0]) return;
        const transcript = lastResult[0].transcript.trim();
        console.log('Hangbemenet észlelve:', transcript);

        if (isAwaitingCommand) {
            if (activeModeTimeout) clearTimeout(activeModeTimeout);
            isAwaitingCommand = false;
            sendToYarvisVoice(transcript);
            return;
        }

        const lower = transcript.toLowerCase();
        const hasWakeWord = YARVIS_WAKE_WORDS.some(w => lower.includes(w));

        if (hasWakeWord) {
            const cmd = extractCommandAfterWakeWord(transcript);
            if (cmd && cmd.length > 0) {
                sendToYarvisVoice(cmd);
            } else {
                enterActiveMode();
            }
        }
    };

    recognition.onerror = (event) => {
        console.warn('SpeechRecognition eseményhiba:', event.error);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            isVoiceActive = false;
            updateVoiceUI('off');
        }
    };

    recognition.onend = () => {
        if (isVoiceActive) {
            try {
                recognition.start();
            } catch (e) {
                setTimeout(() => {
                    if (isVoiceActive) {
                        try { recognition.start(); } catch (err) {}
                    }
                }, 400);
            }
        } else {
            updateVoiceUI('off');
        }
    };

    yarvisRecognition = recognition;
    return yarvisRecognition;
}

function startVoiceRecognition() {
    const recognition = initVoiceRecognition();
    if (!recognition) {
        alert('A böngésződ nem támogatja a beépített hangfelismerést (SpeechRecognition).');
        return;
    }

    try {
        isVoiceActive = true;
        recognition.start();
        updateVoiceUI('listening');
    } catch (e) {
        console.warn('Hangfelismerés már fut vagy indítási hiba:', e);
        isVoiceActive = true;
        updateVoiceUI('listening');
    }
}

function toggleYarvisVoice() {
    if (!isVoiceActive && 'speechSynthesis' in window) {
        try {
            window.speechSynthesis.resume();
            const silentUtterance = new SpeechSynthesisUtterance('');
            silentUtterance.volume = 0;
            window.speechSynthesis.speak(silentUtterance);
        } catch (e) {}
    }
    if (isVoiceActive) {
        isVoiceActive = false;
        isAwaitingCommand = false;
        if (activeModeTimeout) clearTimeout(activeModeTimeout);
        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
        if (yarvisRecognition) {
            try { yarvisRecognition.stop(); } catch (e) {}
        }
        updateVoiceUI('off');
    } else {
        startVoiceRecognition();
    }
}

// Globális exportok
window.updateVoiceUI = updateVoiceUI;
window.speakHungarian = speakHungarian;
window.enterActiveMode = enterActiveMode;
window.extractCommandAfterWakeWord = extractCommandAfterWakeWord;
window.sendToYarvisVoice = sendToYarvisVoice;
window.initVoiceRecognition = initVoiceRecognition;
window.startVoiceRecognition = startVoiceRecognition;
window.toggleYarvisVoice = toggleYarvisVoice;

let cachedTasks = [];

let taskFilterStatus = 'all';
let taskFilterAssignee = 'all';

function ensureTasksSection() {
    if (document.getElementById('section-tasks')) return;
    const main = document.querySelector('main');
    if (!main) return;
    const section = document.createElement('div');
    section.id = 'section-tasks';
    section.className = 'tab-section hidden space-y-4';
    section.innerHTML = `
        <div class="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
            <div>
                <h2 class="text-lg font-bold flex items-center gap-2">
                    <i class="fa-solid fa-list-check text-teal-400"></i> Csapatfeladatok & Megbízások
                </h2>
                <p class="text-xs text-slate-400">Feladatok kiosztása, nyomon követése és státusza a csapat tagjai között</p>
            </div>
            <button onclick="toggleTaskForm()" class="px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white rounded-lg text-xs md:text-sm font-medium transition flex items-center gap-1.5 self-start sm:self-auto">
                <i class="fa-solid fa-plus"></i> <span>Új feladat</span>
            </button>
        </div>

        <!-- ÚJ FELADAT ŰRLAP -->
        <div id="task-create-card" class="hidden glass-card p-4 border border-teal-500/40 space-y-3">
            <div class="flex items-center justify-between pb-2 border-b border-slate-800">
                <h3 class="text-sm font-bold text-white flex items-center gap-2">
                    <i class="fa-solid fa-clipboard-plus text-teal-400"></i> Új feladat kiosztása
                </h3>
                <button onclick="toggleTaskForm()" class="text-slate-400 hover:text-white text-xs"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <form id="task-create-form" onsubmit="saveNewTask(event)" class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div class="sm:col-span-2">
                    <label class="block text-xs text-slate-400 mb-1">Feladat címe *</label>
                    <input type="text" id="t-title" required placeholder="pl. Mosóberendezés szűrőcsere és olajszint ellenőrzés" class="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-teal-500">
                </div>
                <div>
                    <label class="block text-xs text-slate-400 mb-1">Felelős *</label>
                    <select id="t-assignee" required class="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-teal-500">
                        <option value="Roland">Roland</option>
                        <option value="Norbi">Norbi</option>
                        <option value="Yarvis">Yarvis (AI)</option>
                        <option value="Redqueen">Redqueen (AI)</option>
                        <option value="Aegis">Aegis (Compliance)</option>
                    </select>
                </div>
                <div>
                    <label class="block text-xs text-slate-400 mb-1">Határidő</label>
                    <input type="date" id="t-due" class="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-teal-500">
                </div>
                <div class="sm:col-span-2">
                    <label class="block text-xs text-slate-400 mb-1">Részletek / Leírás</label>
                    <input type="text" id="t-desc" placeholder="Opcionális leírás vagy helyszín..." class="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-teal-500">
                </div>
                <div class="sm:col-span-3 flex justify-end gap-2 pt-1">
                    <button type="button" onclick="toggleTaskForm()" class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs">Mégse</button>
                    <button type="submit" class="px-4 py-1.5 bg-teal-600 hover:bg-teal-500 text-white font-semibold rounded-lg text-xs transition">Feladat rögzítése</button>
                </div>
            </form>
        </div>

        <!-- SZŰRŐSÁV -->
        <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="flex items-center gap-1.5 overflow-x-auto text-xs pb-1 sm:pb-0">
                <span class="text-slate-400 mr-1 text-xs">Státusz:</span>
                <button onclick="setTaskStatusFilter('all')" id="btn-task-filter-all" class="task-status-btn px-2.5 py-1 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap">Mind</button>
                <button onclick="setTaskStatusFilter('pending')" id="btn-task-filter-pending" class="task-status-btn px-2.5 py-1 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap">Függőben</button>
                <button onclick="setTaskStatusFilter('done')" id="btn-task-filter-done" class="task-status-btn px-2.5 py-1 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap">Kész</button>
            </div>
            <div class="flex items-center gap-1.5 overflow-x-auto text-xs pb-1 sm:pb-0">
                <span class="text-slate-400 mr-1 text-xs">Felelős:</span>
                <button onclick="setTaskAssigneeFilter('all')" class="task-assignee-btn px-2.5 py-1 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap" data-assignee="all">Mind</button>
                <button onclick="setTaskAssigneeFilter('Roland')" class="task-assignee-btn px-2.5 py-1 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-assignee="Roland">Roland</button>
                <button onclick="setTaskAssigneeFilter('Norbi')" class="task-assignee-btn px-2.5 py-1 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-assignee="Norbi">Norbi</button>
                <button onclick="setTaskAssigneeFilter('AI')" class="task-assignee-btn px-2.5 py-1 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-assignee="AI">AI / Aegis</button>
            </div>
        </div>

        <div id="full-tasks-list" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"></div>
    `;
    main.appendChild(section);
}

function toggleTaskForm() {
    const formCard = document.getElementById('task-create-card');
    if (formCard) {
        formCard.classList.toggle('hidden');
        if (!formCard.classList.contains('hidden')) {
            document.getElementById('t-title')?.focus();
        }
    }
}

async function saveNewTask(e) {
    e.preventDefault();
    const title = document.getElementById('t-title')?.value.trim();
    const assigned_to = document.getElementById('t-assignee')?.value;
    const due_date = document.getElementById('t-due')?.value || null;
    const description = document.getElementById('t-desc')?.value.trim() || null;

    if (!title) return;

    const { error } = await sb.from('nerox_tasks').insert([{
        title,
        assigned_to,
        due_date,
        description,
        status: 'pending'
    }]);

    if (error) {
        alert('Hiba a feladat felvételekor: ' + error.message);
        return;
    }

    document.getElementById('task-create-form')?.reset();
    document.getElementById('task-create-card')?.classList.add('hidden');
    loadAllData();
}

async function deleteTask(id, title) {
    if (!confirm(`Biztosan törölni szeretnéd ezt a feladatot?
"${title || 'Kijelölt feladat'}"`)) return;
    const { error } = await sb.from('nerox_tasks').delete().eq('id', id);
    if (error) {
        alert('Hiba a feladat törlésekor: ' + error.message);
    } else {
        loadAllData();
    }
}

function setTaskStatusFilter(status) {
    taskFilterStatus = status;
    document.querySelectorAll('.task-status-btn').forEach(btn => {
        const isMatch = btn.id === `btn-task-filter-${status}`;
        btn.className = isMatch
            ? 'task-status-btn px-2.5 py-1 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap'
            : 'task-status-btn px-2.5 py-1 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap';
    });
    renderFilteredTasks();
}

function setTaskAssigneeFilter(assignee) {
    taskFilterAssignee = assignee;
    document.querySelectorAll('.task-assignee-btn').forEach(btn => {
        const isMatch = btn.getAttribute('data-assignee') === assignee;
        btn.className = isMatch
            ? 'task-assignee-btn px-2.5 py-1 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap'
            : 'task-assignee-btn px-2.5 py-1 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap';
    });
    renderFilteredTasks();
}

function renderFilteredTasks() {
    let filtered = cachedTasks || [];
    if (taskFilterStatus === 'pending') {
        filtered = filtered.filter(t => t.status !== 'done' && !t.is_completed);
    } else if (taskFilterStatus === 'done') {
        filtered = filtered.filter(t => t.status === 'done' || Boolean(t.is_completed));
    }

    if (taskFilterAssignee === 'Roland') {
        filtered = filtered.filter(t => /roland/i.test(t.assigned_to || ''));
    } else if (taskFilterAssignee === 'Norbi') {
        filtered = filtered.filter(t => /norbi/i.test(t.assigned_to || ''));
    } else if (taskFilterAssignee === 'AI') {
        filtered = filtered.filter(t => /yarvis|redqueen|aegis/i.test(t.assigned_to || '') || t.title?.startsWith('[AEGIS]'));
    }

    const container = document.getElementById('full-tasks-list');
    if (!container) return;

    if (!filtered || filtered.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-sm col-span-full py-6 text-center"><i class="fa-regular fa-folder-open block text-2xl mb-2 opacity-50"></i>Nincsenek a szűrésnek megfelelő feladatok.</p>';
        return;
    }

    container.innerHTML = filtered.map(t => {
        const isDone = t.status === 'done' || Boolean(t.is_completed);
        const dueText = t.due_date ? new Date(t.due_date).toLocaleDateString('hu-HU') : 'Nincs határidő';
        const descHtml = t.description
            ? `<div class="text-xs text-slate-400 mt-1.5 whitespace-pre-wrap break-words">${t.description}</div>`
            : '';
        const escapedTitle = (t.title || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
        return `
            <div class="glass-card p-4 flex items-start gap-3 transition hover:border-slate-700 relative group ${isDone ? 'opacity-70 bg-slate-900/40' : ''}">
                <input type="checkbox" ${isDone ? 'checked' : ''} onchange="toggleTaskCompleted('${t.id}', ${isDone})" class="mt-1 w-4 h-4 rounded accent-teal-500 bg-slate-800 border-slate-700 cursor-pointer flex-shrink-0" title="Feladat készre állítása">
                <div class="flex-1 min-w-0 pr-6">
                    <div class="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                        ${getTaskAssigneeBadge(t.assigned_to || (t.title?.startsWith('[AEGIS]') ? 'Aegis' : null))}
                        <span class="text-xs text-slate-400 flex items-center gap-1"><i class="fa-regular fa-calendar text-[11px]"></i>${dueText}</span>
                    </div>
                    <div class="text-sm font-medium ${isDone ? 'line-through text-slate-500' : 'text-white'} break-words">
                        ${t.title}
                    </div>
                    ${descHtml}
                </div>
                <button onclick="deleteTask('${t.id}', '${escapedTitle}')" class="absolute top-3 right-3 text-slate-600 hover:text-rose-400 opacity-60 group-hover:opacity-100 transition p-1 text-xs cursor-pointer" title="Feladat törlése">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        `;
    }).join('');
}

function getTaskAssigneeBadge(assignedTo) {
    const name = assignedTo || 'Nincs hozzárendelve';
    let colorClass = 'bg-slate-800 text-slate-300 border-slate-700';
    if (/roland/i.test(name)) {
        colorClass = 'bg-blue-900/80 text-blue-300 border-blue-700/50';
    } else if (/norbi/i.test(name)) {
        colorClass = 'bg-teal-900/80 text-teal-300 border-teal-700/50';
    } else if (/yarvis|redqueen|aegis/i.test(name)) {
        colorClass = 'bg-purple-900/80 text-purple-300 border-purple-700/50';
    } else {
        colorClass = 'bg-amber-900/80 text-amber-300 border-amber-700/50';
    }
    return `<span class="px-2 py-0.5 rounded text-xs font-semibold border ${colorClass} inline-flex items-center gap-1"><i class="fa-solid fa-user text-[10px]"></i>${name}</span>`;
}

function ensureOverviewTasksCard() {
    if (document.getElementById('overview-tasks-card')) return;
    const overviewSection = document.getElementById('section-overview');
    if (!overviewSection) return;
    const gridTwoCol = overviewSection.querySelector('.grid.grid-cols-1.lg\\:grid-cols-2');
    const card = document.createElement('div');
    card.id = 'overview-tasks-card';
    card.className = 'glass-card p-4 border border-teal-500/20';
    card.innerHTML = `
        <div class="flex justify-between items-center mb-3">
            <div class="flex items-center gap-2">
                <i class="fa-solid fa-list-check text-teal-400"></i>
                <h2 class="font-bold text-sm uppercase tracking-wider text-slate-300">Aktív Csapatfeladatok & Megbízások</h2>
            </div>
            <div class="flex items-center gap-2">
                <span id="overview-tasks-count" class="text-xs px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30">0 feladat</span>
                <button onclick="switchTab('tasks')" class="text-xs text-teal-400 hover:underline">Összes feladat</button>
            </div>
        </div>
        <div id="overview-tasks-list" class="space-y-2 text-sm"></div>
    `;
    if (gridTwoCol) {
        overviewSection.insertBefore(card, gridTwoCol);
    } else {
        overviewSection.appendChild(card);
    }
}

function renderOverviewTasks(tasks) {
    ensureOverviewTasksCard();
    const listEl = document.getElementById('overview-tasks-list');
    const countEl = document.getElementById('overview-tasks-count');
    if (!listEl) return;

    const pendingTasks = (tasks || []).filter(t => t.status !== 'done' && !t.is_completed);
    if (countEl) countEl.textContent = `${pendingTasks.length} függőben`;

    if (!pendingTasks.length) {
        listEl.innerHTML = '<p class="text-slate-500 text-xs py-1">Nincs aktív függőben lévő feladat. Minden teendő elvégezve!</p>';
        return;
    }

    listEl.innerHTML = pendingTasks.slice(0, 5).map(t => {
        const dueText = t.due_date ? new Date(t.due_date).toLocaleDateString('hu-HU') : 'Nincs határidő';
        return `
            <div class="p-2.5 bg-slate-900/80 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
                <div class="flex items-center gap-2.5 min-w-0 flex-1">
                    <input type="checkbox" onchange="toggleTaskCompleted('${t.id}', false)" class="w-4 h-4 rounded accent-teal-500 bg-slate-800 border-slate-700 cursor-pointer flex-shrink-0" title="Készre jelölés">
                    <div class="min-w-0">
                        <div class="font-medium text-white text-xs md:text-sm truncate">${t.title}</div>
                        <div class="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                            <span><i class="fa-regular fa-calendar mr-1"></i>${dueText}</span>
                            ${t.description ? `<span class="truncate max-w-[150px] sm:max-w-xs text-slate-500">• ${t.description}</span>` : ''}
                        </div>
                    </div>
                </div>
                <div class="flex-shrink-0">
                    ${getTaskAssigneeBadge(t.assigned_to || (t.title?.startsWith('[AEGIS]') ? 'Aegis' : null))}
                </div>
            </div>
        `;
    }).join('');
}

function renderTasks(tasks) {
    cachedTasks = tasks;
    ensureTasksSection();
    renderOverviewTasks(tasks);

    const container = document.getElementById('full-tasks-list');
    if (!container) return;

    if (!tasks || tasks.length === 0) {
        container.innerHTML = '<p class="text-slate-500 text-sm col-span-full py-4 text-center">Nincsenek rögzített feladatok.</p>';
        return;
    }

    container.innerHTML = tasks.map(t => {
        const isDone = t.status === 'done' || Boolean(t.is_completed);
        const dueText = t.due_date ? new Date(t.due_date).toLocaleDateString('hu-HU') : 'Nincs határidő';
        const descHtml = t.description
            ? `<div class="text-xs text-slate-400 mt-1.5 whitespace-pre-wrap break-words">${t.description}</div>`
            : '';
        return `
            <div class="glass-card p-4 flex items-start gap-3 transition hover:border-slate-700 ${isDone ? 'opacity-70 bg-slate-900/40' : ''}">
                <input type="checkbox" ${isDone ? 'checked' : ''} onchange="toggleTaskCompleted('${t.id}', ${isDone})" class="mt-1 w-4 h-4 rounded accent-teal-500 bg-slate-800 border-slate-700 cursor-pointer flex-shrink-0" title="Feladat készre állítása">
                <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                        ${getTaskAssigneeBadge(t.assigned_to || (t.title?.startsWith('[AEGIS]') ? 'Aegis' : null))}
                        <span class="text-xs text-slate-400 flex items-center gap-1"><i class="fa-regular fa-calendar text-[11px]"></i>${dueText}</span>
                    </div>
                    <div class="text-sm font-medium ${isDone ? 'line-through text-slate-500' : 'text-white'} break-words">
                        ${t.title}
                    </div>
                    ${descHtml}
                </div>
            </div>
        `;
    }).join('');
}

async function toggleTaskCompleted(id, currentStatus) {
    const newStatus = currentStatus ? 'pending' : 'done';
    const { error } = await sb.from('nerox_tasks').update({ status: newStatus }).eq('id', id);
    if (error) {
        alert('Hiba a feladat állapotának mentésekor: ' + error.message);
    } else {
        loadAllData();
    }
}

async function loadWeatherWidget() {
    try {
        const res = await fetch('https://api.open-meteo.com/v1/forecast?latitude=47.11&longitude=18.58&current=temperature_2m,wind_speed_10m,precipitation,relative_humidity_2m');
        if (!res.ok) return;
        const data = await res.json();
        const current = data.current;
        if (!current) return;

        const tempEl = document.getElementById('weather-temp');
        const windEl = document.getElementById('weather-wind');
        const rainEl = document.getElementById('weather-rain');
        const badgeEl = document.getElementById('drone-flight-badge');
        const dewpointEl = document.getElementById('weather-dewpoint');
        const washBadgeEl = document.getElementById('weather-wash-badge');

        const tempC = current.temperature_2m;
        const humidity = current.relative_humidity_2m ?? 0;
        const windSpeed = current.wind_speed_10m;
        const rain = current.precipitation;

        // Harmatpont számítás Magnus-formulával
        const a = 17.27;
        const b = 237.7;
        const alpha = ((a * tempC) / (b + tempC)) + Math.log(humidity / 100);
        const dewPoint = (b * alpha) / (a - alpha);

        if (dewpointEl) dewpointEl.textContent = `${dewPoint.toFixed(1)} °C`;

        if (washBadgeEl) {
            const isWashSuitable = tempC >= 5 && rain === 0 && windSpeed <= 25 && (tempC - dewPoint) >= 2;
            if (isWashSuitable) {
                washBadgeEl.textContent = 'MOSÁSRA ALKALMAS';
                washBadgeEl.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-900/80 text-emerald-300 border border-emerald-600/50';
            } else {
                washBadgeEl.textContent = 'MOSÁSRA NEM ALKALMAS';
                washBadgeEl.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-900/80 text-rose-300 border border-rose-600/50';
            }
        }

        if (tempEl) tempEl.textContent = `${Math.round(current.temperature_2m)} °C`;
        if (windEl) windEl.textContent = `${Math.round(current.wind_speed_10m)} km/h`;
        if (rainEl) rainEl.textContent = `${current.precipitation} mm`;

        if (badgeEl) {
            const isHighWind = current.wind_speed_10m > 35;
            const isRaining = current.precipitation > 0;
            if (isHighWind || isRaining) {
                badgeEl.textContent = 'NEM AJÁNLOTT (Erős szél / Csapadék)';
                badgeEl.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-900/80 text-rose-300 border border-rose-600/50';
            } else {
                badgeEl.textContent = 'REPÜLÉSRE ALKALMAS';
                badgeEl.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-900/80 text-emerald-300 border border-emerald-600/50';
            }
        }
    } catch (e) {
        console.error('Időjárás adatlekérési hiba:', e);
    }
}

function renderCompliance(tasks, logs) {
    const openContainer = document.getElementById('compliance-open-list');
    const doneContainer = document.getElementById('compliance-done-list');
    if (!openContainer || !doneContainer) return;

    // 1. Legutóbbi teljes Aegis audit-jelentés megjelenítése (nerox_ai_logs)
    const section = document.getElementById('section-compliance') || openContainer.closest('.tab-section') || openContainer.parentElement?.parentElement;
    if (section) {
        let reportCard = document.getElementById('aegis-latest-report-card');
        if (!reportCard) {
            reportCard = document.createElement('div');
            reportCard.id = 'aegis-latest-report-card';
            reportCard.className = 'glass-card p-4 border border-indigo-500/30 mb-4';
            section.insertBefore(reportCard, section.firstChild);
        }

        const latestAudit = (logs || []).find(l => l.agent_name === 'Aegis' && (l.response || l.message));
        if (latestAudit) {
            const reportDate = latestAudit.created_at
                ? new Date(latestAudit.created_at).toLocaleString('hu-HU', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                : '';
            const reportText = latestAudit.response || latestAudit.message || '';
            reportCard.innerHTML = `
                <div class="flex items-center justify-between gap-2 mb-2 cursor-pointer" onclick="document.getElementById('aegis-report-body').classList.toggle('hidden')">
                    <div class="flex items-center gap-2">
                        <i class="fa-solid fa-shield-halved text-indigo-400"></i>
                        <h3 class="font-bold text-sm uppercase tracking-wider text-indigo-300">Legutóbbi AEGIS Audit-jelentés</h3>
                    </div>
                    <div class="flex items-center gap-2">
                        <span class="text-xs text-slate-400">${reportDate}</span>
                        <span class="text-[11px] px-2 py-0.5 rounded bg-indigo-950/60 text-indigo-300 border border-indigo-500/40">Mutat / Elrejt</span>
                    </div>
                </div>
                <div id="aegis-report-body" class="text-xs md:text-sm text-slate-200 whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto pr-2 border-t border-slate-800/80 pt-3">${reportText}</div>
            `;
        } else {
            reportCard.innerHTML = `
                <div class="flex items-center gap-2 text-slate-400 text-xs">
                    <i class="fa-solid fa-shield-halved text-indigo-400"></i>
                    <span>Még nincs elmentett teljes AEGIS audit-jelentés a naplóban. Futtasd a <code>/jog_audit</code> parancsot Telegramon!</span>
                </div>
            `;
        }
    }

    // 2. Pipálható megfelelőségi feladatok (nerox_tasks)
    const aegisTasks = (tasks || []).filter(t =>
        (t.title && /aegis|jog|compliance|engedély|munkavédel/i.test(t.title)) ||
        (t.assigned_to && /aegis/i.test(t.assigned_to))
    );

    const openTasks = aegisTasks.filter(t => t.status !== 'done');
    const doneTasks = aegisTasks.filter(t => t.status === 'done');

    const createComplianceCardHtml = (t) => {
        const isDone = t.status === 'done';
        const dateStr = t.due_date
            ? new Date(t.due_date).toLocaleDateString('hu-HU')
            : (t.created_at ? new Date(t.created_at).toLocaleDateString('hu-HU') : '');
        const descHtml = t.description
            ? `<div class="text-xs text-slate-300 mt-1.5 whitespace-pre-wrap break-words">${t.description}</div>`
            : '';

        return `
            <div class="p-3 bg-slate-900/80 border border-slate-800 rounded-lg flex items-start gap-3 transition hover:border-slate-700 ${isDone ? 'opacity-70' : ''}">
                <input type="checkbox" ${isDone ? 'checked' : ''} onchange="toggleTaskCompleted('${t.id}', ${isDone})" class="mt-1 w-4 h-4 rounded accent-teal-500 bg-slate-800 border-slate-700 cursor-pointer flex-shrink-0" title="Megoldottként megjelölés">
                <div class="flex-1 min-w-0">
                    <div class="flex items-center justify-between gap-2 mb-1">
                        <span class="px-2 py-0.5 rounded text-[11px] font-bold bg-indigo-900/80 text-indigo-300 border border-indigo-700/50">
                            Aegis
                        </span>
                        <span class="text-[11px] text-slate-400">${dateStr}</span>
                    </div>
                    <div class="text-xs md:text-sm font-semibold text-white ${isDone ? 'line-through text-slate-400' : ''} break-words">${t.title}</div>
                    ${descHtml}
                </div>
            </div>
        `;
    };

    openContainer.innerHTML = openTasks.length
        ? openTasks.map(createComplianceCardHtml).join('')
        : '<p class="text-slate-500 text-xs py-2">Nincs nyitott megfelelőségi vagy biztonsági feladat. Futtasd a /jog_audit parancsot Telegramon!</p>';

    doneContainer.innerHTML = doneTasks.length
        ? doneTasks.map(createComplianceCardHtml).join('')
        : '<p class="text-slate-500 text-xs py-2">Nincs lezárt tétel.</p>';
}

async function toggleComplianceResolved(id, currentStatus) {

    const { error } = await sb.from('nerox_ai_logs').update({ is_resolved: !currentStatus }).eq('id', id);
    if (error) {
        alert('Hiba a megfelelőségi feladat státuszának módosításakor: ' + error.message);
    } else {
        loadAllData();
    }
}

let cachedProjects = [];
let projectFilterStatus = 'all';
let projectSearchQuery = '';

function ensureProjectFilters() {
    const list = document.getElementById('full-projects-list');
    if (!list || document.getElementById('projects-filter-container')) return;

    const filterBar = document.createElement('div');
    filterBar.id = 'projects-filter-container';
    filterBar.className = 'flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between mb-3';
    filterBar.innerHTML = `
        <div class="relative flex-1">
            <i class="fa-solid fa-magnifying-glass absolute left-3 top-3 text-slate-500 text-xs"></i>
            <input type="text" id="project-search-input" oninput="onProjectSearch(this.value)" placeholder="Keresés ügyfélnévre, szolgáltatásra, címre..." class="w-full pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs md:text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-teal-500">
        </div>
        <div class="flex items-center gap-1.5 overflow-x-auto text-xs pb-1 sm:pb-0">
            <button onclick="setProjectStatusFilter('all')" class="proj-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap" data-status="all">Mind</button>
            <button onclick="setProjectStatusFilter('aktiv')" class="proj-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-status="aktiv">Aktívak</button>
            <button onclick="setProjectStatusFilter('Folyamatban')" class="proj-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-status="Folyamatban">Folyamatban</button>
            <button onclick="setProjectStatusFilter('Árajánlat kiküldve')" class="proj-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-status="Árajánlat kiküldve">Ajánlat</button>
            <button onclick="setProjectStatusFilter('Lezárva')" class="proj-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-status="Lezárva">Lezárt</button>
            <button onclick="exportProjectsCsv()" class="proj-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap cursor-pointer" title="Aktuálisan szűrt munkák exportálása CSV fájlba"><i class="fa-solid fa-file-csv mr-1 text-teal-400"></i>CSV</button>
        </div>
    `;
    list.parentNode.insertBefore(filterBar, list);
}

function exportProjectsCsv() {
    let data = cachedProjects;
    if (projectFilterStatus === 'aktiv') {
        data = data.filter(p => p.status !== 'Lezárva');
    } else if (projectFilterStatus !== 'all') {
        data = data.filter(p => p.status === projectFilterStatus);
    }
    if (projectSearchQuery) {
        data = data.filter(p =>
            (p.client_name && p.client_name.toLowerCase().includes(projectSearchQuery)) ||
            (p.service_type && p.service_type.toLowerCase().includes(projectSearchQuery)) ||
            (p.address && p.address.toLowerCase().includes(projectSearchQuery))
        );
    }
    if (!data.length) {
        alert('Nincs exportálható munka a megadott szűrési feltételekkel.');
        return;
    }
    const header = ['Ügyfélnév', 'Szolgáltatás', 'Cím', 'Státusz', 'Várható ár (Ft)'];
    const rows = data.map(p => [
        `"${(p.client_name || '').replace(/"/g, '""')}"`,
        `"${(p.service_type || '').replace(/"/g, '""')}"`,
        `"${(p.address || '').replace(/"/g, '""')}"`,
        `"${(p.status || '').replace(/"/g, '""')}"`,
        p.estimated_price || 0
    ]);
    const csvContent = '\uFEFF' + [header.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `nerox_munkak_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function onProjectSearch(val) {
    projectSearchQuery = (val || '').toLowerCase().trim();
    renderFilteredProjects();
}

function setProjectStatusFilter(status) {
    projectFilterStatus = status;
    document.querySelectorAll('.proj-filter-btn').forEach(btn => {
        if (btn.getAttribute('data-status') === status) {
            btn.className = 'proj-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap';
        } else {
            btn.className = 'proj-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap';
        }
    });
    renderFilteredProjects();
}

const PROJECT_STAGES = ['Érdeklődés', 'Árajánlat kiküldve', 'Ütemezve', 'Folyamatban', 'Kész / Számlázandó', 'Lezárva'];

function ensureRecurringClientsCard() {
    if (document.getElementById('overview-recurring-card')) return;
    const overviewSection = document.getElementById('section-overview');
    if (!overviewSection) return;
    const gridTwoCol = overviewSection.querySelector('.grid.grid-cols-1.lg\\:grid-cols-2');
    const card = document.createElement('div');
    card.id = 'overview-recurring-card';
    card.className = 'glass-card p-4 border border-teal-500/30';
    card.innerHTML = `
        <div class="flex justify-between items-center mb-3">
            <div class="flex items-center gap-2">
                <i class="fa-solid fa-calendar-check text-teal-400"></i>
                <h2 class="font-bold text-sm uppercase tracking-wider text-slate-300">Esedékes visszatérő ügyfelek (30 nap)</h2>
            </div>
            <span id="recurring-clients-count" class="text-xs px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30">0 ügyfél</span>
        </div>
        <div id="overview-recurring-list" class="space-y-2 text-sm"></div>
    `;
    if (gridTwoCol) {
        overviewSection.insertBefore(card, gridTwoCol);
    } else {
        overviewSection.appendChild(card);
    }
}

function renderRecurringClients(projects) {
    ensureRecurringClientsCard();
    const listEl = document.getElementById('overview-recurring-list');
    const countEl = document.getElementById('recurring-clients-count');
    if (!listEl) return;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const in30Days = new Date(today);
    in30Days.setDate(in30Days.getDate() + 30);
    in30Days.setHours(23, 59, 59, 999);

    const dueProjects = (projects || []).filter(p => {
        if (!p.next_service_date) return false;
        const d = new Date(p.next_service_date);
        return d >= today && d <= in30Days;
    }).sort((a, b) => new Date(a.next_service_date) - new Date(b.next_service_date));

    if (countEl) countEl.textContent = `${dueProjects.length} ügyfél`;

    if (!dueProjects.length) {
        listEl.innerHTML = '<p class="text-slate-500 text-xs py-1">Nincs a következő 30 napban esedékes karbantartás vagy visszatérő ügyfél.</p>';
        return;
    }

    listEl.innerHTML = dueProjects.map(p => {
        const d = new Date(p.next_service_date);
        const formattedDate = d.toLocaleDateString('hu-HU');
        const diffDays = Math.ceil((d - today) / (1000 * 60 * 60 * 24));
        const badgeText = diffDays === 0 ? 'Ma esedékes!' : `${diffDays} nap múlva`;
        return `
            <div class="p-2.5 bg-slate-900/80 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
                <div class="min-w-0">
                    <div class="font-semibold text-white text-sm truncate">${p.client_name}</div>
                    <div class="text-xs text-slate-400 truncate">${p.service_type || 'Karbantartás'} ${p.address ? '• ' + p.address : ''}</div>
                </div>
                <div class="flex items-center gap-2 flex-shrink-0">
                    <span class="text-xs text-teal-300 font-mono">${formattedDate}</span>
                    <span class="text-[11px] px-2 py-0.5 rounded bg-teal-950/60 text-teal-300 border border-teal-500/40">${badgeText}</span>
                </div>
            </div>
        `;
    }).join('');
}

async function updateProjectNextServiceDate(id, dateVal) {
    const { error } = await sb.from('nerox_projects').update({ next_service_date: dateVal || null }).eq('id', id);
    if (error) {
        alert('Hiba a karbantartási dátum mentésekor: ' + error.message);
    } else {
        loadAllData();
    }
}

function createProjectCardHtml(p) {
    const mapLink = p.address ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-teal-400 hover:text-teal-300 ml-1.5 transition text-xs" title="Navigáció Google Térképen"><i class="fa-solid fa-map-location-dot"></i> Térkép</a>` : '';
    const currIdx = PROJECT_STAGES.indexOf(p.status);
    const nextStatus = (currIdx >= 0 && currIdx < PROJECT_STAGES.length - 1) ? PROJECT_STAGES[currIdx + 1] : null;
    const advanceBtn = nextStatus
        ? `<button onclick="advanceProjectStatus('${p.id}', '${p.status}')" class="text-xs px-2 py-1 bg-teal-600/30 hover:bg-teal-600/50 text-teal-300 border border-teal-500/40 rounded transition cursor-pointer flex items-center gap-1 whitespace-nowrap" title="Léptetés a következő státuszba: ${nextStatus}"><span>${nextStatus}</span> <i class="fa-solid fa-arrow-right text-[10px]"></i></button>`
        : `<span class="text-xs px-2 py-1 bg-emerald-950/40 text-emerald-400 border border-emerald-500/30 rounded whitespace-nowrap"><i class="fa-solid fa-check mr-1"></i>Lezárt</span>`;
    const serviceDateInput = p.status === 'Lezárva'
        ? `<div class="flex items-center gap-1 bg-slate-800/80 px-2 py-1 rounded border border-slate-700" title="Következő esedékes karbantartás dátuma">
            <i class="fa-regular fa-calendar-check text-teal-400 text-xs"></i>
            <input type="date" value="${p.next_service_date || ''}" onchange="updateProjectNextServiceDate('${p.id}', this.value)" class="text-xs bg-transparent border-0 text-teal-300 focus:outline-none cursor-pointer" title="Karbantartás esedékessége">
           </div>`
        : '';
    return `
        <div class="p-3 bg-slate-900/80 border border-slate-800 rounded-lg flex flex-col sm:flex-row justify-between sm:items-center gap-3">
            <div class="min-w-0 flex-1">
                <div class="font-semibold text-white truncate">${p.client_name} – ${p.service_type}</div>
                <div class="text-xs text-slate-400 flex items-center flex-wrap gap-1 mt-0.5">
                    <span class="truncate max-w-[200px] sm:max-w-xs">${p.address || 'Nincs cím megadva'}</span>
                    ${mapLink}
                </div>
            </div>
            <div class="flex items-center flex-wrap sm:flex-nowrap gap-2 flex-shrink-0">
                ${advanceBtn}
                ${serviceDateInput}
                <select onchange="updateProjectStatus('${p.id}', this.value)" class="text-xs bg-slate-800 border border-slate-700 text-teal-300 rounded px-2 py-1 cursor-pointer focus:outline-none focus:border-teal-500">
                    ${PROJECT_STAGES.map(s => '<option value="' + s + '" ' + (p.status === s ? 'selected' : '') + '>' + s + '</option>').join('')}
                </select>
                <button onclick="shareProjectDetails('${p.id}')" class="text-xs px-2 py-1 bg-teal-700/30 hover:bg-teal-700/50 text-teal-300 border border-teal-500/40 rounded transition cursor-pointer flex items-center gap-1 whitespace-nowrap" title="Munkalap és navigáció megosztása (WhatsApp / Viber / SMS / vágólap)"><i class="fa-solid fa-share-nodes"></i><span>Megosztás</span></button>
                <button onclick="bookProjectAsIncome('${p.id}')" class="text-xs px-2 py-1 bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 border border-emerald-500/40 rounded transition cursor-pointer flex items-center gap-1 whitespace-nowrap" title="Összeg könyvelése bevételként"><i class="fa-solid fa-coins"></i><span>Könyvel</span></button>
                <button onclick="generateProjectTig('${p.id}')" class="text-xs px-2 py-1 bg-blue-600/30 hover:bg-blue-600/50 text-blue-300 border border-blue-500/40 rounded transition cursor-pointer flex items-center gap-1 whitespace-nowrap" title="Teljesítésigazolás és Jegyzőkönyv generálása / nyomtatása"><i class="fa-solid fa-file-contract"></i><span>TIG</span></button>
                <button onclick="openProjectPhotosModal('${p.id}', '${(p.client_name || '').replace(/'/g, "\\'")}')" class="text-xs px-2 py-1 bg-purple-600/30 hover:bg-purple-600/50 text-purple-300 border border-purple-500/40 rounded transition cursor-pointer flex items-center gap-1 whitespace-nowrap" title="Munkához tartozó fotók (Előtte/Utána)"><i class="fa-solid fa-camera"></i><span>Fotók</span></button>
                ${(() => {
                    let sc = p.safety_checklist;
                    if (typeof sc === 'string') { try { sc = JSON.parse(sc); } catch(e) { sc = {}; } }
                    const isDone = Boolean(sc && sc.powerlines && sc.roof && sc.fall_protection && sc.cordon && sc.airspace);
                    return isDone
                        ? `<button onclick="openProjectSafetyModal('${p.id}')" class="text-xs px-2 py-1 bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 border border-emerald-500/40 rounded transition cursor-pointer flex items-center gap-1 whitespace-nowrap" title="Biztonsági ellenőrzőlista kész"><i class="fa-solid fa-check"></i><span>✅ Checklist kész</span></button>`
                        : `<button onclick="openProjectSafetyModal('${p.id}')" class="text-xs px-2 py-1 bg-amber-600/30 hover:bg-amber-600/50 text-amber-300 border border-amber-500/40 rounded transition cursor-pointer flex items-center gap-1 whitespace-nowrap" title="Biztonsági ellenőrzőlista"><i class="fa-solid fa-shield-halved"></i><span>Checklist</span></button>`;
                })()}
                <div class="text-right font-bold text-slate-200 whitespace-nowrap text-xs md:text-sm">${Number(p.estimated_price).toLocaleString('hu-HU')} Ft</div>
                <button onclick="deleteProject('${p.id}', '${(p.client_name || '').replace(/'/g, "\\'")}')" class="text-slate-500 hover:text-rose-400 p-1 text-xs transition cursor-pointer" title="Munka törlése">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        </div>
    `;
}

async function shareProjectDetails(id) {
    const p = (cachedProjects || []).find(item => item.id === id);
    if (!p) {
        alert('A keresett munka nem található.');
        return;
    }
    const mapsLink = p.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}` : 'Nincs megadva cím';
    const priceStr = Number(p.estimated_price || 0).toLocaleString('hu-HU') + ' Ft';
    
    const textToShare = `🔷 NEROX KFT. - MUNKALAP 🔷\n` +
        `👤 Ügyfél: ${p.client_name || '-'}\n` +
        `🛠 Szolgáltatás: ${p.service_type || '-'}\n` +
        `📍 Cím: ${p.address || 'Nincs megadva'}\n` +
        `🗺 Navigáció: ${mapsLink}\n` +
        `💰 Összeg: ${priceStr}\n` +
        `📊 Státusz: ${p.status || 'Érdeklődés'}\n` +
        (p.next_service_date ? `📅 Köv. szerviz: ${p.next_service_date}\n` : '') +
        `\nKiadta: Nerox Irányítópult`;

    if (navigator.share) {
        try {
            await navigator.share({
                title: `Nerox Munkalap - ${p.client_name}`,
                text: textToShare
            });
            return;
        } catch (err) {
            if (err.name === 'AbortError') return;
        }
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
        try {
            await navigator.clipboard.writeText(textToShare);
            alert(`✅ A(z) "${p.client_name}" munka adatai és a navigációs link a vágólapra másolva!\nBeilleszthető WhatsApp-ba, Viberbe vagy SMS-be.`);
            return;
        } catch (clipErr) {
            console.error('Vágólap hiba:', clipErr);
        }
    }

    prompt('Másold ki a munka adatait:', textToShare);
}

async function advanceProjectStatus(id, currentStatus) {
    const idx = PROJECT_STAGES.indexOf(currentStatus);
    if (idx >= 0 && idx < PROJECT_STAGES.length - 1) {
        const next = PROJECT_STAGES[idx + 1];
        await updateProjectStatus(id, next);
    }
}

async function updateProjectStatus(id, newStatus) {
    const { error } = await sb.from('nerox_projects').update({ status: newStatus }).eq('id', id);
    if (error) {
        alert('Hiba a státusz mentésekor: ' + error.message);
    } else {
        loadAllData();
    }
}

async function deleteProject(id, clientName) {
    if (!confirm(`Biztosan törölni szeretnéd a következő munkát?\n${clientName || 'Kiválasztott munka'}`)) return;
    const { error } = await sb.from('nerox_projects').delete().eq('id', id);
    if (error) {
        alert('Hiba a munka törlésekor: ' + error.message);
    } else {
        loadAllData();
    }
}

function renderFilteredProjects() {
    let filtered = cachedProjects;
    if (projectFilterStatus === 'aktiv') {
        filtered = filtered.filter(p => p.status !== 'Lezárva');
    } else if (projectFilterStatus !== 'all') {
        filtered = filtered.filter(p => p.status === projectFilterStatus);
    }

    if (projectSearchQuery) {
        filtered = filtered.filter(p =>
            (p.client_name && p.client_name.toLowerCase().includes(projectSearchQuery)) ||
            (p.service_type && p.service_type.toLowerCase().includes(projectSearchQuery)) ||
            (p.address && p.address.toLowerCase().includes(projectSearchQuery))
        );
    }

    const html = filtered.map(p => createProjectCardHtml(p)).join('') || '<p class="text-slate-500 text-sm col-span-full py-4 text-center">Nincs a keresésnek megfelelő munka.</p>';
    document.getElementById('full-projects-list').innerHTML = html;
}

function renderProjects(projects) {
    cachedProjects = projects;
    ensureProjectFilters();

    const active = projects.filter(p => p.status !== 'Lezárva');
    const quotes = projects.filter(p => p.status === 'Árajánlat kiküldve');
    const pipelineTotal = active.reduce((sum, p) => sum + (Number(p.estimated_price) || 0), 0);
    document.getElementById('kpi-active-projects').textContent = active.length + ' db';
    document.getElementById('kpi-open-quotes').textContent = `${quotes.length} ajánlat • ${pipelineTotal.toLocaleString('hu-HU')} Ft`;

    const projectsHeading = document.querySelector('#section-projects h2');
    if (projectsHeading) {
        projectsHeading.innerHTML = `Munkák és Projektek <span class="text-xs font-normal text-teal-300 ml-2 bg-teal-950/80 border border-teal-500/40 px-2.5 py-0.5 rounded-full font-mono"><i class="fa-solid fa-sack-dollar text-teal-400 mr-1"></i>Pipeline: ${pipelineTotal.toLocaleString('hu-HU')} Ft (${active.length} aktív)</span>`;
    }

    const overviewHtml = active.slice(0, 5).map(p => createProjectCardHtml(p)).join('') || '<p class="text-slate-500 text-sm">Még nincs rögzített munka.</p>';
    document.getElementById('overview-projects-list').innerHTML = overviewHtml;

    renderFilteredProjects();
    renderRecurringClients(projects);
}

let cachedFinances = [];
let financeFilterType = 'all';
let financeSearchQuery = '';
let financeSelectedMonth = '';

function onFinanceMonthChange(val) {
    financeSelectedMonth = val || '';
    renderFilteredFinances();
}

function clearFinanceMonthFilter() {
    financeSelectedMonth = '';
    const monthInput = document.getElementById('finance-month-filter');
    if (monthInput) monthInput.value = '';
    renderFilteredFinances();
}

function setFinanceTypeFilter(type) {
    financeFilterType = type;
    document.querySelectorAll('.fin-filter-btn').forEach(btn => {
        if (btn.getAttribute('data-type') === type) {
            btn.className = 'fin-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap';
        } else {
            btn.className = 'fin-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap';
        }
    });
    renderFilteredFinances();
}

function onFinanceSearch(val) {
    financeSearchQuery = (val || '').toLowerCase().trim();
    renderFilteredFinances();
}

function exportFinancesCsv() {
    let data = cachedFinances || [];
    if (financeFilterType !== 'all') {
        data = data.filter(f => f.type === financeFilterType);
    }
    if (financeSelectedMonth) {
        data = data.filter(f => {
            const dateStr = f.transaction_date || f.created_at || '';
            return dateStr.startsWith(financeSelectedMonth);
        });
    }
    if (financeSearchQuery) {
        data = data.filter(f =>
            (f.category && f.category.toLowerCase().includes(financeSearchQuery)) ||
            (f.description && f.description.toLowerCase().includes(financeSearchQuery)) ||
            (f.payment_method && f.payment_method.toLowerCase().includes(financeSearchQuery))
        );
    }
    if (!data.length) {
        alert('Nincs exportálható pénzügyi tétel a megadott szűrési feltételekkel.');
        return;
    }
    const header = ['Dátum', 'Típus', 'Kategória', 'Leírás', 'Fizetési mód', 'Összeg (Ft)'];
    const rows = data.map(f => {
        const dateStr = f.transaction_date ? f.transaction_date.slice(0, 10) : (f.created_at ? f.created_at.slice(0, 10) : '');
        const typeStr = f.type === 'income' ? 'Bevétel' : 'Kiadás';
        const amountVal = f.type === 'expense' ? -Math.abs(Number(f.amount) || 0) : Math.abs(Number(f.amount) || 0);
        return [
            `"${dateStr}"`,
            `"${typeStr}"`,
            `"${(f.category || '').replace(/"/g, '""')}"`,
            `"${(f.description || '').replace(/"/g, '""')}"`,
            `"${(f.payment_method || 'Készpénz/Átutalás').replace(/"/g, '""')}"`,
            amountVal
        ];
    });
    const csvContent = '\uFEFF' + [header.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const filename = financeSelectedMonth ? `nerox_penzugy_${financeSelectedMonth}.csv` : `nerox_penzugy_${new Date().toISOString().slice(0, 10)}.csv`;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function ensureFinanceFilters() {
    const container = document.getElementById('finance-filter-container');
    if (!container) return;
    return;
    const monthBar = document.querySelector('#section-finances .flex.items-center.gap-2.flex-wrap');
    if (monthBar && !document.getElementById('finance-header-csv-btn')) {
        const topCsv = document.createElement('button');
        topCsv.id = 'finance-header-csv-btn';
        topCsv.onclick = exportFinancesCsv;
        topCsv.className = 'px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 rounded-lg text-xs md:text-sm font-medium whitespace-nowrap cursor-pointer flex items-center gap-1.5 transition';
        topCsv.title = 'Aktuálisan szűrt pénzügyi adatok letöltése CSV fájlba';
        topCsv.innerHTML = '<i class="fa-solid fa-file-csv text-teal-400"></i><span>CSV</span>';
        monthBar.insertBefore(topCsv, monthBar.lastElementChild);
    }

    const tableContainer = document.querySelector('#section-finances .glass-card.overflow-x-auto');
    if (!tableContainer || document.getElementById('finances-filter-container')) return;

    const filterBar = document.createElement('div');
    filterBar.id = 'finances-filter-container';
    filterBar.className = 'flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between mb-3';
    filterBar.innerHTML = `
        <div class="relative flex-1">
            <i class="fa-solid fa-magnifying-glass absolute left-3 top-3 text-slate-500 text-xs"></i>
            <input type="text" id="finance-search-input" oninput="onFinanceSearch(this.value)" placeholder="Keresés kategóriára, leírásra, fizetési módra..." class="w-full pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs md:text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-teal-500">
        </div>
        <div class="flex items-center gap-1.5 overflow-x-auto text-xs pb-1 sm:pb-0">
            <button onclick="setFinanceTypeFilter('all')" class="fin-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap" data-type="all">Összes</button>
            <button onclick="setFinanceTypeFilter('income')" class="fin-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-type="income"><i class="fa-solid fa-arrow-down mr-1 text-emerald-400"></i>Bevétel</button>
            <button onclick="setFinanceTypeFilter('expense')" class="fin-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-type="expense"><i class="fa-solid fa-arrow-up mr-1 text-rose-400"></i>Kiadás</button>
        </div>
    `;
    tableContainer.parentNode.insertBefore(filterBar, tableContainer);
}

function ensureFinanceExportButton() {
    ensureFinanceFilters();
    if (document.getElementById('btn-export-finances-csv')) return;
    const filterContainer = document.getElementById('finance-month-filter')?.parentElement;
    if (!filterContainer) return;
    const btn = document.createElement('button');
    btn.id = 'btn-export-finances-csv';
    btn.type = 'button';
    btn.onclick = exportFinancesCsv;
    btn.className = 'px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-medium whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition';
    btn.title = 'Aktuálisan szűrt pénzügyi tételek exportálása CSV fájlba (Excel-kompatibilis)';
    btn.innerHTML = '<i class="fa-solid fa-file-csv text-teal-400"></i><span>CSV Export</span>';
    filterContainer.parentElement?.insertBefore(btn, filterContainer.nextSibling);
}

function exportFinancesCsv() {
    ensureFinanceExportButton();
    let data = cachedFinances || [];
    if (financeFilterType && financeFilterType !== 'all') {
        data = data.filter(f => f.type === financeFilterType);
    }
    if (financeSelectedMonth) {
        data = data.filter(f => {
            if (!f.transaction_date) return false;
            return f.transaction_date.startsWith(financeSelectedMonth);
        });
    }
    if (financeSearchQuery) {
        const q = financeSearchQuery.toLowerCase();
        data = data.filter(f =>
            (f.category && f.category.toLowerCase().includes(q)) ||
            (f.description && f.description.toLowerCase().includes(q)) ||
            (f.payment_method && f.payment_method.toLowerCase().includes(q))
        );
    }

    if (!data.length) {
        alert('Nincs exportálható pénzügyi tétel a megadott szűrési feltételekkel.');
        return;
    }

    const header = ['Dátum', 'Típus', 'Kategória', 'Leírás', 'Fizetési mód', 'Összeg (Ft)'];
    const rows = data.map(f => {
        const typeStr = f.type === 'income' ? 'Bevétel' : 'Kiadás';
        const dateStr = f.transaction_date ? f.transaction_date.slice(0, 10) : '';
        const amtVal = f.type === 'income' ? (Number(f.amount) || 0) : -(Number(f.amount) || 0);
        return [
            `"${dateStr}"`,
            `"${typeStr}"`,
            `"${(f.category || '').replace(/"/g, '""')}"`,
            `"${(f.description || '').replace(/"/g, '""')}"`,
            `"${(f.payment_method || 'Készpénz / Átutalás').replace(/"/g, '""')}"`,
            amtVal
        ];
    });

    const csvContent = '\uFEFF' + [header.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const filenameSuffix = financeSelectedMonth ? `_${financeSelectedMonth}` : `_${new Date().toISOString().slice(0, 10)}`;
    link.setAttribute('download', `nerox_penzugy${filenameSuffix}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// Gomb elhelyezése az oldal betöltésekor
setTimeout(ensureFinanceExportButton, 300);

function updateFinanceMonthSummary(items) {
    let inc = 0, exp = 0;
    let maxExpense = null;
    items.forEach(f => {
        const amt = Number(f.amount) || 0;
        if (f.type === 'income') {
            inc += amt;
        } else {
            exp += amt;
            if (!maxExpense || amt > Number(maxExpense.amount || 0)) {
                maxExpense = f;
            }
        }
    });
    const net = inc - exp;

    const incEl = document.getElementById('month-kpi-income');
    const expEl = document.getElementById('month-kpi-expense');
    const netEl = document.getElementById('month-kpi-net');
    const topEl = document.getElementById('month-kpi-top-expense');

    if (incEl) incEl.textContent = `+${inc.toLocaleString('hu-HU')} Ft`;
    if (expEl) expEl.textContent = `-${exp.toLocaleString('hu-HU')} Ft`;
    if (netEl) {
        netEl.textContent = `${net >= 0 ? '+' : ''}${net.toLocaleString('hu-HU')} Ft`;
        netEl.className = `text-lg font-bold mt-0.5 ${net >= 0 ? 'text-emerald-400' : 'text-rose-400'}`;
    }
    if (topEl) {
        topEl.textContent = maxExpense ? `${maxExpense.category || 'Költség'}: ${Number(maxExpense.amount).toLocaleString('hu-HU')} Ft` : '-';
    }
}

function ensureFinanceFilters() {
    const tableCard = document.querySelector('#section-finances .glass-card');
    if (!tableCard || document.getElementById('finances-filter-container')) return;

    const filterBar = document.createElement('div');
    filterBar.id = 'finances-filter-container';
    filterBar.className = 'flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between mb-3';
    filterBar.innerHTML = `
        <div class="relative flex-1">
            <i class="fa-solid fa-magnifying-glass absolute left-3 top-3 text-slate-500 text-xs"></i>
            <input type="text" id="finance-search-input" oninput="onFinanceSearch(this.value)" placeholder="Keresés kategóriára, leírásra, módra..." class="w-full pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs md:text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-teal-500">
        </div>
        <div class="flex items-center gap-1.5 overflow-x-auto text-xs pb-1 sm:pb-0">
            <button onclick="setFinanceTypeFilter('all')" class="fin-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap" data-type="all">Mind</button>
            <button onclick="setFinanceTypeFilter('income')" class="fin-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-type="income"><i class="fa-solid fa-arrow-down mr-1 text-emerald-400"></i>Bevételek</button>
            <button onclick="setFinanceTypeFilter('expense')" class="fin-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-type="expense"><i class="fa-solid fa-arrow-up mr-1 text-rose-400"></i>Kiadások</button>
        </div>
    `;
    const btnWrap = filterBar.querySelector('.flex.items-center');
    if (btnWrap) {
        const expBtn = document.createElement('button');
        expBtn.className = 'fin-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap';
        expBtn.innerHTML = '<i class="fa-solid fa-file-csv mr-1 text-teal-400"></i>CSV';
        expBtn.title = 'Aktuális pénzügyi lista exportálása CSV formátumban';
        expBtn.onclick = exportFinancesCsv;
        btnWrap.appendChild(expBtn);
    }
    tableCard.parentNode.insertBefore(filterBar, tableCard);
}

function exportFinancesCsv() {
    let data = cachedFinances;
    if (financeSelectedMonth) {
        data = data.filter(f => (f.transaction_date || '').startsWith(financeSelectedMonth));
    }
    if (financeFilterType !== 'all') {
        data = data.filter(f => f.type === financeFilterType);
    }
    if (financeSearchQuery) {
        data = data.filter(f =>
            (f.category && f.category.toLowerCase().includes(financeSearchQuery)) ||
            (f.description && f.description.toLowerCase().includes(financeSearchQuery)) ||
            (f.payment_method && f.payment_method.toLowerCase().includes(financeSearchQuery))
        );
    }
    if (!data.length) {
        alert('Nincs exportálható tétel a megadott szűrési feltételekkel.');
        return;
    }
    const header = ['Dátum', 'Típus', 'Kategória', 'Leírás', 'Fizetési mód', 'Összeg (Ft)'];
    const rows = data.map(f => [
        `"${f.transaction_date || ''}"`,
        `"${f.type === 'income' ? 'Bevétel' : 'Kiadás'}"`,
        `"${(f.category || '').replace(/"/g, '""')}"`,
        `"${(f.description || '').replace(/"/g, '""')}"`,
        `"${(f.payment_method || '').replace(/"/g, '""')}"`,
        f.amount || 0
    ]);
    const csvContent = '\uFEFF' + [header.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `nerox_penzugy_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function onFinanceSearch(val) {
    financeSearchQuery = (val || '').toLowerCase().trim();
    renderFilteredFinances();
}

function setFinanceTypeFilter(type) {
    financeFilterType = type;
    document.querySelectorAll('.fin-filter-btn').forEach(btn => {
        if (btn.getAttribute('data-type') === type) {
            btn.className = 'fin-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap';
        } else {
            btn.className = 'fin-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap';
        }
    });
    renderFilteredFinances();
}

function initProjectCalculator() {
    const btnCalc = document.getElementById('calc-btn-calculate');
    const btnCopy = document.getElementById('calc-btn-copy');
    if (!btnCalc || btnCalc.dataset.bound) return;
    btnCalc.dataset.bound = 'true';

    btnCalc.addEventListener('click', () => {
        const typeSelect = document.getElementById('calc-type');
        if (!typeSelect) return;
        const selectedOpt = typeSelect.options[typeSelect.selectedIndex];
        const rate = parseFloat(selectedOpt?.getAttribute('data-rate')) || 0;
        const qty = parseFloat(document.getElementById('calc-qty')?.value) || 0;
        const km = parseFloat(document.getElementById('calc-km')?.value) || 0;

        const basePrice = Math.round(qty * rate);
        const travelCost = Math.round(km * 250);
        const totalPrice = basePrice + travelCost;

        const priceInput = document.getElementById('p-price');
        if (priceInput) priceInput.value = totalPrice;

        const serviceInput = document.getElementById('p-service');
        if (serviceInput && !serviceInput.value) {
            serviceInput.value = selectedOpt.text.split('(')[0].trim();
        }
    });

    btnCopy?.addEventListener('click', () => {
        const typeSelect = document.getElementById('calc-type');
        if (!typeSelect) return;
        const selectedOpt = typeSelect.options[typeSelect.selectedIndex];
        const serviceName = selectedOpt.text.split('(')[0].trim();
        const rate = parseFloat(selectedOpt?.getAttribute('data-rate')) || 0;
        const unit = selectedOpt?.getAttribute('data-unit') || 'm²';
        const qty = parseFloat(document.getElementById('calc-qty')?.value) || 0;
        const km = parseFloat(document.getElementById('calc-km')?.value) || 0;
        const client = document.getElementById('p-client')?.value || 'Tisztelt Ügyfelünk';

        const basePrice = Math.round(qty * rate);
        const travelCost = Math.round(km * 250);
        const totalPrice = basePrice + travelCost;

        const quoteText = `Tisztelt ${client}!\n\nKöszönjük megkeresését. Hivatalos árajánlatunk a kért munkára:\n` +
            `• Szolgáltatás: ${serviceName}\n` +
            `• Mennyiség: ${qty} ${unit} (${rate.toLocaleString('hu-HU')} Ft/${unit}): ${basePrice.toLocaleString('hu-HU')} Ft\n` +
            (km > 0 ? `• Kiszállási díj: ${km} km (250 Ft/km): ${travelCost.toLocaleString('hu-HU')} Ft\n` : '') +
            `• Összesen: ${totalPrice.toLocaleString('hu-HU')} Ft\n\n` +
            `Üdvözlettel:\nNerox Kft. Csapata`;

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(quoteText).then(() => {
                alert('✅ Árajánlat szövege vágólapra másolva!');
            }).catch(() => {
                prompt('Másold ki az ajánlatot:', quoteText);
            });
        } else {
            prompt('Másold ki az ajánlatot:', quoteText);
        }
    });
}

function renderFilteredFinances() {
    initProjectCalculator();
    let filtered = cachedFinances;
    if (financeSelectedMonth) {
        filtered = filtered.filter(f => (f.transaction_date || '').startsWith(financeSelectedMonth));
    }
    if (financeFilterType !== 'all') {
        filtered = filtered.filter(f => f.type === financeFilterType);
    }
    if (financeSearchQuery) {
        filtered = filtered.filter(f =>
            (f.category && f.category.toLowerCase().includes(financeSearchQuery)) ||
            (f.description && f.description.toLowerCase().includes(financeSearchQuery)) ||
            (f.payment_method && f.payment_method.toLowerCase().includes(financeSearchQuery))
        );
    }

    const tbody = document.getElementById('finances-table-body');
    if (!tbody) return;
    if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="p-4 text-center text-slate-500 text-sm">Nincs a szűrésnek megfelelő pénzügyi tétel.</td></tr>';
        return;
    }

    tbody.innerHTML = filtered.map(f => {
        const escapedDesc = (f.description || f.category || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
        return `
        <tr class="hover:bg-slate-800/40 transition group">
            <td class="p-3 text-slate-400">${f.transaction_date || '-'}</td>
            <td class="p-3 font-medium">${f.category}</td>
            <td class="p-3 text-slate-300">${f.description || '-'}</td>
            <td class="p-3 text-slate-400">${f.payment_method || '-'}</td>
            <td class="p-3 text-right font-bold ${f.type === 'income' ? 'text-emerald-400' : 'text-rose-400'}">
                <div class="flex items-center justify-end gap-2">
                    <span>${f.type === 'income' ? '+' : '-'}${Number(f.amount).toLocaleString('hu-HU')} Ft</span>
                    <button onclick="deleteFinanceItem('${f.id}', '${escapedDesc}', ${f.amount})" class="text-slate-600 hover:text-rose-400 opacity-60 group-hover:opacity-100 p-1 transition cursor-pointer text-xs" title="Tétel törlése">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            </td>
        </tr>
        `;
    }).join('');
}

async function deleteFinanceItem(id, desc, amount) {
    if (!confirm(`Biztosan törölni szeretnéd ezt a pénzügyi tételt?\n"${desc || 'Tétel'}" (${Number(amount || 0).toLocaleString('hu-HU')} Ft)`)) return;
    const { error } = await sb.from('nerox_finances').delete().eq('id', id);
    if (error) {
        alert('Hiba a pénzügyi tétel törlésekor: ' + error.message);
    } else {
        loadAllData();
    }
}

function renderFinances(finances) {
    cachedFinances = finances;
    ensureFinanceFilters();

    let income = 0, expense = 0;
    finances.forEach(f => {
        if (f.type === 'income') income += Number(f.amount);
        else expense += Number(f.amount);
    });
    const balance = income - expense;
    document.getElementById('kpi-balance').textContent = balance.toLocaleString('hu-HU') + ' Ft';
    document.getElementById('kpi-income-expense').textContent = `+${income.toLocaleString('hu-HU')} / -${expense.toLocaleString('hu-HU')} Ft`;

    renderFilteredFinances();
}

let cachedAssets = [];
let assetFilterStatus = 'all';
let assetSearchQuery = '';

function ensureAssetFilters() {
    const list = document.getElementById('full-assets-list');
    if (!list || document.getElementById('assets-filter-container')) return;

    const filterBar = document.createElement('div');
    filterBar.id = 'assets-filter-container';
    filterBar.className = 'flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between mb-3 col-span-full';
    filterBar.innerHTML = `
        <div class="relative flex-1">
            <i class="fa-solid fa-magnifying-glass absolute left-3 top-3 text-slate-500 text-xs"></i>
            <input type="text" id="asset-search-input" oninput="onAssetSearch(this.value)" placeholder="Keresés gép nevére, kódjára (pl. GEP-001)..." class="w-full pl-8 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs md:text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-teal-500">
        </div>
        <div class="flex items-center gap-1.5 overflow-x-auto text-xs pb-1 sm:pb-0">
            <button onclick="setAssetStatusFilter('all')" class="asset-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap" data-status="all">Mind</button>
            <button onclick="setAssetStatusFilter('Üzemképes')" class="asset-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-status="Üzemképes"><i class="fa-solid fa-check text-emerald-400 mr-1"></i>Üzemképes</button>
            <button onclick="setAssetStatusFilter('attention')" class="asset-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-status="attention"><i class="fa-solid fa-triangle-exclamation text-amber-400 mr-1"></i>Figyelmet igényel</button>
            <button onclick="setAssetStatusFilter('Szervizben')" class="asset-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap" data-status="Szervizben"><i class="fa-solid fa-wrench text-rose-400 mr-1"></i>Szervizben</button>
        </div>
    `;
    list.parentNode.insertBefore(filterBar, list);
}

async function performAssetMaintenance(id, code, name) {
    if (!confirm(`Biztosan elvégezted a karbantartást a következő gépen?\n\n${code} - ${name}\n\nEz nullázza az üzemórát és üzemképes állapotba állítja az eszközt.`)) return;

    const todayStr = new Date().toISOString().slice(0, 10);
    const { error: assetError } = await sb.from('nerox_assets').update({
        operating_hours: 0,
        status: 'Üzemképes',
        last_service_date: todayStr
    }).eq('id', id);

    if (assetError) {
        alert('Hiba a gép karbantartásának mentésekor: ' + assetError.message);
        return;
    }

    await sb.from('nerox_ai_logs').insert([{
        agent_name: 'Redqueen',
        log_type: 'info',
        message: `${code} (${name}) karbantartása elvégezve a dashboardról. Üzemóra nullázva, eszköz újra üzemkész állapotban.`
    }]);

    alert(`✅ ${code} karbantartása sikeresen elmentve! Üzemóra nullázva.`);
    loadAllData();
}

async function addAssetOperatingHours(id, code, name, currentHours) {
    const input = prompt(`Hány üzemórát dolgozott a gép (${code} - ${name})?\nJelenlegi állás: ${currentHours || 0} óra\n\nAdd meg a hozzáadandó órák számát:`, '5');
    if (!input) return;
    const added = parseFloat(input.replace(',', '.'));
    if (isNaN(added) || added <= 0) {
        alert('Érvénytelen óraszám!');
        return;
    }

    const newHours = Math.round(((parseFloat(currentHours) || 0) + added) * 10) / 10;
    const { error } = await sb.from('nerox_assets').update({
        operating_hours: newHours
    }).eq('id', id);

    if (error) {
        alert('Hiba az üzemóra frissítésekor: ' + error.message);
    } else {
        loadAllData();
    }
}

function exportAssetsCsv() {
    let data = cachedAssets || [];
    if (assetFilterStatus === 'attention') {
        data = data.filter(a => a.status !== 'Üzemképes');
    } else if (assetFilterStatus !== 'all') {
        data = data.filter(a => a.status === assetFilterStatus);
    }
    if (assetSearchQuery) {
        data = data.filter(a =>
            (a.name && a.name.toLowerCase().includes(assetSearchQuery)) ||
            (a.asset_code && a.asset_code.toLowerCase().includes(assetSearchQuery))
        );
    }
    if (!data.length) {
        alert('Nincs exportálható eszköz a megadott szűrési feltételekkel.');
        return;
    }
    const header = ['Eszközkód', 'Név', 'Státusz', 'Üzemóra', 'Szerviz intervallum (óra)', 'Utolsó szerviz'];
    const rows = data.map(a => [
        `"${(a.asset_code || '').replace(/"/g, '""')}"`,
        `"${(a.name || '').replace(/"/g, '""')}"`,
        `"${(a.status || '').replace(/"/g, '""')}"`,
        a.operating_hours || 0,
        a.service_interval_hours || 50,
        `"${a.last_service_date || ''}"`
    ]);
    const csvContent = '\uFEFF' + [header.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `nerox_eszkozok_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function renderAssetMaintenanceBanner() {
    const list = document.getElementById('full-assets-list');
    if (!list) return;

    let banner = document.getElementById('asset-maintenance-banner');
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'asset-maintenance-banner';
        banner.className = 'col-span-full mb-3';
        list.parentNode.insertBefore(banner, list);
    }

    const dueAssets = (cachedAssets || []).filter(a => {
        const interval = Number(a.service_interval_hours) || 50;
        const hours = Number(a.operating_hours) || 0;
        return hours >= interval || a.status === 'Karbantartásra vár' || a.status === 'Szervizben';
    });

    if (dueAssets.length === 0) {
        banner.innerHTML = `
            <div class="p-3 bg-emerald-950/30 border border-emerald-500/30 rounded-lg flex items-center justify-between text-xs">
                <span class="text-emerald-300 font-medium flex items-center gap-2">
                    <i class="fa-solid fa-circle-check text-emerald-400"></i> Minden gép és eszköz üzemkész állapotban van.
                </span>
                <span class="text-slate-400">${(cachedAssets || []).length} regisztrált eszköz</span>
            </div>
        `;
        return;
    }

    banner.innerHTML = `
        <div class="p-4 bg-amber-950/40 border border-amber-600/40 rounded-xl space-y-3">
            <div class="flex items-center justify-between">
                <div class="flex items-center gap-2">
                    <i class="fa-solid fa-triangle-exclamation text-amber-400 text-base animate-pulse"></i>
                    <h3 class="font-bold text-sm text-amber-200 uppercase tracking-wider">Karbantartásra váró eszközök (${dueAssets.length} db)</h3>
                </div>
                <span class="text-[11px] px-2 py-0.5 rounded bg-amber-900/60 text-amber-300 border border-amber-500/30 font-semibold">Szerviz szükséges</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                ${dueAssets.map(a => {
                    const interval = Number(a.service_interval_hours) || 50;
                    const hours = Number(a.operating_hours) || 0;
                    const escapedName = (a.name || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
                    const escapedCode = (a.asset_code || '').replace(/'/g, "\\'");
                    return `
                        <div class="p-3 bg-slate-900/90 border border-amber-500/40 rounded-lg flex flex-col justify-between gap-2 shadow-sm">
                            <div>
                                <div class="flex items-center justify-between gap-2">
                                    <span class="font-mono font-bold text-xs px-2 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-500/30">${a.asset_code}</span>
                                    <span class="text-xs font-bold text-rose-400 font-mono">${hours} / ${interval} óra</span>
                                </div>
                                <div class="font-semibold text-white text-sm mt-1.5 truncate" title="${a.name}">${a.name}</div>
                                <div class="text-[11px] text-slate-400 mt-0.5">Státusz: <span class="text-amber-300 font-medium">${a.status}</span></div>
                            </div>
                            <div class="flex items-center gap-2 pt-2 border-t border-slate-800">
                                <button onclick="performAssetMaintenance('${a.id}', '${escapedCode}', '${escapedName}')" class="flex-1 py-1 px-2 bg-teal-600 hover:bg-teal-500 text-white rounded text-xs font-semibold transition flex items-center justify-center gap-1 shadow cursor-pointer" title="Karbantartás készre jelentése és üzemóra nullázása">
                                    <i class="fa-solid fa-wrench text-[11px]"></i> <span>Szerviz kész</span>
                                </button>
                                <button onclick="addAssetOperatingHours('${a.id}', '${escapedCode}', '${escapedName}', ${hours})" class="py-1 px-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-xs transition cursor-pointer flex items-center gap-1" title="Üzemóra hozzáadása">
                                    <i class="fa-solid fa-plus text-[10px]"></i> <span>+óra</span>
                                </button>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;
}

function onAssetSearch(val) {
    assetSearchQuery = (val || '').toLowerCase().trim();
    renderFilteredAssets();
    renderAssetMaintenanceBanner();
}

function setAssetStatusFilter(status) {
    assetFilterStatus = status;
    document.querySelectorAll('.asset-filter-btn').forEach(btn => {
        if (btn.getAttribute('data-status') === status) {
            btn.className = 'asset-filter-btn px-2.5 py-1.5 rounded-lg border border-teal-600 bg-teal-600/20 text-teal-300 font-medium whitespace-nowrap';
        } else {
            btn.className = 'asset-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap';
        }
    });
    renderFilteredAssets();
}

function renderFilteredAssets() {
    let filtered = cachedAssets;
    if (assetFilterStatus === 'attention') {
        filtered = filtered.filter(a => a.status !== 'Üzemképes');
    } else if (assetFilterStatus !== 'all') {
        filtered = filtered.filter(a => a.status === assetFilterStatus);
    }

    if (assetSearchQuery) {
        filtered = filtered.filter(a =>
            (a.name && a.name.toLowerCase().includes(assetSearchQuery)) ||
            (a.asset_code && a.asset_code.toLowerCase().includes(assetSearchQuery))
        );
    }

    const container = document.getElementById('full-assets-list');
    if (!container) return;

    if (!filtered.length) {
        container.innerHTML = '<p class="text-slate-500 text-sm col-span-full py-4 text-center">Nincs a keresésnek megfelelő gép vagy eszköz.</p>';
        return;
    }

    container.innerHTML = filtered.map(a => {
        const statusColor = a.status === 'Üzemképes'
            ? 'border-emerald-500/50 text-emerald-400 bg-emerald-950/40'
            : (a.status === 'Szervizben' ? 'border-rose-500/50 text-rose-400 bg-rose-950/40' : 'border-amber-500/50 text-amber-400 bg-amber-950/40');

        const interval = Number(a.service_interval_hours) > 0 ? Number(a.service_interval_hours) : 50;
        const hours = Number(a.operating_hours) || 0;
        const ratio = interval > 0 ? (hours / interval) : 0;
        const percent = Math.round(ratio * 100);
        const clampedWidth = Math.min(percent, 100);

        let progressColor = 'bg-teal-500';
        let progressTextColor = 'text-teal-400';
        let alertBadge = '';

        if (ratio >= 1) {
            progressColor = 'bg-rose-500';
            progressTextColor = 'text-rose-400';
            alertBadge = `<div class="mt-2 px-2 py-1 bg-rose-950/60 border border-rose-500/50 text-rose-300 rounded text-xs font-semibold flex items-center gap-1.5 animate-pulse">
                <i class="fa-solid fa-triangle-exclamation text-rose-400"></i>
                <span>Szerviz esedékes! (${hours}/${interval} óra)</span>
            </div>`;
        } else if (ratio >= 0.8) {
            progressColor = 'bg-amber-400';
            progressTextColor = 'text-amber-400';
            alertBadge = `<div class="mt-2 px-2 py-1 bg-amber-950/60 border border-amber-500/50 text-amber-300 rounded text-xs font-medium flex items-center gap-1.5">
                <i class="fa-solid fa-circle-exclamation text-amber-400"></i>
                <span>Szerviz hamarosan esedékes (${interval - hours} óra van hátra)</span>
            </div>`;
        }

        return `
        <div class="glass-card p-4 flex flex-col justify-between">
            <div>
                <div class="flex justify-between items-center gap-2">
                    <span class="px-2 py-0.5 bg-slate-800 text-teal-400 font-mono text-xs rounded">${a.asset_code}</span>
                    <div class="flex items-center gap-1.5">
                        <select onchange="updateAssetStatus('${a.id}', this.value, '${a.asset_code}')" class="text-xs border rounded px-1.5 py-0.5 cursor-pointer focus:outline-none ${statusColor}">
                            ${['Üzemképes', 'Karbantartásra vár', 'Szervizben'].map(s => '<option value="' + s + '" ' + (a.status === s ? 'selected' : '') + ' class="bg-slate-900 text-slate-200">' + s + '</option>').join('')}
                        </select>
                        <button onclick="deleteAsset('${a.id}', '${a.asset_code}')" class="text-slate-500 hover:text-rose-400 p-1 text-xs transition cursor-pointer" title="Eszköz törlése">
                            <i class="fa-solid fa-trash-can"></i>
                        </button>
                    </div>
                </div>
                <div class="font-bold mt-2 text-white">${a.name}</div>

                <div class="mt-3 pt-2.5 border-t border-slate-800/80">
                    <div class="flex justify-between items-center text-xs mb-1">
                        <span class="text-slate-400 flex items-center gap-1"><i class="fa-solid fa-clock-rotate-left text-[11px]"></i>Szervizintervallum:</span>
                        <div class="flex items-center gap-1">
                            <input type="number" min="1" value="${interval}" onchange="updateServiceInterval('${a.id}', this.value)" class="w-16 px-1.5 py-0.5 text-right bg-slate-900 border border-slate-700 rounded text-slate-200 text-xs focus:outline-none focus:border-teal-500" title="Szervizintervallum órában">
                            <span class="text-slate-400 text-xs">óra</span>
                        </div>
                    </div>
                    <div class="flex justify-between items-center text-xs text-slate-400 mb-1.5">
                        <span>Üzemóra haladás: <strong class="${progressTextColor}">${hours} / ${interval} óra</strong></span>
                        <span class="font-semibold ${progressTextColor}">${percent}%</span>
                    </div>
                    <div class="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                        <div class="${progressColor} h-2 rounded-full transition-all duration-300" style="width: ${clampedWidth}%"></div>
                    </div>
                    ${alertBadge}
                </div>
            </div>
            <div class="flex justify-between items-center mt-3 pt-2 border-t border-slate-800">
                <span class="text-xs text-slate-400">Aktuális: <strong class="text-slate-200">${hours}</strong> óra</span>
                <div class="flex items-center gap-1.5">
                    <button onclick="incrementOperatingHours('${a.id}', ${hours + 1})" class="text-xs px-2 py-1 bg-teal-600/30 hover:bg-teal-600/50 text-teal-300 border border-teal-500/30 rounded transition cursor-pointer" title="+1 üzemóra">+1 óra</button>
                    <button onclick="resetAssetMaintenance('${a.id}', '${a.asset_code}')" class="text-xs px-2 py-1 bg-emerald-600/30 hover:bg-emerald-600/50 text-emerald-300 border border-emerald-500/30 rounded transition cursor-pointer" title="Karbantartás kész: üzemóra nullázása és státusz üzemkészre állítása"><i class="fa-solid fa-wrench mr-1"></i>Szerviz kész (0 óra)</button>
                </div>
            </div>
        </div>
    `;
    }).join('');
}

function renderAssets(assets) {
    cachedAssets = assets;
    ensureAssetFilters();

    const ok = assets.filter(a => a.status === 'Üzemképes').length;
    const warn = assets.filter(a => a.status !== 'Üzemképes').length;
    document.getElementById('kpi-assets-ok').textContent = ok + ' üzemképes';
    document.getElementById('kpi-assets-warn').textContent = warn + ' figyelmet igényel';

    const btnWrap = document.querySelector('#assets-filter-container .flex.items-center');
    if (btnWrap && !document.getElementById('asset-export-csv-btn')) {
        const expBtn = document.createElement('button');
        expBtn.id = 'asset-export-csv-btn';
        expBtn.className = 'asset-filter-btn px-2.5 py-1.5 rounded-lg border border-slate-800 text-slate-400 hover:text-white whitespace-nowrap cursor-pointer';
        expBtn.innerHTML = '<i class="fa-solid fa-file-csv mr-1 text-teal-400"></i>CSV';
        expBtn.title = 'Géppark és üzemórák exportálása CSV formátumban';
        expBtn.onclick = exportAssetsCsv;
        btnWrap.appendChild(expBtn);
    }

    renderFilteredAssets();
}

function exportAssetsCsv() {
    let data = cachedAssets;
    if (assetFilterStatus === 'attention') {
        data = data.filter(a => a.status !== 'Üzemképes');
    } else if (assetFilterStatus !== 'all') {
        data = data.filter(a => a.status === assetFilterStatus);
    }
    if (assetSearchQuery) {
        data = data.filter(a =>
            (a.name && a.name.toLowerCase().includes(assetSearchQuery)) ||
            (a.asset_code && a.asset_code.toLowerCase().includes(assetSearchQuery))
        );
    }
    if (!data.length) {
        alert('Nincs exportálható gép vagy eszköz a megadott szűrési feltételekkel.');
        return;
    }
    const header = ['Eszközkód', 'Megnevezés', 'Üzemóra (óra)', 'Státusz'];
    const rows = data.map(a => [
        `"${(a.asset_code || '').replace(/"/g, '""')}"`,
        `"${(a.name || '').replace(/"/g, '""')}"`,
        a.operating_hours || 0,
        `"${(a.status || '').replace(/"/g, '""')}"`
    ]);
    const csvContent = '\uFEFF' + [header.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `nerox_geppark_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

async function updateAssetStatus(id, newStatus, assetCode) {
    const { error } = await sb.from('nerox_assets').update({ status: newStatus }).eq('id', id);
    if (error) {
        alert('Hiba a gép státuszának mentésekor: ' + error.message);
    } else {
        if (newStatus !== 'Üzemképes') {
            await sb.from('nerox_ai_logs').insert([{
                agent_name: 'Yarvis',
                log_type: 'alert',
                message: `${assetCode} státusza módosult: ${newStatus}. Szerviz vagy karbantartás szükséges!`
            }]);
        }
        loadAllData();
    }
}

async function deleteAsset(id, assetCode) {
    if (!confirm(`Biztosan törölni szeretnéd a(z) ${assetCode} eszközt az adatbázisból?`)) return;
    const { error } = await sb.from('nerox_assets').delete().eq('id', id);
    if (error) {
        alert('Hiba az eszköz törlésekor: ' + error.message);
    } else {
        loadAllData();
    }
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
    const alertEl = document.getElementById('top-alert-text');
    if (alertEl) {
        if (alerts.length > 0) {
            alertEl.innerHTML = `<span>${alerts[0].message}</span> <button onclick="resolveAiLog('${alerts[0].id}')" class="ml-2 px-2 py-0.5 bg-emerald-700/80 hover:bg-emerald-600 text-emerald-100 rounded text-xs font-medium border border-emerald-500/50 inline-flex items-center gap-1 cursor-pointer transition" title="Riasztás feloldása és archiválása"><i class="fa-solid fa-check"></i> Nyugtázom</button>`;
        } else {
            alertEl.textContent = 'Minden rendszer és gép üzemkész. Nincs aktív riasztás.';
        }
    }

    const html = logs.map(l => {
        let actionBtn = '';
        if (l.log_type === 'alert') {
            if (l.is_resolved) {
                actionBtn = `<span class="text-[11px] px-2 py-0.5 rounded bg-emerald-950/60 text-emerald-400 border border-emerald-500/30 whitespace-nowrap"><i class="fa-solid fa-check mr-1"></i>Megoldva</span>`;
            } else {
                actionBtn = `<button onclick="resolveAiLog('${l.id}')" class="text-xs px-2 py-1 bg-amber-600/30 hover:bg-amber-600/50 text-amber-300 border border-amber-500/40 rounded transition flex items-center gap-1 cursor-pointer whitespace-nowrap" title="Riasztás nyugtázása"><i class="fa-solid fa-check"></i> Nyugtázás</button>`;
            }
        }
        return `
        <div class="p-3 bg-slate-900/80 border border-slate-800 rounded-lg flex items-center justify-between gap-3">
            <div class="flex items-start gap-3 flex-1 min-w-0">
                <span class="px-2 py-0.5 rounded text-xs font-bold flex-shrink-0 ${l.agent_name === 'Yarvis' ? 'bg-teal-900 text-teal-300' : 'bg-purple-900 text-purple-300'}">
                    ${l.agent_name}
                </span>
                <div class="text-xs md:text-sm text-slate-200 break-words">${l.message}</div>
            </div>
            ${actionBtn ? `<div class="flex-shrink-0 ml-2">${actionBtn}</div>` : ''}
        </div>
    `;
    }).join('');

    document.getElementById('overview-ai-logs').innerHTML = html;
    document.getElementById('full-ai-logs').innerHTML = html;
}

async function resolveAiLog(id) {
    const { error } = await sb.from('nerox_ai_logs').update({ is_resolved: true }).eq('id', id);
    if (error) {
        alert('Hiba a riasztás lezárásakor: ' + error.message);
    } else {
        loadAllData();
    }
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

// Hiányzó projekt- és eszközműveletek (Könyvelés, TIG, Fotók, Szervizintervallum)
async function bookProjectAsIncome(id) {
    const p = cachedProjects.find(item => item.id === id);
    if (!p) return;
    if (!confirm(`Könyveljük bevételként a(z) ${p.client_name} munka díját (${Number(p.estimated_price).toLocaleString('hu-HU')} Ft)?`)) return;
    const { error } = await sb.from('nerox_finances').insert([{
        type: 'income',
        category: 'Munkadíj',
        amount: p.estimated_price || 0,
        description: `${p.client_name} – ${p.service_type || 'Szolgáltatás'}`,
        payment_method: 'Átutalás'
    }]);
    if (error) alert('Hiba a könyveléskor: ' + error.message);
    else {
        alert('Sikeresen könyvelve a bevételek közé!');
        loadAllData();
    }
}

function generateProjectTig(id) {
    const p = cachedProjects.find(item => item.id === id);
    if (!p) return;
    const win = window.open('', '_blank');
    const today = new Date().toLocaleDateString('hu-HU');
    win.document.write(`
        <!DOCTYPE html><html lang="hu"><head><meta charset="UTF-8"><title>Teljesítésigazolás – ${p.client_name}</title>
        <style>body{font-family:sans-serif;padding:40px;color:#111;line-height:1.6}h1{border-bottom:2px solid #0d9488;padding-bottom:8px}.box{border:1px solid #ccc;padding:16px;border-radius:6px;margin:20px 0}.signs{display:flex;justify-content:space-between;margin-top:80px}.line{border-top:1px solid #000;width:220px;text-align:center;padding-top:6px}</style>
        </head><body>
        <h1>TELJESÍTÉSIGAZOLÁS ÉS ÁTADÁS-ÁTVÉTELI JEGYZŐKÖNYV</h1>
        <p><strong>Vállalkozó:</strong> Nerox Kft. (8111 Seregélyes)<br><strong>Kiállítás dátuma:</strong> ${today}</p>
        <div class="box">
            <p><strong>Megrendelő neve:</strong> ${p.client_name}</p>
            <p><strong>Munkavégzés helyszíne:</strong> ${p.address || '-'}</p>
            <p><strong>Elvégzett szolgáltatás:</strong> ${p.service_type || '-'}</p>
            <p><strong>Megállapodott vállalási díj:</strong> ${Number(p.estimated_price || 0).toLocaleString('hu-HU')} Ft</p>
        </div>
        <p>Felek rögzítik, hogy a Vállalkozó a fenti munkát szerződésszerűen, hiánytalanul elvégezte, a Megrendelő a munkaterületet átvette és a teljesítést igazolja.</p>
        <div class="signs"><div class="line">Nerox Kft. képviseletében</div><div class="line">Megrendelő aláírása</div></div>
        <script>window.print();<\/script>
        </body></html>
    `);
    win.document.close();
}

function openProjectPhotosModal(id, clientName) {
    alert(`Fotódokumentáció (${clientName}):\nA Supabase Storage 'project-photos' bucket csatlakoztatása után itt jelennek meg az Előtte/Utána képek.`);
}

async function updateServiceInterval(id, newInterval) {
    const val = parseInt(newInterval, 10);
    if (!val || val < 1) return;
    const { error } = await sb.from('nerox_assets').update({ service_interval_hours: val }).eq('id', id);
    if (error) alert('Hiba a szervizintervallum mentésekor: ' + error.message);
    else loadAllData();
}

// Űrlap mentések
document.getElementById('project-form')?.addEventListener('submit', async (e) => {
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

document.getElementById('finance-form')?.addEventListener('submit', async (e) => {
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

document.getElementById('asset-form')?.addEventListener('submit', async (e) => {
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

const passwordForm = document.getElementById('password-form');
if (passwordForm) {
    passwordForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const p1 = document.getElementById('new-password')?.value || '';
        const p2 = document.getElementById('confirm-password')?.value || '';
        const msgEl = document.getElementById('password-msg');

        if (p1.length < 6) {
            if (msgEl) { msgEl.textContent = 'A jelszónak legalább 6 karakterből kell állnia!'; msgEl.className = 'text-red-400 text-xs'; msgEl.classList.remove('hidden'); }
            else alert('A jelszónak legalább 6 karakterből kell állnia!');
            return;
        }
        if (p1 !== p2) {
            if (msgEl) { msgEl.textContent = 'A két jelszó nem egyezik!'; msgEl.className = 'text-red-400 text-xs'; msgEl.classList.remove('hidden'); }
            else alert('A két jelszó nem egyezik!');
            return;
        }

        const { error } = await sb.auth.updateUser({ password: p1 });
        if (error) {
            if (msgEl) { msgEl.textContent = 'Hiba a mentés során: ' + error.message; msgEl.className = 'text-red-400 text-xs'; msgEl.classList.remove('hidden'); }
            else alert('Hiba a mentés során: ' + error.message);
        } else {
            alert('Jelszavad sikeresen megváltozott!');
            passwordForm.reset();
            if (msgEl) msgEl.classList.add('hidden');
            closeModal('password-modal');
        }
    });
}

// Navigáció és Modalok
function switchTab(tab) {
    document.querySelectorAll('.tab-section').forEach(el => el.classList.add('hidden'));
    document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('nav-active', 'text-white'));
    document.getElementById('section-' + tab)?.classList.remove('hidden');
    document.getElementById('tab-' + tab)?.classList.add('nav-active');
}
function openModal(id) { document.getElementById(id)?.classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id)?.classList.add('hidden'); }

// Gyors kalkulátor és ajánlatszöveg-másoló logika
function calculateProjectPrice() {
    const typeSelect = document.getElementById('calc-type');
    const selectedOption = typeSelect?.selectedOptions?.[0];
    const rate = parseFloat(selectedOption?.getAttribute('data-rate')) || 0;
    const qty = parseFloat(document.getElementById('calc-qty')?.value) || 0;
    const km = parseFloat(document.getElementById('calc-km')?.value) || 0;

    const total = Math.round((rate * qty) + (km * 250));
    const priceInput = document.getElementById('p-price');
    if (priceInput) priceInput.value = total;

    const serviceInput = document.getElementById('p-service');
    if (serviceInput && !serviceInput.value.trim() && selectedOption) {
        serviceInput.value = selectedOption.text.split('(')[0].trim();
    }
    return total;
}

async function copyQuoteText() {
    let total = parseFloat(document.getElementById('p-price')?.value);
    if (!total || isNaN(total)) {
        total = calculateProjectPrice();
    }
    const client = document.getElementById('p-client')?.value?.trim() || 'Tisztelt Ügyfelünk';
    const service = document.getElementById('p-service')?.value?.trim() || 'Tisztítási / Drónos szolgáltatás';
    const formattedPrice = Number(total || 0).toLocaleString('hu-HU');

    const quoteText = `Tisztelt ${client}!\n\nKöszönjük megtisztelő megkeresését! Az egyeztetett paraméterek alapján a Nerox Kft. árajánlata a következő:\n\n- Szolgáltatás: ${service}\n- Várható végösszeg: ${formattedPrice} Ft\n\nAjánlatunk tájékoztató jellegű és 30 napig érvényes. Kérdés vagy megrendelés esetén állunk rendelkezésére!\n\nÜdvözlettel,\nNerox Kft. Csapata`;

    try {
        await navigator.clipboard.writeText(quoteText);
        const copyBtn = document.getElementById('calc-btn-copy');
        if (copyBtn) {
            const origText = copyBtn.textContent;
            copyBtn.textContent = '✓ Kimásolva!';
            copyBtn.classList.add('text-teal-400');
            setTimeout(() => {
                copyBtn.textContent = origText;
                copyBtn.classList.remove('text-teal-400');
            }, 2000);
        }
    } catch (err) {
        console.error('Vágólap másolási hiba:', err);
        alert('Nem sikerült a vágólapra másolni a szöveget.');
    }
}

document.getElementById('calc-btn-calculate')?.addEventListener('click', calculateProjectPrice);
document.getElementById('calc-btn-copy')?.addEventListener('click', copyQuoteText);

checkAuth();
// === NEROX ONLINE AVATAROK ÉS LEBEGŐ CSAPAT-ÜZENŐFAL ===
const NEROX_TEAM = [
    { key: 'fanni',  name: 'Fanni',  initials: 'FA', color: 'bg-pink-600' },
    { key: 'tamara', name: 'Tamara', initials: 'TA', color: 'bg-purple-600' },
    { key: 'gabor',  name: 'Gábor',  initials: 'GÁ', color: 'bg-blue-600' },
    { key: 'kacso',  name: 'Kacsó',  initials: 'KA', color: 'bg-amber-600' },
    { key: 'tomi',   name: 'Tomi',   initials: 'TO', color: 'bg-teal-600' },
    { key: 'yarvis', name: 'Yarvis', initials: 'AI', color: 'bg-emerald-600', alwaysOnline: true }
];

let currentUserEmail = '';
let currentUserName = '';
let onlineMemberKeys = new Set();
let chatChannel = null;
let unreadChatCount = 0;

function resolveTeamMemberKey(email) {
    if (!email) return null;
    const e = email.toLowerCase();

    if (e.includes('snaake880208')) return 'tomi'; // vagy ahogy a te kulcsod szerepel a NEROX_TEAM-ben
    if (e.includes('gabor') || e.includes('gabi') || e.includes('gyarmati1992@gmail.com')) return 'gabor';
    if (e.includes('fanni') || e.includes('fannikakulacs@gmail.com')) return 'fanni';
    if (e.includes('tamara') || e.includes('tammmara.noemi@gmail.com')) return 'tamara';
    if (e.includes('kacso') || e.includes('berkula.katalin4@gmail.com')) return 'kacso';

    return null;
}

function getDisplayNameFromEmail(email) {
    const key = resolveTeamMemberKey(email);
    const found = NEROX_TEAM.find(m => m.key === key);
    return found ? found.name : (email ? email.split('@')[0] : 'Tag');
}

// 1. Online avatarok sáv létrehozása a fejlécben
function ensureOnlineAvatarsBar() {
    if (document.getElementById('nerox-online-bar')) return;
    const header = document.querySelector('header') || document.getElementById('app-screen')?.firstElementChild;
    if (!header) return;

    const bar = document.createElement('div');
    bar.id = 'nerox-online-bar';
    bar.className = 'flex items-center gap-2 px-4 py-1.5 bg-slate-900/70 border-t border-slate-800/80 overflow-x-auto';
    header.appendChild(bar);
    renderOnlineAvatars();
}

// === UTOLJÁRA ELÉRHETŐ (PRESENCE) SEGÉDFÜGGVÉNYEK ===
const lastSeenMap = {}; // { member_key: ISO string }

function formatLastSeen(isoDate) {
    if (!isoDate) return '';
    const diffSec = Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000);
    if (diffSec < 60) return '1 perce';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} perce`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour} órája`;
    const diffDay = Math.floor(diffHour / 24);
    return `${diffDay} napja`;
}

async function fetchLastSeenData() {
    try {
        const { data, error } = await sb
            .from('nerox_presence')
            .select('member_key, last_seen');
        if (!error && Array.isArray(data)) {
            data.forEach(row => {
                if (row.member_key && row.last_seen) {
                    lastSeenMap[row.member_key] = row.last_seen;
                }
            });
            renderOnlineAvatars();
        }
    } catch (e) {
        console.warn('Presence betöltési hiba:', e);
    }
}

async function updateMyLastSeen() {
    try {
        const { data: { user } } = await sb.auth.getUser();
        if (!user) return;
        const myKey = typeof resolveTeamMemberKey === 'function'
            ? resolveTeamMemberKey(user.email)
            : null;
        if (!myKey) return;
        const member = NEROX_TEAM.find(m => m.key === myKey);
        await sb
            .from('nerox_presence')
            .upsert({
                member_key: myKey,
                display_name: member ? member.name : myKey,
                last_seen: new Date().toISOString()
            });
    } catch (e) {
        console.warn('Presence mentési hiba:', e);
    }
}
function renderOnlineAvatars() {
    const bar = document.getElementById('nerox-online-bar');
    if (!bar) return;

    bar.innerHTML = `
        <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1 whitespace-nowrap">Csapat:</span>
        <div class="flex items-center gap-2">
            ${NEROX_TEAM.map(m => {
                const isOnline = m.alwaysOnline || onlineMemberKeys.has(m.key);
                const lastSeen = typeof lastSeenMap !== 'undefined' ? lastSeenMap[m.key] : null;
                const statusLabel = m.alwaysOnline
                    ? 'Online'
                    : (isOnline ? 'Most' : (typeof formatLastSeen === 'function' ? formatLastSeen(lastSeen) : ''));
                const titleText = m.alwaysOnline
                    ? `${m.name} – Mindig elérhető (AI)`
                    : (isOnline
                        ? `${m.name} – Online (most)`
                        : `${m.name} – Utoljára elérhető: ${statusLabel || 'nincs adat'}`);

                return `
                    <div class="relative flex items-center gap-1.5 pr-2 py-0.5 rounded-full bg-slate-800/70 border ${isOnline ? 'border-emerald-500/40' : 'border-slate-700/60'}" title="${titleText}">
                        <div class="relative w-6 h-6 rounded-full ${m.color} text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                            ${m.initials}
                            <span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-slate-900 ${isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}"></span>
                        </div>
                        <div class="flex items-baseline gap-1 leading-none">
                            <span class="text-[11px] ${isOnline ? 'text-white font-medium' : 'text-slate-400'}">${m.name}</span>
                            ${statusLabel ? `<span class="text-[9px] ${isOnline ? 'text-emerald-400' : 'text-slate-500'}">${statusLabel}</span>` : ''}
                        </div>
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

// Indítás és 60 másodperces frissítés
setTimeout(() => {
    updateMyLastSeen();
    fetchLastSeenData();
}, 2000);

setInterval(() => {
    updateMyLastSeen();
    fetchLastSeenData();
}, 60000);

// 2. Lebegő üzenőfal gomb és ablak létrehozása
function ensureFloatingChatWidget() {
    if (document.getElementById('nerox-chat-toggle')) return;

    const btn = document.createElement('button');
    btn.id = 'nerox-chat-toggle';
    btn.type = 'button';
    btn.className = 'fixed bottom-5 right-5 z-50 w-13 h-13 p-3.5 rounded-full bg-teal-600 hover:bg-teal-500 text-white shadow-xl shadow-teal-950/60 flex items-center justify-center transition cursor-pointer';
    btn.innerHTML = `
        <i class="fa-solid fa-comments text-xl"></i>
        <span id="nerox-chat-badge" class="hidden absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center border-2 border-slate-950">0</span>
    `;
    btn.onclick = toggleFloatingChat;
    document.body.appendChild(btn);

    const panel = document.createElement('div');
    panel.id = 'nerox-chat-panel';
    panel.className = 'hidden fixed bottom-20 right-4 sm:right-5 z-50 w-[calc(100vw-2rem)] sm:w-96 max-h-[70vh] bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden';
    panel.innerHTML = `
        <div class="px-4 py-3 bg-slate-800/90 border-b border-slate-700 flex items-center justify-between">
            <div class="flex items-center gap-2">
                <i class="fa-solid fa-comments text-teal-400"></i>
                <div>
                    <div class="text-sm font-bold text-white leading-tight">Nerox Üzenőfal</div>
                    <div class="text-[11px] text-slate-400" id="nerox-chat-online-count">0 tag online</div>
                </div>
            </div>
            <button type="button" onclick="toggleFloatingChat()" class="text-slate-400 hover:text-white p-1 cursor-pointer" title="Bezárás">
                <i class="fa-solid fa-xmark text-base"></i>
            </button>
        </div>
        <div id="nerox-chat-messages" class="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-[220px] max-h-[45vh] bg-slate-950/60"></div>
        <form id="nerox-chat-form" class="p-2.5 bg-slate-900 border-t border-slate-800 flex items-center gap-2">
            <input type="text" id="nerox-chat-input" placeholder="Írj üzenetet a csapatnak..." autocomplete="off" class="flex-1 px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-teal-500">
            <button type="submit" class="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold cursor-pointer transition flex-shrink-0">
                <i class="fa-solid fa-paper-plane"></i>
            </button>
        </form>
    `;
    document.body.appendChild(panel);

    document.getElementById('nerox-chat-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('nerox-chat-input');
        const text = (input.value || '').trim();
        if (!text) return;

        input.value = '';
        const { error } = await sb.from('nerox_messages').insert([{
            sender_email: currentUserEmail || 'ismeretlen@nerox.hu',
            sender_name: currentUserName || 'Csapattag',
            message: text
        }]);
        if (error) {
            alert('Üzenetküldési hiba: ' + error.message);
        }
    });
}

function toggleFloatingChat() {
    const panel = document.getElementById('nerox-chat-panel');
    const badge = document.getElementById('nerox-chat-badge');
    if (!panel) return;
    panel.classList.toggle('hidden');
    if (!panel.classList.contains('hidden')) {
        unreadChatCount = 0;
        if (badge) badge.classList.add('hidden');
        const list = document.getElementById('nerox-chat-messages');
        if (list) list.scrollTop = list.scrollHeight;
        document.getElementById('nerox-chat-input')?.focus();
    }
}

function appendChatMessage(msg, shouldScroll = true) {
    const list = document.getElementById('nerox-chat-messages');
    if (!list) return;

    const isMine = msg.sender_email === currentUserEmail;
    const timeStr = msg.created_at
        ? new Date(msg.created_at).toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' })
        : '';

    const el = document.createElement('div');
    el.className = `flex flex-col ${isMine ? 'items-end' : 'items-start'}`;
    el.innerHTML = `
        <div class="text-[10px] text-slate-400 mb-0.5 px-1">
            ${isMine ? 'Te' : msg.sender_name} • ${timeStr}
        </div>
        <div class="max-w-[85%] px-3 py-2 rounded-2xl text-xs md:text-sm break-words whitespace-pre-wrap ${
            isMine
                ? 'bg-teal-600 text-white rounded-br-sm'
                : 'bg-slate-800 text-slate-100 border border-slate-700/70 rounded-bl-sm'
        }"></div>
    `;
    el.lastElementChild.textContent = msg.message;
    list.appendChild(el);

    if (shouldScroll) {
        list.scrollTop = list.scrollHeight;
    }
}

async function loadInitialChatMessages() {
    const list = document.getElementById('nerox-chat-messages');
    if (!list) return;
    const { data, error } = await sb
        .from('nerox_messages')
        .select('*')
        .order('created_at', { ascending: true })
        .limit(50);

    if (error) {
        list.innerHTML = '<p class="text-xs text-slate-500 text-center py-4">Az üzenőfal betöltése sikertelen.</p>';
        return;
    }

    list.innerHTML = '';
    if (!data || data.length === 0) {
        list.innerHTML = '<p class="text-xs text-slate-500 text-center py-4">Még nincs üzenet. Köszönj be a csapatnak!</p>';
        return;
    }
    data.forEach(m => appendChatMessage(m, false));
    list.scrollTop = list.scrollHeight;
}

async function initTeamPresenceAndChat() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return;

    currentUserEmail = session.user.email || '';
    currentUserName = getDisplayNameFromEmail(currentUserEmail);
    const myKey = resolveTeamMemberKey(currentUserEmail);

    ensureOnlineAvatarsBar();
    ensureFloatingChatWidget();
    await loadInitialChatMessages();

    if (chatChannel) return;

    chatChannel = sb.channel('nerox-team-live', {
        config: { presence: { key: myKey } }
    });

    chatChannel
        .on('presence', { event: 'sync' }, () => {
            const state = chatChannel.presenceState();
            onlineMemberKeys = new Set(Object.keys(state));
            renderOnlineAvatars();
            const countEl = document.getElementById('nerox-chat-online-count');
            if (countEl) countEl.textContent = `${onlineMemberKeys.size} tag online`;
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'nerox_messages' }, (payload) => {
            const list = document.getElementById('nerox-chat-messages');
            if (list && list.querySelector('p')) list.innerHTML = '';
            appendChatMessage(payload.new, true);

            const panel = document.getElementById('nerox-chat-panel');
            const badge = document.getElementById('nerox-chat-badge');
            if (panel && panel.classList.contains('hidden') && payload.new.sender_email !== currentUserEmail) {
                unreadChatCount += 1;
                if (badge) {
                    badge.textContent = unreadChatCount;
                    badge.classList.remove('hidden');
                }
            }
        })
        .subscribe(async (status) => {
            if (status === 'SUBSCRIBED') {
                await chatChannel.track({
                    key: myKey,
                    name: currentUserName,
                    email: currentUserEmail,
                    online_at: new Date().toISOString()
                });
            }
        });
}
// === MESTER – MUNKATERV & KIVITELEZÉSI TERV GENERÁTOR ===
async function runMesterPlanner() {
    const inputEl = document.getElementById('mester-input');
    const statusEl = document.getElementById('mester-status');
    const resultCard = document.getElementById('mester-result-card');
    const resultContent = document.getElementById('mester-result-content');
    const btn = document.getElementById('mester-generate-btn');

    const query = (inputEl?.value || '').trim();
    if (!query) {
        if (statusEl) statusEl.textContent = 'Írd le előbb a feladatot!';
        return;
    }

    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = 'Munkaterv összeállítása folyamatban...';

    const q = query.toLowerCase();
    let category = 'Általános felülettisztítás';
    let tools = [
        'Güde Fuel 250 benzines magasnyomású mosó',
        'Magasnyomású tömlődob és gyorscsatlakozók',
        'Víztáplálás / hosszabbító tömlő',
        'Alap szerszámkészlet (kulcsok, szűrő, tartalék tömítések)'
    ];
    let chemicals = [
        'Környezetbarát, biológiailag lebomló általános tisztítószer (igény szerint)'
    ];
    let ppe = [
        'Vízálló munkaruha és csúszásmentes bakancs',
        'Védőszemüveg és védőkesztyű'
    ];
    let steps = [
        '1. Helyszínbejárás, víz- és áramcsatlakozás ellenőrzése, érzékeny felületek letakarása.',
        '2. Durva szennyeződések eltávolítása (seprés / előöblítés).',
        '3. Próbamosás egy kevésbé látható részen a megfelelő nyomás beállításához.',
        '4. Rendszeres, sávonkénti tisztítás.',
        '5. Átöblítés, eszközök elpakolása, közös minőségellenőrzés az ügyféllel.'
    ];
    let timeEst = '2–4 óra (mérettől és szennyezettségtől függően)';

    if (q.includes('napelem') || q.includes('szolár') || q.includes('solar')) {
        category = 'Napelem tisztítás';
        tools = [
            '10 m-es teleszkópos nyél + puha napelem-tisztító kefe',
            '2×25L ioncserélt (DI) vízszűrő rendszer',
            'Membrános szivattyú + vízcső',
            'TDS-mérő a vízminőség ellenőrzéséhez',
            'Yuneec H520E drón (opcionális előzetes / utólagos hőkamerás vizsgálathoz)'
        ];
        chemicals = [
            'Vegyszermentes, 100%-ban ioncserélt (DI) víz (erős szennyeződésnél kizárólag napelem-barát, biológiailag lebomló adalék)'
        ];
        ppe = [
            'Leesés elleni védelem / testheveder (ha tetőre kell lépni)',
            'Csúszásmentes cipő, munkavédelmi kesztyű',
            'Napszemüveg / UV-védelem (tükröződés ellen)'
        ];
        steps = [
            '1. Helyszínbejárás és biztonsági ellenőrzés (áramtalanítás/inverter állapota, kábelek és üveglapok sértetlensége).',
            '2. Munkavégzés idejének ellenőrzése: lehetőleg reggel vagy borús időben, ne tűző napon (hősokk elkerülése).',
            '3. TDS-mérés: az ioncserélt víz tisztaságának ellenőrzése (cél: < 10–20 ppm).',
            '4. Felülről lefelé haladó, egyenletes kefés tisztítás fentről indulva.',
            '5. Foltmentes öblítés tiszta DI vízzel (lehúzás nem szükséges).',
            '6. Utóellenőrzés (vizuális / opcionálisan drónos fotó az ügyfélnek).'
        ];
        timeEst = 'kb. 1,5–2,5 óra (100 nm esetén, 1–2 fővel)';
    } else if (q.includes('tető') || q.includes('cserép') || q.includes('pala')) {
        category = 'Tető- és cseréptisztítás';
        tools = [
            'Güde Fuel 250 benzines magasnyomású mosó',
            '14"-os kerék nélküli tetőmosó feltét + teleszkópos szár',
            'Vízcső és tartalék fúvókák',
            'Létra / állványzat a biztonságos feljutáshoz'
        ];
        chemicals = [
            'Biológiailag lebomló moha- és algaeltávolító szer',
            'Igény esetén utólagos mohagátló / impregnáló kezelés'
        ];
        ppe = [
            'Teljes testheveder, kikötőkötél és energiaelnyelő',
            'Csúszásmentes tetőjáró bakancs',
            'Védőszemüveg, kesztyű, vízálló esőruha'
        ];
        steps = [
            '1. Helyszín biztosítása, ereszcsatornák lezárása / szűrése, környező növények elővizezése.',
            '2. Kikötési pont ellenőrzése és leesésgátló felszerelés felvétele.',
            '3. Tetőmosás szigorúan fentről lefelé, a cserép átfedésének irányában (víz ne menjen a cserép alá!).',
            '4. Ereszcsatorna kitisztítása a lemosott mohától és törmeléktől.',
            '5. Szükség esetén algaölő / mohagátló kijuttatása, majd udvar/környezet leöblítése.'
        ];
        timeEst = 'kb. 4–7 óra (100 nm esetén, szennyezettségtől függően)';
    } else if (q.includes('térkő') || q.includes('viacolor') || q.includes('beton') || q.includes('járda')) {
        category = 'Térkő- és térburkolat tisztítás';
        tools = [
            'Güde Fuel 250 benzines magasnyomású mosó',
            'Térkőmosó (felülettisztító fej)',
            'Szennymaró / szűk fúvóka a fugákhoz és szegélyekhez',
            'Kemény sörtéjű seprű és lapát (besöpréshez)'
        ];
        chemicals = [
            'Környezetbarát zsíroldó / olajfolt-eltávolító (csak ha van folt)',
            'Biológiailag lebomló mohaeltávolító (erős zöldülés esetén)',
            'Kvarckomok / térkő-fugázó homok az újrahomokoláshoz'
        ];
        ppe = [
            'Hallásvédő, védőszemüveg',
            'Vízálló bakancs / gumicsizma és kesztyű'
        ];
        steps = [
            '1. Terület szabaddá tétele (bútorok, virágcserepek elpakolása), felseprés.',
            '2. Olaj- vagy erős foltok előkezelése.',
            '3. Tisztítás a térkőmosóval egyenletes, átfedő sávokban.',
            '4. Szegélyek és makacs fugák áthúzása fúvókával.',
            '5. Felület teljes leöblítése a sártól és felázott szennyeződéstől.',
            '6. Száradás után fugahomok visszasöprése a hézagokba (ha kérték).'
        ];
        timeEst = 'kb. 2,5–4 óra (100 nm esetén)';
    }

    const planText = [
        `📋 MUNKATERV – ${category.toUpperCase()}`,
        `Feladat: ${query}`,
        `Becsült időigény: ${timeEst}`,
        '',
        '🛠️ SZÜKSÉGES SZERSZÁMOK & GÉPEK:',
        ...tools.map(t => `  • ${t}`),
        '',
        '🧪 TISZTÍTÓSZEREK & ANYAGOK:',
        ...chemicals.map(c => `  • ${c}`),
        '',
        '🦺 VÉDŐFELSZERELÉS (MUNKAVÉDELEM):',
        ...ppe.map(p => `  • ${p}`),
        '',
        '📝 KIVITELEZÉSI LÉPÉSEK:',
        ...steps.map(s => `  ${s}`),
        '',
        '✅ Elmentve a Nerox csapatüzenőfalra is, hogy mindenki lássa az előkészületeket.'
    ].join('\n');

    if (resultContent) resultContent.textContent = planText;
    if (resultCard) resultCard.classList.remove('hidden');

    // Naplózás a nerox_messages táblába (ha van kapcsolat)
    try {
        await sb.from('nerox_messages').insert([{
            sender_email: currentUserEmail || 'mester@nerox.hu',
            sender_name: 'Mester (Terv)',
            message: `Új munkaterv készült: ${category} – ${query}`
        }]);
    } catch (e) {
        console.warn('Mester naplózási hiba:', e);
    }

    if (statusEl) statusEl.textContent = 'Munkaterv elkészült!';
    if (btn) btn.disabled = false;
}
function copyMesterPlan() {
    const content = document.getElementById('mester-result-content')?.textContent || '';
    const statusEl = document.getElementById('mester-status');
    if (!content) return;

    navigator.clipboard.writeText(content).then(() => {
        if (statusEl) statusEl.textContent = 'Munkaterv vágólapra másolva!';
    }).catch(() => {
        if (statusEl) statusEl.textContent = 'Másolás sikertelen – jelöld ki és másold kézzel.';
    });
}

function printMesterPlan() {
    const content = document.getElementById('mester-result-content')?.textContent || '';
    if (!content) return;

    const win = window.open('', '_blank', 'width=820,height=900');
    if (!win) {
        alert('A böngésző blokkolta a felugró ablakot. Engedélyezd a nyomtatáshoz!');
        return;
    }

    const safeText = content
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    win.document.write(`<!DOCTYPE html>
<html lang="hu">
<head>
    <meta charset="UTF-8">
    <title>Nerox Kft. – Munkaterv</title>
    <style>
        body { font-family: Arial, sans-serif; color: #0f172a; padding: 32px; line-height: 1.6; }
        h1 { font-size: 20px; margin: 0 0 4px 0; color: #0f766e; }
        .meta { font-size: 12px; color: #475569; margin-bottom: 20px; border-bottom: 2px solid #0f766e; padding-bottom: 10px; }
        pre { font-family: inherit; white-space: pre-wrap; font-size: 14px; margin: 0; }
        @media print { body { padding: 16px; } }
    </style>
</head>
<body>
    <h1>NEROX KFT. – KIVITELEZÉSI ÉS MUNKATERV</h1>
    <div class="meta">Generálva: ${new Date().toLocaleString('hu-HU')}</div>
    <pre>${safeText}</pre>
</body>
</html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
}
// Indítás bejelentkezés után
sb.auth.onAuthStateChange((event, session) => {
    if (session) {
        setTimeout(initTeamPresenceAndChat, 300);
    }
});
initTeamPresenceAndChat();
