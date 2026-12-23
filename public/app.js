/* ==========================================================================
   APP.JS - Frontend Logic, POS Cart System, and Online API Service
   ========================================================================== */

// Config & State Management
let currentRole = 'staff'; // 'staff' | 'owner'
let currentUser = null; // { username, name, role }
let cart = []; // Array of { itemId, qty, priceType } -- priceType: 'auto' | 'retail' | 'wholesale'
let defaultPosPriceType = 'retail'; // 'retail' (Jual) | 'wholesale' (Grosir)
let allItems = []; // Loaded dynamically from server
let adjustCart = []; // Array of { id, code, name, qty }
let currentQrisTrx = null; // Active dynamic QRIS transaction awaiting payment
let qrisPollInterval = null; // Timer for checking QRIS status from Midtrans
let masterQrisConfig = null; // Cached master QRIS configuration from server

// POS View Mode & Filtering State
let posViewMode = localStorage.getItem('pos_view_mode') || 'table'; // 'table' | 'grid'
let posFilterStatus = 'all'; // 'all' | 'ready' | 'low' | 'empty' | 'wholesale'
let posSort = 'name_asc';

// Katalog View Filtering & Sorting State
let katalogFilterStatus = 'all'; // 'all' | 'ready' | 'low' | 'empty' | 'wholesale'
let katalogSort = 'name_asc';

// Master Data State
let allCategories = [];
let allUnits = [];
let allProduk = [];
let produkSearch = '';

// Image Upload Temporaries
let addItemImageBase64 = null;
let editItemImageBase64 = null;
let produkImageBase64 = null;

// Helper to compress image client-side to keep DB small (base64)
function compressImage(file, maxWidth = 200, maxHeight = 200, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }
        
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
}

// Online API Service Wrapper
const dbService = {
  async checkConnection() {
    try {
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 2000);
      
      const res = await fetch('/api/items', { signal: controller.signal });
      clearTimeout(id);
      
      if (res.ok) {
        document.getElementById('connection-status').className = 'status-bar server-mode';
        document.getElementById('status-text').textContent = 'Terhubung ke Server';
        return true;
      } else {
        throw new Error();
      }
    } catch (err) {
      document.getElementById('connection-status').className = 'status-bar local-mode'; // Berubah warna merah (danger) di CSS
      document.getElementById('status-text').textContent = 'Terputus dari Server! Jalankan perintah "node server.js"';
      return false;
    }
  },

  // API wrappers
  async getItems() {
    const res = await fetch('/api/items');
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal mengambil data barang');
    }
    return await res.json();
  },

  async createItem(itemData) {
    const res = await fetch('/api/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(itemData)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal menambahkan barang');
    }
    return await res.json();
  },

  async editPrices(itemId, priceData) {
    const res = await fetch(`/api/items/${itemId}/price`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(priceData)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal memperbarui harga');
    }
    return await res.json();
  },

  async adjustStock(adjustData) {
    const res = await fetch('/api/stock/adjust', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(adjustData)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal menyesuaikan stok');
    }
    return await res.json();
  },

  async processTransaction(trxData) {
    const res = await fetch('/api/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(trxData)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Transaksi gagal');
    }
    return await res.json();
  },

  async getSalesReport(period, date) {
    const res = await fetch(`/api/reports/sales?period=${period}&date=${date}`);
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal memuat laporan penjualan');
    }
    return await res.json();
  },

  async getMutationsReport() {
    const res = await fetch('/api/reports/mutations');
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal memuat laporan mutasi stok');
    }
    return await res.json();
  },

  async getStockReport() {
    const res = await fetch('/api/reports/stock');
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal memuat laporan stok');
    }
    return await res.json();
  },

  async confirmPayment(trxId) {
    const res = await fetch(`/api/transactions/${trxId}/pay`, {
      method: 'PUT'
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal mengonfirmasi pembayaran');
    }
    return await res.json();
  },

  async cancelTransaction(trxId) {
    const res = await fetch(`/api/transactions/${trxId}/cancel`, {
      method: 'POST'
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal membatalkan transaksi');
    }
    return await res.json();
  },

  async checkPaymentStatus(trxId) {
    const res = await fetch(`/api/transactions/${trxId}/status-check`);
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal memeriksa status pembayaran');
    }
    return await res.json();
  },

  async login(username, password) {
    const res = await fetch('/api/users/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal login');
    }
    return await res.json();
  },

  async getUsers() {
    const res = await fetch('/api/users');
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal mengambil data user');
    }
    return await res.json();
  },

  async createUser(userData) {
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(userData)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal menambahkan staff');
    }
    return await res.json();
  },

  async updateUser(username, userData) {
    const res = await fetch(`/api/users/${username}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(userData)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal memperbarui profil');
    }
    return await res.json();
  },

  async deleteUser(username) {
    const res = await fetch(`/api/users/${username}`, {
      method: 'DELETE'
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal menghapus staff');
    }
    return await res.json();
  },

  async requestCancel(trxId, reason = '') {
    const res = await fetch(`/api/transactions/${trxId}/request-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal mengajukan pembatalan');
    }
    return await res.json();
  },

  async getApprovals() {
    const res = await fetch('/api/approvals');
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal mengambil data persetujuan');
    }
    return await res.json();
  },

  async approveCancel(trxId, action) {
    const res = await fetch(`/api/transactions/${trxId}/approve-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Gagal memproses persetujuan');
    }
    return await res.json();
  },

  // ========== MASTER DATA: KATEGORI ==========
  async getCategories() {
    const res = await fetch('/api/categories');
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal ambil kategori'); }
    return await res.json();
  },
  async createCategory(data) {
    const res = await fetch('/api/categories', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal tambah kategori'); }
    return await res.json();
  },
  async updateCategory(id, data) {
    const res = await fetch(`/api/categories/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal update kategori'); }
    return await res.json();
  },
  async deleteCategory(id) {
    const res = await fetch(`/api/categories/${id}`, { method: 'DELETE' });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal hapus kategori'); }
    return await res.json();
  },

  // ========== MASTER DATA: SATUAN ==========
  async getUnits() {
    const res = await fetch('/api/units');
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal ambil satuan'); }
    return await res.json();
  },
  async createUnit(data) {
    const res = await fetch('/api/units', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal tambah satuan'); }
    return await res.json();
  },
  async updateUnit(id, data) {
    const res = await fetch(`/api/units/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal update satuan'); }
    return await res.json();
  },
  async deleteUnit(id) {
    const res = await fetch(`/api/units/${id}`, { method: 'DELETE' });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal hapus satuan'); }
    return await res.json();
  },

  // ========== MASTER DATA: PRODUK (full CRUD + scan) ==========
  async getItemByBarcode(barcode) {
    const res = await fetch(`/api/items/barcode/${encodeURIComponent(barcode)}`);
    if (!res.ok) { const err = await res.json(); throw Object.assign(new Error(err.error || 'Tidak ditemukan'), { status: res.status }); }
    return await res.json();
  },
  async deleteItem(itemId) {
    const res = await fetch(`/api/items/${itemId}`, { method: 'DELETE' });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal hapus produk'); }
    return await res.json();
  },
  async scanUpdateStock(data) {
    const res = await fetch('/api/items/scan-update', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (!res.ok) { const err = await res.json(); throw Object.assign(new Error(err.error || 'Gagal update stok'), { not_found: err.not_found, code: err.code }); }
    return await res.json();
  },
  async createItemsBatch(data) {
    const res = await fetch('/api/items/batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    if (!res.ok) { const err = await res.json(); throw new Error(err.error || 'Gagal menyimpan daftar barang'); }
    return await res.json();
  },

  // ========== MASTER DATA: QRIS (Single Store Configuration) ==========
  async getQrisMaster() {
    const res = await fetch('/api/qris');
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal memuat Master QRIS');
    }
    return await res.json();
  },
  async saveQrisMaster(data) {
    const res = await fetch('/api/qris', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal menyimpan Master QRIS');
    }
    return await res.json();
  }
};

// ==========================================
// INITIALIZATION & LOGIN
// ==========================================
document.addEventListener('DOMContentLoaded', async () => {
  // Check network/database mode
  const isConnected = await dbService.checkConnection();
  
  // Check for existing session in localStorage
  const savedSession = localStorage.getItem('toko_inayah_session');
  if (savedSession) {
    try {
      const user = JSON.parse(savedSession);
      currentUser = user;
      currentRole = user.role;
      
      // Set UI Role badges
      const badge = document.getElementById('user-role-badge');
      badge.className = `role-badge ${user.role}`;
      badge.textContent = user.role === 'owner' ? 'Owner' : user.name;
      updateTopHeaderUser();
      
      // Toggle visible elements based on roles
      const ownerItems = document.querySelectorAll('.owner-only');
      ownerItems.forEach(el => {
        if (user.role === 'owner') {
          el.classList.remove('hidden');
        } else {
          el.classList.add('hidden');
        }
      });

      const staffItems = document.querySelectorAll('.staff-only');
      staffItems.forEach(el => {
        if (user.role !== 'owner') {
          el.classList.remove('hidden');
        } else {
          el.classList.add('hidden');
        }
      });
      
      // Switch view
      document.getElementById('login-container').classList.add('hidden');
      document.getElementById('app-container').classList.remove('hidden');
      switchView('view-pos');
    } catch (e) {
      console.error('Invalid session data', e);
      localStorage.removeItem('toko_inayah_session');
    }
  }

  // Set default filter tanggal harian (hari ini)
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('sales-report-date-daily').value = today;
  document.getElementById('sales-report-date-monthly').value = today.substring(0, 7);
  document.getElementById('staff-report-date').value = today;

  // Setup Event Listeners
  setupEventListeners();
  
  // Load Catalog Barang Awal jika terhubung
  if (isConnected) {
    await loadCatalog();
  }

  // Cek koneksi secara berkala setiap 5 detik
  setInterval(async () => {
    await dbService.checkConnection();
  }, 5000);
});

// Event Listeners Setup
function setupEventListeners() {
  // Login Action
  document.getElementById('btn-login').addEventListener('click', handleLogin);
  
  const handleEnterKey = (e) => {
    if (e.key === 'Enter') handleLogin();
  };
  const loginUserEl = document.getElementById('login-username');
  const loginPassEl = document.getElementById('login-password');
  if (loginUserEl) loginUserEl.addEventListener('keypress', handleEnterKey);
  if (loginPassEl) loginPassEl.addEventListener('keypress', handleEnterKey);

  // Logout Action
  document.getElementById('btn-logout').addEventListener('click', handleLogout);

  // Navigation Menus
  const navItems = document.querySelectorAll('.nav-item');
  navItems.forEach(item => {
    item.addEventListener('click', () => {
      navItems.forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      switchView(item.dataset.target);
    });
  });

  // Sidebar Toggle (Buka/Tutup)
  const sidebarNav = document.getElementById('sidebar-nav');
  const btnSidebarToggle = document.getElementById('btn-sidebar-toggle');
  
  // Restore sidebar state from localStorage
  const sidebarCollapsed = localStorage.getItem('sidebar_collapsed') === 'true';
  if (sidebarCollapsed) {
    sidebarNav.classList.add('collapsed');
    if (btnSidebarToggle) btnSidebarToggle.textContent = '▶';
  }
  
  if (btnSidebarToggle) {
    btnSidebarToggle.addEventListener('click', () => {
      const isCollapsed = sidebarNav.classList.toggle('collapsed');
      btnSidebarToggle.textContent = isCollapsed ? '▶' : '☰';
      localStorage.setItem('sidebar_collapsed', isCollapsed);
    });
  }

  // (POS Search Bar is handled by unified controller below)

  // Filter Chips Status Stok
  const filterChips = document.querySelectorAll('#pos-filter-chips .filter-chip');
  filterChips.forEach(chip => {
    chip.addEventListener('click', () => {
      filterChips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      posFilterStatus = chip.dataset.filter;
      filterCatalog();
    });
  });

  // Sort Dropdown
  const sortSelect = document.getElementById('pos-sort-select');
  if (sortSelect) {
    sortSelect.addEventListener('change', (e) => {
      posSort = e.target.value;
      filterCatalog();
    });
  }

  // View Mode Switcher (Tabel vs Grid)
  const btnViewTable = document.getElementById('btn-view-table');
  const btnViewGrid = document.getElementById('btn-view-grid');
  if (btnViewTable) {
    btnViewTable.addEventListener('click', () => switchPosViewMode('table'));
  }
  if (btnViewGrid) {
    btnViewGrid.addEventListener('click', () => switchPosViewMode('grid'));
  }

  
  // Mobile drawer toggle
  const btnMobileMenu = document.getElementById('btn-mobile-menu-toggle');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  if (btnMobileMenu && sidebarNav && sidebarBackdrop) {
    btnMobileMenu.addEventListener('click', () => {
      sidebarNav.classList.toggle('drawer-open');
      sidebarBackdrop.classList.toggle('hidden');
    });
    sidebarBackdrop.addEventListener('click', () => {
      sidebarNav.classList.remove('drawer-open');
      sidebarBackdrop.classList.add('hidden');
    });
  }

  // Close drawer when nav item clicked on mobile
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => {
      if (window.innerWidth <= 1024 && sidebarNav && sidebarBackdrop) {
        sidebarNav.classList.remove('drawer-open');
        sidebarBackdrop.classList.add('hidden');
      }
    });
  });

  // Mobile Goto Pay Button
  const btnMobileGotoPay = document.getElementById('btn-mobile-goto-pay');
  if (btnMobileGotoPay) {
    btnMobileGotoPay.addEventListener('click', () => {
      const panel = document.getElementById('pos-payment-panel');
      if (panel) panel.scrollIntoView({ behavior: 'smooth' });
    });
  }

  // Unified Search Bar, Autocomplete & Barcode Scanner Controller
  const posSearchInput = document.getElementById('pos-search');
  const btnClearSearch = document.getElementById('btn-clear-search');

  if (posSearchInput) {
    posSearchInput.addEventListener('input', () => {
      handlePosSearchInput();
      filterCatalog();
    });

    posSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const query = posSearchInput.value.trim().toLowerCase();
        if (!query) return;

        // 1. Cek kode barcode persis
        const exactMatch = allItems.find(i => i.code && i.code.toLowerCase() === query);
        if (exactMatch) {
          handleSelectPosProduct(exactMatch.id);
          return;
        }

        // 2. Cek kecocokan nama atau kode dari filter
        const matched = allItems.filter(i => {
          const n = i.name ? i.name.toLowerCase() : '';
          const c = i.code ? i.code.toLowerCase() : '';
          return n.includes(query) || c.includes(query);
        });

        if (matched.length > 0) {
          const available = matched.find(m => m.stock > 0) || matched[0];
          handleSelectPosProduct(available.id);
        } else {
          alert('Produk tidak ditemukan!');
        }
      } else if (e.key === 'Escape') {
        const dd = document.getElementById('pos-search-dropdown');
        if (dd) {
          dd.classList.add('hidden');
          dd.innerHTML = '';
        }
        posSearchInput.value = '';
        if (btnClearSearch) btnClearSearch.classList.add('hidden');
      }
    });
  }

  if (btnClearSearch) {
    btnClearSearch.addEventListener('click', () => {
      if (posSearchInput) {
        posSearchInput.value = '';
        posSearchInput.focus();
      }
      const dd = document.getElementById('pos-search-dropdown');
      if (dd) {
        dd.classList.add('hidden');
        dd.innerHTML = '';
      }
      btnClearSearch.classList.add('hidden');
      const typingIndicator = document.getElementById('search-typing-indicator');
      if (typingIndicator) typingIndicator.classList.add('hidden');
      const shortcutBadge = document.getElementById('search-shortcut-badge');
      if (shortcutBadge) shortcutBadge.classList.remove('hidden');
      const scanIcon = document.getElementById('barcode-scan-icon');
      if (scanIcon) scanIcon.style.color = '#64748b';
      filterCatalog();
    });
  }

  // Close dropdown on click outside
  document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('pos-search-dropdown');
    const searchContainer = document.querySelector('.pos-search-box-wrapper');
    if (dropdown && searchContainer && !searchContainer.contains(e.target)) {
      dropdown.classList.add('hidden');
      dropdown.innerHTML = '';
    }
  });

  // Keyboard shortcut F1 to search
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F1') {
      e.preventDefault();
      const s = document.getElementById('pos-search');
      if (s) {
        s.focus();
        s.select();
      }
    } else if (e.key === 'Enter') {
      // If pressing enter while outside input or in payment-received, and checkout is enabled
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.id === 'payment-received' || activeEl.tagName === 'BODY' || activeEl.id === 'btn-checkout')) {
        const btnCheckout = document.getElementById('btn-checkout');
        if (btnCheckout && !btnCheckout.disabled && cart.length > 0) {
          e.preventDefault();
          handleCheckout();
        }
      }
    }
  });

  // Payment Method Selection Click handler for .btn-payment-method
  document.querySelectorAll('.btn-payment-method').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-payment-method').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      const method = btn.dataset.method || 'cash';
      const radio = document.querySelector(`input[name="pos-payment-method"][value="${method}"]`);
      if (radio) radio.checked = true;

      const cashForm = document.getElementById('cash-payment-form');
      const qrisForm = document.getElementById('qris-payment-form');
      const otherForm = document.getElementById('other-payment-form');

      if (method === 'cash') {
        if (cashForm) cashForm.classList.remove('hidden');
        if (qrisForm) qrisForm.classList.add('hidden');
        if (otherForm) otherForm.classList.add('hidden');
      } else if (method === 'qris') {
        if (cashForm) cashForm.classList.add('hidden');
        if (qrisForm) qrisForm.classList.remove('hidden');
        if (otherForm) otherForm.classList.add('hidden');
      } else {
        if (cashForm) cashForm.classList.add('hidden');
        if (qrisForm) qrisForm.classList.add('hidden');
        if (otherForm) otherForm.classList.remove('hidden');
        const bannerText = document.getElementById('other-method-banner-text');
        if (bannerText) {
          bannerText.textContent = `Pembayaran ${btn.querySelector('.method-name')?.textContent || method} dicatat dan struk dicetak`;
        }
      }
      calculateChange();
    });
  });

  updateTopHeaderUser();

// Set initial view mode
  switchPosViewMode(posViewMode);

  // Clear Cart (Safe check)
  const btnClearCart = document.getElementById('btn-clear-cart');
  if (btnClearCart) {
    btnClearCart.addEventListener('click', () => {
      if (cart.length > 0) {
        if (confirm('Kosongkan semua barang di keranjang?')) {
          cart = [];
          setDefaultPosPriceType('retail');
          updateCartUI();
        }
      }
    });
  }

  // Quick Cash Buttons (+10k, +20k, +50k, +100k)
  const quickCashBtns = document.querySelectorAll('.quick-cash-btn:not(#btn-cash-exact)');
  quickCashBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const val = parseInt(btn.dataset.value, 10);
      const input = document.getElementById('payment-received');
      if (isNaN(val) || !input) return;
      
      const raw = input.value.replace(/\D/g, '');
      let currentVal = parseInt(raw, 10) || 0;
      const nextVal = currentVal + val;
      input.value = nextVal.toLocaleString('id-ID');
      calculateChange();
      input.focus();
    });
  });

  // Exact Cash Button (Uang Pas)
  const btnCashExact = document.getElementById('btn-cash-exact');
  if (btnCashExact) {
    btnCashExact.addEventListener('click', (e) => {
      e.preventDefault();
      const total = getCartGrandTotal();
      const input = document.getElementById('payment-received');
      if (input) {
        input.value = total > 0 ? total.toLocaleString('id-ID') : '0';
        calculateChange();
        input.focus();
      }
    });
  }

  // Payment Input with Live Thousand Separator Formatting
  const payInput = document.getElementById('payment-received');
  if (payInput) {
    payInput.addEventListener('input', (e) => {
      const raw = e.target.value.replace(/\D/g, '');
      if (raw) {
        const num = parseInt(raw, 10);
        e.target.value = num.toLocaleString('id-ID');
      } else {
        e.target.value = '';
      }
      calculateChange();
    });
  }

  // Process Checkout
  document.getElementById('btn-checkout').addEventListener('click', handleCheckout);

  // Payment Method Selection Toggle
  document.querySelectorAll('input[name="pos-payment-method"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const method = e.target.value;
      if (method === 'cash') {
        document.getElementById('cash-payment-form').classList.remove('hidden');
        document.getElementById('qris-payment-form').classList.add('hidden');
      } else {
        document.getElementById('cash-payment-form').classList.add('hidden');
        document.getElementById('qris-payment-form').classList.remove('hidden');
      }
      calculateChange();
    });
  });

  // QRIS Payment Modal Button Listeners
  const btnQrisConfirm = document.getElementById('btn-qris-confirm');
  if (btnQrisConfirm) btnQrisConfirm.addEventListener('click', handleQrisConfirm);
  const btnQrisCancel = document.getElementById('btn-qris-cancel');
  if (btnQrisCancel) btnQrisCancel.addEventListener('click', handleQrisCancel);

  // QRIS Modal close (X) button
  setupQrisModalCloseButton();

  // Owner Panel: Add Item modal toggles (optional fallback)
  const btnOpenAddModal = document.getElementById('btn-open-add-modal');
  if (btnOpenAddModal) {
    btnOpenAddModal.addEventListener('click', () => {
      const m = document.getElementById('modal-add-item');
      if (m) m.classList.remove('hidden');
      const c = document.getElementById('add-item-code');
      if (c) c.focus();
    });
  }
  const btnCloseAddModal = document.getElementById('btn-close-add-modal');
  if (btnCloseAddModal) {
    btnCloseAddModal.addEventListener('click', () => {
      const m = document.getElementById('modal-add-item');
      if (m) m.classList.add('hidden');
    });
  }
  const btnCancelAdd = document.getElementById('btn-cancel-add');
  if (btnCancelAdd) {
    btnCancelAdd.addEventListener('click', () => {
      const m = document.getElementById('modal-add-item');
      if (m) m.classList.add('hidden');
    });
  }
  const formAddItem = document.getElementById('form-add-item');
  if (formAddItem) formAddItem.addEventListener('submit', handleAddItem);

  // Owner Panel: Edit Price modal toggles
  const btnCloseEditModal = document.getElementById('btn-close-edit-modal');
  if (btnCloseEditModal) {
    btnCloseEditModal.addEventListener('click', () => {
      const m = document.getElementById('modal-edit-price');
      if (m) m.classList.add('hidden');
    });
  }
  const btnCancelEdit = document.getElementById('btn-cancel-edit');
  if (btnCancelEdit) {
    btnCancelEdit.addEventListener('click', () => {
      const m = document.getElementById('modal-edit-price');
      if (m) m.classList.add('hidden');
    });
  }
  const formEditPrice = document.getElementById('form-edit-price');
  if (formEditPrice) formEditPrice.addEventListener('submit', handleSavePrices);

  // Mutation Detail Modal close toggle
  const btnCloseMutModal = document.getElementById('btn-close-mutation-modal');
  const btnCloseMutModalFooter = document.getElementById('btn-close-mutation-modal-footer');
  const hideMutModal = () => {
    const m = document.getElementById('modal-mutation-detail');
    if (m) m.classList.add('hidden');
  };
  if (btnCloseMutModal) btnCloseMutModal.addEventListener('click', hideMutModal);
  if (btnCloseMutModalFooter) btnCloseMutModalFooter.addEventListener('click', hideMutModal);

  // Quick Item History Modal close & actions
  const btnCloseHistModal = document.getElementById('btn-close-item-history-modal');
  const btnCloseHistFooter = document.getElementById('btn-close-item-history-footer');
  const hideHistModal = () => {
    const m = document.getElementById('modal-item-history');
    if (m) m.classList.add('hidden');
  };
  if (btnCloseHistModal) btnCloseHistModal.addEventListener('click', hideHistModal);
  if (btnCloseHistFooter) btnCloseHistFooter.addEventListener('click', hideHistModal);

  document.querySelectorAll('input[name="qh-filter-type"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (typeof renderQuickHistoryData === 'function') renderQuickHistoryData();
    });
  });

  const btnGotoFullStockCard = document.getElementById('btn-goto-full-stock-card');
  if (btnGotoFullStockCard) {
    btnGotoFullStockCard.addEventListener('click', () => {
      hideHistModal();
      if (currentQuickHistoryItemId) {
        // Pindah ke menu Laporan Owner
        switchView('view-reports');
        if (typeof window.selectItemInStockCard === 'function') {
          window.selectItemInStockCard(currentQuickHistoryItemId);
        }
      }
    });
  }

  // Owner Panel: Adjust Stock
  document.getElementById('form-stock-adjust').addEventListener('submit', handleSaveStockAdjustment);
  document.getElementById('adjust-item-select').addEventListener('change', (e) => {
    const itemId = e.target.value;
    const info = document.getElementById('adjust-current-stock-info');
    if (!itemId) {
      info.textContent = '';
      return;
    }
    const item = allItems.find(i => String(i.id) === String(itemId));
    if (item) {
      info.innerHTML = `Stok komputer saat ini: <strong style="color:var(--success)">${item.stock} pcs</strong> | Harga Modal: <strong>Rp ${(item.price_cost||0).toLocaleString('id-ID')}</strong>`;
    }
  });

  // Button Tambah ke List Adjust
  const btnAddToAdjust = document.getElementById('btn-add-to-adjust-list');
  if (btnAddToAdjust) {
    btnAddToAdjust.addEventListener('click', async () => {
      const select = document.getElementById('adjust-item-select');
      const itemId = select ? select.value : '';
      const qtyInput = document.getElementById('adjust-qty').value.trim();
      const qty = parseInt(qtyInput);

      if (!itemId) {
        alert('Harap pilih barang terlebih dahulu!');
        const scanInp = document.getElementById('adjust-barcode-scan');
        if (scanInp) scanInp.focus();
        return;
      }
      if (isNaN(qty)) {
        alert('Kuantitas tidak valid!');
        document.getElementById('adjust-qty').focus();
        return;
      }

      const typeRadio = document.querySelector('input[name="adjust-type"]:checked');
      const type = typeRadio ? typeRadio.value : 'GR';
      if ((type === 'GR' || type === 'GI') && qty <= 0) {
        alert('Kuantitas penyesuaian (GR/GI) harus lebih besar dari 0!');
        document.getElementById('adjust-qty').focus();
        return;
      }
      if (type === 'OPN' && qty < 0) {
        alert('Kuantitas opname tidak boleh kurang dari 0!');
        document.getElementById('adjust-qty').focus();
        return;
      }

      // Pastikan allItems terisi
      if (!allItems || allItems.length === 0) {
        try { allItems = await dbService.getItems(); } catch(e) {}
      }

      let item = allItems.find(i => String(i.id) === String(itemId));
      if (!item) {
        try {
          const fresh = await dbService.getItems();
          allItems = fresh;
          item = allItems.find(i => String(i.id) === String(itemId));
        } catch(e) {}
      }

      if (!item) {
        alert('Barang tidak ditemukan di katalog!');
        return;
      }

      // Cek jika sudah ada di list
      const existingIndex = adjustCart.findIndex(c => String(c.id) === String(item.id));
      if (existingIndex !== -1) {
        adjustCart[existingIndex].qty = qty;
      } else {
        adjustCart.push({
          id: item.id,
          code: item.code,
          name: item.name,
          qty: qty
        });
      }

      // Reset input barang
      document.getElementById('adjust-item-select').value = '';
      document.getElementById('adjust-qty').value = '';
      document.getElementById('adjust-current-stock-info').textContent = '';
      document.getElementById('adjust-barcode-scan').value = '';

      renderAdjustCartUI();

      // Kembalikan fokus ke scan barcode untuk barang berikutnya
      const scanInput = document.getElementById('adjust-barcode-scan');
      if (scanInput) scanInput.focus();
    });
  }

  // Listen mutation radio buttons to dynamically change label
  document.querySelectorAll('input[name="adjust-type"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const type = e.target.value;
      const label = document.getElementById('label-adjust-qty');
      const thHeader = document.getElementById('th-adjust-qty-header');
      if (type === 'GR') {
        label.textContent = 'Kuantitas Masuk';
        document.getElementById('adjust-qty').placeholder = 'Masukkan kuantitas...';
        if (thHeader) thHeader.textContent = 'Kuantitas Tambah';
      } else if (type === 'GI') {
        label.textContent = 'Kuantitas Keluar';
        document.getElementById('adjust-qty').placeholder = 'Masukkan kuantitas...';
        if (thHeader) thHeader.textContent = 'Kuantitas Keluar';
      } else if (type === 'OPN') {
        label.textContent = 'Stok Fisik Baru (Hasil Opname)';
        document.getElementById('adjust-qty').placeholder = 'Ketik total stok di rak...';
        if (thHeader) thHeader.textContent = 'Stok Fisik Baru';
      }
    });
  });

  // Report Owner Tab Buttons
  const reportTabBtns = document.querySelectorAll('.report-tab-btn');
  reportTabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      reportTabBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      const target = btn.dataset.report;
      // Hide all panels
      document.querySelectorAll('.report-panel').forEach(p => p.classList.add('hidden'));
      
      if (target === 'sales') {
        document.getElementById('report-sales-panel').classList.remove('hidden');
        loadSalesReport();
      } else if (target === 'mutations') {
        document.getElementById('report-mutations-panel').classList.remove('hidden');
        loadMutationsReport();
      } else if (target === 'available-stock') {
        document.getElementById('report-available-stock-panel').classList.remove('hidden');
        loadStockValuationReport();
      } else if (target === 'stock-card') {
        document.getElementById('report-stock-card-panel').classList.remove('hidden');
        loadStockCardItemsDropdown();
      }
    });
  });

  // Report Actions
  document.getElementById('btn-load-sales-report').addEventListener('click', loadSalesReport);
  document.getElementById('btn-refresh-mutations').addEventListener('click', loadMutationsReport);
  document.getElementById('btn-refresh-stock-valuation').addEventListener('click', loadStockValuationReport);

  // Stock Card dropdown and filter change listeners
  document.getElementById('stock-card-item-select').addEventListener('change', loadStockCardReport);
  document.querySelectorAll('input[name="stock-card-filter-type"]').forEach(radio => {
    radio.addEventListener('change', loadStockCardReport);
  });

  // Period Laporan Penjualan date input changer
  document.getElementById('sales-report-period').addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === 'daily') {
      document.getElementById('sales-report-date-daily').classList.remove('hidden');
      document.getElementById('sales-report-date-monthly').classList.add('hidden');
    } else {
      document.getElementById('sales-report-date-daily').classList.add('hidden');
      document.getElementById('sales-report-date-monthly').classList.remove('hidden');
    }
  });

  // (Barcode scanner listener is handled in unified pos-search controller)

  // Barcode scanner listener on Adjust Stock view (Enter key triggers select match)
  const adjustScanInput = document.getElementById('adjust-barcode-scan');
  if (adjustScanInput) {
    adjustScanInput.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const barcode = e.target.value.trim();
        if (!barcode) return;
        
        if (!allItems || allItems.length === 0) {
          try { allItems = await dbService.getItems(); } catch(err) {}
        }

        let matched = allItems.find(item => item.code && item.code.trim().toLowerCase() === barcode.toLowerCase());
        
        // If not found in memory, try fetching directly from API
        if (!matched) {
          try {
            matched = await dbService.getItemByBarcode(barcode);
            if (matched && !allItems.some(i => String(i.id) === String(matched.id))) {
              allItems.push(matched);
              const select = document.getElementById('adjust-item-select');
              const opt = document.createElement('option');
              opt.value = matched.id;
              opt.textContent = `${matched.name} (${matched.code})`;
              select.appendChild(opt);
            }
          } catch(err) {
            matched = null;
          }
        }

        if (matched) {
          const select = document.getElementById('adjust-item-select');
          select.value = matched.id;
          
          const event = new Event('change');
          select.dispatchEvent(event);
          
          adjustScanInput.value = '';
          const qtyField = document.getElementById('adjust-qty');
          if (qtyField) {
            qtyField.focus();
            qtyField.select();
          }
        } else {
          alert(`Barang dengan barcode "${barcode}" tidak ditemukan di database!`);
        }
      }
    });
  }

  // Enter on adjust-qty automatically clicks "+ Tambah ke List"
  const adjustQtyInput = document.getElementById('adjust-qty');
  if (adjustQtyInput) {
    adjustQtyInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const btnAdd = document.getElementById('btn-add-to-adjust-list');
        if (btnAdd) btnAdd.click();
      }
    });
  }

  const addItemImg = document.getElementById('add-item-image');
  if (addItemImg) {
    addItemImg.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      const container = document.getElementById('add-image-preview-container');
      if (container) container.innerHTML = '';
      if (!file) {
        addItemImageBase64 = null;
        return;
      }
      try {
        addItemImageBase64 = await compressImage(file);
        if (container) container.innerHTML = `<img src="${addItemImageBase64}" class="image-upload-preview">`;
      } catch (err) {
        console.error(err);
      }
    });
  }

  const editItemImg = document.getElementById('edit-item-image');
  if (editItemImg) {
    editItemImg.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      const container = document.getElementById('edit-image-preview-container');
      if (container) container.innerHTML = '';
      if (!file) {
        editItemImageBase64 = null;
        return;
      }
      try {
        editItemImageBase64 = await compressImage(file);
        if (container) container.innerHTML = `<img src="${editItemImageBase64}" class="image-upload-preview">`;
      } catch (err) {
        console.error(err);
      }
    });
  }

  const refreshStaffReportBtn = document.getElementById('btn-refresh-staff-report');
  if (refreshStaffReportBtn) {
    refreshStaffReportBtn.addEventListener('click', loadStaffReports);
  }

  const staffReportDateEl = document.getElementById('staff-report-date');
  if (staffReportDateEl) {
    staffReportDateEl.addEventListener('change', loadStaffReports);
  }

  setupStaffEventListeners();
  setupProfileEventListeners();
  setupMasterDataEventListeners();
}

// ==========================================
// VIEWS & AUTH LOGIC
// ==========================================
// Helper to hash password using SHA-256 (Pure JS - works on HTTP & HTTPS)
async function sha256(message) {
  // Gunakan crypto.subtle jika tersedia (HTTPS/localhost)
  if (window.crypto && window.crypto.subtle) {
    const msgBuffer = new TextEncoder().encode(message);
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', msgBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback: Pure JS SHA-256 (untuk HTTP biasa)
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = message.length * 8;
  let hash = [];
  let k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  message += '\x80';
  while (message.length % 64 - 56) message += '\x00';
  for (let i = 0; i < message.length; i++) {
    const j = message.charCodeAt(i);
    if (j >> 8) return '';
    words[i >> 2] |= j << ((3 - i) % 4) * 8;
  }
  words[words.length] = ((asciiBitLength / maxWord) | 0);
  words[words.length] = (asciiBitLength | 0);
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, j += 16);
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 = hash[7]
        + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25))
        + ((e & hash[5]) ^ (~e & hash[6]))
        + k[i]
        + (w[i] = (i < 16) ? w[i] : (
          w[i - 16]
          + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3))
          + w[i - 7]
          + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
        ) | 0);
      const temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22))
        + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
      hash.length = 8;
    }
    hash = hash.map((val, i) => (val + oldHash[i]) | 0);
  }
  hash.forEach(val => {
    for (let i = 7; i >= 0; i--) {
      result += ((val >>> (i * 4)) & 0xF).toString(16);
    }
  });
  return result;
}

async function handleLogin() {
  const usernameInput = document.getElementById('login-username').value.trim();
  const passwordInput = document.getElementById('login-password').value;

  if (!usernameInput || !passwordInput) {
    alert('Username dan password harus diisi!');
    return;
  }

  // Hash password input using SHA-256
  const passwordHash = await sha256(passwordInput);

  try {
    const user = await dbService.login(usernameInput, passwordHash);
    currentUser = user;
    currentRole = user.role;
    
    // Save session
    localStorage.setItem('toko_inayah_session', JSON.stringify(user));

    // Set UI Role badges
    const badge = document.getElementById('user-role-badge');
    badge.className = `role-badge ${user.role}`;
    badge.textContent = user.role === 'owner' ? 'Owner' : user.name;

    // Toggle visible elements based on roles
    const ownerItems = document.querySelectorAll('.owner-only');
    ownerItems.forEach(el => {
      if (user.role === 'owner') {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });

    const staffItems = document.querySelectorAll('.staff-only');
    staffItems.forEach(el => {
      if (user.role === 'staff') {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });

    // Switch View & Hide Login
    document.getElementById('login-container').classList.add('hidden');
    document.getElementById('app-container').classList.remove('hidden');
    
    // Reset navigation
    document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
    document.querySelector('.nav-item[data-target="view-pos"]').classList.add('active');
    updateTopHeaderUser();
    switchView('view-pos');
  } catch (err) {
    alert('Login gagal: ' + err.message);
  }
}

function handleLogout() {
  const conf = confirm('Apakah Anda yakin ingin logout?');
  if (conf) {
    currentUser = null;
    currentRole = 'staff';
    localStorage.removeItem('toko_inayah_session');
    
    const loginUserEl = document.getElementById('login-username');
    const loginPassEl = document.getElementById('login-password');
    if (loginUserEl) loginUserEl.value = '';
    if (loginPassEl) loginPassEl.value = '';
    document.getElementById('app-container').classList.add('hidden');
    document.getElementById('login-container').classList.remove('hidden');
  }
}

function switchView(viewId) {
  // Hide all views
  document.querySelectorAll('.app-view').forEach(view => {
    view.classList.add('hidden');
  });

  // Show active view
  document.getElementById(viewId).classList.remove('hidden');

  // Trigger loads
  if (viewId === 'view-pos') {
    loadCatalog();
  } else if (viewId === 'view-items') {
    loadItemsTable();
  } else if (viewId === 'view-adjust') {
    loadAdjustItemsDropdown();
  } else if (viewId === 'view-reports') {
    loadSalesReport();
  } else if (viewId === 'view-staff') {
    loadStaffTable();
  } else if (viewId === 'view-profile') {
    loadProfileSettings();
  } else if (viewId === 'view-staff-reports') {
    loadStaffReports();
  } else if (viewId === 'view-approvals') {
    loadOwnerApprovals();
  } else if (viewId === 'view-master-kategori') {
    loadMasterKategori();
  } else if (viewId === 'view-master-satuan') {
    loadMasterSatuan();
  } else if (viewId === 'view-master-produk') {
    loadMasterProduk();
  } else if (viewId === 'view-master-qris') {
    loadMasterQris();
  }
}

// ==========================================
// CATALOG & CART BUSINESS LOGIC
// ==========================================
async function loadCatalog() {
  try {
    allItems = await dbService.getItems();
    updateFilterCounts();
    filterCatalog();
  } catch (err) {
    console.error('Error memuat katalog:', err);
  }
}

function updateFilterCounts() {
  const allCount = allItems.length;
  const readyCount = allItems.filter(i => i.stock > 0).length;
  const lowCount = allItems.filter(i => i.stock > 0 && i.stock <= 10).length;
  const emptyCount = allItems.filter(i => i.stock <= 0).length;
  const wholesaleCount = allItems.filter(i => i.price_wholesale > 0 && i.price_wholesale < i.price_retail).length;

  const elAll = document.getElementById('chip-count-all');
  const elReady = document.getElementById('chip-count-ready');
  const elLow = document.getElementById('chip-count-low');
  const elEmpty = document.getElementById('chip-count-empty');
  const elWholesale = document.getElementById('chip-count-wholesale');

  if (elAll) elAll.textContent = allCount;
  if (elReady) elReady.textContent = readyCount;
  if (elLow) elLow.textContent = lowCount;
  if (elEmpty) elEmpty.textContent = emptyCount;
  if (elWholesale) elWholesale.textContent = wholesaleCount;
}

function filterCatalog() {
  const searchEl = document.getElementById('pos-search');
  const queryText = (searchEl ? searchEl.value : '').trim().toLowerCase();

  // 1. Text Search Filter (name, barcode)
  let filtered = allItems.filter(item => {
    if (!queryText) return true;
    const matchName = item.name && item.name.toLowerCase().includes(queryText);
    const matchCode = item.code && item.code.toLowerCase().includes(queryText);
    return matchName || matchCode;
  });

  // 2. Status Chips Filter
  if (posFilterStatus === 'ready') {
    filtered = filtered.filter(i => i.stock > 0);
  } else if (posFilterStatus === 'low') {
    filtered = filtered.filter(i => i.stock > 0 && i.stock <= 10);
  } else if (posFilterStatus === 'empty') {
    filtered = filtered.filter(i => i.stock <= 0);
  } else if (posFilterStatus === 'wholesale') {
    filtered = filtered.filter(i => i.price_wholesale > 0 && i.price_wholesale < i.price_retail);
  }

  // 3. Sorting
  filtered.sort((a, b) => {
    switch (posSort) {
      case 'name_desc':
        return b.name.localeCompare(a.name);
      case 'stock_desc':
        return b.stock - a.stock;
      case 'stock_asc':
        return a.stock - b.stock;
      case 'price_asc':
        return a.price_retail - b.price_retail;
      case 'price_desc':
        return b.price_retail - a.price_retail;
      case 'name_asc':
      default:
        return a.name.localeCompare(b.name);
    }
  });

  // 4. Update Meta Info Text
  const infoEl = document.getElementById('pos-items-count-info');
  if (infoEl) {
    if (queryText || posFilterStatus !== 'all') {
      infoEl.textContent = `Menampilkan ${filtered.length} dari ${allItems.length} barang (difilter)`;
    } else {
      infoEl.textContent = `Menampilkan ${filtered.length} barang`;
    }
  }

  // 5. Render active view mode
  if (posViewMode === 'table') {
    renderCatalogTable(filtered);
  } else {
    renderCatalogGrid(filtered);
  }
}

function renderCatalogTable(items) {
  const tbody = document.getElementById('pos-items-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (items.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 40px 16px; color: var(--text-muted);">
          <div style="font-size: 2.2rem; margin-bottom: 8px;">🔍</div>
          <p style="font-weight: 600; margin: 0 0 6px 0; color: #fff; font-size: 1rem;">Barang tidak ditemukan</p>
          <span style="font-size: 0.82rem;">Coba sesuaikan kata kunci pencarian atau ganti filter status di atas.</span>
        </td>
      </tr>
    `;
    return;
  }

  items.forEach(item => {
    const tr = document.createElement('tr');
    const isOut = item.stock <= 0;
    const isLow = !isOut && item.stock <= 10;
    tr.className = `pos-item-row ${isOut ? 'out-of-stock' : ''}`;

    const thumbHtml = item.image 
      ? `<img src="${item.image}" class="pos-table-thumb" alt="${escapeHtml(item.name)}">`
      : `<div class="pos-table-thumb-placeholder">${escapeHtml(item.name.substring(0, 2))}</div>`;

    const wholesaleHtml = (item.price_wholesale > 0 && item.price_wholesale < item.price_retail)
      ? `<div class="pos-price-wholesale">Rp ${item.price_wholesale.toLocaleString('id-ID')}</div>
         <span class="pos-wholesale-min">Min. ${item.wholesale_min_qty || 12} pcs</span>`
      : `<span style="color: var(--text-muted); font-size: 0.8rem;">-</span>`;

    let stockBadge = '';
    if (isOut) {
      stockBadge = `<span class="stock-pill out-stock">Habis (0)</span>`;
    } else if (isLow) {
      stockBadge = `<span class="stock-pill low-stock">${item.stock} pcs</span>`;
    } else {
      stockBadge = `<span class="stock-pill in-stock">${item.stock} pcs</span>`;
    }

    tr.innerHTML = `
      <td style="text-align: center;">${thumbHtml}</td>
      <td><span class="pos-barcode-badge">${escapeHtml(item.code)}</span></td>
      <td>
        <div class="pos-item-title">${escapeHtml(item.name)}</div>
      </td>
      <td style="text-align: right;">
        <span class="pos-price-retail">Rp ${item.price_retail.toLocaleString('id-ID')}</span>
      </td>
      <td style="text-align: right;">
        ${wholesaleHtml}
      </td>
      <td style="text-align: center;">
        ${stockBadge}
      </td>
      <td style="text-align: center;">
        <button class="btn-add-pos-item" ${isOut ? 'disabled' : ''} title="${isOut ? 'Stok Habis' : 'Tambah ke Keranjang'}">
          ${isOut ? 'Habis' : '+ Tambah'}
        </button>
      </td>
    `;

    if (!isOut) {
      tr.addEventListener('click', () => {
        addToCart(item);
      });
    }

    tbody.appendChild(tr);
  });
}

function renderCatalogGrid(items) {
  const grid = document.getElementById('pos-items-grid');
  if (!grid) return;
  grid.innerHTML = '';

  if (items.length === 0) {
    grid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 40px 16px; color: var(--text-muted);">
        <div style="font-size: 2.2rem; margin-bottom: 8px;">🔍</div>
        <p style="font-weight: 600; margin: 0 0 6px 0; color: #fff; font-size: 1rem;">Barang tidak ditemukan</p>
        <span style="font-size: 0.82rem;">Coba sesuaikan kata kunci pencarian atau ganti filter status di atas.</span>
      </div>
    `;
    return;
  }

  items.forEach(item => {
    const card = document.createElement('article');
    const isOut = item.stock <= 0;
    card.className = `product-card ${isOut ? 'out-of-stock' : ''}`;
    
    const imgHtml = item.image 
      ? `<div class="product-card-img-wrapper"><img src="${item.image}" class="product-card-img" alt="${escapeHtml(item.name)}"></div>`
      : `<div class="product-card-img-wrapper"><div class="product-card-img-placeholder">${escapeHtml(item.name.substring(0, 2))}</div></div>`;

    card.innerHTML = `
      ${imgHtml}
      <div class="product-name">${escapeHtml(item.name)}</div>
      <div class="product-code">${escapeHtml(item.code)}</div>
      <div class="product-prices">
        <div class="price-row">
          <span class="price-label">Eceran:</span>
          <span class="price-val">Rp ${item.price_retail.toLocaleString('id-ID')}</span>
        </div>
        <div class="price-row">
          <span class="price-label">Grosir:</span>
          <span class="price-val wholesale">Rp ${item.price_wholesale.toLocaleString('id-ID')}</span>
        </div>
      </div>
      <div class="product-stock">
        <span>Stok:</span>
        <span class="stock-num">${isOut ? 'Habis' : item.stock + ' pcs'}</span>
      </div>
    `;

    if (!isOut) {
      card.addEventListener('click', () => addToCart(item));
    }
    grid.appendChild(card);
  });
}

function switchPosViewMode(mode) {
  posViewMode = mode;
  localStorage.setItem('pos_view_mode', mode);

  const btnTable = document.getElementById('btn-view-table');
  const btnGrid = document.getElementById('btn-view-grid');
  const tableContainer = document.getElementById('pos-table-view-container');
  const gridContainer = document.getElementById('pos-items-grid');

  if (mode === 'table') {
    if (btnTable) btnTable.classList.add('active');
    if (btnGrid) btnGrid.classList.remove('active');
    if (tableContainer) tableContainer.classList.remove('hidden');
    if (gridContainer) gridContainer.classList.add('hidden');
  } else {
    if (btnTable) btnTable.classList.remove('active');
    if (btnGrid) btnGrid.classList.add('active');
    if (tableContainer) tableContainer.classList.add('hidden');
    if (gridContainer) gridContainer.classList.remove('hidden');
  }

  filterCatalog();
}

function addToCart(item) {
  const hasWholesale = item.price_wholesale && Number(item.price_wholesale) > 0;
  const targetPriceType = (defaultPosPriceType === 'wholesale' && hasWholesale) ? 'wholesale' : 'retail';

  const existingIndex = cart.findIndex(c => String(c.itemId) === String(item.id));
  
  if (existingIndex !== -1) {
    const nextQty = cart[existingIndex].qty + 1;
    if (nextQty > item.stock) {
      alert(`Stok tidak cukup! Ketersediaan maksimal: ${item.stock} pcs`);
      return;
    }
    cart[existingIndex].qty = nextQty;
  } else {
    cart.push({
      itemId: item.id,
      qty: 1,
      priceType: targetPriceType
    });
  }

  updateCartUI();
  
  const grandTotalText = document.getElementById('cart-grand-total');
  if (grandTotalText) {
    grandTotalText.style.transform = 'scale(1.08)';
    setTimeout(() => grandTotalText.style.transform = 'scale(1)', 150);
  }
}

function updateCartUI() {
  const list = document.getElementById('cart-list');
  if (!list) return;
  list.innerHTML = '';

  const countBadge = document.getElementById('cart-item-count-badge');
  const totalQtyEl = document.getElementById('cart-total-qty');
  const subtotalEl = document.getElementById('cart-subtotal');
  const grandTotalEl = document.getElementById('cart-grand-total');
  const payInput = document.getElementById('payment-received');
  const changeText = document.getElementById('payment-change');
  const btnCheckout = document.getElementById('btn-checkout');
  const mobileBottomBar = document.getElementById('mobile-cart-bottom-bar');
  const mobileBarQty = document.getElementById('mobile-bar-qty');
  const mobileBarTotal = document.getElementById('mobile-bar-total');

  if (cart.length === 0) {
    list.innerHTML = `
      <tr>
        <td colspan="5" class="empty-cart-cell">
          <div class="empty-cart-box">
            <div class="empty-cart-icon">🛒</div>
            <p class="empty-cart-title">Belum ada produk di keranjang</p>
            <span class="empty-cart-desc">Scan barcode atau ketik nama produk pada kolom pencarian di atas.</span>
          </div>
        </td>
      </tr>
    `;
    if (countBadge) countBadge.textContent = '0 Pcs';
    if (totalQtyEl) totalQtyEl.textContent = '0 pcs';
    if (subtotalEl) subtotalEl.textContent = 'Rp 0';
    if (grandTotalEl) grandTotalEl.textContent = 'Rp 0';
    if (payInput) payInput.value = '';
    if (changeText) changeText.textContent = 'Rp 0';
    const changeBox = document.getElementById('change-info-box');
    if (changeBox) changeBox.className = 'change-display-row';
    if (btnCheckout) {
      btnCheckout.innerHTML = `
        <span class="checkout-btn-icon">🖨️</span>
        <span class="checkout-btn-text">Bayar & Cetak Struk</span>
        <span class="checkout-btn-shortcut">ENTER</span>
      `;
      btnCheckout.disabled = true;
    }
    if (mobileBottomBar) mobileBottomBar.classList.add('hidden');
    document.body.classList.remove('has-cart-items');
    return;
  }

  let totalQty = 0;
  let grandTotal = 0;

  cart.forEach(cartItem => {
    const item = allItems.find(i => String(i.id) === String(cartItem.itemId));
    if (!item) return;

    const hasWholesale = item.price_wholesale && Number(item.price_wholesale) > 0;
    const isWholesale = cartItem.priceType === 'wholesale' && hasWholesale;
    const currentPrice = isWholesale ? Number(item.price_wholesale) : Number(item.price_retail);

    const subtotal = currentPrice * cartItem.qty;
    totalQty += cartItem.qty;
    grandTotal += subtotal;

    const tr = document.createElement('tr');
    tr.className = 'cart-table-row';
    tr.innerHTML = `
      <td class="td-product">
        <div class="cart-product-cell">
          <span class="cart-product-name">${escapeHtml(item.name)}</span>
          <span class="cart-product-code">${escapeHtml(item.code)}</span>
        </div>
      </td>
      <td class="td-price">
        <div class="cart-price-cell">
          <div class="cart-price-toggle-group">
            <button type="button" class="btn-price-pill ${!isWholesale ? 'active' : ''}" 
              onclick="setCartPriceType('${item.id}', 'retail')" title="Harga Jual: Rp ${Number(item.price_retail).toLocaleString('id-ID')}">
              Jual
            </button>
            <button type="button" class="btn-price-pill ${isWholesale ? 'active' : ''} ${hasWholesale ? '' : 'disabled'}" 
              onclick="${hasWholesale ? `setCartPriceType('${item.id}', 'wholesale')` : `alert('Barang ini belum diatur harga grosirnya.')`}" 
              title="${hasWholesale ? `Harga Grosir: Rp ${Number(item.price_wholesale).toLocaleString('id-ID')}` : 'Harga grosir belum diatur'}">
              Grosir
            </button>
          </div>
          <span class="cart-unit-price ${isWholesale ? 'price-wholesale-highlight' : ''}">
            Rp ${currentPrice.toLocaleString('id-ID')}
            ${isWholesale ? '<span class="wholesale-tag">Grosir</span>' : ''}
          </span>
        </div>
      </td>
      <td class="td-qty">
        <div class="stepper-capsule">
          <button type="button" class="stepper-btn minus" onclick="adjustCartQty('${item.id}', -1)" title="Kurangi">−</button>
          <span class="stepper-qty-val">${cartItem.qty}</span>
          <button type="button" class="stepper-btn plus" onclick="adjustCartQty('${item.id}', 1)" title="Tambah">+</button>
        </div>
      </td>
      <td class="td-subtotal">
        <span class="cart-row-subtotal">Rp ${subtotal.toLocaleString('id-ID')}</span>
      </td>
      <td class="td-action">
        <button type="button" class="btn-trash-row" onclick="removeCartItem('${item.id}')" title="Hapus produk">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            <line x1="10" y1="11" x2="10" y2="17"></line>
            <line x1="14" y1="11" x2="14" y2="17"></line>
          </svg>
        </button>
      </td>
    `;
    list.appendChild(tr);
  });

  if (countBadge) countBadge.textContent = `${totalQty} Pcs`;
  if (totalQtyEl) totalQtyEl.textContent = `${totalQty} pcs`;
  if (subtotalEl) subtotalEl.textContent = `Rp ${grandTotal.toLocaleString('id-ID')}`;
  if (grandTotalEl) grandTotalEl.textContent = `Rp ${grandTotal.toLocaleString('id-ID')}`;

  // Mobile Bottom Bar
  if (mobileBottomBar) {
    mobileBottomBar.classList.remove('hidden');
    if (mobileBarQty) mobileBarQty.textContent = `${totalQty} Pcs`;
    if (mobileBarTotal) mobileBarTotal.textContent = `Rp ${grandTotal.toLocaleString('id-ID')}`;
    document.body.classList.add('has-cart-items');
  }

  if (btnCheckout) {
    btnCheckout.innerHTML = `
      <span class="checkout-btn-icon">🖨️</span>
      <span class="checkout-btn-text">Bayar & Cetak Struk</span>
      <span class="checkout-btn-shortcut">ENTER</span>
    `;
  }
  calculateChange();
}

window.removeCartItem = function(itemId) {
  cart = cart.filter(c => String(c.itemId) !== String(itemId));
  updateCartUI();
};

window.adjustCartQty = function(itemId, change) {
  const idx = cart.findIndex(c => String(c.itemId) === String(itemId));
  if (idx === -1) return;

  const item = allItems.find(i => String(i.id) === String(itemId));
  const targetQty = cart[idx].qty + change;

  if (targetQty <= 0) {
    removeCartItem(itemId);
    return;
  }

  if (item && targetQty > item.stock) {
    alert(`Stok terbatas! Maksimal stok di rak: ${item.stock} pcs`);
    return;
  }

  cart[idx].qty = targetQty;
  updateCartUI();
};

window.setDefaultPosPriceType = function(type) {
  defaultPosPriceType = type === 'wholesale' ? 'wholesale' : 'retail';

  const btnRetail = document.getElementById('btn-global-retail');
  const btnWholesale = document.getElementById('btn-global-wholesale');
  if (btnRetail && btnWholesale) {
    if (defaultPosPriceType === 'wholesale') {
      btnRetail.classList.remove('active');
      btnWholesale.classList.add('active');
    } else {
      btnRetail.classList.add('active');
      btnWholesale.classList.remove('active');
    }
  }

  // Update existing cart items to the new default price type
  if (cart.length > 0) {
    cart.forEach(c => {
      const item = allItems.find(i => String(i.id) === String(c.itemId));
      if (defaultPosPriceType === 'wholesale') {
        if (item && item.price_wholesale && Number(item.price_wholesale) > 0) {
          c.priceType = 'wholesale';
        }
      } else {
        c.priceType = 'retail';
      }
    });
    updateCartUI();
  }
};

window.setCartPriceType = function(itemId, type) {
  const idx = cart.findIndex(c => String(c.itemId) === String(itemId));
  if (idx === -1) return;

  const item = allItems.find(i => String(i.id) === String(itemId));
  if (type === 'wholesale' || type === 'grosir') {
    if (!item || !item.price_wholesale || Number(item.price_wholesale) <= 0) {
      alert(`Barang "${item ? item.name : 'ini'}" belum memiliki harga grosir!`);
      return;
    }
    cart[idx].priceType = 'wholesale';
  } else {
    cart[idx].priceType = 'retail';
  }

  updateCartUI();
};

function getCartGrandTotal() {
  let grandTotal = 0;
  cart.forEach(cartItem => {
    const item = allItems.find(i => String(i.id) === String(cartItem.itemId));
    if (!item) return;

    let currentPrice = parseFloat(item.price_retail) || 0;
    if (cartItem.priceType === 'wholesale' && item.price_wholesale) {
      currentPrice = parseFloat(item.price_wholesale) || currentPrice;
    }
    grandTotal += currentPrice * cartItem.qty;
  });
  return grandTotal;
}

function calculateChange() {
  const total = getCartGrandTotal();
  const paymentMethod = document.querySelector('.btn-payment-method.active')?.dataset?.method || 'cash';
  const changeText = document.getElementById('payment-change');
  const changeBox = document.getElementById('change-info-box');
  const btnCheckout = document.getElementById('btn-checkout');

  if (paymentMethod !== 'cash') {
    if (btnCheckout) {
      btnCheckout.disabled = (total <= 0);
    }
    return;
  }

  const payInput = document.getElementById('payment-received');
  const rawDigits = (payInput?.value || '').replace(/\D/g, '');
  const pay = rawDigits ? parseInt(rawDigits, 10) : 0;
  const changeVal = pay - total;

  if (pay === 0 && total > 0) {
    if (changeText) changeText.textContent = 'Rp 0';
    if (changeBox) changeBox.className = 'change-display-row';
    if (btnCheckout) btnCheckout.disabled = true;
    return;
  }

  if (changeVal < 0) {
    if (changeText) {
      changeText.textContent = `Kurang Rp ${Math.abs(changeVal).toLocaleString('id-ID')}`;
    }
    if (changeBox) {
      changeBox.className = 'change-display-row change-insufficient';
    }
    if (btnCheckout) {
      btnCheckout.disabled = true;
    }
  } else {
    if (changeText) {
      changeText.textContent = changeVal === 0 ? 'Rp 0 (Pas)' : `Rp ${changeVal.toLocaleString('id-ID')}`;
    }
    if (changeBox) {
      changeBox.className = 'change-display-row change-sufficient';
    }
    if (btnCheckout) {
      btnCheckout.disabled = (total <= 0);
    }
  }
}

function renderReceipt(res) {
  // Tampilkan struk nota pada area print
  document.getElementById('rec-number').textContent = res.doc_number;
  
  const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
  document.getElementById('rec-date').textContent = new Date(res.date).toLocaleString('id-ID', opt).replace(/\//g, '-');
  document.getElementById('rec-cashier').textContent = res.cashier_name || (res.role_executed === 'owner' ? 'Owner' : 'Staff Kasir');
  
  const printList = document.getElementById('rec-items-list');
  printList.innerHTML = '';

  res.items.forEach(v => {
    const row = document.createElement('div');
    row.className = 'receipt-item-row';
    row.innerHTML = `
      <span class="item-title">${escapeHtml(v.name)}${v.price_type === 'wholesale' ? ' (Grosir)' : ''}</span>
      <div class="item-calc">
        <span>${v.qty} pcs x Rp ${v.price.toLocaleString('id-ID')}</span>
        <span>Rp ${v.subtotal.toLocaleString('id-ID')}</span>
      </div>
    `;
    printList.appendChild(row);
  });

  document.getElementById('rec-grand-total').textContent = `Rp ${res.total_price.toLocaleString('id-ID')}`;
  document.getElementById('rec-paid').textContent = `Rp ${res.amount_paid.toLocaleString('id-ID')}`;
  document.getElementById('rec-change').textContent = `Rp ${res.change_due.toLocaleString('id-ID')}`;
}

// QRIS Helpers
function calculateCRC16(str) {
  let crc = 0xFFFF;
  for (let c = 0; c < str.length; c++) {
    let code = str.charCodeAt(c);
    crc ^= (code << 8);
    for (let i = 0; i < 8; i++) {
      if (crc & 0x8000) {
        crc = (crc << 1) ^ 0x1021;
      } else {
        crc = (crc << 1);
      }
    }
  }
  let hex = (crc & 0xFFFF).toString(16).toUpperCase();
  return hex.padStart(4, '0');
}

function makeQrisPayload(amount, docNumber) {
  const qrisFields = {
    '00': '01', // Payload Format Indicator
    '01': '12', // Initiation Method: 12 (Dynamic)
    '26': '0014ID.CO.QRIS.WWW01189360000200000123450215ID10200257393710303UMI', // Merchant Account Info
    '52': '5411', // Grocery Stores
    '53': '360', // IDR
    '54': String(amount), // Amount
    '58': 'ID', // Country Code
    '59': 'TOKO INAYAH', // Merchant Name
    '60': 'JAKARTA', // City
    '61': '12345', // Postal Code
    '62': `01${String(docNumber.length).padStart(2, '0')}${docNumber}` // Additional Info
  };

  let payload = '';
  for (const [tag, value] of Object.entries(qrisFields)) {
    const len = String(value.length).padStart(2, '0');
    payload += tag + len + value;
  }
  
  payload += '6304'; // CRC Tag + Length
  const checksum = calculateCRC16(payload);
  payload += checksum;

  return encodeURIComponent(payload);
}

async function generateQrisImage(amount, docNumber, midtransQrUrl = null) {
  // Muat data master QRIS toko jika belum ada di memori
  if (!masterQrisConfig) {
    try {
      masterQrisConfig = await dbService.getQrisMaster();
    } catch (e) {
      console.warn('Gagal memuat master QRIS config, gunakan default:', e);
      masterQrisConfig = {
        merchant_name: 'TOKO INAYAH',
        nmid: 'ID1020025739371',
        bank_name: 'GPN | BERSAMA',
        image_url: '/qris-master.png'
      };
    }
  }

  // Set gambar QRIS — langsung set, jangan kosongkan dulu (hindari broken image)
  const qrImg = document.getElementById('qris-qr-image');
  if (qrImg) {
    const qrisImageSrc = masterQrisConfig?.image_url || '/qris-master.png';
    // Hanya ganti src jika benar-benar berbeda
    if (qrImg.src !== qrisImageSrc && !qrImg.src.endsWith(qrisImageSrc)) {
      qrImg.src = qrisImageSrc;
    }
    qrImg.onerror = () => { qrImg.onerror = null; qrImg.src = '/qris-master.png?v=1'; };
  }

  // Set info teks merchant, bank, dan NMID
  const elMerchant = document.getElementById('qris-modal-merchant');
  if (elMerchant) elMerchant.textContent = masterQrisConfig?.merchant_name || 'TOKO INAYAH';

  const elBank = document.getElementById('qris-modal-bank');
  if (elBank) elBank.textContent = masterQrisConfig?.bank_name || 'GPN | BERSAMA';

  const elFooter = document.getElementById('qris-footer-code');
  if (elFooter) elFooter.textContent = `NMID: ${masterQrisConfig?.nmid || 'ID1020025739371'}`;

  // Set nomor transaksi
  const docEl = document.getElementById('qris-trx-doc');
  if (docEl) docEl.textContent = docNumber;

  // Reset tombol konfirmasi
  const btnConfirm = document.getElementById('btn-qris-confirm');
  if (btnConfirm) {
    btnConfirm.disabled = false;
    btnConfirm.textContent = '✅ Konfirmasi Lunas';
  }

  // Start polling status check (untuk auto-deteksi pembayaran)
  if (qrisPollInterval) {
    clearInterval(qrisPollInterval);
  }

  qrisPollInterval = setInterval(async () => {
    if (!currentQrisTrx) return;
    try {
      const check = await dbService.checkPaymentStatus(currentQrisTrx.id);
      if (check.payment_status === 'lunas') {
        clearInterval(qrisPollInterval);
        qrisPollInterval = null;
        handleQrisSuccess(check);
      }
    } catch (err) {
      console.error('Error polling payment status:', err);
    }
  }, 3000);
}


function handleQrisSuccess(res) {
  // Update status to success
  const statusBox = document.getElementById('qris-status-box');
  if (statusBox) {
    statusBox.style.background = 'rgba(34, 197, 94, 0.15)';
    statusBox.style.borderColor = 'var(--success)';
    const statusIndicator = statusBox.querySelector('.pulse-indicator');
    if (statusIndicator) {
      statusIndicator.style.background = 'var(--success)';
      statusIndicator.classList.remove('pulse-animation');
    }
  }

  const statusText = document.getElementById('qris-status-text');
  if (statusText) {
    statusText.textContent = 'PEMBAYARAN BERHASIL!';
    statusText.style.color = 'var(--success)';
  }

  alert('Pembayaran QRIS Berhasil dikonfirmasi!');

  // Tampilkan struk nota
  renderReceipt(res);

  // Reset Kasir segera
  cart = [];
  setDefaultPosPriceType('retail');
  const payInput = document.getElementById('payment-received');
  if (payInput) payInput.value = '';
  
  // Reset payment method to cash
  const cashRadio = document.querySelector('input[name="pos-payment-method"][value="cash"]');
  if (cashRadio) {
    cashRadio.checked = true;
    cashRadio.dispatchEvent(new Event('change'));
  }
  
  updateCartUI();
  resetCheckoutButton();
  loadCatalog();

  // Print struk secara non-blocking
  setTimeout(() => {
    window.print();
  }, 100);

  // Hide Modal
  setTimeout(() => {
    document.getElementById('modal-qris-payment').classList.add('hidden');
    currentQrisTrx = null;
  }, 500);
}

async function handleQrisConfirm() {
  if (!currentQrisTrx) return;

  const btnConfirm = document.getElementById('btn-qris-confirm');
  btnConfirm.disabled = true;
  btnConfirm.textContent = 'Memproses...';

  try {
    const res = await dbService.confirmPayment(currentQrisTrx.id);
    if (qrisPollInterval) {
      clearInterval(qrisPollInterval);
      qrisPollInterval = null;
    }
    handleQrisSuccess(res);
  } catch (err) {
    alert('Gagal konfirmasi: ' + err.message);
    btnConfirm.disabled = false;
    btnConfirm.textContent = '✅ Konfirmasi Lunas';
  }
}

function handleQrisRegenerate() {
  if (!currentQrisTrx) return;
  
  // regenerate by reloading the image
  generateQrisImage(currentQrisTrx.total_price, currentQrisTrx.doc_number, currentQrisTrx.midtrans_qr_url);
  alert('Kode QRIS berhasil di-generate ulang!');
}

async function handleQrisCancel() {
  if (!currentQrisTrx) return;

  const conf = confirm('Apakah Anda yakin ingin membatalkan transaksi QRIS ini? Stok barang akan dikembalikan ke rak.');
  if (!conf) return;

  if (qrisPollInterval) {
    clearInterval(qrisPollInterval);
    qrisPollInterval = null;
  }

  try {
    await dbService.cancelTransaction(currentQrisTrx.id);
    document.getElementById('modal-qris-payment').classList.add('hidden');
    currentQrisTrx = null;

    alert('Transaksi dibatalkan dan stok telah dikembalikan.');
    
    const btnCheckout = document.getElementById('btn-checkout');
    btnCheckout.disabled = false;
    btnCheckout.textContent = 'Proses & Cetak Nota';
    
    await loadCatalog();
  } catch (err) {
    alert('Gagal membatalkan transaksi: ' + err.message);
  }
}

function resetCheckoutButton() {
  const btnCheckout = document.getElementById('btn-checkout');
  if (!btnCheckout) return;

  btnCheckout.innerHTML = `
    <span class="checkout-btn-icon">🖨️</span>
    <span class="checkout-btn-text">Bayar & Cetak Struk</span>
    <span class="checkout-btn-shortcut">ENTER</span>
  `;

  calculateChange();
}

// Check out and Print Receipt
async function handleCheckout() {
  const total = getCartGrandTotal();
  const paymentMethod = document.querySelector('input[name="pos-payment-method"]:checked')?.value || 'cash';
  let pay = 0;

  if (paymentMethod === 'cash') {
    pay = parseInt((document.getElementById('payment-received')?.value || '').replace(/\D/g, ''), 10) || 0;
    if (pay < total) {
      alert('Uang pembayaran masih kurang!');
      return;
    }
  }

  const confirmCheckout = confirm("Apakah Anda yakin ingin memproses transaksi pembelian ini?");
  if (!confirmCheckout) return;

  const transactionData = {
    role_executed: currentRole,
    cashier_name: currentUser ? 'Penjualan (' + currentUser.name + ')' : 'Penjualan (Staff)',
    cashier_username: currentUser ? currentUser.username : (currentRole === 'owner' ? 'owner' : 'staff'),
    amount_paid: pay,
    payment_method: paymentMethod,
    payment_status: paymentMethod === 'cash' ? 'lunas' : 'pending',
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
    
    if (paymentMethod === 'cash') {
      renderReceipt(res);
      
      // Reset Kasir segera agar UI langsung bersih & siap transaksi berikutnya
      cart = [];
      setDefaultPosPriceType('retail');
      const payInput = document.getElementById('payment-received');
      if (payInput) payInput.value = '';
      updateCartUI();
      resetCheckoutButton();
      
      // Muat ulang katalog stok di background
      loadCatalog();

      // Buka dialog print nota secara non-blocking
      setTimeout(() => {
        window.print();
      }, 100);
    } else {
      // QRIS: Buka Modal Pembayaran QRIS
      currentQrisTrx = res;
      generateQrisImage(res.total_price, res.doc_number, res.midtrans_qr_url);
      document.getElementById('modal-qris-payment').classList.remove('hidden');
      resetCheckoutButton();
    }
  } catch (err) {
    alert('Gagal memproses transaksi: ' + err.message);
    resetCheckoutButton();
  }
}

// ==========================================
// OWNER CATALOGUE MANAGEMENT
// ==========================================
async function loadItemsTable() {
  try {
    allItems = await dbService.getItems();
    updateKatalogFilterCounts();
    filterKatalogTable();
  } catch (err) {
    const tbody = document.getElementById('items-table-body');
    if (tbody) tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--danger)">Gagal memuat barang: ${err.message}</td></tr>`;
  }
}

function updateKatalogFilterCounts() {
  const allCount = allItems.length;
  const readyCount = allItems.filter(i => i.stock > 0).length;
  const lowCount = allItems.filter(i => i.stock > 0 && i.stock <= 10).length;
  const emptyCount = allItems.filter(i => i.stock <= 0).length;
  const wholesaleCount = allItems.filter(i => i.price_wholesale > 0 && i.price_wholesale < i.price_retail).length;

  const elAll = document.getElementById('katalog-chip-count-all');
  const elReady = document.getElementById('katalog-chip-count-ready');
  const elLow = document.getElementById('katalog-chip-count-low');
  const elEmpty = document.getElementById('katalog-chip-count-empty');
  const elWholesale = document.getElementById('katalog-chip-count-wholesale');

  if (elAll) elAll.textContent = allCount;
  if (elReady) elReady.textContent = readyCount;
  if (elLow) elLow.textContent = lowCount;
  if (elEmpty) elEmpty.textContent = emptyCount;
  if (elWholesale) elWholesale.textContent = wholesaleCount;
}

function filterKatalogTable() {
  const tbody = document.getElementById('items-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';

  const searchEl = document.getElementById('katalog-search');
  const queryText = (searchEl ? searchEl.value : '').trim().toLowerCase();

  // 1. Filter pencarian teks (nama, barcode)
  let filtered = allItems.filter(item => {
    if (!queryText) return true;
    const matchName = item.name && item.name.toLowerCase().includes(queryText);
    const matchCode = item.code && item.code.toLowerCase().includes(queryText);
    return matchName || matchCode;
  });

  // 2. Filter Status Chips
  if (katalogFilterStatus === 'ready') {
    filtered = filtered.filter(i => i.stock > 0);
  } else if (katalogFilterStatus === 'low') {
    filtered = filtered.filter(i => i.stock > 0 && i.stock <= 10);
  } else if (katalogFilterStatus === 'empty') {
    filtered = filtered.filter(i => i.stock <= 0);
  } else if (katalogFilterStatus === 'wholesale') {
    filtered = filtered.filter(i => i.price_wholesale > 0 && i.price_wholesale < i.price_retail);
  }

  // 3. Sorting
  filtered.sort((a, b) => {
    switch (katalogSort) {
      case 'name_desc':
        return b.name.localeCompare(a.name);
      case 'stock_desc':
        return b.stock - a.stock;
      case 'stock_asc':
        return a.stock - b.stock;
      case 'price_retail_asc':
        return a.price_retail - b.price_retail;
      case 'price_retail_desc':
        return b.price_retail - a.price_retail;
      case 'price_cost_desc':
        return (b.price_cost || 0) - (a.price_cost || 0);
      case 'name_asc':
      default:
        return a.name.localeCompare(b.name);
    }
  });

  // 4. Update Meta Info
  const infoEl = document.getElementById('katalog-items-count-info');
  if (infoEl) {
    if (queryText || katalogFilterStatus !== 'all') {
      infoEl.textContent = `Menampilkan ${filtered.length} dari ${allItems.length} barang di katalog (difilter)`;
    } else {
      infoEl.textContent = `Menampilkan ${filtered.length} barang di katalog`;
    }
  }

  // 5. Render Rows
  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; padding: 40px 16px; color: var(--text-muted);">
          <div style="font-size: 2.2rem; margin-bottom: 8px;">🔍</div>
          <p style="font-weight: 600; margin: 0 0 6px 0; color: #fff; font-size: 1rem;">Barang tidak ditemukan di katalog</p>
          <span style="font-size: 0.82rem;">Coba ubah kata kunci pencarian atau ganti filter status di atas.</span>
        </td>
      </tr>
    `;
    return;
  }

  filtered.forEach(item => {
    const tr = document.createElement('tr');
    const isOut = item.stock <= 0;
    const isLow = !isOut && item.stock <= 10;

    const thumbHtml = item.image 
      ? `<img src="${item.image}" class="pos-table-thumb" alt="${escapeHtml(item.name)}">`
      : `<div class="pos-table-thumb-placeholder">${escapeHtml(item.name.substring(0, 2))}</div>`;

    const wholesaleHtml = (item.price_wholesale > 0 && item.price_wholesale < item.price_retail)
      ? `<div class="pos-price-wholesale">Rp ${item.price_wholesale.toLocaleString('id-ID')}</div>
         <span class="pos-wholesale-min">Min. ${item.wholesale_min_qty || 12} pcs</span>`
      : `<span style="color: var(--text-muted); font-size: 0.8rem;">-</span>`;

    let stockBadge = '';
    if (isOut) {
      stockBadge = `<span class="stock-pill out-stock">Habis (0)</span>`;
    } else if (isLow) {
      stockBadge = `<span class="stock-pill low-stock">${item.stock} pcs</span>`;
    } else {
      stockBadge = `<span class="stock-pill in-stock">${item.stock} pcs</span>`;
    }

    tr.innerHTML = `
      <td style="text-align: center;">${thumbHtml}</td>
      <td><span class="pos-barcode-badge">${escapeHtml(item.code)}</span></td>
      <td>
        <div class="pos-item-title">${escapeHtml(item.name)}</div>
      </td>
      <td style="text-align: right; color: var(--text-muted);">
        Rp ${(item.price_cost || 0).toLocaleString('id-ID')}
      </td>
      <td style="text-align: right;">
        <span class="pos-price-retail">Rp ${item.price_retail.toLocaleString('id-ID')}</span>
      </td>
      <td style="text-align: right;">
        ${wholesaleHtml}
      </td>
      <td style="text-align: center;">
        ${stockBadge}
      </td>
      <td style="text-align: center;">
        <button class="btn btn-outline btn-sm" onclick="openEditPricesModal('${item.id}')" title="Ubah data & harga barang">
          ⚙️ Ubah Barang
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function handleAddItem(e) {
  e.preventDefault();
  
  const code = document.getElementById('add-item-code').value.trim();
  const name = document.getElementById('add-item-name').value.trim();
  const price_cost = parseInt(document.getElementById('add-item-price-cost').value) || 0;
  const price_retail = parseInt(document.getElementById('add-item-price-retail').value) || 0;
  const price_wholesale = parseInt(document.getElementById('add-item-price-wholesale').value) || 0;
  const wholesale_min_qty = parseInt(document.getElementById('add-item-wholesale-min-qty').value) || 12;
  const stock = parseInt(document.getElementById('add-item-stock').value) || 0;
  const description = document.getElementById('add-item-notes').value.trim();

  try {
    await dbService.createItem({
      code, name, price_cost, price_retail, price_wholesale, stock, description,
      image: addItemImageBase64,
      creator_username: currentUser ? currentUser.username : (currentRole === 'owner' ? 'owner' : 'staff')
    });
    
    document.getElementById('form-add-item').reset();
    document.getElementById('add-image-preview-container').innerHTML = '';
    addItemImageBase64 = null;
    
    document.getElementById('modal-add-item').classList.add('hidden');
    
    alert('Barang baru berhasil ditambahkan!');
    await loadItemsTable();
    await loadCatalog();
  } catch (err) {
    alert(err.message);
  }
}

window.openEditPricesModal = function(itemId) {
  const item = allItems.find(i => i.id === itemId);
  if (!item) return;

  document.getElementById('edit-item-id').value = item.id;
  document.getElementById('modal-edit-title').textContent = `Ubah Barang: ${item.name}`;
  document.getElementById('edit-item-name').value = item.name;
  document.getElementById('edit-price-cost').value = item.price_cost;
  document.getElementById('edit-price-retail').value = item.price_retail;
  document.getElementById('edit-price-wholesale').value = item.price_wholesale;

  // Preview existing image
  editItemImageBase64 = null;
  document.getElementById('edit-item-image').value = '';
  const container = document.getElementById('edit-image-preview-container');
  if (item.image) {
    container.innerHTML = `<img src="${item.image}" class="image-upload-preview">`;
  } else {
    container.innerHTML = '';
  }

  document.getElementById('modal-edit-price').classList.remove('hidden');
  document.getElementById('edit-item-name').focus();
};

async function handleSavePrices(e) {
  e.preventDefault();
  
  const id = document.getElementById('edit-item-id').value;
  const name = document.getElementById('edit-item-name').value.trim();
  const price_cost = parseInt(document.getElementById('edit-price-cost').value) || 0;
  const price_retail = parseInt(document.getElementById('edit-price-retail').value) || 0;
  const price_wholesale = parseInt(document.getElementById('edit-price-wholesale').value) || 0;

  const payload = {
    name,
    price_cost,
    price_retail,
    price_wholesale
  };

  // Hanya kirim field image jika diunggah baru
  if (editItemImageBase64 !== null) {
    payload.image = editItemImageBase64;
  }

  try {
    await dbService.editPrices(id, payload);
    document.getElementById('modal-edit-price').classList.add('hidden');
    document.getElementById('edit-image-preview-container').innerHTML = '';
    editItemImageBase64 = null;
    
    alert('Perubahan barang berhasil disimpan!');
    await loadItemsTable();
    await loadCatalog();
  } catch (err) {
    alert(err.message);
  }
}

// ==========================================
// OWNER ADJUST STOCK LOGIC
// ==========================================
async function loadAdjustItemsDropdown() {
  const select = document.getElementById('adjust-item-select');
  select.innerHTML = '<option value="">-- Pilih Barang --</option>';
  
  try {
    allItems = await dbService.getItems();
    allItems.forEach(item => {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = `${item.name} (${item.code})`;
      select.appendChild(opt);
    });
  } catch (err) {
    console.error(err);
  }
}

window.removeFromAdjustCart = function(itemId) {
  adjustCart = adjustCart.filter(c => String(c.id) !== String(itemId));
  renderAdjustCartUI();
};

function renderAdjustCartUI() {
  const tbody = document.getElementById('adjust-items-list-body');
  tbody.innerHTML = '';

  if (adjustCart.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 16px;">Belum ada barang di list.</td></tr>';
    document.getElementById('btn-submit-adjust').disabled = true;
    document.querySelectorAll('input[name="adjust-type"]').forEach(radio => radio.disabled = false);
    return;
  }

  // Lock radio tipe mutasi jika list tidak kosong
  document.querySelectorAll('input[name="adjust-type"]').forEach(radio => radio.disabled = true);

  adjustCart.forEach(c => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${c.code}</strong></td>
      <td>${escapeHtml(c.name)}</td>
      <td><strong>${c.qty} pcs</strong></td>
      <td>
        <button type="button" class="btn btn-outline btn-sm" onclick="removeFromAdjustCart('${c.id}')" style="color: var(--danger); border-color: rgba(239, 68, 68, 0.2); padding: 2px 8px;">✕ Hapus</button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  document.getElementById('btn-submit-adjust').disabled = false;
}

async function handleSaveStockAdjustment(e) {
  e.preventDefault();

  if (adjustCart.length === 0) {
    alert('Daftar barang penyesuaian masih kosong!');
    return;
  }

  const mutation_type = document.querySelector('input[name="adjust-type"]:checked').value;
  const description = document.getElementById('adjust-notes').value.trim();

  if (!description) {
    alert('Keterangan / Notes dokumen wajib diisi!');
    return;
  }

  try {
    const payload = {
      mutation_type,
      description,
      creator_username: currentUser ? currentUser.username : (currentRole === 'owner' ? 'owner' : 'staff'),
      items: adjustCart.map(c => ({
        item_id: c.id,
        qty_change: c.qty
      }))
    };

    const res = await dbService.adjustStock(payload);

    // Reset Form & Cart
    adjustCart = [];
    document.getElementById('form-stock-adjust').reset();
    document.getElementById('adjust-current-stock-info').textContent = '';
    document.getElementById('label-adjust-qty').textContent = 'Kuantitas Masuk';
    
    // Reset table header
    const thHeader = document.getElementById('th-adjust-qty-header');
    if (thHeader) thHeader.textContent = 'Kuantitas Adjust';

    renderAdjustCartUI();

    alert(`Penyesuaian stok berhasil disimpan dengan nomor dokumen: ${res.doc_number}`);
    await loadCatalog();
    await loadItemsTable();
  } catch (err) {
    alert('Gagal menyimpan penyesuaian stok: ' + err.message);
  }
}

// ==========================================
// REPORTS RENDERING LOGIC (OWNER & STAFF)
// ==========================================
let currentSalesData = null;
let currentMutationsList = [];
let mutationFilterType = 'all';
let mutationSearchQuery = '';

let allStockValuationItems = [];
let stockValuationSearchQuery = '';
let stockValuationCategory = '';
let stockValuationStatus = 'all';

async function loadSalesReport() {
  const period = document.getElementById('sales-report-period').value;
  let dateVal = '';

  if (period === 'daily') {
    dateVal = document.getElementById('sales-report-date-daily').value;
  } else {
    dateVal = document.getElementById('sales-report-date-monthly').value;
  }

  if (!dateVal) {
    // Default to today if empty
    const today = new Date().toISOString().split('T')[0];
    if (period === 'daily') {
      dateVal = today;
      document.getElementById('sales-report-date-daily').value = today;
    } else {
      dateVal = today.substring(0, 7);
      document.getElementById('sales-report-date-monthly').value = dateVal;
    }
  }

  const tbody = document.getElementById('rep-sales-table-body');
  tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Memuat laporan omset penjualan...</td></tr>';

  try {
    const rep = await dbService.getSalesReport(period, dateVal);
    currentSalesData = rep;
    
    document.getElementById('rep-sales-count').textContent = rep.transaction_count;
    document.getElementById('rep-sales-omset').textContent = `Rp ${rep.total_omset.toLocaleString('id-ID')}`;

    // Breakdown QRIS vs Tunai
    let qrisOmset = 0;
    let cashOmset = 0;
    rep.transactions.forEach(t => {
      if (t.payment_status === 'lunas') {
        if (t.payment_method === 'qris') qrisOmset += t.total_price;
        else cashOmset += t.total_price;
      }
    });

    const elQrisOmset = document.getElementById('rep-qris-omset');
    const elCashOmset = document.getElementById('rep-cash-omset');
    if (elQrisOmset) elQrisOmset.textContent = `Rp ${qrisOmset.toLocaleString('id-ID')}`;
    if (elCashOmset) elCashOmset.textContent = `Rp ${cashOmset.toLocaleString('id-ID')}`;

    tbody.innerHTML = '';
    if (rep.transactions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Tidak ada transaksi penjualan pada periode yang dipilih.</td></tr>';
      return;
    }

    rep.transactions.forEach(t => {
      const tr = document.createElement('tr');
      
      let itemsListStr = '<div class="report-item-list-inline">';
      t.items.forEach(it => {
        itemsListStr += `<span class="report-item-pill"><span class="item-qty">${it.qty}x</span> ${escapeHtml(it.name)} <span class="muted">@Rp ${it.price.toLocaleString('id-ID')}</span></span>`;
      });
      itemsListStr += '</div>';

      const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
      const dateFormatted = new Date(t.date).toLocaleString('id-ID', opt).replace(/\//g, '-');

      const methodBadge = t.payment_method === 'qris' 
        ? '<span class="method-pill qris"><span class="dot"></span> QRIS</span>' 
        : '<span class="method-pill cash"><span class="dot"></span> Tunai</span>';
      
      let statusBadge = '';
      if (t.payment_status === 'batal') {
        statusBadge = '<span class="badge-status danger">Dibatalkan</span>';
      } else if (t.payment_status === 'lunas') {
        statusBadge = '<span class="badge-status success">Lunas</span>';
      } else {
        statusBadge = '<span class="badge-status warning">Pending</span>';
      }

      if (t.cancel_status === 'pending') {
        statusBadge += '<div style="margin-top:4px;"><span class="badge-status warning" style="font-size:0.7rem;">Minta Batal</span></div>';
      }

      const actionBtn = t.payment_status === 'pending'
        ? `<div style="display:flex; gap:4px; justify-content:center; flex-wrap:wrap;">
             <button type="button" class="btn btn-success btn-sm" onclick="confirmReportPayment('${t.id}')" style="font-size:0.75rem; padding: 4px 8px; font-weight:bold;">Lunas</button>
             <button type="button" class="btn btn-danger btn-sm" onclick="cancelReportPayment('${t.id}')" style="font-size:0.75rem; padding: 4px 8px; font-weight:bold;">Batal</button>
           </div>`
        : '<span class="muted">-</span>';

      tr.innerHTML = `
        <td><code>${t.doc_number}</code></td>
        <td><span class="muted" style="font-size:0.85rem;">${dateFormatted}</span></td>
        <td>
          <span class="role-badge ${t.role_executed}">${t.role_executed === 'owner' ? 'Owner' : 'Staff'}</span>
          <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">${escapeHtml(t.cashier_name || '')}</div>
        </td>
        <td>${itemsListStr}</td>
        <td style="text-align:center;">${methodBadge}</td>
        <td style="text-align:center;">${statusBadge}</td>
        <td style="text-align:right;"><strong>Rp ${t.total_price.toLocaleString('id-ID')}</strong></td>
        <td style="text-align:center;">${actionBtn}</td>
      `;
      tbody.appendChild(tr);
    });

  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state-cell" style="color:var(--danger)">Gagal memuat laporan penjualan: ${err.message}</td></tr>`;
  }
}

window.confirmReportPayment = async function(trxId) {
  const conf = confirm('Apakah Anda yakin ingin menandai transaksi QRIS ini sebagai LUNAS?');
  if (!conf) return;

  try {
    await dbService.confirmPayment(trxId);
    alert('Status transaksi berhasil diubah menjadi Lunas!');
    await loadSalesReport();
  } catch (err) {
    alert('Gagal mengonfirmasi pembayaran: ' + err.message);
  }
};

window.cancelReportPayment = async function(trxId) {
  const conf = confirm('Apakah Anda yakin ingin membatalkan transaksi ini? Stok akan dikembalikan dan transaksi akan dibatalkan/dihapus.');
  if (!conf) return;

  try {
    await dbService.cancelTransaction(trxId);
    alert('Transaksi berhasil dibatalkan dan stok telah dikembalikan.');
    await loadSalesReport();
  } catch (err) {
    alert('Gagal membatalkan transaksi: ' + err.message);
  }
};

// ==========================================
// MUTASI STOK (GR / GI / OPN) REPORT
// ==========================================
async function loadMutationsReport() {
  const tbody = document.getElementById('rep-mutations-table-body');
  tbody.innerHTML = '<tr><td colspan="6" class="empty-state-cell">Memuat log mutasi stok...</td></tr>';

  try {
    currentMutationsList = await dbService.getMutationsReport();
    setupMutationFilterListeners();
    filterAndRenderMutationsTable();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state-cell" style="color:var(--danger)">Gagal memuat mutasi stok: ${err.message}</td></tr>`;
  }
}

function setupMutationFilterListeners() {
  const chips = document.querySelectorAll('.mutation-chip');
  chips.forEach(chip => {
    chip.onclick = () => {
      chips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      mutationFilterType = chip.dataset.mutationType || 'all';
      filterAndRenderMutationsTable();
    };
  });

  const searchInput = document.getElementById('mutations-search-input');
  const clearBtn = document.getElementById('btn-clear-mutations-search');
  if (searchInput && !searchInput.dataset.hasListener) {
    searchInput.dataset.hasListener = 'true';
    searchInput.addEventListener('input', (e) => {
      mutationSearchQuery = e.target.value.trim().toLowerCase();
      if (clearBtn) clearBtn.classList.toggle('hidden', !mutationSearchQuery);
      filterAndRenderMutationsTable();
    });
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        searchInput.value = '';
        mutationSearchQuery = '';
        clearBtn.classList.add('hidden');
        filterAndRenderMutationsTable();
      });
    }
  }
}

function filterAndRenderMutationsTable() {
  const tbody = document.getElementById('rep-mutations-table-body');
  if (!tbody) return;

  let filtered = [...currentMutationsList];

  // 1. Filter Tipe Mutasi
  if (mutationFilterType !== 'all') {
    filtered = filtered.filter(m => m.mutation_type === mutationFilterType);
  }

  // 2. Filter Search Query
  if (mutationSearchQuery) {
    filtered = filtered.filter(m => {
      const docMatch = (m.doc_number || '').toLowerCase().includes(mutationSearchQuery);
      const descMatch = (m.description || '').toLowerCase().includes(mutationSearchQuery);
      const refMatch = (m.reference_doc || '').toLowerCase().includes(mutationSearchQuery);
      const itemMatch = m.items && m.items.some(it => 
        (it.item_name || '').toLowerCase().includes(mutationSearchQuery) || 
        (it.item_code || '').toLowerCase().includes(mutationSearchQuery)
      );
      return docMatch || descMatch || refMatch || itemMatch;
    });
  }

  tbody.innerHTML = '';
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state-cell">Tidak ada log mutasi stok yang sesuai dengan filter.</td></tr>';
    return;
  }

  filtered.forEach(m => {
    const tr = document.createElement('tr');
    const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
    const dateFormatted = new Date(m.date).toLocaleString('id-ID', opt).replace(/\//g, '-');

    let typeBadge = '';
    if (m.mutation_type === 'GR') {
      typeBadge = '<span class="badge-mutation GR">📥 Masuk (GR)</span>';
    } else if (m.mutation_type === 'GI') {
      typeBadge = '<span class="badge-mutation GI">📤 Keluar (GI)</span>';
    } else {
      typeBadge = '<span class="badge-mutation OPN">📋 Opname (OPN)</span>';
    }

    tr.innerHTML = `
      <td>
        <button type="button" class="btn btn-outline btn-sm" onclick="viewMutationDetail('${m.doc_number}')" style="font-weight:700; padding: 4px 10px; font-family:monospace;">
          🔍 ${m.doc_number}
        </button>
      </td>
      <td><span class="muted" style="font-size:0.85rem;">${dateFormatted}</span></td>
      <td style="text-align:center;">${typeBadge}</td>
      <td style="text-align:center;"><span class="unit-badge">${m.items.length} varian</span></td>
      <td><span style="font-size:0.88rem; color:var(--text-main);">${escapeHtml(m.description || '-')}</span></td>
      <td>${m.reference_doc ? `<code>${m.reference_doc}</code>` : '<span class="muted">-</span>'}</td>
    `;
    tbody.appendChild(tr);
  });
}

window.viewMutationDetail = function(docNumber) {
  const m = currentMutationsList.find(x => x.doc_number === docNumber);
  if (!m) return;

  document.getElementById('det-mut-doc').textContent = m.doc_number;
  
  const typeEl = document.getElementById('det-mut-type');
  typeEl.className = `badge-mutation ${m.mutation_type}`;
  typeEl.textContent = m.mutation_type === 'GR' ? '📥 Masuk (GR)' : m.mutation_type === 'GI' ? '📤 Keluar (GI)' : '📋 Opname (OPN)';
  
  const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
  const dateFormatted = new Date(m.date).toLocaleString('id-ID', opt).replace(/\//g, '-');
  document.getElementById('det-mut-date').textContent = dateFormatted;
  document.getElementById('det-mut-desc').textContent = m.description || '-';
  
  const refRow = document.getElementById('det-mut-ref-row');
  if (m.reference_doc) {
    refRow.style.display = 'flex';
    document.getElementById('det-mut-ref').textContent = m.reference_doc;
  } else {
    refRow.style.display = 'none';
  }

  const tbody = document.getElementById('mutation-detail-items-body');
  tbody.innerHTML = '';

  m.items.forEach(mi => {
    const tr = document.createElement('tr');
    const sign = mi.qty_change > 0 ? '+' : '';
    const changeColor = mi.qty_change > 0 ? '#059669' : mi.qty_change < 0 ? '#dc2626' : '#64748b';

    tr.innerHTML = `
      <td><code>${mi.item_code}</code></td>
      <td><strong>${escapeHtml(mi.item_name)}</strong></td>
      <td style="text-align:center;">${mi.qty_before}</td>
      <td style="color:${changeColor}; font-weight:700; text-align:center;">${sign}${mi.qty_change}</td>
      <td style="text-align:center; font-weight:700;">${mi.qty_after}</td>
    `;
    tbody.appendChild(tr);
  });

  const modal = document.getElementById('modal-mutation-detail');
  if (modal) modal.classList.remove('hidden');
};

// ==========================================
// STOK TERSEDIA & VALUASI ASET
// ==========================================
async function loadStockValuationReport() {
  const tbody = document.getElementById('rep-stock-table-body');
  tbody.innerHTML = '<tr><td colspan="9" class="empty-state-cell">Memuat valuasi stok barang...</td></tr>';

  try {
    const rep = await dbService.getStockReport();
    allStockValuationItems = rep.items || [];
    
    document.getElementById('rep-stock-total-valuation').textContent = `Rp ${rep.total_asset_valuation.toLocaleString('id-ID')}`;
    const itemsCountEl = document.getElementById('rep-stock-items-count');
    if (itemsCountEl) itemsCountEl.textContent = `${allStockValuationItems.length} Produk`;

    populateStockValuationCategoryDropdown();
    setupStockValuationListeners();
    filterAndRenderStockValuationTable();

  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state-cell" style="color:var(--danger)">Gagal memuat valuasi stok: ${err.message}</td></tr>`;
  }
}

function populateStockValuationCategoryDropdown() {
  const catSel = document.getElementById('stock-valuation-filter-category');
  if (!catSel) return;
  const currentVal = catSel.value;
  catSel.innerHTML = '<option value="">Semua Kategori</option>';

  const catMap = new Map();
  allStockValuationItems.forEach(i => {
    if (i.category_name) catMap.set(i.category_name, true);
  });

  Array.from(catMap.keys()).sort().forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    catSel.appendChild(opt);
  });

  if (currentVal) catSel.value = currentVal;
}

function setupStockValuationListeners() {
  const searchInput = document.getElementById('stock-valuation-search-input');
  const clearBtn = document.getElementById('btn-clear-stock-valuation-search');
  if (searchInput && !searchInput.dataset.hasListener) {
    searchInput.dataset.hasListener = 'true';
    searchInput.addEventListener('input', (e) => {
      stockValuationSearchQuery = e.target.value.trim().toLowerCase();
      if (clearBtn) clearBtn.classList.toggle('hidden', !stockValuationSearchQuery);
      filterAndRenderStockValuationTable();
    });
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        searchInput.value = '';
        stockValuationSearchQuery = '';
        clearBtn.classList.add('hidden');
        filterAndRenderStockValuationTable();
      });
    }
  }

  const catSel = document.getElementById('stock-valuation-filter-category');
  if (catSel && !catSel.dataset.hasListener) {
    catSel.dataset.hasListener = 'true';
    catSel.addEventListener('change', (e) => {
      stockValuationCategory = e.target.value;
      filterAndRenderStockValuationTable();
    });
  }

  const chips = document.querySelectorAll('.stock-status-chip');
  chips.forEach(chip => {
    chip.onclick = () => {
      chips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      stockValuationStatus = chip.dataset.stockFilter || 'all';
      filterAndRenderStockValuationTable();
    };
  });
}

function filterAndRenderStockValuationTable() {
  const tbody = document.getElementById('rep-stock-table-body');
  if (!tbody) return;

  let filtered = [...allStockValuationItems];

  // 1. Filter Kategori
  if (stockValuationCategory) {
    filtered = filtered.filter(i => i.category_name === stockValuationCategory);
  }

  // 2. Filter Status Stok
  if (stockValuationStatus === 'ready') {
    filtered = filtered.filter(i => (i.stock || 0) > 10);
  } else if (stockValuationStatus === 'low') {
    filtered = filtered.filter(i => (i.stock || 0) > 0 && (i.stock || 0) <= 10);
  } else if (stockValuationStatus === 'empty') {
    filtered = filtered.filter(i => (i.stock || 0) <= 0);
  }

  // 3. Search Barcode / Nama
  if (stockValuationSearchQuery) {
    filtered = filtered.filter(i => 
      (i.name && i.name.toLowerCase().includes(stockValuationSearchQuery)) || 
      (i.code && i.code.toLowerCase().includes(stockValuationSearchQuery))
    );
  }

  tbody.innerHTML = '';
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty-state-cell">Tidak ada produk yang sesuai dengan kriteria filter.</td></tr>';
    return;
  }

  filtered.forEach(i => {
    const tr = document.createElement('tr');
    const stockClass = i.stock <= 0 ? '#dc2626' : i.stock <= 10 ? '#d97706' : '#059669';

    tr.innerHTML = `
      <td><code>${i.code}</code></td>
      <td><strong>${escapeHtml(i.name)}</strong></td>
      <td><span class="category-badge">${escapeHtml(i.category_name || '-')}</span></td>
      <td style="text-align:center;"><strong style="color:${stockClass}; font-size:0.95rem;">${i.stock}</strong></td>
      <td style="text-align:right;">Rp ${(i.price_cost || 0).toLocaleString('id-ID')}</td>
      <td style="text-align:right; color:#059669; font-weight:700;">Rp ${(i.total_cost_value || 0).toLocaleString('id-ID')}</td>
      <td style="text-align:right;">Rp ${(i.price_retail || 0).toLocaleString('id-ID')}</td>
      <td style="text-align:right; color:var(--info);">Rp ${(i.price_wholesale || 0).toLocaleString('id-ID')}</td>
      <td style="text-align:center;">
        <button type="button" class="btn btn-outline btn-sm" onclick="selectItemInStockCard('${i.id}')" title="Buka Buku Stok Barang Ini" style="padding:3px 8px; font-size:0.8rem;">
          📖 Buka
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

window.selectItemInStockCard = function(itemId) {
  // Pindah ke tab Buku Stok
  const tabBtn = document.querySelector('.report-tab-btn[data-report="stock-card"]');
  if (tabBtn) tabBtn.click();

  setTimeout(async () => {
    const select = document.getElementById('stock-card-item-select');
    if (select) {
      select.value = itemId;
      await loadStockCardReport();
    }
  }, 100);
};

// ==========================================
// OWNER STOCK CARD LOGIC (BUKU STOK)
// ==========================================
async function loadStockCardItemsDropdown() {
  const select = document.getElementById('stock-card-item-select');
  const currentValue = select.value;
  select.innerHTML = '<option value="">-- Pilih Barang / Ketik untuk Mencari --</option>';

  try {
    const items = await dbService.getItems();
    items.forEach(item => {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = `${item.name} (${item.code}) - Stok: ${item.stock}`;
      select.appendChild(opt);
    });

    if (currentValue && items.some(i => String(i.id) === String(currentValue))) {
      select.value = currentValue;
      await loadStockCardReport();
    }
  } catch (err) {
    console.error('Gagal memuat barang di dropdown buku stok:', err);
  }
}

async function loadStockCardReport() {
  const select = document.getElementById('stock-card-item-select');
  const itemId = select.value;
  const tbody = document.getElementById('stock-card-table-body');
  const snapshotCard = document.getElementById('stock-card-product-snapshot');

  if (!itemId) {
    if (snapshotCard) snapshotCard.classList.add('hidden');
    tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Pilih barang di atas untuk melihat rincian riwayat buku stok.</td></tr>';
    return;
  }

  tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Memuat rincian histori buku stok...</td></tr>';

  try {
    const list = await dbService.getMutationsReport();
    const filterRadio = document.querySelector('input[name="stock-card-filter-type"]:checked');
    const filterType = filterRadio ? filterRadio.value : 'all';

    // Cari info barang terpilih
    const allItems = await dbService.getItems();
    const currentItem = allItems.find(x => String(x.id) === String(itemId));

    let totalIn = 0;
    let totalOut = 0;

    const filteredRows = [];

    list.forEach(m => {
      // Cari apakah mutasi ini berisi item terpilih
      const mi = m.items.find(x => String(x.item_id) === String(itemId));
      if (!mi) return;

      if (mi.qty_change > 0) totalIn += mi.qty_change;
      if (mi.qty_change < 0) totalOut += Math.abs(mi.qty_change);

      // Filter arah mutasi
      if (filterType === 'incoming' && mi.qty_change <= 0) return;
      if (filterType === 'outgoing' && mi.qty_change >= 0) return;

      filteredRows.push({
        date: m.date,
        doc_number: m.doc_number,
        mutation_type: m.mutation_type,
        qty_before: mi.qty_before,
        qty_change: mi.qty_change,
        qty_after: mi.qty_after,
        description: m.description,
        reference_doc: m.reference_doc
      });
    });

    // Update snapshot card produk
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
    if (filteredRows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty-state-cell">Tidak ada catatan pergerakan stok untuk barang ini pada filter yang dipilih.</td></tr>';
      return;
    }

    filteredRows.forEach(row => {
      const tr = document.createElement('tr');
      const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
      const dateFormatted = new Date(row.date).toLocaleString('id-ID', opt).replace(/\//g, '-');

      const sign = row.qty_change > 0 ? '+' : '';
      const changeColor = row.qty_change > 0 ? '#059669' : row.qty_change < 0 ? '#dc2626' : '#64748b';

      let typeBadge = '';
      if (row.mutation_type === 'GR') typeBadge = '<span class="badge-mutation GR">📥 GR</span>';
      else if (row.mutation_type === 'GI') typeBadge = '<span class="badge-mutation GI">📤 GI</span>';
      else typeBadge = '<span class="badge-mutation OPN">📋 OPN</span>';

      tr.innerHTML = `
        <td><span class="muted" style="font-size:0.85rem;">${dateFormatted}</span></td>
        <td>
          <button type="button" class="btn btn-outline btn-sm" onclick="viewMutationDetail('${row.doc_number}')" style="font-weight:700; padding: 2px 8px; font-size:0.8rem; font-family:monospace;">
            🔍 ${row.doc_number}
          </button>
        </td>
        <td style="text-align:center;">${typeBadge}</td>
        <td style="text-align:center;">${row.qty_before}</td>
        <td style="color:${changeColor}; font-weight:700; text-align:center;">${sign}${row.qty_change}</td>
        <td style="text-align:center; font-weight:700;">${row.qty_after}</td>
        <td><span style="font-size:0.85rem;">${escapeHtml(row.description || '-')}</span></td>
        <td>${row.reference_doc ? `<code>${row.reference_doc}</code>` : '<span class="muted">-</span>'}</td>
      `;
      tbody.appendChild(tr);
    });

  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state-cell" style="color:var(--danger)">Gagal memuat rincian stok: ${err.message}</td></tr>`;
  }
}

// ==========================================
// QUICK HISTORY DATA BARANG (POPUP MODAL)
// ==========================================
let currentQuickHistoryItemId = null;

window.openProductStockHistory = async function(itemId) {
  currentQuickHistoryItemId = itemId;
  const modal = document.getElementById('modal-item-history');
  if (!modal) return;
  modal.classList.remove('hidden');

  await renderQuickHistoryData();
};

async function renderQuickHistoryData() {
  const tbody = document.getElementById('quick-history-table-body');
  tbody.innerHTML = '<tr><td colspan="7" class="empty-state-cell">Memuat data histori barang...</td></tr>';

  try {
    const allItems = await dbService.getItems();
    const currentItem = allItems.find(x => String(x.id) === String(currentQuickHistoryItemId));

    if (currentItem) {
      document.getElementById('quick-history-item-name').textContent = `Riwayat: ${currentItem.name}`;
      document.getElementById('qh-item-name').textContent = currentItem.name;
      document.getElementById('qh-item-code').textContent = currentItem.code;
      document.getElementById('qh-item-category').textContent = currentItem.category_name || 'Tanpa Kategori';
      document.getElementById('qh-item-unit').textContent = currentItem.unit_code || currentItem.unit_name || 'Satuan';
      document.getElementById('qh-current-stock').textContent = currentItem.stock;
    }

    const list = await dbService.getMutationsReport();
    const filterRadio = document.querySelector('input[name="qh-filter-type"]:checked');
    const filterType = filterRadio ? filterRadio.value : 'all';

    let totalIn = 0;
    let totalOut = 0;
    const filteredRows = [];

    list.forEach(m => {
      const mi = m.items.find(x => String(x.item_id) === String(currentQuickHistoryItemId));
      if (!mi) return;

      if (mi.qty_change > 0) totalIn += mi.qty_change;
      if (mi.qty_change < 0) totalOut += Math.abs(mi.qty_change);

      if (filterType === 'incoming' && mi.qty_change <= 0) return;
      if (filterType === 'outgoing' && mi.qty_change >= 0) return;

      filteredRows.push({
        date: m.date,
        doc_number: m.doc_number,
        mutation_type: m.mutation_type,
        qty_before: mi.qty_before,
        qty_change: mi.qty_change,
        qty_after: mi.qty_after,
        description: m.description,
        reference_doc: m.reference_doc
      });
    });

    document.getElementById('qh-total-in').textContent = `+${totalIn}`;
    document.getElementById('qh-total-out').textContent = `-${totalOut}`;

    tbody.innerHTML = '';
    if (filteredRows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state-cell">Belum ada catatan mutasi stok untuk barang ini.</td></tr>';
      return;
    }

    filteredRows.forEach(row => {
      const tr = document.createElement('tr');
      const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
      const dateFormatted = new Date(row.date).toLocaleString('id-ID', opt).replace(/\//g, '-');
      const sign = row.qty_change > 0 ? '+' : '';
      const changeColor = row.qty_change > 0 ? '#059669' : row.qty_change < 0 ? '#dc2626' : '#64748b';

      let typeBadge = '';
      if (row.mutation_type === 'GR') typeBadge = '<span class="badge-mutation GR" style="font-size:0.7rem; padding:2px 6px;">📥 GR</span>';
      else if (row.mutation_type === 'GI') typeBadge = '<span class="badge-mutation GI" style="font-size:0.7rem; padding:2px 6px;">📤 GI</span>';
      else typeBadge = '<span class="badge-mutation OPN" style="font-size:0.7rem; padding:2px 6px;">📋 OPN</span>';

      tr.innerHTML = `
        <td><span class="muted" style="font-size:0.8rem;">${dateFormatted}</span></td>
        <td><code>${row.doc_number}</code></td>
        <td style="text-align:center;">${typeBadge}</td>
        <td style="text-align:center;">${row.qty_before}</td>
        <td style="color:${changeColor}; font-weight:700; text-align:center;">${sign}${row.qty_change}</td>
        <td style="text-align:center; font-weight:700;">${row.qty_after}</td>
        <td><span style="font-size:0.82rem;">${escapeHtml(row.description || '-')}</span></td>
      `;
      tbody.appendChild(tr);
    });

  } catch(err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state-cell" style="color:var(--danger)">Gagal: ${err.message}</td></tr>`;
  }
}

// ==========================================
// OWNER STAFF MANAGEMENT
// ==========================================
async function loadStaffTable() {
  const tbody = document.getElementById('staff-table-body');
  tbody.innerHTML = '<tr><td colspan="4" style="text-align:center">Memuat data staff...</td></tr>';
  
  try {
    const users = await dbService.getUsers();
    tbody.innerHTML = '';
    
    users.forEach(u => {
      const tr = document.createElement('tr');
      
      const isOwner = u.role === 'owner';
      const deleteBtn = isOwner 
        ? '<span class="text-muted" style="font-size: 0.85rem;">Tidak dapat dihapus</span>'
        : `<button class="btn btn-danger btn-sm" onclick="handleDeleteStaff('${u.username}')">Hapus</button>`;
      
      tr.innerHTML = `
        <td><strong>${escapeHtml(u.username)}</strong></td>
        <td>${escapeHtml(u.name)}</td>
        <td><span class="role-badge ${u.role}">${u.role === 'owner' ? 'Owner' : 'Staff'}</span></td>
        <td>${deleteBtn}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--danger)">Gagal memuat: ${err.message}</td></tr>`;
  }
}

async function handleDeleteStaff(username) {
  if (confirm(`Apakah Anda yakin ingin menghapus staff "${username}"?`)) {
    try {
      await dbService.deleteUser(username);
      alert('Staff berhasil dihapus');
      loadStaffTable();
    } catch (err) {
      alert('Gagal menghapus: ' + err.message);
    }
  }
}

window.handleDeleteStaff = handleDeleteStaff;

function setupStaffEventListeners() {
  const openAddStaffBtn = document.getElementById('btn-open-add-staff-modal');
  const closeAddStaffBtn = document.getElementById('btn-close-add-staff-modal');
  const cancelAddStaffBtn = document.getElementById('btn-cancel-add-staff');
  const addStaffModal = document.getElementById('modal-add-staff');
  const addStaffForm = document.getElementById('form-add-staff');

  if (openAddStaffBtn) {
    openAddStaffBtn.addEventListener('click', () => {
      addStaffForm.reset();
      addStaffModal.classList.remove('hidden');
    });
  }

  const hideModal = () => {
    addStaffModal.classList.add('hidden');
  };

  if (closeAddStaffBtn) closeAddStaffBtn.addEventListener('click', hideModal);
  if (cancelAddStaffBtn) cancelAddStaffBtn.addEventListener('click', hideModal);

  if (addStaffForm) {
    addStaffForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const username = document.getElementById('add-staff-username').value.trim();
      const name = document.getElementById('add-staff-name').value.trim();
      const passwordPlain = document.getElementById('add-staff-password').value;

      if (!username || !name || !passwordPlain) {
        alert('Semua kolom harus diisi!');
        return;
      }

      try {
        const passwordHash = await sha256(passwordPlain);
        await dbService.createUser({ username, name, password: passwordHash });
        alert('Staff baru berhasil ditambahkan');
        hideModal();
        loadStaffTable();
      } catch (err) {
        alert('Gagal menambahkan staff: ' + err.message);
      }
    });
  }
}

// ==========================================
// PROFILE SETTINGS
// ==========================================
function loadProfileSettings() {
  if (!currentUser) return;
  document.getElementById('profile-username').value = currentUser.username;
  document.getElementById('profile-name').value = currentUser.name;
  document.getElementById('profile-password').value = '';
}

function setupProfileEventListeners() {
  const profileForm = document.getElementById('form-profile-settings');
  if (profileForm) {
    profileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const name = document.getElementById('profile-name').value.trim();
      const newPasswordPlain = document.getElementById('profile-password').value;

      if (!name) {
        alert('Nama lengkap tidak boleh kosong!');
        return;
      }

      const updateData = { name };
      if (newPasswordPlain) {
        updateData.password = await sha256(newPasswordPlain);
      }

      try {
        await dbService.updateUser(currentUser.username, updateData);
        alert('Profil berhasil diperbarui. Silakan login kembali jika melakukan perubahan data penting.');
        
        currentUser.name = name;
        
        const badge = document.getElementById('user-role-badge');
        badge.textContent = currentUser.role === 'owner' ? 'Owner' : currentUser.name;
        
        loadProfileSettings();
      } catch (err) {
        alert('Gagal memperbarui profil: ' + err.message);
      }
    });
  }
}

// ==========================================
// STAFF SALES REPORT & CANCELLATION REQUESTS
// ==========================================
async function loadStaffReports() {
  const tbody = document.getElementById('staff-report-table-body');
  tbody.innerHTML = '<tr><td colspan="7" class="empty-state-cell">Memuat riwayat penjualan...</td></tr>';
  
  try {
    const todayStr = new Date().toISOString().split('T')[0];
    const dateInput = document.getElementById('staff-report-date');
    if (dateInput && !dateInput.value) {
      dateInput.value = todayStr;
    }
    const filterDate = (dateInput && dateInput.value) || todayStr;
    const res = await dbService.getSalesReport('daily', filterDate);
    
    // Filter transactions only for currently logged in staff
    const myTransactions = res.transactions.filter(t => t.cashier_username === currentUser.username);

    // Hitung total omset kasir staf
    let staffOmset = 0;
    let staffTrxCount = 0;
    myTransactions.forEach(t => {
      if (t.payment_status === 'lunas') {
        staffOmset += t.total_price;
        staffTrxCount++;
      }
    });

    const elStaffTrx = document.getElementById('staff-rep-trx-count');
    const elStaffOmset = document.getElementById('staff-rep-omset-val');
    if (elStaffTrx) elStaffTrx.textContent = staffTrxCount;
    if (elStaffOmset) elStaffOmset.textContent = `Rp ${staffOmset.toLocaleString('id-ID')}`;

    tbody.innerHTML = '';
    if (myTransactions.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state-cell">Belum ada transaksi penjualan kasir Anda pada tanggal ${filterDate}.</td></tr>`;
      return;
    }
    
    myTransactions.forEach(t => {
      const tr = document.createElement('tr');
      
      let itemsStr = '<div class="report-item-list-inline">';
      t.items.forEach(it => {
        itemsStr += `<span class="report-item-pill"><span class="item-qty">${it.qty}x</span> ${escapeHtml(it.name)}</span>`;
      });
      itemsStr += '</div>';
      
      const opt = { hour: '2-digit', minute: '2-digit', second: '2-digit' };
      const dateFormatted = new Date(t.date).toLocaleTimeString('id-ID', opt);
      
      let statusBadge = '';
      if (t.cancel_status === 'approved') {
        statusBadge = '<span class="badge-status danger">Disetujui Batal</span>';
      } else if (t.cancel_status === 'rejected') {
        statusBadge = '<span class="badge-status warning">Ditolak Batal</span>';
      } else if (t.cancel_status === 'pending') {
        statusBadge = '<span class="badge-status warning">Menunggu Approval</span>';
      } else {
        if (t.payment_status === 'lunas') {
          statusBadge = '<span class="badge-status success">Lunas</span>';
        } else if (t.payment_status === 'pending') {
          statusBadge = '<span class="badge-status warning">Pending</span>';
        } else if (t.payment_status === 'batal') {
          statusBadge = '<span class="badge-status danger">Batal</span>';
        }
      }

      const methodBadge = t.payment_method === 'qris' 
        ? '<span class="method-pill qris"><span class="dot"></span> QRIS</span>' 
        : '<span class="method-pill cash"><span class="dot"></span> Tunai</span>';
      
      let actionBtn = '<span class="muted">-</span>';
      if (t.cancel_status === 'pending') {
        actionBtn = '<span class="badge-status warning" style="font-size:0.75rem;">Menunggu Approval</span>';
      } else if (t.cancel_status === 'approved') {
        actionBtn = '<span class="badge-status danger" style="font-size:0.75rem;">Disetujui Batal</span>';
      } else if (t.cancel_status === 'rejected') {
        actionBtn = '<span class="badge-status warning" style="font-size:0.75rem;">Ditolak Batal</span>';
      } else if (t.payment_status === 'lunas') {
        actionBtn = `<button class="btn btn-danger btn-sm" onclick="requestCancelTransaction('${t.id}')" style="padding: 4px 10px; font-size:0.78rem; font-weight:600;">Minta Batal</button>`;
      }
      
      tr.innerHTML = `
        <td><code>${t.doc_number}</code></td>
        <td><span class="muted" style="font-size:0.85rem;">${dateFormatted}</span></td>
        <td>${itemsStr}</td>
        <td style="text-align:center;">${methodBadge}</td>
        <td style="text-align:center;">${statusBadge}</td>
        <td style="text-align:right;"><strong>Rp ${t.total_price.toLocaleString('id-ID')}</strong></td>
        <td style="text-align:center;">${actionBtn}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty-state-cell" style="color:var(--danger)">Gagal memuat: ${err.message}</td></tr>`;
  }
}

async function requestCancelTransaction(trxId) {
  const reason = prompt('Masukkan alasan pengajuan pembatalan transaksi (opsional):', 'Salah input pesanan pelanggan');
  if (reason === null) return; // kasir klik Cancel
  
  try {
    const res = await dbService.requestCancel(trxId, reason);
    alert(res.message || 'Pengajuan pembatalan berhasil dikirim!');
    loadStaffReports();
  } catch (err) {
    alert('Gagal mengajukan pembatalan: ' + err.message);
  }
}

window.requestCancelTransaction = requestCancelTransaction;

// ==========================================
// OWNER TRANSACTION APPROVALS & HISTORY
// ==========================================
async function loadOwnerApprovals() {
  const pendingBody = document.getElementById('owner-approvals-table-body');
  const historyBody = document.getElementById('owner-approvals-history-table-body');
  if (!pendingBody || !historyBody) return;
  
  pendingBody.innerHTML = '<tr><td colspan="6" style="text-align:center">Memuat pengajuan pembatalan...</td></tr>';
  historyBody.innerHTML = '<tr><td colspan="7" style="text-align:center">Memuat histori pembatalan...</td></tr>';
  
  try {
    const data = await dbService.getApprovals();
    renderOwnerApprovalsTables(data);
    updatePendingApprovalsBadge(data.pending ? data.pending.length : 0);
  } catch (err) {
    pendingBody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:var(--danger)">Gagal memuat: ${err.message}</td></tr>`;
    historyBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--danger)">Gagal memuat: ${err.message}</td></tr>`;
  }
}

function renderOwnerApprovalsTables(data) {
  const pendingBody = document.getElementById('owner-approvals-table-body');
  const historyBody = document.getElementById('owner-approvals-history-table-body');
  if (!pendingBody || !historyBody) return;

  // Render Pending Approvals
  pendingBody.innerHTML = '';
  if (!data.pending || data.pending.length === 0) {
    pendingBody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--text-muted)">Tidak ada permintaan pembatalan aktif.</td></tr>';
  } else {
    data.pending.forEach(t => {
      const tr = document.createElement('tr');
      
      let itemsList = '';
      if (t.items && t.items.length > 0) {
        t.items.forEach(it => {
          const name = it.item_name || (allItems.find(i => i.id === it.item_id)?.name) || 'Barang';
          itemsList += `${name} (${it.qty}x), `;
        });
        itemsList = itemsList.slice(0, -2);
      } else {
        itemsList = '-';
      }
      
      const dateFormatted = new Date(t.date).toLocaleString('id-ID', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      const reasonHtml = t.cancel_reason ? `<div style="margin-top:4px; font-size:0.78rem; color:#dc2626;"><strong>Alasan:</strong> ${escapeHtml(t.cancel_reason)}</div>` : '';
      
      tr.innerHTML = `
        <td><code>${t.doc_number}</code></td>
        <td><strong>${escapeHtml(t.cashier_username || t.cashier_name || 'Staff')}</strong></td>
        <td><span class="muted">${dateFormatted}</span></td>
        <td><strong style="color:var(--text-main);">Rp ${t.total_price.toLocaleString('id-ID')}</strong></td>
        <td>
          <div style="font-size:0.85rem">${escapeHtml(itemsList)}</div>
          ${reasonHtml}
        </td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-success btn-sm" onclick="handleApprovalAction('${t.id}', 'approve')" style="font-weight:700; padding:5px 12px;">✅ Setujui</button>
            <button class="btn btn-danger btn-sm" onclick="handleApprovalAction('${t.id}', 'reject')" style="font-weight:700; padding:5px 12px;">❌ Tolak</button>
          </div>
        </td>
      `;
      pendingBody.appendChild(tr);
    });
  }
  
  // Render History
  historyBody.innerHTML = '';
  if (!data.history || data.history.length === 0) {
    historyBody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--text-muted)">Belum ada histori pembatalan.</td></tr>';
  } else {
    data.history.forEach(t => {
      const tr = document.createElement('tr');
      
      const dateFormatted = new Date(t.date).toLocaleString('id-ID', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      const actionDate = t.cancel_action_at 
        ? new Date(t.cancel_action_at).toLocaleString('id-ID', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        : '-';
        
      let statusText = '';
      if (t.cancel_status === 'approved') {
        statusText = '<span class="role-badge" style="background:#ef4444; color:#fff">Disetujui Batal</span>';
      } else if (t.cancel_status === 'rejected') {
        statusText = '<span class="role-badge" style="background:#6b7280; color:#fff">Ditolak Batal</span>';
      }
      
      tr.innerHTML = `
        <td><code>${t.doc_number}</code></td>
        <td><strong>${escapeHtml(t.cashier_username || t.cashier_name || 'Staff')}</strong></td>
        <td><span class="muted">${dateFormatted}</span></td>
        <td><strong>Rp ${t.total_price.toLocaleString('id-ID')}</strong></td>
        <td>Owner</td>
        <td>${statusText}</td>
        <td><span class="muted">${actionDate}</span></td>
      `;
      historyBody.appendChild(tr);
    });
  }
}

function updatePendingApprovalsBadge(pendingCount) {
  const navItem = document.querySelector('[data-target="view-approvals"]');
  if (!navItem) return;
  
  let badge = navItem.querySelector('.badge-pending-count');
  if (pendingCount > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'badge-pending-count';
      badge.style.cssText = 'background:#ef4444; color:#fff; border-radius:10px; padding:2px 7px; font-size:0.72rem; font-weight:800; margin-left:auto;';
      navItem.appendChild(badge);
    }
    badge.textContent = pendingCount;
  } else {
    if (badge) badge.remove();
  }
}

// Periodic background polling for Owner approvals badge and live tables
setInterval(async () => {
  if (currentRole === 'owner') {
    try {
      const data = await dbService.getApprovals();
      updatePendingApprovalsBadge(data.pending ? data.pending.length : 0);
      const viewApprovals = document.getElementById('view-approvals');
      if (viewApprovals && !viewApprovals.classList.contains('hidden')) {
        renderOwnerApprovalsTables(data);
      }
    } catch (e) {}
  }
}, 5000);

async function handleApprovalAction(trxId, action) {
  const verb = action === 'approve' ? 'menyetujui' : 'menolak';
  const conf = confirm(`Apakah Anda yakin ingin ${verb} pembatalan transaksi ini?`);
  if (!conf) return;
  
  try {
    const res = await dbService.approveCancel(trxId, action);
    alert(res.message || `Transaksi berhasil ${action === 'approve' ? 'dibatalkan dan stok dikembalikan' : 'ditolak pembatalannya'}.`);
    loadOwnerApprovals();
    await loadCatalog(); // Refresh owner stock catalog if approved
  } catch (err) {
    alert('Gagal memproses persetujuan: ' + err.message);
  }
}

window.handleApprovalAction = handleApprovalAction;

// ==========================================
// UTILITIES
// ==========================================
function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
}

// ==========================================
// HELPER: FORMAT DATE
// ==========================================
function formatDateTime(dtStr) {
  if (!dtStr) return '-';
  try {
    const d = new Date(dtStr);
    return d.toLocaleDateString('id-ID', { day:'2-digit', month:'short', year:'numeric' }) + ' ' +
           d.toLocaleTimeString('id-ID', { hour:'2-digit', minute:'2-digit' });
  } catch(e) { return dtStr; }
}

// ==========================================
// MASTER DATA: KATEGORI (Modern & Friendly UI/UX)
// ==========================================

let kategoriViewMode = 'cards'; // 'cards' or 'table'
let kategoriFilterStatus = 'all'; // 'all', 'has-items', 'empty'
let kategoriSortOrder = 'name-asc';

// Helper: Global Toast Notification
function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast-item toast-${type}`;
  
  let icon = '✅';
  if (type === 'error') icon = '⚠️';
  if (type === 'info') icon = 'ℹ️';
  if (type === 'delete') icon = '🗑️';

  toast.innerHTML = `
    <span class="toast-icon">${icon}</span>
    <span class="toast-text">${escapeHtml(message)}</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.animation = 'toastSlideOut 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards';
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 250);
  }, 3200);
}
window.showToast = showToast;

// Helper: Smart Category Icon based on name
function getCategoryIcon(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('sembako') || n.includes('beras') || n.includes('pokok') || n.includes('gula') || n.includes('minyak') || n.includes('telur') || n.includes('tepung')) return '🍚';
  if (n.includes('snack') || n.includes('camilan') || n.includes('biskuit') || n.includes('kue') || n.includes('cokelat') || n.includes('keripik')) return '🍪';
  if (n.includes('minum') || n.includes('kopi') || n.includes('jus') || n.includes('teh') || n.includes('susu') || n.includes('air') || n.includes('soda')) return '🥤';
  if (n.includes('mie') || n.includes('mi ') || n.includes('pasta') || n.includes('instan') || n.includes('ramen') || n.includes('sarden') || n.includes('kaleng')) return '🍜';
  if (n.includes('sabun') || n.includes('shampoo') || n.includes('sampo') || n.includes('mandi') || n.includes('gigi') || n.includes('perawatan') || n.includes('kosmetik') || n.includes('parfum')) return '🧴';
  if (n.includes('bersih') || n.includes('cuci') || n.includes('deterjen') || n.includes('sapu') || n.includes('rumah') || n.includes('tisu') || n.includes('pel')) return '🧹';
  if (n.includes('bumbu') || n.includes('kecap') || n.includes('saus') || n.includes('rempah') || n.includes('garam') || n.includes('dapur') || n.includes('masak')) return '🥫';
  if (n.includes('rokok') || n.includes('tembakau') || n.includes('vape')) return '🚬';
  if (n.includes('tulis') || n.includes('buku') || n.includes('kantor') || n.includes('kertas') || n.includes('pulpen') || n.includes('atk')) return '✏️';
  if (n.includes('obat') || n.includes('vitamin') || n.includes('kesehatan') || n.includes('medis') || n.includes('plaster')) return '💊';
  if (n.includes('elektronik') || n.includes('baterai') || n.includes('lampu') || n.includes('listrik') || n.includes('kabel')) return '💡';
  if (n.includes('buah') || n.includes('sayur') || n.includes('segar')) return '🍎';
  if (n.includes('roti') || n.includes('bakery')) return '🍞';
  if (n.includes('bayi') || n.includes('anak') || n.includes('popok')) return '👶';
  return '🏷️';
}

async function loadMasterKategori() {
  const cardsContainer = document.getElementById('kategori-cards-container');
  const tbody = document.getElementById('kategori-table-body');
  
  if (cardsContainer) {
    cardsContainer.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 40px; color: var(--text-muted);">
        <div style="font-size: 2rem; margin-bottom: 8px;">⏳</div>
        <p style="font-weight: 600;">Memuat data kategori...</p>
      </div>
    `;
  }
  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="7" class="master-empty-row">Memuat data...</td></tr>';
  }

  try {
    // Pastikan catalog allItems juga termuat agar hitungan produk per kategori akurat
    if (!allItems || allItems.length === 0) {
      try { allItems = await dbService.getItems(); } catch(e){}
    }
    allCategories = await dbService.getCategories();
    renderKategoriUI();
  } catch(err) {
    if (cardsContainer) {
      cardsContainer.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 30px; color: var(--danger);">
          <div style="font-size: 2rem; margin-bottom: 8px;">⚠️</div>
          <p>Gagal memuat kategori: ${escapeHtml(err.message)}</p>
        </div>
      `;
    }
  }
}

function updateKategoriStats(categoriesWithCount) {
  const totalCount = categoriesWithCount.length;
  const activeCount = categoriesWithCount.filter(c => c.item_count > 0).length;
  const emptyCount = categoriesWithCount.filter(c => c.item_count === 0).length;
  const totalItems = categoriesWithCount.reduce((sum, c) => sum + (c.item_count || 0), 0);

  const elTotal = document.getElementById('kategori-stat-count-total');
  const elActive = document.getElementById('kategori-stat-count-active');
  const elEmpty = document.getElementById('kategori-stat-count-empty');
  const elItems = document.getElementById('kategori-stat-count-items');

  if (elTotal) elTotal.textContent = totalCount;
  if (elActive) elActive.textContent = activeCount;
  if (elEmpty) elEmpty.textContent = emptyCount;
  if (elItems) elItems.textContent = totalItems;

  const chipAll = document.getElementById('chip-cat-all');
  const chipHas = document.getElementById('chip-cat-has');
  const chipEmpty = document.getElementById('chip-cat-empty');
  if (chipAll) chipAll.textContent = totalCount;
  if (chipHas) chipHas.textContent = activeCount;
  if (chipEmpty) chipEmpty.textContent = emptyCount;
}

function renderKategoriUI() {
  const cardsContainer = document.getElementById('kategori-cards-container');
  const tbody = document.getElementById('kategori-table-body');
  const searchInput = document.getElementById('kategori-search-inline');
  const btnClearSearch = document.getElementById('btn-clear-kategori-search');
  const query = (searchInput?.value || '').trim().toLowerCase();

  if (btnClearSearch) {
    btnClearSearch.classList.toggle('hidden', query.length === 0);
  }

  // Lengkapi info kategori dengan hitungan produk riil
  const enrichedCategories = allCategories.map(cat => {
    const matchedProducts = (allItems || []).filter(i => String(i.category_id) === String(cat.id));
    return {
      ...cat,
      item_count: matchedProducts.length,
      icon: getCategoryIcon(cat.name)
    };
  });

  // Perbarui Kartu Statistik
  updateKategoriStats(enrichedCategories);

  // 1. Filter Pencarian Teks
  let filtered = [...enrichedCategories];
  if (query) {
    filtered = filtered.filter(c => 
      (c.name && c.name.toLowerCase().includes(query)) ||
      (c.description && c.description.toLowerCase().includes(query))
    );
  }

  // 2. Filter Status Chips
  if (kategoriFilterStatus === 'has-items') {
    filtered = filtered.filter(c => c.item_count > 0);
  } else if (kategoriFilterStatus === 'empty') {
    filtered = filtered.filter(c => c.item_count === 0);
  }

  // 3. Pengurutan Data
  filtered.sort((a, b) => {
    if (kategoriSortOrder === 'name-asc') {
      return (a.name || '').localeCompare(b.name || '');
    } else if (kategoriSortOrder === 'name-desc') {
      return (b.name || '').localeCompare(a.name || '');
    } else if (kategoriSortOrder === 'items-desc') {
      return (b.item_count || 0) - (a.item_count || 0);
    } else if (kategoriSortOrder === 'items-asc') {
      return (a.item_count || 0) - (b.item_count || 0);
    } else if (kategoriSortOrder === 'newest') {
      return new Date(b.created_at || 0) - new Date(a.created_at || 0);
    }
    return 0;
  });

  // Perbarui Footer Info Tabel
  const footerInfo = document.getElementById('kategori-table-footer-info');
  if (footerInfo) {
    footerInfo.textContent = `Menampilkan ${filtered.length} dari ${enrichedCategories.length} kategori`;
  }

  // Render Mode Kartu (Grid)
  if (cardsContainer) {
    if (enrichedCategories.length === 0) {
      cardsContainer.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 48px 20px; background: var(--bg-card); border: 1.5px dashed var(--border); border-radius: var(--radius-lg);">
          <div style="font-size: 3rem; margin-bottom: 12px;">🏷️</div>
          <h3 style="font-size: 1.2rem; font-weight: 700; margin-bottom: 6px; color: var(--text-main);">Belum Ada Kategori Terdaftar</h3>
          <p style="color: var(--text-muted); font-size: 0.88rem; max-width: 420px; margin: 0 auto 18px;">
            Mulai kelompokkan produk toko Anda seperti Sembako, Makanan, Minuman, dll. agar kasir lebih mudah mencari barang.
          </p>
          <button type="button" class="btn-master-add" onclick="openAddKategori()">
            <span>＋</span> Buat Kategori Pertama
          </button>
        </div>
      `;
    } else if (filtered.length === 0) {
      cardsContainer.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 40px 20px; background: var(--bg-card); border: 1px solid var(--border); border-radius: var(--radius-lg);">
          <div style="font-size: 2.5rem; margin-bottom: 10px;">🔍</div>
          <h3 style="font-size: 1.1rem; font-weight: 700; color: var(--text-main); margin-bottom: 4px;">Kategori Tidak Ditemukan</h3>
          <p style="color: var(--text-muted); font-size: 0.85rem;">Tidak ada hasil untuk kata kunci "<strong>${escapeHtml(query)}</strong>"</p>
          <button type="button" class="btn btn-outline" style="margin-top: 12px; font-size: 0.85rem;" onclick="resetKategoriFilter()">Reset Pencarian</button>
        </div>
      `;
    } else {
      cardsContainer.innerHTML = filtered.map(cat => {
        const hasProducts = cat.item_count > 0;
        const deleteDisabled = hasProducts ? 'disabled' : '';
        const deleteTooltip = hasProducts 
          ? `Tidak dapat dihapus karena digunakan oleh ${cat.item_count} produk` 
          : 'Hapus kategori';

        return `
          <div class="category-card" data-cat-id="${cat.id}">
            <div>
              <div class="category-card-top">
                <div class="category-card-icon">${cat.icon}</div>
                <div class="category-card-body">
                  <h3 class="category-card-title">${escapeHtml(cat.name)}</h3>
                  <p class="category-card-desc">${escapeHtml(cat.description) || '<em style="opacity:0.6;">Tanpa deskripsi tambahan</em>'}</p>
                </div>
              </div>

              <div class="category-meta-row">
                <span class="category-item-count-badge ${hasProducts ? 'has-items' : 'is-empty'}">
                  ${hasProducts ? '📦 ' + cat.item_count + ' Produk' : '📭 0 Produk'}
                </span>
                <span class="category-creator-info">👤 ${escapeHtml(cat.created_by || 'system')}</span>
              </div>
            </div>

            <div class="category-card-footer">
              <span style="font-size: 0.73rem; color: #94a3b8;">Diperbarui: ${formatDateTime(cat.updated_at)}</span>
              <div class="category-actions-group">
                <button type="button" class="btn-card-edit" onclick="openEditKategori('${cat.id}')" title="Edit Kategori">
                  ✏️ Edit
                </button>
                <button type="button" class="btn-card-delete" onclick="deleteKategori('${cat.id}', '${escapeHtml(cat.name)}', ${cat.item_count})" title="${deleteTooltip}" ${deleteDisabled}>
                  🗑️
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // Render Mode Tabel
  if (tbody) {
    if (enrichedCategories.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="master-empty-row"><div class="master-empty-box">🏷️<p>Belum ada kategori terdaftar.</p></div></td></tr>';
    } else if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="master-empty-row"><div class="master-empty-box">🔍<p>Kategori tidak ditemukan untuk pencarian "' + escapeHtml(query) + '".</p></div></td></tr>';
    } else {
      tbody.innerHTML = filtered.map((cat, idx) => {
        const hasProducts = cat.item_count > 0;
        const deleteDisabled = hasProducts ? 'disabled' : '';
        const deleteTooltip = hasProducts 
          ? `Tidak dapat dihapus karena digunakan oleh ${cat.item_count} produk` 
          : 'Hapus kategori';

        return `
          <tr class="master-row-hover">
            <td style="text-align:center;color:var(--text-muted);font-weight:600;">${idx + 1}</td>
            <td>
              <div class="master-item-name-cell">
                <span class="master-badge-icon">${cat.icon}</span>
                <strong class="master-primary-name">${escapeHtml(cat.name)}</strong>
              </div>
            </td>
            <td style="color:var(--text-muted);font-size:0.875rem;">${escapeHtml(cat.description) || '<em style="opacity:0.6;">-</em>'}</td>
            <td>
              <span class="category-item-count-badge ${hasProducts ? 'has-items' : 'is-empty'}">
                ${hasProducts ? '📦 ' + cat.item_count + ' Produk' : '📭 0 Produk'}
              </span>
            </td>
            <td style="font-size:0.82rem;color:var(--text-muted);"><span class="user-chip">👤 ${escapeHtml(cat.created_by) || '-'}</span></td>
            <td style="font-size:0.82rem;color:var(--text-muted);">${formatDateTime(cat.updated_at)}</td>
            <td style="text-align:center;">
              <div class="master-row-actions">
                <button type="button" class="btn-action-edit" onclick="openEditKategori('${cat.id}')" title="Edit Kategori">✏️ Edit</button>
                <button type="button" class="btn-action-delete" onclick="deleteKategori('${cat.id}', '${escapeHtml(cat.name)}', ${cat.item_count})" title="${deleteTooltip}" ${deleteDisabled}>🗑️</button>
              </div>
            </td>
          </tr>
        `;
      }).join('');
    }
  }
}

function resetKategoriFilter() {
  const searchInput = document.getElementById('kategori-search-inline');
  if (searchInput) searchInput.value = '';
  kategoriFilterStatus = 'all';
  document.querySelectorAll('#kategori-filter-chips .kategori-chip').forEach(c => {
    c.classList.toggle('active', c.dataset.filter === 'all');
  });
  renderKategoriUI();
}

function switchKategoriViewMode(mode) {
  kategoriViewMode = mode;
  const cardsContainer = document.getElementById('kategori-cards-container');
  const tableContainer = document.getElementById('kategori-table-container');
  const btnCards = document.getElementById('btn-cat-view-cards');
  const btnTable = document.getElementById('btn-cat-view-table');

  if (mode === 'cards') {
    if (cardsContainer) cardsContainer.classList.remove('hidden');
    if (tableContainer) tableContainer.classList.add('hidden');
    if (btnCards) btnCards.classList.add('active');
    if (btnTable) btnTable.classList.remove('active');
  } else {
    if (cardsContainer) cardsContainer.classList.add('hidden');
    if (tableContainer) tableContainer.classList.remove('hidden');
    if (btnCards) btnCards.classList.remove('active');
    if (btnTable) btnTable.classList.add('active');
  }
}

function updateCategoryModalPreview() {
  const nameInput = document.getElementById('kategori-name');
  const descInput = document.getElementById('kategori-description');
  const previewIcon = document.getElementById('live-preview-icon');
  const inputIcon = document.getElementById('preview-category-icon');
  const previewName = document.getElementById('live-preview-name');
  const previewDesc = document.getElementById('live-preview-desc');
  const modalBadge = document.getElementById('modal-kategori-icon-badge');

  const nameVal = nameInput ? nameInput.value.trim() : '';
  const descVal = descInput ? descInput.value.trim() : '';
  const detectedIcon = getCategoryIcon(nameVal);

  if (previewIcon) previewIcon.textContent = detectedIcon;
  if (inputIcon) inputIcon.textContent = detectedIcon;
  if (modalBadge) modalBadge.textContent = detectedIcon;

  if (previewName) {
    previewName.textContent = nameVal || 'Nama Kategori';
    previewName.style.opacity = nameVal ? '1' : '0.6';
  }
  if (previewDesc) {
    previewDesc.textContent = descVal || 'Deskripsi kategori...';
    previewDesc.style.opacity = descVal ? '1' : '0.6';
  }
}

function openAddKategori() {
  const title = document.getElementById('modal-kategori-title');
  if (title) title.textContent = 'Tambah Kategori Baru';
  
  document.getElementById('kategori-edit-id').value = '';
  document.getElementById('kategori-name').value = '';
  document.getElementById('kategori-description').value = '';

  const presetWrapper = document.getElementById('preset-suggestions-wrapper');
  if (presetWrapper) presetWrapper.classList.remove('hidden');

  updateCategoryModalPreview();

  const modal = document.getElementById('modal-kategori');
  if (modal) modal.classList.remove('hidden');
  
  setTimeout(() => {
    document.getElementById('kategori-name')?.focus();
  }, 100);
}

function openEditKategori(id) {
  const cat = allCategories.find(c => String(c.id) === String(id));
  if (!cat) return;

  const title = document.getElementById('modal-kategori-title');
  if (title) title.textContent = 'Edit Kategori: ' + cat.name;

  document.getElementById('kategori-edit-id').value = cat.id;
  document.getElementById('kategori-name').value = cat.name;
  document.getElementById('kategori-description').value = cat.description || '';

  const presetWrapper = document.getElementById('preset-suggestions-wrapper');
  if (presetWrapper) presetWrapper.classList.add('hidden'); // Sembunyikan rekomendasi saat edit

  const countBadge = document.getElementById('live-preview-badge');
  const count = (allItems || []).filter(i => String(i.category_id) === String(cat.id)).length;
  if (countBadge) countBadge.textContent = `${count} Produk`;

  updateCategoryModalPreview();

  const modal = document.getElementById('modal-kategori');
  if (modal) modal.classList.remove('hidden');

  setTimeout(() => {
    document.getElementById('kategori-name')?.focus();
  }, 100);
}

async function handleFormKategori(e) {
  e.preventDefault();
  const id = document.getElementById('kategori-edit-id').value;
  const nameInput = document.getElementById('kategori-name');
  const name = nameInput.value.trim();
  const description = document.getElementById('kategori-description').value.trim();
  const user_id = currentUser?.username || 'system';

  if (!name) {
    alert('Nama kategori wajib diisi!');
    nameInput.focus();
    return;
  }

  // Validasi duplikat nama kategori
  const isDuplicate = allCategories.some(c => 
    c.name.toLowerCase() === name.toLowerCase() && String(c.id) !== String(id)
  );
  if (isDuplicate) {
    alert(`Kategori dengan nama "${name}" sudah ada. Gunakan nama yang berbeda.`);
    nameInput.focus();
    return;
  }

  const btnSave = document.getElementById('btn-save-kategori');
  if (btnSave) {
    btnSave.disabled = true;
    btnSave.innerHTML = '<span>⏳</span> Menyimpan...';
  }

  try {
    if (id) {
      await dbService.updateCategory(id, { name, description, user_id });
      showToast(`Kategori "${name}" berhasil diperbarui!`, 'success');
    } else {
      await dbService.createCategory({ name, description, user_id });
      showToast(`Kategori baru "${name}" berhasil ditambahkan!`, 'success');
    }

    document.getElementById('modal-kategori').classList.add('hidden');
    await loadMasterKategori();
    populateCategoryDropdowns();
  } catch(err) {
    alert('Gagal menyimpan kategori: ' + err.message);
  } finally {
    if (btnSave) {
      btnSave.disabled = false;
      btnSave.innerHTML = '<span class="save-icon">💾</span> Simpan Kategori';
    }
  }
}

async function deleteKategori(id, name, itemCount = 0) {
  if (itemCount > 0) {
    alert(`Kategori "${name}" tidak dapat dihapus karena masih digunakan oleh ${itemCount} produk.\n\nSilakan ubah kategori produk-produk tersebut ke kategori lain terlebih dahulu pada menu Master Produk.`);
    return;
  }

  if (!confirm(`Apakah Anda yakin ingin menghapus kategori "${name}"?\nAksi ini akan menghapus kategori secara permanen.`)) {
    return;
  }

  try {
    await dbService.deleteCategory(id);
    showToast(`Kategori "${name}" berhasil dihapus.`, 'delete');
    await loadMasterKategori();
    populateCategoryDropdowns();
  } catch(err) {
    alert('Gagal menghapus: ' + err.message);
  }
}

function setupKategoriEventListeners() {
  document.getElementById('btn-open-modal-kategori')?.addEventListener('click', openAddKategori);
  document.getElementById('btn-close-modal-kategori')?.addEventListener('click', () => {
    document.getElementById('modal-kategori').classList.add('hidden');
  });
  document.getElementById('btn-cancel-kategori')?.addEventListener('click', () => {
    document.getElementById('modal-kategori').classList.add('hidden');
  });
  document.getElementById('form-kategori')?.addEventListener('submit', handleFormKategori);

  // Live input synchronization for Modal Preview
  const katNameInput = document.getElementById('kategori-name');
  const katDescInput = document.getElementById('kategori-description');
  if (katNameInput) katNameInput.addEventListener('input', updateCategoryModalPreview);
  if (katDescInput) katDescInput.addEventListener('input', updateCategoryModalPreview);

  // Quick preset chips click
  document.querySelectorAll('#category-presets-list .preset-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const name = chip.dataset.name;
      const desc = chip.dataset.desc;
      if (katNameInput) katNameInput.value = name;
      if (katDescInput) katDescInput.value = desc;
      updateCategoryModalPreview();
      katNameInput.focus();
    });
  });

  // Search input inline
  const searchInline = document.getElementById('kategori-search-inline');
  if (searchInline) {
    searchInline.addEventListener('input', () => renderKategoriUI());
  }

  // Clear search button
  const btnClearSearch = document.getElementById('btn-clear-kategori-search');
  if (btnClearSearch) {
    btnClearSearch.addEventListener('click', () => {
      if (searchInline) {
        searchInline.value = '';
        searchInline.focus();
      }
      renderKategoriUI();
    });
  }

  // Filter chips click (Semua, Ada Produk, Kosong)
  document.querySelectorAll('#kategori-filter-chips .kategori-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#kategori-filter-chips .kategori-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      kategoriFilterStatus = chip.dataset.filter;
      renderKategoriUI();
    });
  });

  // Sort select dropdown
  const sortSelect = document.getElementById('kategori-sort-select');
  if (sortSelect) {
    sortSelect.addEventListener('change', (e) => {
      kategoriSortOrder = e.target.value;
      renderKategoriUI();
    });
  }

  // View toggle buttons (Cards vs Table)
  document.getElementById('btn-cat-view-cards')?.addEventListener('click', () => switchKategoriViewMode('cards'));
  document.getElementById('btn-cat-view-table')?.addEventListener('click', () => switchKategoriViewMode('table'));
}

window.openEditKategori = openEditKategori;
window.deleteKategori = deleteKategori;
window.openAddKategori = openAddKategori;
window.resetKategoriFilter = resetKategoriFilter;
window.switchKategoriViewMode = switchKategoriViewMode;

// ==========================================
// MASTER DATA: SATUAN
// ==========================================
async function loadMasterSatuan() {
  const tbody = document.getElementById('satuan-table-body');
  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:20px;color:var(--text-muted);">Memuat...</td></tr>';
  try {
    allUnits = await dbService.getUnits();
    renderSatuanTable();
  } catch(err) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--danger);">Gagal memuat: ${err.message}</td></tr>`;
  }
}

function renderSatuanTable() {
  const tbody = document.getElementById('satuan-table-body');
  const countBadge = document.getElementById('satuan-stat-total');
  const searchInput = document.getElementById('satuan-search-inline');
  const query = (searchInput?.value || '').trim().toLowerCase();

  let filtered = [...allUnits];
  if (query) {
    filtered = filtered.filter(u => 
      (u.name && u.name.toLowerCase().includes(query)) ||
      (u.code && u.code.toLowerCase().includes(query))
    );
  }

  if (countBadge) {
    countBadge.textContent = query 
      ? `${filtered.length} dari ${allUnits.length} satuan` 
      : `${allUnits.length} satuan`;
  }

  if (!tbody) return;
  if (!allUnits.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="master-empty-row"><div class="master-empty-box">📐<p>Belum ada satuan terdaftar.</p></div></td></tr>';
    return;
  }
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="master-empty-row"><div class="master-empty-box">🔍<p>Satuan tidak ditemukan untuk pencarian "' + escapeHtml(query) + '".</p></div></td></tr>';
    return;
  }

  tbody.innerHTML = '';
  filtered.forEach((unit, idx) => {
    const tr = document.createElement('tr');
    tr.className = 'master-row-hover';
    tr.innerHTML = `
      <td style="text-align:center;color:var(--text-muted);font-weight:600;">${idx + 1}</td>
      <td>
        <div class="master-item-name-cell">
          <span class="master-badge-icon">📐</span>
          <strong class="master-primary-name">${escapeHtml(unit.name)}</strong>
        </div>
      </td>
      <td style="text-align:center;"><span class="unit-code-chip">${escapeHtml(unit.code)}</span></td>
      <td style="font-size:0.82rem;color:var(--text-muted);"><span class="user-chip">👤 ${escapeHtml(unit.created_by) || '-'}</span></td>
      <td style="font-size:0.82rem;color:var(--text-muted);">${formatDateTime(unit.updated_at)}</td>
      <td style="text-align:center;">
        <div class="master-row-actions">
          <button type="button" class="btn-action-edit" onclick="openEditSatuan('${unit.id}')" title="Edit Satuan">✏️ Edit</button>
          <button type="button" class="btn-action-delete" onclick="deleteSatuan('${unit.id}','${escapeHtml(unit.name)}')" title="Hapus Satuan">🗑️</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function openAddSatuan() {
  document.getElementById('modal-satuan-title').textContent = 'Tambah Satuan';
  document.getElementById('satuan-edit-id').value = '';
  document.getElementById('satuan-name').value = '';
  document.getElementById('satuan-code').value = '';
  document.getElementById('modal-satuan').classList.remove('hidden');
  document.getElementById('satuan-name').focus();
}

function openEditSatuan(id) {
  const unit = allUnits.find(u => u.id === id);
  if (!unit) return;
  document.getElementById('modal-satuan-title').textContent = 'Edit Satuan';
  document.getElementById('satuan-edit-id').value = unit.id;
  document.getElementById('satuan-name').value = unit.name;
  document.getElementById('satuan-code').value = unit.code;
  document.getElementById('modal-satuan').classList.remove('hidden');
  document.getElementById('satuan-name').focus();
}

async function handleFormSatuan(e) {
  e.preventDefault();
  const id = document.getElementById('satuan-edit-id').value;
  const name = document.getElementById('satuan-name').value.trim();
  const code = document.getElementById('satuan-code').value.trim().toUpperCase();
  const user_id = currentUser?.username || 'system';

  try {
    if (id) {
      await dbService.updateUnit(id, { name, code, user_id });
    } else {
      await dbService.createUnit({ name, code, user_id });
    }
    document.getElementById('modal-satuan').classList.add('hidden');
    await loadMasterSatuan();
    populateUnitDropdowns();
  } catch(err) {
    alert('Gagal: ' + err.message);
  }
}

async function deleteSatuan(id, name) {
  if (!confirm(`Hapus satuan "${name}"? Aksi ini tidak dapat dibatalkan.`)) return;
  try {
    await dbService.deleteUnit(id);
    await loadMasterSatuan();
    populateUnitDropdowns();
  } catch(err) {
    alert('Gagal hapus: ' + err.message);
  }
}

function setupSatuanEventListeners() {
  document.getElementById('btn-open-modal-satuan')?.addEventListener('click', openAddSatuan);
  document.getElementById('btn-close-modal-satuan')?.addEventListener('click', () => document.getElementById('modal-satuan').classList.add('hidden'));
  document.getElementById('btn-cancel-satuan')?.addEventListener('click', () => document.getElementById('modal-satuan').classList.add('hidden'));
  document.getElementById('form-satuan')?.addEventListener('submit', handleFormSatuan);

  const searchInline = document.getElementById('satuan-search-inline');
  if (searchInline) {
    searchInline.addEventListener('input', () => renderSatuanTable());
  }
}

window.openEditSatuan = openEditSatuan;
window.deleteSatuan = deleteSatuan;

// ==========================================
// HELPER: POPULATE DROPDOWNS
// ==========================================
async function loadCategoriesAndUnits() {
  try {
    allCategories = await dbService.getCategories();
    allUnits = await dbService.getUnits();
    populateCategoryDropdowns();
    populateUnitDropdowns();
  } catch(err) { console.error('Error load cats/units:', err); }
}

function populateCategoryDropdowns() {
  const selects = ['add-item-category', 'edit-item-category', 'produk-category-id'];
  selects.forEach(selId => {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const val = sel.value;
    sel.innerHTML = '<option value="">-- Pilih Kategori --</option>';
    allCategories.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = cat.name;
      sel.appendChild(opt);
    });
    if (val) sel.value = val;
  });
}

function populateUnitDropdowns() {
  const selects = ['add-item-unit', 'edit-item-unit', 'produk-unit-id'];
  selects.forEach(selId => {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const val = sel.value;
    sel.innerHTML = '<option value="">-- Pilih Satuan --</option>';
    allUnits.forEach(unit => {
      const opt = document.createElement('option');
      opt.value = unit.id;
      opt.textContent = `${unit.name} (${unit.code})`;
      sel.appendChild(opt);
    });
    if (val) sel.value = val;
  });
}

// ==========================================
// MASTER DATA: PRODUK
// ==========================================
let produkFilterStatus = 'all';
let produkFilterCategory = '';
let produkFilterUnit = '';
let produkSort = 'name_asc';
let produkSearchQuery = '';

async function loadMasterProduk() {
  const tbody = document.getElementById('produk-table-body');
  if (tbody) tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;padding:30px;color:var(--text-muted);">Memuat data produk...</td></tr>';
  try {
    await loadCategoriesAndUnits();
    allProduk = await dbService.getItems();
    populateProdukFilterDropdowns();
    updateProdukKPIs();
    filterAndRenderProdukTable();
  } catch(err) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--danger);padding:24px;">Gagal memuat: ${err.message}</td></tr>`;
  }
}

function populateProdukFilterDropdowns() {
  const catSel = document.getElementById('produk-filter-category');
  if (catSel) {
    const curVal = catSel.value;
    catSel.innerHTML = '<option value="">Semua Kategori</option>';
    allCategories.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      catSel.appendChild(opt);
    });
    if (curVal) catSel.value = curVal;
  }

  const unitSel = document.getElementById('produk-filter-unit');
  if (unitSel) {
    const curVal = unitSel.value;
    unitSel.innerHTML = '<option value="">Semua Satuan</option>';
    allUnits.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `${u.name} (${u.code})`;
      unitSel.appendChild(opt);
    });
    if (curVal) unitSel.value = curVal;
  }
}

function updateProdukKPIs() {
  const total = allProduk.length;
  let readyCount = 0;
  let lowCount = 0;
  let emptyCount = 0;

  allProduk.forEach(p => {
    const stock = p.stock || 0;
    if (stock > 10) {
      readyCount++;
    } else if (stock > 0) {
      lowCount++;
    } else {
      emptyCount++;
    }
  });

  // KPI cards
  const elTotalSku = document.getElementById('kpi-produk-total-sku');
  const elReady = document.getElementById('kpi-produk-ready');
  const elRestock = document.getElementById('kpi-produk-restock');

  if (elTotalSku) elTotalSku.textContent = `${total} SKU`;
  if (elReady) elReady.textContent = `${readyCount} Produk`;
  if (elRestock) elRestock.textContent = `${lowCount + emptyCount} Produk (${lowCount} menipis, ${emptyCount} habis)`;

  // Chip counts
  const elChipAll = document.getElementById('produk-chip-count-all');
  const elChipReady = document.getElementById('produk-chip-count-ready');
  const elChipLow = document.getElementById('produk-chip-count-low');
  const elChipEmpty = document.getElementById('produk-chip-count-empty');

  if (elChipAll) elChipAll.textContent = total;
  if (elChipReady) elChipReady.textContent = readyCount;
  if (elChipLow) elChipLow.textContent = lowCount;
  if (elChipEmpty) elChipEmpty.textContent = emptyCount;
}

function filterAndRenderProdukTable() {
  const tbody = document.getElementById('produk-table-body');
  const metaInfo = document.getElementById('produk-items-count-info');
  if (!tbody) return;

  let filtered = [...allProduk];

  // 1. Filter Status Stok
  if (produkFilterStatus === 'ready') {
    filtered = filtered.filter(p => (p.stock || 0) > 10);
  } else if (produkFilterStatus === 'low') {
    filtered = filtered.filter(p => (p.stock || 0) > 0 && (p.stock || 0) <= 10);
  } else if (produkFilterStatus === 'empty') {
    filtered = filtered.filter(p => (p.stock || 0) <= 0);
  }

  // 2. Filter Kategori
  if (produkFilterCategory) {
    filtered = filtered.filter(p => String(p.category_id) === String(produkFilterCategory));
  }

  // 3. Filter Satuan
  if (produkFilterUnit) {
    filtered = filtered.filter(p => String(p.unit_id) === String(produkFilterUnit));
  }

  // 4. Search Barcode / Nama / Kategori
  if (produkSearchQuery) {
    const q = produkSearchQuery.toLowerCase().trim();
    filtered = filtered.filter(p => 
      (p.name && p.name.toLowerCase().includes(q)) || 
      (p.code && p.code.toLowerCase().includes(q)) ||
      (p.category_name && p.category_name.toLowerCase().includes(q))
    );
  }

  // 5. Sortir
  filtered.sort((a, b) => {
    if (produkSort === 'name_asc') return (a.name || '').localeCompare(b.name || '');
    if (produkSort === 'name_desc') return (b.name || '').localeCompare(a.name || '');
    if (produkSort === 'stock_desc') return (b.stock || 0) - (a.stock || 0);
    if (produkSort === 'stock_asc') return (a.stock || 0) - (b.stock || 0);
    if (produkSort === 'price_asc') return (a.price_retail || 0) - (b.price_retail || 0);
    if (produkSort === 'price_desc') return (b.price_retail || 0) - (a.price_retail || 0);
    return 0;
  });

  if (metaInfo) {
    metaInfo.textContent = `Menampilkan ${filtered.length} dari ${allProduk.length} produk terdaftar`;
  }

  if (!filtered.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align:center;padding:48px 20px;color:var(--text-muted);">
          <div style="font-size:2rem;margin-bottom:8px;">🔍</div>
          <div style="font-weight:600;font-size:1rem;color:var(--text-main);">Tidak ada produk yang cocok</div>
          <p style="margin:4px 0 0 0;font-size:0.85rem;">Coba sesuaikan kata kunci pencarian atau ubah filter status/kategori di atas.</p>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = '';
  filtered.forEach((item, idx) => {
    const stockVal = item.stock || 0;
    const unitText = item.unit_code ? escapeHtml(item.unit_code) : 'PCS';
    let stockBadgeClass = 'badge-stock-ready';
    let stockLabel = `${stockVal} ${unitText}`;

    if (stockVal <= 0) {
      stockBadgeClass = 'badge-stock-empty';
      stockLabel = `🔴 Habis (0)`;
    } else if (stockVal <= 10) {
      stockBadgeClass = 'badge-stock-low';
      stockLabel = `🟡 ${stockVal} ${unitText}`;
    } else {
      stockLabel = `🟢 ${stockVal} ${unitText}`;
    }

    const costPrice = item.price_cost || 0;
    const retailPrice = item.price_retail || 0;
    const wholesalePrice = item.price_wholesale || 0;

    const tr = document.createElement('tr');
    tr.className = 'produk-row';
    tr.innerHTML = `
      <td style="text-align:center;color:var(--text-muted);font-size:0.85rem;font-weight:600;">${idx + 1}</td>
      <td>
        <div class="barcode-cell-wrap">
          <code class="barcode-badge">${escapeHtml(item.code)}</code>
          <button type="button" class="btn-copy-code" onclick="copyBarcode('${escapeHtml(item.code)}')" title="Salin Barcode">📋</button>
        </div>
      </td>
      <td>
        <div class="item-name-cell">
          <strong class="item-main-name">${escapeHtml(item.name)}</strong>
          <div class="item-category-line">
            ${item.category_name ? `<span class="category-badge">${escapeHtml(item.category_name)}</span>` : '<span class="text-muted" style="font-size:0.75rem;">Tanpa Kategori</span>'}
          </div>
        </div>
      </td>
      <td style="text-align:center;">
        <span class="unit-badge">${unitText}</span>
      </td>
      <td style="text-align:right; font-size:0.88rem; color:var(--text-muted);">
        Rp ${costPrice.toLocaleString('id-ID')}
      </td>
      <td style="text-align:right; font-weight:650; color:var(--text-main); font-size:0.92rem;">
        Rp ${retailPrice.toLocaleString('id-ID')}
      </td>
      <td style="text-align:right; font-size:0.85rem;">
        ${wholesalePrice > 0 ? `
          <strong style="color:var(--primary);">Rp ${wholesalePrice.toLocaleString('id-ID')}</strong>
          <div style="font-size:0.72rem; color:var(--text-muted);">min ${item.wholesale_min_qty || 12} ${unitText}</div>
        ` : '<span style="color:var(--text-muted);">-</span>'}
      </td>
      <td style="text-align:center;">
        <span class="badge-stock ${stockBadgeClass}">${stockLabel}</span>
      </td>
      <td style="text-align:center;">
        <div class="action-buttons-wrap">
          <button type="button" class="btn-table-action btn-action-edit" onclick="openEditProduk('${item.id}')" title="Edit Data Produk">✏️</button>
          <button type="button" class="btn-table-action btn-action-delete" onclick="deleteProduk('${item.id}','${escapeHtml(item.name)}')" title="Hapus Produk">🗑️</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function renderProdukTable(searchQuery = '') {
  if (searchQuery !== undefined) produkSearchQuery = searchQuery;
  filterAndRenderProdukTable();
}

function copyBarcode(code) {
  if (!code) return;
  navigator.clipboard.writeText(code).then(() => {
    if (typeof showToast === 'function') {
      showToast(`Barcode "${code}" disalin ke clipboard!`, 'info');
    } else {
      alert(`Barcode "${code}" disalin ke clipboard!`);
    }
  }).catch(() => {
    prompt('Salin barcode:', code);
  });
}
window.copyBarcode = copyBarcode;


function generateRandomBarcode() {
  // Standar 13 digit diawali 899 (Indonesia EAN)
  let randomDigits = '';
  for (let i = 0; i < 10; i++) {
    randomDigits += Math.floor(Math.random() * 10);
  }
  const generated = '899' + randomDigits;
  const codeInput = document.getElementById('produk-code');
  if (codeInput) {
    codeInput.value = generated;
    codeInput.focus();
    if (typeof showToast === 'function') {
      showToast(`Kode Barcode SKU baru di-generate: ${generated}`, 'success');
    }
  }
}
window.generateRandomBarcode = generateRandomBarcode;

function openAddProduk() {
  document.getElementById('modal-produk-title').textContent = 'Tambah Produk Baru';
  const subtitleEl = document.getElementById('modal-produk-subtitle');
  if (subtitleEl) subtitleEl.textContent = 'Lengkapi detail produk, kode barcode, dan penetapan harga jual';

  document.getElementById('produk-edit-id').value = '';
  document.getElementById('produk-code').value = '';
  document.getElementById('produk-name').value = '';
  document.getElementById('produk-price-cost').value = '0';
  document.getElementById('produk-price-retail').value = '';
  document.getElementById('produk-price-wholesale').value = '0';
  document.getElementById('produk-wholesale-min').value = '12';
  document.getElementById('produk-stock').value = '0';
  document.getElementById('produk-notes').value = 'Stok awal barang baru';

  const stockGroup = document.getElementById('produk-initial-stock-group');
  if (stockGroup) stockGroup.style.display = 'block';
  const editHint = document.getElementById('produk-edit-stock-hint');
  if (editHint) editHint.style.display = 'none';

  populateCategoryDropdowns();
  populateUnitDropdowns();

  document.getElementById('modal-produk').classList.remove('hidden');
  setTimeout(() => {
    document.getElementById('produk-code')?.focus();
  }, 100);
}
window.openAddProduk = openAddProduk;

function openEditProduk(id) {
  const item = allProduk.find(i => i.id === id);
  if (!item) return;
  document.getElementById('modal-produk-title').textContent = 'Edit Data Produk';
  const subtitleEl = document.getElementById('modal-produk-subtitle');
  if (subtitleEl) subtitleEl.textContent = `Mengubah informasi data & penetapan harga untuk ${item.name}`;

  document.getElementById('produk-edit-id').value = item.id;
  document.getElementById('produk-code').value = item.code || '';
  document.getElementById('produk-name').value = item.name || '';
  document.getElementById('produk-price-cost').value = item.price_cost || 0;
  document.getElementById('produk-price-retail').value = item.price_retail || 0;
  document.getElementById('produk-price-wholesale').value = item.price_wholesale || 0;
  document.getElementById('produk-wholesale-min').value = item.wholesale_min_qty || 12;
  document.getElementById('produk-stock').value = item.stock || 0;
  document.getElementById('produk-notes').value = '';

  const stockGroup = document.getElementById('produk-initial-stock-group');
  if (stockGroup) stockGroup.style.display = 'none';
  const editHint = document.getElementById('produk-edit-stock-hint');
  if (editHint) {
    editHint.style.display = 'block';
    const curStockBadge = document.getElementById('produk-edit-current-stock');
    if (curStockBadge) curStockBadge.textContent = `${item.stock || 0} ${item.unit_code || 'PCS'}`;
  }

  populateCategoryDropdowns();
  populateUnitDropdowns();
  setTimeout(() => {
    if (item.category_id) document.getElementById('produk-category-id').value = item.category_id;
    if (item.unit_id) document.getElementById('produk-unit-id').value = item.unit_id;
  }, 50);
  document.getElementById('modal-produk').classList.remove('hidden');
}

async function handleFormProduk(e) {
  e.preventDefault();
  const editId = document.getElementById('produk-edit-id').value;
  const code = document.getElementById('produk-code').value.trim();
  const name = document.getElementById('produk-name').value.trim();
  const category_id = document.getElementById('produk-category-id').value || null;
  const unit_id = document.getElementById('produk-unit-id').value || null;
  const price_cost = parseInt(document.getElementById('produk-price-cost').value) || 0;
  const price_retail = parseInt(document.getElementById('produk-price-retail').value) || 0;
  const price_wholesale = parseInt(document.getElementById('produk-price-wholesale').value) || 0;
  const wholesale_min_qty = parseInt(document.getElementById('produk-wholesale-min').value) || 12;
  const stock = parseInt(document.getElementById('produk-stock').value) || 0;
  const description = document.getElementById('produk-notes').value;
  const user_id = currentUser?.username || 'system';

  if (!code) { alert('Barcode wajib diisi!'); return; }
  if (!name) { alert('Nama produk wajib diisi!'); return; }

  try {
    if (editId) {
      await dbService.editPrices(editId, {
        name, category_id, unit_id, price_cost, price_retail, price_wholesale,
        wholesale_min_qty, user_id
      });
      if (typeof showToast === 'function') {
        showToast(`Produk "${name}" berhasil diperbarui!`, 'success');
      }
    } else {
      await dbService.createItem({
        code, name, category_id, unit_id, price_cost, price_retail, price_wholesale,
        wholesale_min_qty, stock, description, user_id
      });
      if (typeof showToast === 'function') {
        showToast(`Produk baru "${name}" berhasil ditambahkan!`, 'success');
      }
    }
    document.getElementById('modal-produk').classList.add('hidden');
    await loadMasterProduk();
    await loadCatalog();
  } catch(err) {
    alert('Gagal: ' + err.message);
  }
}

async function deleteProduk(id, name) {
  if (!confirm(`Hapus produk "${name}"? Produk yang memiliki riwayat transaksi tidak dapat dihapus demi integritas data.`)) return;
  try {
    await dbService.deleteItem(id);
    if (typeof showToast === 'function') {
      showToast(`Produk "${name}" berhasil dihapus`, 'info');
    }
    await loadMasterProduk();
    await loadCatalog();
  } catch(err) {
    alert('Gagal hapus: ' + err.message);
  }
}

// ==========================================
// LINK SCAN BARCODE -> MENU ADJUST STOK (OPN / MASUK)
// ==========================================
function navigateToAdjustStock() {
  document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
  const adjustNav = document.querySelector('.nav-item[data-target="view-adjust"]');
  if (adjustNav) adjustNav.classList.add('active');
  switchView('view-adjust');

  // Pilih radio Barang Masuk (GR)
  const grRadio = document.querySelector('input[name="adjust-type"][value="GR"]');
  if (grRadio) {
    grRadio.checked = true;
    const evt = new Event('change');
    grRadio.dispatchEvent(evt);
  }

  // Fokuskan ke input scan barcode untuk alat scan
  setTimeout(() => {
    const scanInput = document.getElementById('adjust-barcode-scan');
    if (scanInput) {
      scanInput.focus();
      scanInput.select();
    }
  }, 100);
}

// ==========================================
// FORM TAMBAH BANYAK BARANG (BATCH MULTI-ITEM)
// ==========================================
let pendingBatchItems = [];

function populateBatchCategoryDropdown() {
  const sel = document.getElementById('batch-category-id');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- Pilih Kategori --</option>';
  allCategories.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = c.name;
    sel.appendChild(opt);
  });
}

function populateBatchUnitDropdown() {
  const sel = document.getElementById('batch-unit-id');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- Pilih Satuan --</option>';
  allUnits.forEach(u => {
    const opt = document.createElement('option');
    opt.value = u.id;
    opt.textContent = `${u.name} (${u.code})`;
    sel.appendChild(opt);
  });
}

function openBatchAddPanel() {
  document.getElementById('master-produk-list-panel').style.display = 'none';
  document.getElementById('master-produk-batch-add-panel').style.display = 'block';
  populateBatchCategoryDropdown();
  populateBatchUnitDropdown();
  renderBatchQueueTable();
  setTimeout(() => {
    document.getElementById('batch-code').focus();
  }, 50);
}

function closeBatchAddPanel() {
  if (pendingBatchItems.length > 0) {
    const conf = confirm(`Ada ${pendingBatchItems.length} barang di antrian yang belum disimpan. Yakin ingin keluar?`);
    if (!conf) return;
  }
  document.getElementById('master-produk-batch-add-panel').style.display = 'none';
  document.getElementById('master-produk-list-panel').style.display = 'block';
}

function renderBatchQueueTable() {
  const tbody = document.getElementById('batch-queue-table-body');
  const countBadge = document.getElementById('batch-queue-count-badge');
  const btnSave = document.getElementById('btn-save-batch-queue');
  const btnClear = document.getElementById('btn-clear-batch-queue');
  if (!tbody || !btnSave) return;

  const count = pendingBatchItems.length;
  if (countBadge) countBadge.textContent = `${count} Barang di Antrian`;
  btnSave.innerHTML = `💾 Simpan Semua Barang ke Database (<span id="btn-save-batch-count">${count}</span>)`;
  btnSave.disabled = count === 0;
  if (btnClear) btnClear.style.display = count > 0 ? 'inline-block' : 'none';

  if (count === 0) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:30px; color:var(--text-muted);">Belum ada barang di antrian. Isi form di atas dan klik "+ Tambah ke Daftar Antrian".</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  pendingBatchItems.forEach((it, idx) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="text-align:center; color:var(--text-muted); font-size:0.85rem;">${idx + 1}</td>
      <td><code style="font-weight:600; color:var(--primary);">${escapeHtml(it.code)}</code></td>
      <td><strong>${escapeHtml(it.name)}</strong></td>
      <td style="font-size:0.82rem; color:var(--text-muted);">${escapeHtml(it.category_name) || '-'}</td>
      <td style="text-align:center;"><span class="unit-badge">${escapeHtml(it.unit_code) || '-'}</span></td>
      <td style="text-align:right;">Rp ${(it.price_cost||0).toLocaleString('id-ID')}</td>
      <td style="text-align:right;"><strong>Rp ${(it.price_retail||0).toLocaleString('id-ID')}</strong></td>
      <td style="text-align:center;"><strong style="color:var(--success);">${it.stock||0}</strong></td>
      <td style="text-align:center;">
        <button type="button" class="btn btn-sm btn-outline-danger" onclick="removeBatchQueueItem(${idx})" title="Hapus dari antrian" style="padding:2px 8px;">✕</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function handleBatchFormAdd(e) {
  e.preventDefault();
  const code = document.getElementById('batch-code').value.trim();
  const name = document.getElementById('batch-name').value.trim();
  const category_id = document.getElementById('batch-category-id').value || null;
  const unit_id = document.getElementById('batch-unit-id').value || null;
  const price_cost = parseInt(document.getElementById('batch-price-cost').value) || 0;
  const price_retail = parseInt(document.getElementById('batch-price-retail').value) || 0;
  const price_wholesale = parseInt(document.getElementById('batch-price-wholesale').value) || 0;
  const wholesale_min_qty = parseInt(document.getElementById('batch-wholesale-min').value) || 12;
  const stock = parseInt(document.getElementById('batch-stock').value) || 0;

  if (!code) { alert('Barcode / SKU wajib diisi!'); document.getElementById('batch-code').focus(); return; }
  if (!name) { alert('Nama barang wajib diisi!'); document.getElementById('batch-name').focus(); return; }
  if (price_retail <= 0) { alert('Harga jual harus lebih besar dari 0!'); document.getElementById('batch-price-retail').focus(); return; }

  // Cek barcode di list produk yang sudah terdaftar
  const existsInDb = allProduk.find(p => p.code.toLowerCase() === code.toLowerCase());
  if (existsInDb) {
    alert(`Kode barcode "${code}" sudah terdaftar di sistem untuk barang "${existsInDb.name}"!`);
    document.getElementById('batch-code').focus();
    return;
  }

  // Cek barcode di antrian sementara
  const existsInQueue = pendingBatchItems.find(p => p.code.toLowerCase() === code.toLowerCase());
  if (existsInQueue) {
    alert(`Kode barcode "${code}" sudah ada di antrian penambahan barang saat ini!`);
    document.getElementById('batch-code').focus();
    return;
  }

  const catObj = allCategories.find(c => c.id === category_id);
  const unitObj = allUnits.find(u => u.id === unit_id);

  pendingBatchItems.push({
    code,
    name,
    category_id,
    category_name: catObj ? catObj.name : null,
    unit_id,
    unit_code: unitObj ? unitObj.code : null,
    price_cost,
    price_retail,
    price_wholesale,
    wholesale_min_qty,
    stock
  });

  renderBatchQueueTable();

  // Reset field barang tapi biarkan kategori/satuan jika user ingin input berturut-turut untuk kategori yang sama
  document.getElementById('batch-code').value = '';
  document.getElementById('batch-name').value = '';
  document.getElementById('batch-price-cost').value = '0';
  document.getElementById('batch-price-retail').value = '';
  document.getElementById('batch-price-wholesale').value = '0';
  document.getElementById('batch-stock').value = '0';
  document.getElementById('batch-code').focus();
}

function removeBatchQueueItem(index) {
  pendingBatchItems.splice(index, 1);
  renderBatchQueueTable();
}

function resetBatchForm() {
  document.getElementById('batch-code').value = '';
  document.getElementById('batch-name').value = '';
  document.getElementById('batch-category-id').value = '';
  document.getElementById('batch-unit-id').value = '';
  document.getElementById('batch-price-cost').value = '0';
  document.getElementById('batch-price-retail').value = '';
  document.getElementById('batch-price-wholesale').value = '0';
  document.getElementById('batch-wholesale-min').value = '12';
  document.getElementById('batch-stock').value = '0';
  document.getElementById('batch-code').focus();
}

async function handleSaveBatchQueue() {
  if (pendingBatchItems.length === 0) return;
  const count = pendingBatchItems.length;
  const conf = confirm(`Simpan ${count} barang ke dalam database toko sekarang?`);
  if (!conf) return;

  const btnSave = document.getElementById('btn-save-batch-queue');
  if (btnSave) {
    btnSave.disabled = true;
    btnSave.innerHTML = '💾 Menyimpan ke database...';
  }

  try {
    const user_id = currentUser?.username || 'owner';
    const payload = {
      items: pendingBatchItems.map(it => ({
        code: it.code,
        name: it.name,
        category_id: it.category_id,
        unit_id: it.unit_id,
        price_cost: it.price_cost,
        price_retail: it.price_retail,
        price_wholesale: it.price_wholesale,
        wholesale_min_qty: it.wholesale_min_qty,
        stock: it.stock
      })),
      user_id
    };

    const result = await dbService.createItemsBatch(payload);

    // Kosongkan antrian
    pendingBatchItems = [];
    renderBatchQueueTable();

    // Otomatis langsung kembali ke menu Master Data Produk (List Panel)
    document.getElementById('master-produk-batch-add-panel').style.display = 'none';
    document.getElementById('master-produk-list-panel').style.display = 'block';
    switchView('view-master-produk');

    alert(`🎉 Berhasil menyimpan ${result.count} barang baru ke database!`);

    await loadMasterProduk();
    await loadCatalog();
  } catch(err) {
    alert('Gagal menyimpan: ' + err.message);
    renderBatchQueueTable();
  } finally {
    if (btnSave) {
      btnSave.disabled = false;
      renderBatchQueueTable();
    }
  }
}

window.removeBatchQueueItem = removeBatchQueueItem;

function setupMasterProdukEventListeners() {
  // Tombol Tambah Barang (Scan) -> Menuju ke Adjust Stock (Barang Masuk)
  const scanAddBtn = document.getElementById('btn-scan-add-produk');
  if (scanAddBtn) {
    scanAddBtn.addEventListener('click', navigateToAdjustStock);
  }

  // Listener Enter pada input barcode di batch form agar jika ditembak barcode scanner langsung lanjut ke Nama
  const batchCodeInput = document.getElementById('batch-code');
  if (batchCodeInput) {
    batchCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = batchCodeInput.value.trim();
        if (!val) return;
        const existsInDb = allProduk.find(p => p.code.toLowerCase() === val.toLowerCase());
        if (existsInDb) {
          alert(`Kode barcode "${val}" sudah terdaftar untuk barang "${existsInDb.name}"!`);
          batchCodeInput.select();
          return;
        }
        document.getElementById('batch-name').focus();
      }
    });
  }

  // Tombol Buka Panel Tambah Banyak Barang (Batch)
  const openBatchBtn = document.getElementById('btn-open-batch-add-produk');
  if (openBatchBtn) {
    openBatchBtn.addEventListener('click', openBatchAddPanel);
  }

  // Tombol Kembali dari Panel Batch
  const backBatchBtn = document.getElementById('btn-back-to-produk-list');
  if (backBatchBtn) {
    backBatchBtn.addEventListener('click', closeBatchAddPanel);
  }

  // Submit Form Batch Item -> Tambah ke Antrian
  const batchForm = document.getElementById('form-batch-item-input');
  if (batchForm) {
    batchForm.addEventListener('submit', handleBatchFormAdd);
  }

  // Reset Form Batch
  const resetBatchBtn = document.getElementById('btn-reset-batch-form');
  if (resetBatchBtn) {
    resetBatchBtn.addEventListener('click', resetBatchForm);
  }

  // Kosongkan Antrian
  const clearBatchBtn = document.getElementById('btn-clear-batch-queue');
  if (clearBatchBtn) {
    clearBatchBtn.addEventListener('click', () => {
      if (confirm('Kosongkan semua daftar antrian barang?')) {
        pendingBatchItems = [];
        renderBatchQueueTable();
      }
    });
  }

  // Simpan Semua Barang di Antrian
  const saveBatchBtn = document.getElementById('btn-save-batch-queue');
  if (saveBatchBtn) {
    saveBatchBtn.addEventListener('click', handleSaveBatchQueue);
  }

  // Tombol Tambah Produk (Single Item Modal)
  const openAddBtn = document.getElementById('btn-open-add-produk');
  if (openAddBtn) {
    openAddBtn.addEventListener('click', openAddProduk);
  }

  // Tombol Acak Barcode
  const genBarcodeBtn = document.getElementById('btn-generate-barcode');
  if (genBarcodeBtn) {
    genBarcodeBtn.addEventListener('click', generateRandomBarcode);
  }


  // Modal Edit & Tambah Produk
  const closeEditBtn = document.getElementById('btn-close-modal-produk');
  if (closeEditBtn) {
    closeEditBtn.addEventListener('click', () => document.getElementById('modal-produk').classList.add('hidden'));
  }
  const cancelEditBtn = document.getElementById('btn-cancel-produk');
  if (cancelEditBtn) {
    cancelEditBtn.addEventListener('click', () => document.getElementById('modal-produk').classList.add('hidden'));
  }
  const editForm = document.getElementById('form-produk');
  if (editForm) {
    editForm.addEventListener('submit', handleFormProduk);
  }

  // Search produk
  const searchInput = document.getElementById('produk-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      renderProdukTable(e.target.value);
    });
  }
  const clearSearchBtn = document.getElementById('btn-clear-produk-search');
  if (clearSearchBtn) {
    clearSearchBtn.addEventListener('click', () => {
      document.getElementById('produk-search').value = '';
      renderProdukTable('');
    });
  }

  // Filter Chips (Status Stok)
  const filterChips = document.querySelectorAll('#produk-filter-chips .filter-chip');
  filterChips.forEach(chip => {
    chip.addEventListener('click', () => {
      filterChips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      produkFilterStatus = chip.dataset.filter || 'all';
      filterAndRenderProdukTable();
    });
  });

  // Filter Dropdown Kategori
  const catFilterSel = document.getElementById('produk-filter-category');
  if (catFilterSel) {
    catFilterSel.addEventListener('change', (e) => {
      produkFilterCategory = e.target.value;
      filterAndRenderProdukTable();
    });
  }

  // Filter Dropdown Satuan
  const unitFilterSel = document.getElementById('produk-filter-unit');
  if (unitFilterSel) {
    unitFilterSel.addEventListener('change', (e) => {
      produkFilterUnit = e.target.value;
      filterAndRenderProdukTable();
    });
  }

  // Sort Select Dropdown
  const sortSel = document.getElementById('produk-sort-select');
  if (sortSel) {
    sortSel.addEventListener('change', (e) => {
      produkSort = e.target.value;
      filterAndRenderProdukTable();
    });
  }

  // Reset Filters Button
  const resetFiltersBtn = document.getElementById('btn-reset-produk-filters');
  if (resetFiltersBtn) {
    resetFiltersBtn.addEventListener('click', () => {
      produkFilterStatus = 'all';
      produkFilterCategory = '';
      produkFilterUnit = '';
      produkSort = 'name_asc';
      produkSearchQuery = '';

      if (searchInput) searchInput.value = '';
      if (catFilterSel) catFilterSel.value = '';
      if (unitFilterSel) unitFilterSel.value = '';
      if (sortSel) sortSel.value = 'name_asc';

      filterChips.forEach(c => {
        if (c.dataset.filter === 'all') c.classList.add('active');
        else c.classList.remove('active');
      });

      filterAndRenderProdukTable();
      if (typeof showToast === 'function') {
        showToast('Filter produk telah di-reset', 'info');
      }
    });
  }
}

window.openAddProduk = openAddProduk;
window.openEditProduk = openEditProduk;
window.deleteProduk = deleteProduk;


// ==========================================
// SETUP MASTER DATA EVENT LISTENERS
// ==========================================
function setupMasterDataEventListeners() {
  setupKategoriEventListeners();
  setupSatuanEventListeners();
  setupMasterProdukEventListeners();
  setupMasterQrisEventListeners();
}


// ==========================================
// MASTER QRIS (Single Store Configuration)
// ==========================================
async function loadMasterQris() {
  try {
    const data = await dbService.getQrisMaster();
    masterQrisConfig = data;
    renderMasterQrisUI(data);
    updateMasterQrisLivePreview(data);
  } catch (err) {
    console.error('Error loading master QRIS:', err);
    showToast('Gagal memuat konfigurasi QRIS: ' + err.message, 'error');
  }
}

function renderMasterQrisUI(data) {
  if (!data) return;
  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
  setVal('input-qris-merchant-name', data.merchant_name);
  setVal('input-qris-nmid', data.nmid);
  setVal('input-qris-bank-name', data.bank_name);
  setVal('input-qris-account-name', data.account_name);

  const isActiveChk = document.getElementById('input-qris-is-active');
  if (isActiveChk) isActiveChk.checked = !!data.is_active;

  const badge = document.getElementById('qris-active-status-badge');
  if (badge) {
    if (data.is_active) {
      badge.textContent = '🟢 QRIS Aktif di Kasir';
      badge.className = 'badge-stock badge-stock-ready';
    } else {
      badge.textContent = '🔴 QRIS Nonaktif';
      badge.className = 'badge-stock badge-stock-empty';
    }
  }

  // Show current image in dropzone
  const dropzone = document.getElementById('qris-dropzone');
  if (dropzone && data.image_url) {
    const existingPreview = dropzone.querySelector('.qris-dropzone-preview');
    if (!existingPreview) {
      const previewDiv = document.createElement('div');
      previewDiv.className = 'qris-dropzone-preview';
      previewDiv.style.cssText = 'margin-top:10px;';
      const imgEl = document.createElement('img');
      imgEl.src = data.image_url;
      imgEl.alt = 'QRIS saat ini';
      imgEl.style.cssText = 'width:120px; height:120px; object-fit:contain; border-radius:8px; border:1px solid #e2e8f0;';
      imgEl.onerror = () => { previewDiv.remove(); };
      previewDiv.appendChild(imgEl);
      dropzone.appendChild(previewDiv);
    } else {
      const imgEl = existingPreview.querySelector('img');
      if (imgEl) imgEl.src = data.image_url;
    }
  }
}

function updateMasterQrisLivePreview(data) {
  if (!data) return;
  const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val || ''; };
  setText('preview-mockup-merchant', data.merchant_name || 'TOKO INAYAH');
  setText('preview-mockup-network', data.bank_name || 'GPN | BERSAMA');
  setText('preview-mockup-nmid', `NMID: ${data.nmid || 'ID1020025739371'}`);

  const previewImg = document.getElementById('preview-mockup-img');
  if (previewImg && data.image_url) {
    if (data.image_url.startsWith('data:')) {
      previewImg.src = data.image_url;
    } else {
      const sep = data.image_url.includes('?') ? '&' : '?';
      previewImg.src = `${data.image_url}${sep}t=${Date.now()}`;
    }
    previewImg.onerror = () => {
      previewImg.onerror = null;
      previewImg.src = '/qris-master.png';
    };
  }
}

function setupMasterQrisEventListeners() {
  // Form submit: simpan master QRIS
  const formQris = document.getElementById('form-master-qris');
  if (formQris) {
    formQris.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('btn-save-master-qris');
      if (btn) { btn.disabled = true; btn.textContent = 'Menyimpan...'; }
      try {
        const merchantName = (document.getElementById('input-qris-merchant-name')?.value || '').trim();
        const nmid = (document.getElementById('input-qris-nmid')?.value || '').trim();
        const bankName = (document.getElementById('input-qris-bank-name')?.value || '').trim();
        const accountName = (document.getElementById('input-qris-account-name')?.value || '').trim();
        const isActive = document.getElementById('input-qris-is-active')?.checked ? 1 : 0;

        // Cek file upload jika ada
        const fileInput = document.getElementById('input-qris-file');
        let imageUrl = masterQrisConfig?.image_url || '/qris-master.png';

        if (fileInput && fileInput.files && fileInput.files[0]) {
          const file = fileInput.files[0];
          // Compress and convert to base64
          const base64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = e => resolve(e.target.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          imageUrl = base64;
        }

        const payload = {
          merchant_name: merchantName || 'TOKO INAYAH',
          nmid: nmid || 'ID1020025739371',
          bank_name: bankName || 'GPN | BERSAMA',
          account_name: accountName,
          image_url: imageUrl,
          is_active: isActive,
          user_id: currentUser?.username || 'owner'
        };

        const result = await dbService.saveQrisMaster(payload);
        masterQrisConfig = result.data || payload;
        updateMasterQrisLivePreview(masterQrisConfig);
        showToast('✅ Master QRIS berhasil disimpan!', 'success');

        // Update badge status
        const badge = document.getElementById('qris-active-status-badge');
        if (badge) {
          if (isActive) {
            badge.textContent = '🟢 QRIS Aktif di Kasir';
            badge.className = 'badge-stock badge-stock-ready';
          } else {
            badge.textContent = '🔴 QRIS Nonaktif';
            badge.className = 'badge-stock badge-stock-empty';
          }
        }
      } catch (err) {
        showToast('Gagal menyimpan QRIS: ' + err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '💾 Simpan Pengaturan QRIS'; }
      }
    });
  }

  // Live preview saat input form berubah
  const liveFields = ['input-qris-merchant-name', 'input-qris-nmid', 'input-qris-bank-name'];
  liveFields.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        const previewData = {
          merchant_name: document.getElementById('input-qris-merchant-name')?.value || 'TOKO INAYAH',
          nmid: document.getElementById('input-qris-nmid')?.value || 'ID1020025739371',
          bank_name: document.getElementById('input-qris-bank-name')?.value || 'GPN | BERSAMA',
          image_url: masterQrisConfig?.image_url || '/qris-master.png'
        };
        updateMasterQrisLivePreview(previewData);
      });
    }
  });

  // File upload preview
  const fileInput = document.getElementById('input-qris-file');
  if (fileInput) {
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const src = ev.target.result;
        // Update preview in dropzone
        const dropzone = document.getElementById('qris-dropzone');
        if (dropzone) {
          let previewDiv = dropzone.querySelector('.qris-dropzone-preview');
          if (!previewDiv) {
            previewDiv = document.createElement('div');
            previewDiv.className = 'qris-dropzone-preview';
            previewDiv.style.cssText = 'margin-top:10px;';
            dropzone.appendChild(previewDiv);
          }
          previewDiv.innerHTML = `<img src="${src}" alt="Preview QRIS" style="width:120px;height:120px;object-fit:contain;border-radius:8px;border:1px solid #e2e8f0;">`;
        }
        // Update live preview
        const previewImg = document.getElementById('preview-mockup-img');
        if (previewImg) previewImg.src = src;
      };
      reader.readAsDataURL(file);
    });
  }

  // Reset gambar ke default
  const btnResetImg = document.getElementById('btn-reset-master-qris-img');
  if (btnResetImg) {
    btnResetImg.addEventListener('click', () => {
      if (!confirm('Kembalikan ke gambar QRIS bawaan?')) return;
      const previewImg = document.getElementById('preview-mockup-img');
      if (previewImg) previewImg.src = '/qris-master.png';
      const dropzone = document.getElementById('qris-dropzone');
      if (dropzone) {
        const prev = dropzone.querySelector('.qris-dropzone-preview');
        if (prev) prev.remove();
      }
      const fileInput = document.getElementById('input-qris-file');
      if (fileInput) fileInput.value = '';
      if (masterQrisConfig) masterQrisConfig.image_url = '/qris-master.png';
      showToast('Gambar QRIS dikembalikan ke default', 'info');
    });
  }

  // Aktif toggle live badge update
  const isActiveChk = document.getElementById('input-qris-is-active');
  if (isActiveChk) {
    isActiveChk.addEventListener('change', () => {
      const badge = document.getElementById('qris-active-status-badge');
      if (badge) {
        badge.textContent = isActiveChk.checked ? '🟢 QRIS Aktif di Kasir' : '🔴 QRIS Nonaktif';
        badge.className = isActiveChk.checked ? 'badge-stock badge-stock-ready' : 'badge-stock badge-stock-empty';
      }
    });
  }
}

// ==========================================
// QRIS MODAL CASHIER: Close button handler
// ==========================================
function setupQrisModalCloseButton() {
  const btnCloseQris = document.getElementById('btn-close-qris-modal');
  if (btnCloseQris) {
    btnCloseQris.addEventListener('click', () => {
      document.getElementById('modal-qris-payment')?.classList.add('hidden');
      if (qrisPollInterval) {
        clearInterval(qrisPollInterval);
        qrisPollInterval = null;
      }
    });
  }
}

// ==========================================
// POS SEARCH DROPDOWN & LIVE AUTOCOMPLETE
// ==========================================
window.handleSelectPosProduct = function(itemId) {
  const item = allItems.find(i => String(i.id) === String(itemId));
  if (!item) return;

  if (item.stock <= 0) {
    alert(`Barang "${item.name}" stok habis!`);
    return;
  }

  addToCart(item);

  const searchInput = document.getElementById('pos-search');
  const dropdown = document.getElementById('pos-search-dropdown');
  const btnClear = document.getElementById('btn-clear-search');
  const typingIndicator = document.getElementById('search-typing-indicator');
  const shortcutBadge = document.getElementById('search-shortcut-badge');
  const scanIcon = document.getElementById('barcode-scan-icon');

  if (searchInput) {
    searchInput.value = '';
    searchInput.focus();
  }
  if (dropdown) {
    dropdown.classList.add('hidden');
    dropdown.innerHTML = '';
  }
  if (btnClear) {
    btnClear.classList.add('hidden');
  }
  if (typingIndicator) typingIndicator.classList.add('hidden');
  if (shortcutBadge) shortcutBadge.classList.remove('hidden');
  if (scanIcon) scanIcon.style.color = '#64748b';

  filterCatalog();
};

function handlePosSearchInput() {
  const input = document.getElementById('pos-search');
  const dropdown = document.getElementById('pos-search-dropdown');
  const btnClear = document.getElementById('btn-clear-search');
  const typingIndicator = document.getElementById('search-typing-indicator');
  const shortcutBadge = document.getElementById('search-shortcut-badge');
  const scanIcon = document.getElementById('barcode-scan-icon');
  const searchGroup = document.getElementById('pos-search-input-group');
  if (!input || !dropdown) return;

  const query = input.value.trim().toLowerCase();
  if (btnClear) {
    btnClear.classList.toggle('hidden', query.length === 0);
  }

  // Interactive: show typing indicator while user is typing
  if (typingIndicator) {
    if (query.length > 0) {
      typingIndicator.classList.remove('hidden');
      if (shortcutBadge) shortcutBadge.classList.add('hidden');
    } else {
      typingIndicator.classList.add('hidden');
      if (shortcutBadge) shortcutBadge.classList.remove('hidden');
    }
  }
  // Animate barcode icon color when searching
  if (scanIcon) {
    scanIcon.style.color = query.length > 0 ? 'var(--primary)' : '#64748b';
    scanIcon.style.transition = 'color 0.2s ease';
  }

  if (!query) {
    dropdown.classList.add('hidden');
    dropdown.innerHTML = '';
    return;
  }

  const matched = allItems.filter(i => {
    const nameMatch = i.name && i.name.toLowerCase().includes(query);
    const codeMatch = i.code && i.code.toLowerCase().includes(query);
    return nameMatch || codeMatch;
  });

  if (matched.length === 0) {
    dropdown.innerHTML = `
      <div class="search-no-results">
        <span>🔍 Produk tidak ditemukan</span>
      </div>
    `;
    dropdown.classList.remove('hidden');
    return;
  }

  dropdown.innerHTML = matched.slice(0, 10).map((item, idx) => `
    <div class="pos-search-item ${idx === 0 ? 'selected' : ''}" data-item-id="${item.id}" onclick="handleSelectPosProduct('${item.id}')">
      <div class="search-item-left">
        <strong class="search-item-name">${escapeHtml(item.name)}</strong>
        <span class="search-item-code">${escapeHtml(item.code)}</span>
      </div>
      <div class="search-item-right">
        <span class="search-item-price">Rp ${(item.price_retail || 0).toLocaleString('id-ID')}</span>
        <span class="search-item-stock ${item.stock <= 0 ? 'out-stock' : ''}">Stok: ${item.stock}</span>
      </div>
    </div>
  `).join('');

  dropdown.classList.remove('hidden');
}

function updateTopHeaderUser() {
  const nameEl = document.getElementById('top-user-name');
  const avatarEl = document.getElementById('top-user-avatar');
  if (!nameEl) return;

  if (currentUser) {
    nameEl.textContent = currentUser.name || currentUser.username || 'Admin User';
    if (avatarEl) {
      avatarEl.textContent = (currentUser.name || currentUser.username || 'A').charAt(0).toUpperCase();
    }
  } else {
    nameEl.textContent = 'Admin User';
    if (avatarEl) avatarEl.textContent = 'A';
  }
}
