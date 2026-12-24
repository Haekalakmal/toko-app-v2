/* ==========================================================================
   FEATURES.JS - Fitur tambahan (dimuat setelah app.js)
   1. Cetak ulang struk + nama kasir
   2. Combobox barang searchable di Adjust Stok (cari nama / kode katalog)
   3. Transaksi Draft (disimpan di database, stok tidak dipotong)
   4. Filter laporan + Export Excel
   ========================================================================== */

// ---------------------------------------------------------------
// HELPERS
// ---------------------------------------------------------------
const fx = {
  rp(n) { return `Rp ${(Number(n) || 0).toLocaleString('id-ID')}`; },
  dateKey(d) {
    const dt = new Date(d);
    if (isNaN(dt)) return '';
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  },
  fmtDateTime(d) {
    const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
    return new Date(d).toLocaleString('id-ID', opt).replace(/\//g, '-');
  },
  inRange(d, start, end) {
    const k = fx.dateKey(d);
    if (start && k < start) return false;
    if (end && k > end) return false;
    return true;
  },
  cleanCashier(name, username) {
    let n = (name || '').trim();
    const m = n.match(/^Penjualan\s*\((.*)\)$/i);
    if (m) n = m[1].trim();
    if (!n) n = username || 'Kasir';
    return n;
  },
  esc(s) { return typeof escapeHtml === 'function' ? escapeHtml(String(s ?? '')) : String(s ?? ''); },
  toast(msg, type = 'success') {
    if (typeof showToast === 'function') showToast(msg, type); else alert(msg);
  },
  statusLabel(t) {
    if (t.payment_status === 'batal') return 'Dibatalkan';
    if (t.payment_status === 'belum_lunas') return 'Belum Lunas (Hutang)';
    if (t.payment_status === 'lunas') return 'Lunas';
    return 'Pending';
  }
};

// ---------------------------------------------------------------
// EXCEL EXPORT (SheetJS, fallback CSV)
// ---------------------------------------------------------------
function exportToExcel(filename, sheets) {
  const hasData = sheets.some(s => s.rows && s.rows.length > 0);
  if (!hasData) {
    fx.toast('Tidak ada data untuk di-export pada filter saat ini.', 'error');
    return;
  }
  if (window.XLSX) {
    const wb = XLSX.utils.book_new();
    sheets.forEach(s => {
      const rows = s.rows.length ? s.rows : [{ Info: 'Tidak ada data' }];
      const ws = XLSX.utils.json_to_sheet(rows);
      const keys = Object.keys(rows[0]);
      ws['!cols'] = keys.map(k => ({
        wch: Math.min(60, Math.max(k.length, ...rows.map(r => String(r[k] ?? '').length)) + 2)
      }));
      XLSX.utils.book_append_sheet(wb, ws, s.name.substring(0, 31));
    });
    XLSX.writeFile(wb, `${filename}.xlsx`);
  } else {
    // Fallback CSV (bisa dibuka di Excel) bila library gagal dimuat / offline
    const s = sheets[0];
    const keys = Object.keys(s.rows[0]);
    const csvEsc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [keys.map(csvEsc).join(';'), ...s.rows.map(r => keys.map(k => csvEsc(r[k])).join(';'))].join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${filename}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    fx.toast('Library Excel tidak tersedia (offline). File diekspor sebagai CSV.', 'error');
  }
}

// ---------------------------------------------------------------
// API TAMBAHAN
// ---------------------------------------------------------------
Object.assign(dbService, {
  async getTransactionDetail(id) {
    const res = await fetch(`/api/transactions/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error((await res.json()).error || 'Gagal memuat transaksi');
    return res.json();
  },
  async getSalesReportRange(start, end) {
    const res = await fetch(`/api/reports/sales?period=range&start=${start}&end=${end}`);
    if (!res.ok) throw new Error((await res.json()).error || 'Gagal memuat laporan');
    return res.json();
  },
  async getDrafts() {
    const u = currentUser ? currentUser.username : '';
    const res = await fetch(`/api/drafts?username=${encodeURIComponent(u)}&role=${currentRole}`);
    if (!res.ok) throw new Error((await res.json()).error || 'Gagal memuat draft');
    return res.json();
  },
  async saveDraft(data) {
    const res = await fetch('/api/drafts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (!res.ok) throw new Error((await res.json()).error || 'Gagal menyimpan draft');
    return res.json();
  },
  async deleteDraft(id) {
    const res = await fetch(`/api/drafts/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error((await res.json()).error || 'Gagal menghapus draft');
    return res.json();
  },
  async getDebts(status = 'belum_lunas') {
    const res = await fetch(`/api/debts?status=${encodeURIComponent(status)}`);
    if (!res.ok) throw new Error((await res.json()).error || 'Gagal memuat daftar hutang');
    return res.json();
  },
  async payDebt(trxId, payload) {
    const res = await fetch(`/api/debts/${encodeURIComponent(trxId)}/pay`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error((await res.json()).error || 'Gagal memproses pembayaran hutang');
    return res.json();
  }
});

// =================================================================
// 1. CETAK ULANG STRUK + NAMA KASIR
// =================================================================
let lastPrintedTrx = null;
try { lastPrintedTrx = JSON.parse(localStorage.getItem('last_trx') || 'null'); } catch (e) { lastPrintedTrx = null; }

const _origRenderReceipt = renderReceipt;
function renderReceiptEx(res, isReprint = false) {
  _origRenderReceipt(res);
  const cashierEl = document.getElementById('rec-cashier');
  if (cashierEl) cashierEl.textContent = fx.cleanCashier(res.cashier_name, res.cashier_username);
  const mark = document.getElementById('rec-reprint-row');
  if (mark) mark.style.display = isReprint ? 'block' : 'none';

  const custRow = document.getElementById('rec-customer-row');
  const custEl = document.getElementById('rec-customer');
  if (custRow && custEl) {
    if (res.customer_name) {
      custEl.textContent = res.customer_name;
      custRow.style.display = 'flex';
    } else {
      custRow.style.display = 'none';
    }
  }

  const debtRow = document.getElementById('rec-debt-row');
  const debtEl = document.getElementById('rec-debt');
  if (debtRow && debtEl) {
    const remaining = Math.max(0, (res.total_price || 0) - (res.amount_paid || 0));
    if (res.payment_status === 'belum_lunas' && remaining > 0) {
      debtEl.textContent = fx.rp(remaining);
      debtRow.style.display = 'flex';
    } else {
      debtRow.style.display = 'none';
    }
  }
}

// Dipanggil oleh app.js saat transaksi selesai -> simpan sebagai "struk terakhir"
renderReceipt = function (res) {
  renderReceiptEx(res, false);
  lastPrintedTrx = res;
  try { localStorage.setItem('last_trx', JSON.stringify(res)); } catch (e) {}
  updateReprintButton();
};

function updateReprintButton() {
  const btn = document.getElementById('btn-reprint-last');
  const doc = document.getElementById('reprint-last-doc');
  if (!btn) return;
  if (lastPrintedTrx && lastPrintedTrx.doc_number) {
    btn.classList.remove('hidden');
    if (doc) doc.textContent = lastPrintedTrx.doc_number;
  } else {
    btn.classList.add('hidden');
  }
}

function printReceiptNow(trx, isReprint) {
  renderReceiptEx(trx, isReprint);
  setTimeout(() => window.print(), 100);
}

window.reprintReceipt = async function (trxId) {
  try {
    const trx = await dbService.getTransactionDetail(trxId);
    if (trx.payment_status !== 'lunas' && trx.payment_status !== 'belum_lunas') {
      fx.toast('Transaksi yang dibatalkan tidak dapat dicetak ulang.', 'error');
      return;
    }
    printReceiptNow(trx, true);
  } catch (err) {
    fx.toast('Gagal cetak ulang: ' + err.message, 'error');
  }
};

window.addEventListener('afterprint', () => {
  const mark = document.getElementById('rec-reprint-row');
  if (mark) mark.style.display = 'none';
});

// =================================================================
// 2. ADJUST STOK - COMBOBOX SEARCHABLE
// =================================================================
let adjustComboIndex = -1;

function adjustComboItems(query) {
  const q = (query || '').trim().toLowerCase();
  let list = (allItems || []).slice();
  if (q) {
    list = list.filter(i =>
      (i.code || '').toLowerCase().includes(q) || (i.name || '').toLowerCase().includes(q)
    );
    // Prioritaskan kode yang cocok persis / diawali query
    list.sort((a, b) => {
      const ac = (a.code || '').toLowerCase(), bc = (b.code || '').toLowerCase();
      const as = ac === q ? 0 : ac.startsWith(q) ? 1 : 2;
      const bs = bc === q ? 0 : bc.startsWith(q) ? 1 : 2;
      return as - bs || a.name.localeCompare(b.name);
    });
  } else {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }
  return list.slice(0, 100);
}

function renderAdjustCombo(query) {
  const box = document.getElementById('adjust-item-list');
  if (!box) return;
  const items = adjustComboItems(query);
  adjustComboIndex = items.length ? 0 : -1;
  if (items.length === 0) {
    box.innerHTML = `<div class="combo-empty">Barang tidak ditemukan</div>`;
  } else {
    const q = (query || '').trim();
    const hl = s => {
      const str = fx.esc(s);
      if (!q) return str;
      const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig');
      return str.replace(re, '<mark>$1</mark>');
    };
    box.innerHTML = items.map((i, idx) => {
      const stockCls = i.stock <= 0 ? 'out' : i.stock <= 10 ? 'low' : 'ok';
      return `<div class="combo-option ${idx === 0 ? 'active' : ''}" data-id="${i.id}">
        <span class="combo-code">${hl(i.code)}</span>
        <span class="combo-name">${hl(i.name)}</span>
        <span class="combo-stock ${stockCls}">${i.stock} pcs</span>
      </div>`;
    }).join('');
  }
  box.classList.remove('hidden');
}

function selectAdjustComboItem(itemId) {
  const select = document.getElementById('adjust-item-select');
  const input = document.getElementById('adjust-item-search');
  const item = (allItems || []).find(i => String(i.id) === String(itemId));
  if (!select || !item) return;
  if (![...select.options].some(o => o.value === String(item.id))) {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = `${item.name} (${item.code})`;
    select.appendChild(opt);
  }
  select.value = item.id;
  select.dispatchEvent(new Event('change'));
  if (input) input.value = `${item.code} — ${item.name}`;
  document.getElementById('adjust-item-list')?.classList.add('hidden');
  const qty = document.getElementById('adjust-qty');
  if (qty) { qty.focus(); qty.select(); }
}

function setupAdjustCombobox() {
  const input = document.getElementById('adjust-item-search');
  const box = document.getElementById('adjust-item-list');
  const toggle = document.getElementById('adjust-item-toggle');
  const select = document.getElementById('adjust-item-select');
  if (!input || !box || input.dataset.ready) return;
  input.dataset.ready = '1';

  input.addEventListener('focus', () => renderAdjustCombo(input.value.includes(' — ') ? '' : input.value));
  input.addEventListener('input', () => {
    if (select && select.value) {
      select.value = '';
      document.getElementById('adjust-current-stock-info').textContent = '';
    }
    renderAdjustCombo(input.value);
  });
  input.addEventListener('keydown', (e) => {
    const opts = box.querySelectorAll('.combo-option');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (box.classList.contains('hidden')) renderAdjustCombo(input.value);
      if (!opts.length) return;
      adjustComboIndex = (adjustComboIndex + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
      opts.forEach((o, i) => o.classList.toggle('active', i === adjustComboIndex));
      opts[adjustComboIndex].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (opts[adjustComboIndex]) selectAdjustComboItem(opts[adjustComboIndex].dataset.id);
    } else if (e.key === 'Escape') {
      box.classList.add('hidden');
    }
  });
  box.addEventListener('mousedown', (e) => {
    const opt = e.target.closest('.combo-option');
    if (opt) { e.preventDefault(); selectAdjustComboItem(opt.dataset.id); }
  });
  if (toggle) toggle.addEventListener('click', () => {
    if (box.classList.contains('hidden')) { renderAdjustCombo(''); input.focus(); }
    else box.classList.add('hidden');
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#adjust-item-combobox')) box.classList.add('hidden');
  });

  // Sinkronisasi dengan select lama (scan barcode & reset setelah tambah ke list)
  if (select) {
    select.addEventListener('change', () => {
      const item = (allItems || []).find(i => String(i.id) === String(select.value));
      if (item) input.value = `${item.code} — ${item.name}`;
    });
  }
  const btnAdd = document.getElementById('btn-add-to-adjust-list');
  if (btnAdd) btnAdd.addEventListener('click', () => {
    setTimeout(() => { if (select && !select.value) input.value = ''; }, 50);
  });
  const form = document.getElementById('form-stock-adjust');
  if (form) form.addEventListener('reset', () => { input.value = ''; });
}

const _origLoadAdjustItemsDropdown = loadAdjustItemsDropdown;
loadAdjustItemsDropdown = async function () {
  await _origLoadAdjustItemsDropdown();
  setupAdjustCombobox();
  const input = document.getElementById('adjust-item-search');
  if (input) input.value = '';
};

// =================================================================
// 3. TRANSAKSI DRAFT
// =================================================================
let activeDraft = null; // { id, draft_number, note }

async function refreshDraftCount() {
  const badge = document.getElementById('draft-count-badge');
  if (!badge || !currentUser) return;
  try {
    const drafts = await dbService.getDrafts();
    badge.textContent = drafts.length;
    badge.classList.toggle('has-drafts', drafts.length > 0);
  } catch (e) { /* abaikan */ }
}

function updateActiveDraftInfo() {
  const el = document.getElementById('active-draft-info');
  if (!el) return;
  if (activeDraft) {
    el.innerHTML = `📝 Melanjutkan draft <strong>${fx.esc(activeDraft.draft_number)}</strong>${activeDraft.note ? ' — ' + fx.esc(activeDraft.note) : ''}
      <button type="button" class="draft-detach-btn" onclick="detachActiveDraft()" title="Lepas dari draft">✕</button>`;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
    el.innerHTML = '';
  }
}

window.detachActiveDraft = function () {
  activeDraft = null;
  updateActiveDraftInfo();
};

async function handleSaveDraft() {
  if (!cart || cart.length === 0) {
    fx.toast('Keranjang masih kosong, tidak ada yang bisa disimpan.', 'error');
    return;
  }
  const defNote = activeDraft ? (activeDraft.note || '') : '';
  const note = prompt('Catatan draft (opsional, misal nama pelanggan):', defNote);
  if (note === null) return;

  try {
    const saved = await dbService.saveDraft({
      id: activeDraft ? activeDraft.id : null,
      cashier_username: currentUser ? currentUser.username : currentRole,
      cashier_name: currentUser ? currentUser.name : null,
      role_executed: currentRole,
      items: cart.map(c => ({ itemId: c.itemId, qty: c.qty, priceType: c.priceType })),
      total_estimate: getCartGrandTotal(),
      note: note.trim()
    });
    fx.toast(`Transaksi disimpan sebagai draft ${saved.draft_number}`);
    activeDraft = null;
    cart = [];
    const payInput = document.getElementById('payment-received');
    if (payInput) payInput.value = '';
    updateCartUI();
    updateActiveDraftInfo();
    refreshDraftCount();
  } catch (err) {
    fx.toast('Gagal menyimpan draft: ' + err.message, 'error');
  }
}

async function openDraftsModal() {
  const modal = document.getElementById('modal-drafts');
  const list = document.getElementById('drafts-list');
  if (!modal || !list) return;
  modal.classList.remove('hidden');
  list.innerHTML = '<div class="combo-empty">Memuat draft...</div>';
  try {
    const drafts = await dbService.getDrafts();
    window._draftsCache = drafts;
    if (drafts.length === 0) {
      list.innerHTML = `<div class="drafts-empty"><div style="font-size:2rem;">🗂️</div><p>Belum ada transaksi draft.</p></div>`;
      return;
    }
    list.innerHTML = drafts.map(d => {
      const items = Array.isArray(d.items) ? d.items : [];
      const names = items.map(it => {
        const item = (allItems || []).find(i => String(i.id) === String(it.itemId));
        return `${it.qty}x ${item ? item.name : '(barang dihapus)'}`;
      });
      const totalQty = items.reduce((s, it) => s + (parseInt(it.qty) || 0), 0);
      return `<div class="draft-card">
        <div class="draft-card-main">
          <div class="draft-card-top">
            <code>${fx.esc(d.draft_number)}</code>
            ${d.note ? `<span class="draft-note">📝 ${fx.esc(d.note)}</span>` : ''}
          </div>
          <div class="draft-meta">🕒 ${fx.fmtDateTime(d.updated_at)} · 👤 ${fx.esc(d.cashier_name || d.cashier_username)} · ${totalQty} pcs</div>
          <div class="draft-items">${fx.esc(names.join(', '))}</div>
        </div>
        <div class="draft-card-side">
          <strong class="draft-total">${fx.rp(d.total_estimate)}</strong>
          <div class="draft-actions">
            <button type="button" class="btn btn-primary btn-sm" onclick="resumeDraft('${d.id}')">▶ Lanjutkan</button>
            <button type="button" class="btn btn-outline btn-sm draft-del" onclick="removeDraft('${d.id}')">🗑️</button>
          </div>
        </div>
      </div>`;
    }).join('');
  } catch (err) {
    list.innerHTML = `<div class="combo-empty" style="color:var(--danger)">Gagal memuat draft: ${fx.esc(err.message)}</div>`;
  }
}

window.resumeDraft = async function (id) {
  const d = (window._draftsCache || []).find(x => x.id === id);
  if (!d) return;
  if (cart.length > 0 && !confirm('Keranjang saat ini akan diganti dengan isi draft. Lanjutkan?')) return;

  try { allItems = await dbService.getItems(); } catch (e) {}
  const warnings = [];
  const newCart = [];
  (d.items || []).forEach(it => {
    const item = allItems.find(i => String(i.id) === String(it.itemId));
    if (!item) { warnings.push('Barang sudah tidak ada di katalog (dilewati)'); return; }
    let qty = parseInt(it.qty) || 0;
    if (item.stock <= 0) { warnings.push(`${item.name}: stok habis (dilewati)`); return; }
    if (qty > item.stock) { warnings.push(`${item.name}: qty disesuaikan ${qty} → ${item.stock} (stok terbatas)`); qty = item.stock; }
    newCart.push({ itemId: item.id, qty, priceType: it.priceType || 'retail' });
  });

  cart = newCart;
  activeDraft = { id: d.id, draft_number: d.draft_number, note: d.note };
  document.getElementById('modal-drafts')?.classList.add('hidden');
  if (typeof switchView === 'function') switchView('view-pos');
  updateCartUI();
  updateActiveDraftInfo();
  if (warnings.length) alert('Perhatian:\n- ' + warnings.join('\n- '));
  else fx.toast(`Draft ${d.draft_number} dimuat ke keranjang`);
};

window.removeDraft = async function (id) {
  if (!confirm('Hapus draft ini?')) return;
  try {
    await dbService.deleteDraft(id);
    if (activeDraft && activeDraft.id === id) { activeDraft = null; updateActiveDraftInfo(); }
    fx.toast('Draft dihapus');
    openDraftsModal();
    refreshDraftCount();
  } catch (err) {
    fx.toast(err.message, 'error');
  }
};

// Hapus draft otomatis saat transaksi berhasil diproses
const _origProcessTransaction = dbService.processTransaction.bind(dbService);
dbService.processTransaction = async function (data) {
  const res = await _origProcessTransaction(data);
  if (activeDraft) {
    const draftId = activeDraft.id;
    activeDraft = null;
    updateActiveDraftInfo();
    try { await dbService.deleteDraft(draftId); } catch (e) {}
    refreshDraftCount();
  }
  return res;
};

// Refresh badge draft & hutang saat login / pindah view
const _origSwitchView = switchView;
switchView = function (viewId) {
  _origSwitchView(viewId);
  if (viewId === 'view-pos') refreshDraftCount();
  if (viewId === 'view-debts') loadDebtsView();
};
const _origHandleLogin = handleLogin;
handleLogin = async function () {
  await _origHandleLogin.apply(this, arguments);
  refreshDraftCount();
  refreshDebtBadge();
  updateReprintButton();
};
const _origHandleLogout = handleLogout;
handleLogout = function () {
  activeDraft = null;
  updateActiveDraftInfo();
  return _origHandleLogout.apply(this, arguments);
};

// =================================================================
// 3B. KASIR: PEMBAYARAN KURANG -> HUTANG (BELUM LUNAS)
// =================================================================
let pendingDebtCheckout = null;

calculateChange = function () {
  const total = getCartGrandTotal();
  const changeText = document.getElementById('payment-change');
  const changeBox = document.getElementById('change-info-box');
  const btnCheckout = document.getElementById('btn-checkout');
  const payInput = document.getElementById('payment-received');
  const rawDigits = (payInput?.value || '').replace(/\D/g, '');
  const pay = rawDigits ? parseInt(rawDigits, 10) : 0;
  const changeVal = pay - total;

  if (total <= 0) {
    if (changeText) changeText.textContent = 'Rp 0';
    if (changeBox) changeBox.className = 'change-display-row';
    if (btnCheckout) btnCheckout.disabled = true;
    return;
  }

  if (btnCheckout) btnCheckout.disabled = false;

  if (changeVal < 0) {
    if (changeText) {
      changeText.textContent = `Kurang ${fx.rp(Math.abs(changeVal))} (Hutang)`;
    }
    if (changeBox) {
      changeBox.className = 'change-display-row change-insufficient';
    }
    const textEl = btnCheckout?.querySelector('.checkout-btn-text');
    if (textEl) textEl.textContent = 'Catat Hutang & Cetak Struk';
  } else {
    if (changeText) {
      changeText.textContent = changeVal === 0 ? 'Rp 0 (Pas)' : fx.rp(changeVal);
    }
    if (changeBox) {
      changeBox.className = 'change-display-row change-sufficient';
    }
    const textEl = btnCheckout?.querySelector('.checkout-btn-text');
    if (textEl) textEl.textContent = 'Bayar & Cetak Struk';
  }
};

async function submitPosTransaction(pay, paymentStatus, customerName) {
  const transactionData = {
    role_executed: currentRole,
    cashier_name: currentUser ? currentUser.name : 'Staff',
    cashier_username: currentUser ? currentUser.username : (currentRole === 'owner' ? 'owner' : 'staff'),
    customer_name: customerName || null,
    amount_paid: pay,
    payment_method: 'cash',
    payment_status: paymentStatus,
    items: cart.map(c => ({
      itemId: c.itemId,
      qty: c.qty,
      priceType: c.priceType
    }))
  };

  const btnCheckout = document.getElementById('btn-checkout');
  if (btnCheckout) {
    btnCheckout.disabled = true;
    btnCheckout.innerHTML = `
      <span class="checkout-btn-icon">⏳</span>
      <span class="checkout-btn-text">Memproses Transaksi...</span>
    `;
  }

  try {
    const res = await dbService.processTransaction(transactionData);
    renderReceipt(res);

    cart = [];
    setDefaultPosPriceType('retail');
    const payInput = document.getElementById('payment-received');
    if (payInput) payInput.value = '';
    updateCartUI();
    resetCheckoutButton();
    loadCatalog();
    refreshDebtBadge();

    if (paymentStatus === 'belum_lunas') {
      fx.toast(`Transaksi ${res.doc_number} dicatat sebagai Hutang (${fx.rp(res.total_price - res.amount_paid)})`);
    }

    setTimeout(() => {
      window.print();
    }, 100);
  } catch (err) {
    alert('Gagal memproses transaksi: ' + err.message);
    resetCheckoutButton();
  }
}

handleCheckout = async function () {
  const total = getCartGrandTotal();
  if (total <= 0 || !cart || cart.length === 0) return;

  const pay = parseInt((document.getElementById('payment-received')?.value || '').replace(/\D/g, ''), 10) || 0;

  if (pay < total) {
    const remaining = total - pay;
    pendingDebtCheckout = { total, pay, remaining };
    document.getElementById('debt-conf-total').textContent = fx.rp(total);
    document.getElementById('debt-conf-paid').textContent = fx.rp(pay);
    document.getElementById('debt-conf-remaining').textContent = fx.rp(remaining);
    const custInput = document.getElementById('debt-conf-customer');
    if (custInput) custInput.value = activeDraft?.note || '';
    document.getElementById('modal-confirm-debt')?.classList.remove('hidden');
    if (custInput) setTimeout(() => custInput.focus(), 50);
    return;
  }

  if (!confirm('Apakah Anda yakin ingin memproses transaksi pembelian ini?')) return;
  await submitPosTransaction(pay, 'lunas', null);
};

// =================================================================
// 3C. OUTSTANDING TRANSAKSI (HUTANG) VIEW & PEMBAYARAN
// =================================================================
let currentDebtsList = [];
let currentPayDebtTrx = null;

async function refreshDebtBadge() {
  const badge = document.getElementById('sidebar-debt-badge');
  if (!badge || !currentUser) return;
  try {
    const rows = await dbService.getDebts('belum_lunas');
    badge.textContent = rows.length;
    badge.classList.toggle('hidden', rows.length === 0);
  } catch (e) {}
}

async function loadDebtsView() {
  const tbody = document.getElementById('debts-table-body');
  const statusFilter = document.getElementById('debt-filter-status')?.value || 'belum_lunas';
  if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="empty-state-cell">Memuat daftar hutang...</td></tr>';

  try {
    currentDebtsList = await dbService.getDebts(statusFilter);
    renderDebtsTable();
    refreshDebtBadge();
  } catch (err) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" class="empty-state-cell" style="color:var(--danger)">Gagal memuat: ${fx.esc(err.message)}</td></tr>`;
  }
}

function getFilteredDebts() {
  const q = (document.getElementById('debt-filter-search')?.value || '').trim().toLowerCase();
  if (!q) return currentDebtsList;
  return currentDebtsList.filter(t => {
    const inDoc = (t.doc_number || '').toLowerCase().includes(q);
    const inCust = (t.customer_name || '').toLowerCase().includes(q);
    const inCashier = (t.cashier_name || '').toLowerCase().includes(q) || (t.cashier_username || '').toLowerCase().includes(q);
    return inDoc || inCust || inCashier;
  });
}

function renderDebtsTable() {
  const tbody = document.getElementById('debts-table-body');
  if (!tbody) return;
  const list = getFilteredDebts();

  const belumLunas = list.filter(t => t.payment_status === 'belum_lunas');
  const totalRem = belumLunas.reduce((s, t) => s + Math.max(0, t.total_price - t.amount_paid), 0);
  const elC = document.getElementById('debt-summary-count'); if (elC) elC.textContent = belumLunas.length;
  const elR = document.getElementById('debt-summary-remaining'); if (elR) elR.textContent = fx.rp(totalRem);

  tbody.innerHTML = '';
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-state-cell">Tidak ada data transaksi hutang.</td></tr>';
    return;
  }

  list.forEach(t => {
    const rem = Math.max(0, (t.total_price || 0) - (t.amount_paid || 0));
    const isLunas = t.payment_status === 'lunas';
    const statusBadge = isLunas
      ? '<span class="badge-status success">Lunas</span>'
      : '<span class="badge-status warning">Belum Lunas</span>';

    const payBtn = isLunas
      ? `<button type="button" class="btn btn-outline btn-sm" onclick="openPayDebtModal('${t.id}')" style="font-size:0.75rem; padding:4px 8px;">📜 Riwayat</button>`
      : `<button type="button" class="btn btn-primary btn-sm" onclick="openPayDebtModal('${t.id}')" style="font-size:0.75rem; padding:4px 10px; font-weight:700;">💰 Terima Bayar</button>`;

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><code>${t.doc_number}</code></td>
      <td><span class="muted" style="font-size:0.84rem;">${fx.fmtDateTime(t.date)}</span></td>
      <td><strong>${fx.esc(t.customer_name || '-')}</strong></td>
      <td>${fx.esc(fx.cleanCashier(t.cashier_name, t.cashier_username))}</td>
      <td style="text-align:right;">${fx.rp(t.total_price)}</td>
      <td style="text-align:right; color:#059669;">${fx.rp(t.amount_paid)}</td>
      <td style="text-align:right;"><strong style="color:${rem > 0 ? '#d97706' : '#059669'};">${fx.rp(rem)}</strong></td>
      <td style="text-align:center;">${statusBadge}</td>
      <td style="text-align:center;">
        <div style="display:flex; gap:5px; justify-content:center; flex-wrap:wrap;">
          ${payBtn}
          <button type="button" class="btn-reprint-row" onclick="reprintReceipt('${t.id}')" title="Cetak struk">🖨️</button>
        </div>
      </td>`;
    tbody.appendChild(tr);
  });
}

window.openPayDebtModal = function (trxId) {
  const t = currentDebtsList.find(x => String(x.id) === String(trxId));
  if (!t) return;
  currentPayDebtTrx = t;

  const rem = Math.max(0, (t.total_price || 0) - (t.amount_paid || 0));
  const isLunas = t.payment_status === 'lunas' || rem <= 0;

  document.getElementById('pay-debt-trx-id').value = t.id;
  document.getElementById('pay-debt-title').textContent = isLunas ? 'Riwayat Pembayaran Hutang' : 'Terima Pembayaran Hutang';
  document.getElementById('pay-debt-subtitle').textContent = `No. Nota: ${t.doc_number} · ${fx.fmtDateTime(t.date)}`;
  document.getElementById('pay-debt-customer').textContent = t.customer_name || '-';
  document.getElementById('pay-debt-total').textContent = fx.rp(t.total_price);
  document.getElementById('pay-debt-paid').textContent = fx.rp(t.amount_paid);
  document.getElementById('pay-debt-remaining').textContent = fx.rp(rem);

  const inputSection = document.getElementById('pay-debt-input-section');
  const submitBtn = document.getElementById('btn-submit-pay-debt');
  if (inputSection) inputSection.classList.toggle('hidden', isLunas);
  if (submitBtn) submitBtn.classList.toggle('hidden', isLunas);

  const amtEl = document.getElementById('pay-debt-amount');
  const noteEl = document.getElementById('pay-debt-note');
  if (amtEl) amtEl.value = '';
  if (noteEl) noteEl.value = '';

  const histEl = document.getElementById('pay-debt-history-list');
  if (histEl) {
    const pays = t.payments || [];
    if (pays.length === 0) {
      histEl.innerHTML = '<div class="muted" style="font-size:0.82rem; padding:8px 0;">Belum ada pembayaran cicilan/pelunasan.</div>';
    } else {
      histEl.innerHTML = pays.map(p => `
        <div class="debt-history-item">
          <div>
            <code>${fx.esc(p.doc_number)}</code>
            <span class="muted" style="font-size:0.76rem; margin-left:6px;">${fx.fmtDateTime(p.payment_date)}</span>
            <div style="font-size:0.78rem; color:var(--text-muted);">Kasir: ${fx.esc(p.cashier_name || p.cashier_username)}${p.note ? ' · ' + fx.esc(p.note) : ''}</div>
          </div>
          <strong style="color:#059669;">+${fx.rp(p.amount)}</strong>
        </div>
      `).join('');
    }
  }

  document.getElementById('modal-pay-debt')?.classList.remove('hidden');
  if (!isLunas && amtEl) setTimeout(() => amtEl.focus(), 50);
};

async function handlePayDebtSubmit(e) {
  e.preventDefault();
  if (!currentPayDebtTrx) return;

  const amtEl = document.getElementById('pay-debt-amount');
  const amount = parseInt((amtEl?.value || '').replace(/\D/g, ''), 10) || 0;
  const rem = Math.max(0, currentPayDebtTrx.total_price - currentPayDebtTrx.amount_paid);

  if (amount <= 0) {
    fx.toast('Masukkan nominal pembayaran lebih dari Rp 0', 'error');
    return;
  }
  if (amount > rem) {
    fx.toast(`Nominal melebihi sisa hutang (${fx.rp(rem)})`, 'error');
    return;
  }

  const note = document.getElementById('pay-debt-note')?.value.trim() || '';
  const submitBtn = document.getElementById('btn-submit-pay-debt');
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Menyimpan...'; }

  try {
    const res = await dbService.payDebt(currentPayDebtTrx.id, {
      amount,
      cashier_username: currentUser ? currentUser.username : currentRole,
      cashier_name: currentUser ? currentUser.name : currentRole,
      note
    });
    fx.toast(res.message || 'Pembayaran berhasil dicatat!');
    document.getElementById('modal-pay-debt')?.classList.add('hidden');
    await loadDebtsView();
  } catch (err) {
    fx.toast(err.message, 'error');
  } finally {
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '💾 Simpan Pembayaran'; }
  }
}

function exportDebtsReport() {
  const list = getFilteredDebts();
  const rows = list.map(t => ({
    'No. Nota': t.doc_number,
    'Tanggal': fx.fmtDateTime(t.date),
    'Pelanggan': t.customer_name || '-',
    'Kasir': fx.cleanCashier(t.cashier_name, t.cashier_username),
    'Total Belanja': t.total_price,
    'Sudah Dibayar': t.amount_paid,
    'Sisa Hutang': Math.max(0, t.total_price - t.amount_paid),
    'Status': fx.statusLabel(t)
  }));
  exportToExcel(`Daftar_Hutang_${fx.dateKey(new Date())}`, [{ name: 'Outstanding Hutang', rows }]);
}

// =================================================================
// 4. LAPORAN: FILTER + EXPORT EXCEL
// =================================================================

// ---------- 4a. Penjualan & Omset (Owner) ----------
loadSalesReport = async function () {
  const period = document.getElementById('sales-report-period').value;
  const today = fx.dateKey(new Date());
  const tbody = document.getElementById('rep-sales-table-body');
  tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Memuat laporan omset penjualan...</td></tr>';

  try {
    let rep;
    if (period === 'range') {
      const sEl = document.getElementById('sales-report-start');
      const eEl = document.getElementById('sales-report-end');
      if (!sEl.value) sEl.value = today.substring(0, 8) + '01';
      if (!eEl.value) eEl.value = today;
      if (sEl.value > eEl.value) { alert('Tanggal awal tidak boleh melebihi tanggal akhir!'); return; }
      rep = await dbService.getSalesReportRange(sEl.value, eEl.value);
      rep.label = `${sEl.value}_sd_${eEl.value}`;
    } else {
      const el = document.getElementById(period === 'daily' ? 'sales-report-date-daily' : 'sales-report-date-monthly');
      if (!el.value) el.value = period === 'daily' ? today : today.substring(0, 7);
      rep = await dbService.getSalesReport(period, el.value);
      rep.label = el.value;
    }
    currentSalesData = rep;

    // Isi dropdown kasir
    const cashierSel = document.getElementById('sales-filter-cashier');
    if (cashierSel) {
      const cur = cashierSel.value;
      const map = new Map();
      rep.transactions.forEach(t => map.set(t.cashier_username, fx.cleanCashier(t.cashier_name, t.cashier_username)));
      cashierSel.innerHTML = '<option value="">Semua Kasir</option>' +
        [...map.entries()].map(([u, n]) => `<option value="${fx.esc(u)}">${fx.esc(n)} (${fx.esc(u)})</option>`).join('');
      if (map.has(cur)) cashierSel.value = cur;
    }
    renderSalesReportTable();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state-cell" style="color:var(--danger)">Gagal memuat laporan penjualan: ${fx.esc(err.message)}</td></tr>`;
  }
};

function getFilteredSalesTransactions() {
  if (!currentSalesData) return [];
  const status = document.getElementById('sales-filter-status')?.value || '';
  const cashier = document.getElementById('sales-filter-cashier')?.value || '';
  const q = (document.getElementById('sales-filter-search')?.value || '').trim().toLowerCase();
  return currentSalesData.transactions.filter(t => {
    if (status && t.payment_status !== status) return false;
    if (cashier && t.cashier_username !== cashier) return false;
    if (q) {
      const inDoc = (t.doc_number || '').toLowerCase().includes(q);
      const inCust = (t.customer_name || '').toLowerCase().includes(q);
      const inItems = (t.items || []).some(it => (it.name || '').toLowerCase().includes(q) || (it.code || '').toLowerCase().includes(q));
      if (!inDoc && !inCust && !inItems) return false;
    }
    return true;
  });
}

function renderSalesReportTable() {
  const tbody = document.getElementById('rep-sales-table-body');
  const list = getFilteredSalesTransactions();

  let count = 0, omset = 0, piutang = 0, piutangCount = 0;
  list.forEach(t => {
    if (t.payment_status === 'lunas') {
      count++; omset += t.total_price;
    } else if (t.payment_status === 'belum_lunas') {
      piutangCount++;
      piutang += Math.max(0, t.total_price - t.amount_paid);
    }
  });
  const debtPayments = currentSalesData?.debt_payments || [];
  const totalDebtPaid = debtPayments.reduce((s, dp) => s + (dp.amount || 0), 0);

  document.getElementById('rep-sales-count').textContent = count;
  document.getElementById('rep-sales-omset').textContent = fx.rp(omset);
  const ep = document.getElementById('rep-sales-piutang'); if (ep) ep.textContent = fx.rp(piutang);
  const epc = document.getElementById('rep-sales-piutang-count'); if (epc) epc.textContent = piutangCount;
  const edp = document.getElementById('rep-sales-debt-paid'); if (edp) edp.textContent = fx.rp(totalDebtPaid);

  // Render section penerimaan pembayaran hutang periode ini
  const dpSec = document.getElementById('rep-debt-payments-section');
  const dpBody = document.getElementById('rep-debt-payments-body');
  const dpBadge = document.getElementById('rep-debt-payments-total-badge');
  if (dpSec && dpBody) {
    if (debtPayments.length === 0) {
      dpSec.classList.add('hidden');
    } else {
      dpSec.classList.remove('hidden');
      if (dpBadge) dpBadge.textContent = `Total: ${fx.rp(totalDebtPaid)}`;
      dpBody.innerHTML = debtPayments.map(dp => `
        <tr>
          <td><code>${fx.esc(dp.doc_number)}</code></td>
          <td><span class="muted" style="font-size:0.84rem;">${fx.fmtDateTime(dp.payment_date)}</span></td>
          <td><code>${fx.esc(dp.trx_doc_number)}</code></td>
          <td>${fx.esc(dp.customer_name || '-')}</td>
          <td>${fx.esc(dp.cashier_name || dp.cashier_username)}</td>
          <td>${fx.esc(dp.note || '-')}</td>
          <td style="text-align:right;"><strong style="color:#059669;">${fx.rp(dp.amount)}</strong></td>
        </tr>
      `).join('');
    }
  }

  tbody.innerHTML = '';
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Tidak ada transaksi penjualan yang sesuai filter.</td></tr>';
    return;
  }

  list.forEach(t => {
    const tr = document.createElement('tr');
    const itemsStr = '<div class="report-item-list-inline">' + (t.items || []).map(it =>
      `<span class="report-item-pill"><span class="item-qty">${it.qty}x</span> ${fx.esc(it.name)} <span class="muted">@${fx.rp(it.price)}</span></span>`
    ).join('') + '</div>';

    const methodBadge = '<span class="method-pill cash"><span class="dot"></span> Tunai</span>';
    const rem = Math.max(0, (t.total_price || 0) - (t.amount_paid || 0));

    let statusBadge = t.payment_status === 'batal' ? '<span class="badge-status danger">Dibatalkan</span>'
      : t.payment_status === 'lunas' ? '<span class="badge-status success">Lunas</span>'
      : t.payment_status === 'belum_lunas' ? `<span class="badge-status warning">Belum Lunas</span><div style="font-size:0.72rem; color:#b45309; margin-top:2px;">Sisa: ${fx.rp(rem)}</div>`
      : '<span class="badge-status warning">Pending</span>';
    if (t.cancel_status === 'pending') statusBadge += '<div style="margin-top:4px;"><span class="badge-status warning" style="font-size:0.7rem;">Minta Batal</span></div>';

    let actionBtn = '<span class="muted">-</span>';
    if (t.payment_status === 'lunas' || t.payment_status === 'belum_lunas') {
      actionBtn = `<button type="button" class="btn-reprint-row" onclick="reprintReceipt('${t.id}')" title="Cetak ulang struk">🖨️ Cetak Ulang</button>`;
    }

    tr.innerHTML = `
      <td><code>${t.doc_number}</code>${t.customer_name ? `<div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">👤 ${fx.esc(t.customer_name)}</div>` : ''}</td>
      <td><span class="muted" style="font-size:0.85rem;">${fx.fmtDateTime(t.date)}</span></td>
      <td>
        <span class="role-badge ${t.role_executed}">${t.role_executed === 'owner' ? 'Owner' : 'Staff'}</span>
        <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">${fx.esc(fx.cleanCashier(t.cashier_name, t.cashier_username))}</div>
      </td>
      <td>${itemsStr}</td>
      <td style="text-align:center;">${methodBadge}</td>
      <td style="text-align:center;">${statusBadge}</td>
      <td style="text-align:right;"><strong>${fx.rp(t.total_price)}</strong></td>
      <td style="text-align:center;">${actionBtn}</td>`;
    tbody.appendChild(tr);
  });
}

function exportSalesReport() {
  const list = getFilteredSalesTransactions();
  const debtPayments = currentSalesData?.debt_payments || [];
  const header = list.map(t => ({
    'No. Dokumen': t.doc_number,
    'Tanggal': fx.fmtDateTime(t.date),
    'Pelanggan': t.customer_name || '-',
    'Kasir': fx.cleanCashier(t.cashier_name, t.cashier_username),
    'Username': t.cashier_username,
    'Metode': 'Tunai',
    'Status': fx.statusLabel(t),
    'Jumlah Item': (t.items || []).reduce((s, i) => s + i.qty, 0),
    'Total': t.total_price,
    'Dibayar': t.amount_paid,
    'Sisa Hutang': t.payment_status === 'belum_lunas' ? Math.max(0, t.total_price - t.amount_paid) : 0,
    'Kembalian': t.change_due
  }));
  const detail = [];
  list.forEach(t => (t.items || []).forEach(it => detail.push({
    'No. Dokumen': t.doc_number,
    'Tanggal': fx.fmtDateTime(t.date),
    'Kasir': fx.cleanCashier(t.cashier_name, t.cashier_username),
    'Kode Barang': it.code || '',
    'Nama Barang': it.name || '',
    'Tipe Harga': it.price_type === 'wholesale' ? 'Grosir' : 'Eceran',
    'Qty': it.qty,
    'Harga': it.price,
    'Subtotal': it.subtotal,
    'Status': fx.statusLabel(t)
  })));
  const payRows = debtPayments.map(dp => ({
    'No. Pembayaran': dp.doc_number,
    'Tanggal Bayar': fx.fmtDateTime(dp.payment_date),
    'No. Nota Hutang': dp.trx_doc_number,
    'Pelanggan': dp.customer_name || '-',
    'Kasir Penerima': dp.cashier_name || dp.cashier_username,
    'Catatan': dp.note || '-',
    'Nominal Bayar': dp.amount
  }));
  const lunas = list.filter(t => t.payment_status === 'lunas');
  const belumLunas = list.filter(t => t.payment_status === 'belum_lunas');
  const summary = [
    { 'Keterangan': 'Periode', 'Nilai': currentSalesData?.label || '' },
    { 'Keterangan': 'Jumlah Transaksi (semua status)', 'Nilai': list.length },
    { 'Keterangan': 'Transaksi Lunas', 'Nilai': lunas.length },
    { 'Keterangan': 'Total Omset (Lunas)', 'Nilai': lunas.reduce((s, t) => s + t.total_price, 0) },
    { 'Keterangan': 'Transaksi Belum Lunas (Hutang)', 'Nilai': belumLunas.length },
    { 'Keterangan': 'Total Sisa Hutang (Piutang)', 'Nilai': belumLunas.reduce((s, t) => s + Math.max(0, t.total_price - t.amount_paid), 0) },
    { 'Keterangan': 'Penerimaan Pembayaran Hutang', 'Nilai': debtPayments.reduce((s, dp) => s + (dp.amount || 0), 0) }
  ];
  const sheets = [
    { name: 'Ringkasan', rows: (header.length || payRows.length) ? summary : [] },
    { name: 'Transaksi', rows: header },
    { name: 'Detail Item', rows: detail }
  ];
  if (payRows.length) sheets.push({ name: 'Pembayaran Hutang', rows: payRows });
  exportToExcel(`Laporan_Penjualan_${currentSalesData?.label || fx.dateKey(new Date())}`, sheets);
}

// ---------- 4b. Mutasi Stok ----------
function mutationDateRange() {
  return {
    start: document.getElementById('mutations-filter-start')?.value || '',
    end: document.getElementById('mutations-filter-end')?.value || ''
  };
}
const _origFilterMutations = filterAndRenderMutationsTable;
filterAndRenderMutationsTable = function () {
  const { start, end } = mutationDateRange();
  if (!start && !end) return _origFilterMutations();
  const full = currentMutationsList;
  currentMutationsList = full.filter(m => fx.inRange(m.date, start, end));
  try { _origFilterMutations(); } finally { currentMutationsList = full; }
};

function getFilteredMutations() {
  const { start, end } = mutationDateRange();
  return currentMutationsList.filter(m => {
    if (mutationFilterType !== 'all' && m.mutation_type !== mutationFilterType) return false;
    if (!fx.inRange(m.date, start, end)) return false;
    if (mutationSearchQuery) {
      const q = mutationSearchQuery;
      const hit = (m.doc_number || '').toLowerCase().includes(q) || (m.description || '').toLowerCase().includes(q) ||
        (m.reference_doc || '').toLowerCase().includes(q) ||
        (m.items || []).some(it => (it.item_name || '').toLowerCase().includes(q) || (it.item_code || '').toLowerCase().includes(q));
      if (!hit) return false;
    }
    return true;
  });
}

function exportMutationsReport() {
  const list = getFilteredMutations();
  const typeLabel = t => t === 'GR' ? 'Masuk (GR)' : t === 'GI' ? 'Keluar (GI)' : 'Opname (OPN)';
  const header = list.map(m => ({
    'No. Dokumen': m.doc_number, 'Tanggal': fx.fmtDateTime(m.date), 'Tipe': typeLabel(m.mutation_type),
    'Jumlah Varian': (m.items || []).length, 'Keterangan': m.description || '', 'Ref Dokumen': m.reference_doc || ''
  }));
  const detail = [];
  list.forEach(m => (m.items || []).forEach(it => detail.push({
    'No. Dokumen': m.doc_number, 'Tanggal': fx.fmtDateTime(m.date), 'Tipe': typeLabel(m.mutation_type),
    'Kode Barang': it.item_code || '', 'Nama Barang': it.item_name || '',
    'Stok Awal': it.qty_before, 'Perubahan': it.qty_change, 'Stok Akhir': it.qty_after,
    'Ref Dokumen': m.reference_doc || ''
  })));
  const { start, end } = mutationDateRange();
  const label = start || end ? `${start || 'awal'}_sd_${end || 'akhir'}` : fx.dateKey(new Date());
  exportToExcel(`Laporan_Mutasi_Stok_${label}`, [
    { name: 'Mutasi', rows: header },
    { name: 'Detail Item', rows: detail }
  ]);
}

// ---------- 4c. Stok & Valuasi ----------
function getFilteredStockValuation() {
  return allStockValuationItems.filter(i => {
    if (stockValuationCategory && i.category_name !== stockValuationCategory) return false;
    const s = i.stock || 0;
    if (stockValuationStatus === 'ready' && !(s > 10)) return false;
    if (stockValuationStatus === 'low' && !(s > 0 && s <= 10)) return false;
    if (stockValuationStatus === 'empty' && !(s <= 0)) return false;
    if (stockValuationSearchQuery) {
      const q = stockValuationSearchQuery;
      if (!((i.name || '').toLowerCase().includes(q) || (i.code || '').toLowerCase().includes(q))) return false;
    }
    return true;
  });
}

function exportStockReport() {
  const list = getFilteredStockValuation();
  const rows = list.map(i => ({
    'Kode / Barcode': i.code, 'Nama Barang': i.name, 'Kategori': i.category_name || '-',
    'Satuan': i.unit_code || i.unit_name || '-', 'Stok': i.stock, 'Harga Modal': i.price_cost || 0,
    'Total Nilai Stok': i.total_cost_value || 0, 'Harga Eceran': i.price_retail || 0, 'Harga Grosir': i.price_wholesale || 0
  }));
  if (rows.length) rows.push({
    'Kode / Barcode': '', 'Nama Barang': 'TOTAL', 'Kategori': '', 'Satuan': '',
    'Stok': list.reduce((s, i) => s + (i.stock || 0), 0), 'Harga Modal': '',
    'Total Nilai Stok': list.reduce((s, i) => s + (i.total_cost_value || 0), 0), 'Harga Eceran': '', 'Harga Grosir': ''
  });
  exportToExcel(`Laporan_Stok_Valuasi_${fx.dateKey(new Date())}`, [{ name: 'Stok & Valuasi', rows }]);
}

// ---------- 4d. Buku Stok (Stock Card) ----------
let currentStockCardRows = [];
let currentStockCardItem = null;

loadStockCardReport = async function () {
  const select = document.getElementById('stock-card-item-select');
  const itemId = select.value;
  const tbody = document.getElementById('stock-card-table-body');
  const snapshotCard = document.getElementById('stock-card-product-snapshot');
  currentStockCardRows = [];
  currentStockCardItem = null;

  if (!itemId) {
    if (snapshotCard) snapshotCard.classList.add('hidden');
    tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Pilih barang di atas untuk melihat rincian riwayat buku stok.</td></tr>';
    return;
  }
  tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Memuat rincian histori buku stok...</td></tr>';

  try {
    const [list, items] = await Promise.all([dbService.getMutationsReport(), dbService.getItems()]);
    const filterType = document.querySelector('input[name="stock-card-filter-type"]:checked')?.value || 'all';
    const start = document.getElementById('stockcard-filter-start')?.value || '';
    const end = document.getElementById('stockcard-filter-end')?.value || '';
    const currentItem = items.find(x => String(x.id) === String(itemId));
    currentStockCardItem = currentItem;

    let totalIn = 0, totalOut = 0;
    const rows = [];
    list.forEach(m => {
      const mi = (m.items || []).find(x => String(x.item_id) === String(itemId));
      if (!mi) return;
      if (!fx.inRange(m.date, start, end)) return;
      if (mi.qty_change > 0) totalIn += mi.qty_change;
      if (mi.qty_change < 0) totalOut += Math.abs(mi.qty_change);
      if (filterType === 'incoming' && mi.qty_change <= 0) return;
      if (filterType === 'outgoing' && mi.qty_change >= 0) return;
      rows.push({ date: m.date, doc_number: m.doc_number, mutation_type: m.mutation_type, qty_before: mi.qty_before,
        qty_change: mi.qty_change, qty_after: mi.qty_after, description: m.description, reference_doc: m.reference_doc });
    });
    currentStockCardRows = rows;

    if (currentItem && snapshotCard) {
      snapshotCard.classList.remove('hidden');
      document.getElementById('snap-item-name').textContent = currentItem.name;
      document.getElementById('snap-item-code').textContent = currentItem.code;
      document.getElementById('snap-item-category').textContent = currentItem.category_name || 'Tanpa Kategori';
      document.getElementById('snap-item-unit').textContent = currentItem.unit_code || currentItem.unit_name || 'Satuan';
      document.getElementById('snap-current-stock').textContent = currentItem.stock;
      document.getElementById('snap-total-in').textContent = `+${totalIn}`;
      document.getElementById('snap-total-out').textContent = `-${totalOut}`;
    }

    tbody.innerHTML = '';
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Tidak ada catatan pergerakan stok untuk barang ini pada filter yang dipilih.</td></tr>';
      return;
    }
    rows.forEach(row => {
      const tr = document.createElement('tr');
      const sign = row.qty_change > 0 ? '+' : '';
      const color = row.qty_change > 0 ? '#059669' : row.qty_change < 0 ? '#dc2626' : '#64748b';
      const badge = row.mutation_type === 'GR' ? '<span class="badge-mutation GR">📥 GR</span>'
        : row.mutation_type === 'GI' ? '<span class="badge-mutation GI">📤 GI</span>' : '<span class="badge-mutation OPN">📋 OPN</span>';
      tr.innerHTML = `
        <td><span class="muted" style="font-size:0.85rem;">${fx.fmtDateTime(row.date)}</span></td>
        <td><button type="button" class="btn btn-outline btn-sm" onclick="viewMutationDetail('${row.doc_number}')" style="font-weight:700; padding: 2px 8px; font-size:0.8rem; font-family:monospace;">🔍 ${row.doc_number}</button></td>
        <td style="text-align:center;">${badge}</td>
        <td style="text-align:center;">${row.qty_before}</td>
        <td style="color:${color}; font-weight:700; text-align:center;">${sign}${row.qty_change}</td>
        <td style="text-align:center; font-weight:700;">${row.qty_after}</td>
        <td><span style="font-size:0.85rem;">${fx.esc(row.description || '-')}</span></td>
        <td>${row.reference_doc ? `<code>${row.reference_doc}</code>` : '<span class="muted">-</span>'}</td>`;
      tbody.appendChild(tr);
    });
    // viewMutationDetail membutuhkan currentMutationsList
    if (!currentMutationsList || currentMutationsList.length === 0) currentMutationsList = list;
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state-cell" style="color:var(--danger)">Gagal memuat rincian stok: ${fx.esc(err.message)}</td></tr>`;
  }
};

function exportStockCardReport() {
  if (!currentStockCardItem) { fx.toast('Pilih barang terlebih dahulu.', 'error'); return; }
  const it = currentStockCardItem;
  const rows = currentStockCardRows.map(r => ({
    'Tanggal': fx.fmtDateTime(r.date), 'No. Dokumen': r.doc_number, 'Tipe': r.mutation_type,
    'Stok Awal': r.qty_before, 'Perubahan': r.qty_change, 'Stok Akhir': r.qty_after,
    'Keterangan': r.description || '', 'Ref Dokumen': r.reference_doc || ''
  }));
  const info = [
    { 'Keterangan': 'Kode Barang', 'Nilai': it.code }, { 'Keterangan': 'Nama Barang', 'Nilai': it.name },
    { 'Keterangan': 'Kategori', 'Nilai': it.category_name || '-' }, { 'Keterangan': 'Stok Saat Ini', 'Nilai': it.stock },
    { 'Keterangan': 'Filter Tanggal', 'Nilai': `${document.getElementById('stockcard-filter-start')?.value || 'awal'} s/d ${document.getElementById('stockcard-filter-end')?.value || 'akhir'}` }
  ];
  exportToExcel(`Buku_Stok_${(it.code || 'barang').replace(/[^\w-]/g, '')}_${fx.dateKey(new Date())}`, [
    { name: 'Info Barang', rows: rows.length ? info : [] },
    { name: 'Buku Stok', rows }
  ]);
}

// ---------- 4e. Laporan Penjualan Staff ----------
let currentStaffTransactions = [];
let currentStaffDate = '';

loadStaffReports = async function () {
  const tbody = document.getElementById('staff-report-table-body');
  tbody.innerHTML = '<tr><td colspan="7" class="empty-state-cell">Memuat riwayat penjualan...</td></tr>';
  try {
    const dateInput = document.getElementById('staff-report-date');
    if (dateInput && !dateInput.value) dateInput.value = fx.dateKey(new Date());
    currentStaffDate = dateInput ? dateInput.value : fx.dateKey(new Date());
    const res = await dbService.getSalesReport('daily', currentStaffDate);
    currentStaffTransactions = res.transactions.filter(t => t.cashier_username === currentUser.username);
    renderStaffReportTable();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state-cell" style="color:var(--danger)">Gagal memuat: ${fx.esc(err.message)}</td></tr>`;
  }
};

function getFilteredStaffTransactions() {
  const status = document.getElementById('staff-filter-status')?.value || '';
  return currentStaffTransactions.filter(t => (!status || t.payment_status === status));
}

function renderStaffReportTable() {
  const tbody = document.getElementById('staff-report-table-body');
  const list = getFilteredStaffTransactions();
  let omset = 0, count = 0;
  list.forEach(t => { if (t.payment_status === 'lunas') { omset += t.total_price; count++; } });
  const elT = document.getElementById('staff-rep-trx-count'); if (elT) elT.textContent = count;
  const elO = document.getElementById('staff-rep-omset-val'); if (elO) elO.textContent = fx.rp(omset);

  tbody.innerHTML = '';
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state-cell">Belum ada transaksi yang sesuai filter pada tanggal ${currentStaffDate}.</td></tr>`;
    return;
  }
  list.forEach(t => {
    const tr = document.createElement('tr');
    const itemsStr = '<div class="report-item-list-inline">' + (t.items || []).map(it =>
      `<span class="report-item-pill"><span class="item-qty">${it.qty}x</span> ${fx.esc(it.name)}</span>`).join('') + '</div>';
    const time = new Date(t.date).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const rem = Math.max(0, (t.total_price || 0) - (t.amount_paid || 0));

    let statusBadge;
    if (t.cancel_status === 'approved') statusBadge = '<span class="badge-status danger">Disetujui Batal</span>';
    else if (t.cancel_status === 'rejected') statusBadge = '<span class="badge-status warning">Ditolak Batal</span>';
    else if (t.cancel_status === 'pending') statusBadge = '<span class="badge-status warning">Menunggu Approval</span>';
    else statusBadge = t.payment_status === 'lunas' ? '<span class="badge-status success">Lunas</span>'
      : t.payment_status === 'belum_lunas' ? `<span class="badge-status warning">Belum Lunas</span><div style="font-size:0.72rem; color:#b45309; margin-top:2px;">Sisa: ${fx.rp(rem)}</div>`
      : '<span class="badge-status danger">Batal</span>';

    const methodBadge = '<span class="method-pill cash"><span class="dot"></span> Tunai</span>';

    const reprintBtn = (t.payment_status === 'lunas' || t.payment_status === 'belum_lunas')
      ? `<button type="button" class="btn-reprint-row" onclick="reprintReceipt('${t.id}')" title="Cetak ulang struk">🖨️ Cetak Ulang</button>` : '';
    let cancelBtn = '';
    if (t.cancel_status === 'pending') cancelBtn = '<span class="badge-status warning" style="font-size:0.75rem;">Menunggu Approval</span>';
    else if (!t.cancel_status && t.payment_status === 'lunas')
      cancelBtn = `<button class="btn btn-danger btn-sm" onclick="requestCancelTransaction('${t.id}')" style="padding: 4px 10px; font-size:0.78rem; font-weight:600;">Minta Batal</button>`;

    tr.innerHTML = `
      <td><code>${t.doc_number}</code>${t.customer_name ? `<div style="font-size:0.74rem; color:var(--text-muted); margin-top:2px;">👤 ${fx.esc(t.customer_name)}</div>` : ''}</td>
      <td><span class="muted" style="font-size:0.85rem;">${time}</span></td>
      <td>${itemsStr}</td>
      <td style="text-align:center;">${methodBadge}</td>
      <td style="text-align:center;">${statusBadge}</td>
      <td style="text-align:right;"><strong>${fx.rp(t.total_price)}</strong></td>
      <td style="text-align:center;"><div style="display:flex; flex-direction:column; gap:4px; align-items:center;">${reprintBtn}${cancelBtn || (reprintBtn ? '' : '<span class="muted">-</span>')}</div></td>`;
    tbody.appendChild(tr);
  });
}

function exportStaffReport() {
  const list = getFilteredStaffTransactions();
  const header = list.map(t => ({
    'No. Transaksi': t.doc_number, 'Waktu': fx.fmtDateTime(t.date),
    'Pelanggan': t.customer_name || '-',
    'Kasir': fx.cleanCashier(t.cashier_name, t.cashier_username),
    'Metode': 'Tunai', 'Status': fx.statusLabel(t),
    'Total': t.total_price,
    'Dibayar': t.amount_paid,
    'Sisa Hutang': t.payment_status === 'belum_lunas' ? Math.max(0, t.total_price - t.amount_paid) : 0
  }));
  const detail = [];
  list.forEach(t => (t.items || []).forEach(it => detail.push({
    'No. Transaksi': t.doc_number, 'Kode Barang': it.code || '', 'Nama Barang': it.name || '',
    'Qty': it.qty, 'Harga': it.price, 'Subtotal': it.subtotal
  })));
  exportToExcel(`Laporan_Penjualan_${currentUser ? currentUser.username : 'staff'}_${currentStaffDate}`, [
    { name: 'Transaksi', rows: header }, { name: 'Detail Item', rows: detail }
  ]);
}

// =================================================================
// INIT EVENT LISTENERS
// =================================================================
document.addEventListener('DOMContentLoaded', () => {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };

  // 1. Reprint
  on('btn-reprint-last', 'click', () => {
    if (lastPrintedTrx) printReceiptNow(lastPrintedTrx, true);
  });
  updateReprintButton();

  // 1b. Rebind btn-checkout to our handleCheckout (supports hutang)
  const oldCheckout = document.getElementById('btn-checkout');
  if (oldCheckout) {
    const newCheckout = oldCheckout.cloneNode(true);
    oldCheckout.replaceWith(newCheckout);
    newCheckout.addEventListener('click', handleCheckout);
  }

  // 1c. Debt confirmation modal
  const closeDebtConf = () => { document.getElementById('modal-confirm-debt')?.classList.add('hidden'); pendingDebtCheckout = null; };
  on('btn-close-confirm-debt', 'click', closeDebtConf);
  on('btn-cancel-confirm-debt', 'click', closeDebtConf);
  on('btn-proceed-confirm-debt', 'click', async () => {
    if (!pendingDebtCheckout) return;
    const { pay } = pendingDebtCheckout;
    const customerName = document.getElementById('debt-conf-customer')?.value.trim() || '';
    closeDebtConf();
    await submitPosTransaction(pay, 'belum_lunas', customerName);
  });

  // 1d. Debts view & pay modal
  on('debt-filter-status', 'change', loadDebtsView);
  on('debt-filter-search', 'input', renderDebtsTable);
  on('btn-refresh-debts', 'click', loadDebtsView);
  on('btn-export-debts', 'click', exportDebtsReport);

  const closePayDebt = () => document.getElementById('modal-pay-debt')?.classList.add('hidden');
  on('btn-close-pay-debt', 'click', closePayDebt);
  on('btn-cancel-pay-debt', 'click', closePayDebt);
  on('form-pay-debt', 'submit', handlePayDebtSubmit);

  const payDebtAmtEl = document.getElementById('pay-debt-amount');
  if (payDebtAmtEl) {
    payDebtAmtEl.addEventListener('input', (e) => {
      const raw = e.target.value.replace(/\D/g, '');
      e.target.value = raw ? parseInt(raw, 10).toLocaleString('id-ID') : '';
    });
  }
  document.querySelectorAll('.debt-quick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!payDebtAmtEl || !currentPayDebtTrx) return;
      const val = parseInt(btn.dataset.value, 10) || 0;
      const cur = parseInt(payDebtAmtEl.value.replace(/\D/g, ''), 10) || 0;
      const rem = Math.max(0, currentPayDebtTrx.total_price - currentPayDebtTrx.amount_paid);
      const next = Math.min(rem, cur + val);
      payDebtAmtEl.value = next.toLocaleString('id-ID');
      payDebtAmtEl.focus();
    });
  });
  on('btn-debt-pay-full', 'click', () => {
    if (!payDebtAmtEl || !currentPayDebtTrx) return;
    const rem = Math.max(0, currentPayDebtTrx.total_price - currentPayDebtTrx.amount_paid);
    payDebtAmtEl.value = rem.toLocaleString('id-ID');
    payDebtAmtEl.focus();
  });

  // 2. Adjust combobox
  setupAdjustCombobox();

  // 3. Drafts
  on('btn-save-draft', 'click', handleSaveDraft);
  on('btn-open-drafts', 'click', openDraftsModal);
  on('btn-close-drafts', 'click', () => document.getElementById('modal-drafts').classList.add('hidden'));
  on('modal-drafts', 'click', (e) => { if (e.target.id === 'modal-drafts') e.target.classList.add('hidden'); });

  // 4a. Sales filters
  on('sales-report-period', 'change', (e) => {
    setTimeout(() => {
      const isRange = e.target.value === 'range';
      document.getElementById('sales-report-range-wrap').classList.toggle('hidden', !isRange);
      document.getElementById('sales-report-date-daily').classList.toggle('hidden', e.target.value !== 'daily');
      document.getElementById('sales-report-date-monthly').classList.toggle('hidden', e.target.value !== 'monthly');
    }, 0);
  });
  ['sales-filter-status', 'sales-filter-cashier'].forEach(id => on(id, 'change', renderSalesReportTable));
  on('sales-filter-search', 'input', renderSalesReportTable);
  on('btn-export-sales', 'click', exportSalesReport);

  // 4b. Mutations
  on('mutations-filter-start', 'change', () => filterAndRenderMutationsTable());
  on('mutations-filter-end', 'change', () => filterAndRenderMutationsTable());
  on('btn-reset-mutations-date', 'click', () => {
    document.getElementById('mutations-filter-start').value = '';
    document.getElementById('mutations-filter-end').value = '';
    filterAndRenderMutationsTable();
  });
  on('btn-export-mutations', 'click', exportMutationsReport);

  // 4c. Stock
  on('btn-export-stock', 'click', exportStockReport);

  // 4d. Stock card
  on('stockcard-filter-start', 'change', () => loadStockCardReport());
  on('stockcard-filter-end', 'change', () => loadStockCardReport());
  on('btn-reset-stockcard-date', 'click', () => {
    document.getElementById('stockcard-filter-start').value = '';
    document.getElementById('stockcard-filter-end').value = '';
    loadStockCardReport();
  });
  on('btn-export-stockcard', 'click', exportStockCardReport);

  // 4e. Staff
  on('staff-filter-status', 'change', renderStaffReportTable);
  on('btn-export-staff', 'click', exportStaffReport);

  // Jika sesi sudah login (auto-login), muat badge draft & hutang
  setTimeout(() => { refreshDraftCount(); refreshDebtBadge(); }, 1500);
});
