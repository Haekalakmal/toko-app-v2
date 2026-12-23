const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');

// MIDTRANS CONFIGURATION
// Note: Payout destination BCA Coriza (6470569661) is configured in your Midtrans Dashboard -> Settings -> Payouts / Bank Accounts.
const MIDTRANS_CONFIG = {
  serverKey: process.env.MIDTRANS_SERVER_KEY || 'SB-Mid-server-xM3qI2R9c2o5s4D9W6t5f5K9', // Default Sandbox Key
  isProduction: false,
  payoutBank: 'BCA',
  payoutAccount: '6470569661',
  payoutName: 'BCA CORIZA'
};

const PORT = process.env.PORT || 3000;
const DB_FILE = process.env.DB_PATH || path.join(__dirname, 'db.json');

const defaultData = {
  items: [
    { id: 1, code: '8999999123451', name: 'Indomie Goreng', price_cost: 2500, price_retail: 3500, price_wholesale: 3200, wholesale_min_qty: 40, stock: 100, image: null },
    { id: 2, code: '8999999123452', name: 'Beras Ramos 5kg', price_cost: 60000, price_retail: 75000, price_wholesale: 72000, wholesale_min_qty: 5, stock: 20, image: null },
    { id: 3, code: '8999999123453', name: 'Minyak Goreng Bimoli 1L', price_cost: 14500, price_retail: 18000, price_wholesale: 17200, wholesale_min_qty: 12, stock: 50, image: null },
    { id: 4, code: '8999999123454', name: 'Gula Pasir Gulaku 1kg', price_cost: 13000, price_retail: 16500, price_wholesale: 15500, wholesale_min_qty: 10, stock: 40, image: null },
    { id: 5, code: '8999999123455', name: 'Teh Celup Sariwangi isi 25', price_cost: 5000, price_retail: 7000, price_wholesale: 6400, wholesale_min_qty: 15, stock: 30, image: null }
  ],
  counters: {
    TRX: 0,
    GR: 1,
    GI: 0,
    OPN: 0
  },
  transactions: [],
  stock_mutations: [
    {
      id: 1,
      doc_number: 'GR-0001',
      mutation_type: 'GR',
      date: '2026-07-10T00:00:00.000Z',
      description: 'Stok awal barang bawaan sistem',
      reference_doc: null,
      items: [
        { item_id: 1, qty_before: 0, qty_change: 100, qty_after: 100 },
        { item_id: 2, qty_before: 0, qty_change: 20, qty_after: 20 },
        { item_id: 3, qty_before: 0, qty_change: 50, qty_after: 50 },
        { item_id: 4, qty_before: 0, qty_change: 40, qty_after: 40 },
        { item_id: 5, qty_before: 0, qty_change: 30, qty_after: 30 }
      ]
    }
  ],
  users: [
    { username: 'owner', name: 'Owner Toko', password: '4c1029697ee358715d3a14a2add817c4b01651440de808371f78165ac90dc581', role: 'owner' },
    { username: 'staff1', name: 'Staff Kasir 1', password: '010f4928749bd109657b1b4ef213359ac420678c72932b0d5bc110076afc52f7', role: 'staff' }
  ]
};

// Helper read/write database JSON
function readDb() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(defaultData, null, 2), 'utf8');
    return JSON.parse(JSON.stringify(defaultData));
  }
  try {
    const content = fs.readFileSync(DB_FILE, 'utf8');
    const data = JSON.parse(content);
    if (!data.users) {
      data.users = [
        { username: 'owner', name: 'Owner Toko', password: '4c1029697ee358715d3a14a2add817c4b01651440de808371f78165ac90dc581', role: 'owner' },
        { username: 'staff1', name: 'Staff Kasir 1', password: '010f4928749bd109657b1b4ef213359ac420678c72932b0d5bc110076afc52f7', role: 'staff' }
      ];
      writeDb(data);
    }
    return data;
  } catch (err) {
    console.error('Error membaca database:', err);
    return JSON.parse(JSON.stringify(defaultData));
  }
}

function writeDb(data) {
  try {
    const tempFile = DB_FILE + '.tmp';
    fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tempFile, DB_FILE);
    return true;
  } catch (err) {
    console.error('Error menulis database:', err);
    return false;
  }
}

// Helper generator incrementing document number
function getNextDocumentNumber(dbData, type) {
  if (!dbData.counters) dbData.counters = { TRX: 0, GR: 0, GI: 0, OPN: 0 };
  if (dbData.counters[type] === undefined) dbData.counters[type] = 0;
  
  dbData.counters[type] += 1;
  return `${type}-${String(dbData.counters[type]).padStart(4, '0')}`;
}

// Helper parse body JSON
function getRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(new Error('Format JSON tidak valid'));
      }
    });
  });
}

// Helper: Midtrans REST API Call (Zero Dependency HTTPS Request)
function callMidtransAPI(method, apiPath, body = null) {
  return new Promise((resolve, reject) => {
    const serverKey = MIDTRANS_CONFIG.serverKey;
    const authHeader = 'Basic ' + Buffer.from(serverKey + ':').toString('base64');
    
    const host = MIDTRANS_CONFIG.isProduction 
      ? 'api.midtrans.com' 
      : 'api.sandbox.midtrans.com';
      
    const options = {
      hostname: host,
      port: 443,
      path: apiPath,
      method: method,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Authorization': authHeader
      }
    };
    
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(JSON.parse(data));
          } else {
            reject(new Error(`Midtrans API error: ${res.statusCode} - ${data}`));
          }
        } catch (e) {
          reject(e);
        }
      });
    });
    
    req.on('error', (e) => {
      reject(e);
    });
    
    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

// Helper utility send JSON response
// Helper utility send JSON response
function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
  });
  res.end(JSON.stringify(data));
}

// Serve static assets
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function serveStatic(res, reqPath) {
  let safePath = reqPath === '/' || reqPath === '' ? 'index.html' : reqPath;
  const filePath = path.join(__dirname, 'public', safePath);

  // Mencegah directory traversal attack
  if (!filePath.startsWith(path.join(__dirname, 'public'))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Akses dilarang');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      // Jika index.html tidak ada, kirim teks informatif
      if (safePath === 'index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end('<h1>Aplikasi Toko POS</h1><p>Folder public/index.html belum dibuat.</p>');
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('File tidak ditemukan');
    } else {
      const ext = path.extname(filePath).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 
        'Content-Type': mime,
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
      });
      res.end(data);
    }
  });
}

// HTTP Server
const server = http.createServer(async (req, res) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  const parsedUrl = url.parse(req.url, true);
  const reqPath = parsedUrl.pathname;

  // ROUTING API
  try {
    // 1. GET ALL ITEMS
    if (reqPath === '/api/items' && req.method === 'GET') {
      const dbData = readDb();
      return sendJson(res, 200, dbData.items);
    }

    // 2. CREATE NEW ITEM (Owner Only) + GR stok awal
    if (reqPath === '/api/items' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { code, name, price_cost, price_retail, price_wholesale, wholesale_min_qty, stock, description, image, creator_username } = body;

      if (!code || !name) {
        return sendJson(res, 400, { error: 'Barcode/SKU dan Nama Barang wajib diisi' });
      }

      const dbData = readDb();
      // Cek duplikasi
      const duplicate = dbData.items.find(i => i.code === code);
      if (duplicate) {
        return sendJson(res, 400, { error: `Barang dengan kode barcode ${code} sudah terdaftar` });
      }

      // Hitung ID baru
      const nextId = dbData.items.length > 0 ? Math.max(...dbData.items.map(i => i.id)) + 1 : 1;
      const newItem = {
        id: nextId,
        code,
        name,
        price_cost: parseInt(price_cost) || 0,
        price_retail: parseInt(price_retail) || 0,
        price_wholesale: parseInt(price_wholesale) || 0,
        wholesale_min_qty: parseInt(wholesale_min_qty) || 12,
        stock: parseInt(stock) || 0,
        image: image || null
      };

      dbData.items.push(newItem);

      // Jika ada stok awal, bikin mutasi masuk (GR)
      if (newItem.stock > 0) {
        const docNo = getNextDocumentNumber(dbData, 'GR');
        const now = new Date().toISOString();
        dbData.stock_mutations.push({
          id: dbData.stock_mutations.length > 0 ? Math.max(...dbData.stock_mutations.map(m => m.id)) + 1 : 1,
          doc_number: docNo,
          mutation_type: 'GR',
          date: now,
          description: `Stok awal barang baru oleh ${creator_username || 'owner'}${description ? ' - ' + description : ''}`,
          reference_doc: null,
          items: [{
            item_id: newItem.id,
            qty_before: 0,
            qty_change: newItem.stock,
            qty_after: newItem.stock
          }]
        });
      }

      writeDb(dbData);
      return sendJson(res, 201, newItem);
    }

    // 3. EDIT ITEM DETAILS (Owner Only)
    if (reqPath.startsWith('/api/items/') && reqPath.endsWith('/price') && req.method === 'PUT') {
      const parts = reqPath.split('/');
      const itemId = parseInt(parts[3]);
      const body = await getRequestBody(req);
      const { name, price_cost, price_retail, price_wholesale, wholesale_min_qty, image } = body;

      const dbData = readDb();
      const itemIndex = dbData.items.findIndex(i => i.id === itemId);
      if (itemIndex === -1) {
        return sendJson(res, 404, { error: 'Barang tidak ditemukan' });
      }

      if (name !== undefined) dbData.items[itemIndex].name = name;
      dbData.items[itemIndex].price_cost = parseInt(price_cost) || 0;
      dbData.items[itemIndex].price_retail = parseInt(price_retail) || 0;
      dbData.items[itemIndex].price_wholesale = parseInt(price_wholesale) || 0;
      dbData.items[itemIndex].wholesale_min_qty = parseInt(wholesale_min_qty) || 12;
      if (image !== undefined) dbData.items[itemIndex].image = image;

      writeDb(dbData);
      return sendJson(res, 200, dbData.items[itemIndex]);
    }

    // 4. ADJUST STOCK (Owner Only) - Mendukung penyesuaian multi-item dalam 1 dokumen
    if (reqPath === '/api/stock/adjust' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { mutation_type, description, items, creator_username } = body;

      if (!mutation_type || !items || !Array.isArray(items) || items.length === 0) {
        return sendJson(res, 400, { error: 'Parameter mutation_type dan array items wajib diisi' });
      }

      if (!['GR', 'GI', 'OPN'].includes(mutation_type)) {
        return sendJson(res, 400, { error: 'Tipe mutasi tidak valid (harus GR, GI, atau OPN)' });
      }

      const dbData = readDb();
      const mutationItems = [];

      // Validasi dan hitung perubahan stok untuk setiap item
      for (const adjustItem of items) {
        const itemIndex = dbData.items.findIndex(i => i.id === parseInt(adjustItem.item_id));
        if (itemIndex === -1) {
          return sendJson(res, 404, { error: `Barang dengan ID ${adjustItem.item_id} tidak ditemukan` });
        }

        const item = dbData.items[itemIndex];
        const qtyBefore = item.stock;
        let qtyAfter = qtyBefore;
        let actualChange = parseInt(adjustItem.qty_change);

        if (mutation_type === 'GR') {
          if (actualChange <= 0) return sendJson(res, 400, { error: `Kuantitas masuk untuk "${item.name}" harus > 0` });
          qtyAfter = qtyBefore + actualChange;
        } else if (mutation_type === 'GI') {
          if (actualChange <= 0) return sendJson(res, 400, { error: `Kuantitas keluar untuk "${item.name}" harus > 0` });
          if (qtyBefore < actualChange) return sendJson(res, 400, { error: `Stok "${item.name}" tidak mencukupi untuk dikeluarkan` });
          qtyAfter = qtyBefore - actualChange;
          actualChange = -actualChange;
        } else if (mutation_type === 'OPN') {
          qtyAfter = actualChange; // untuk opname, qty_change adalah stok fisik baru
          if (qtyAfter < 0) return sendJson(res, 400, { error: `Stok fisik "${item.name}" tidak boleh < 0` });
          actualChange = qtyAfter - qtyBefore;
        }

        // Update stok di katalog
        dbData.items[itemIndex].stock = qtyAfter;

        mutationItems.push({
          item_id: item.id,
          qty_before: qtyBefore,
          qty_change: actualChange,
          qty_after: qtyAfter
        });
      }

      // Generate nomor dokumen tunggal
      const docNo = getNextDocumentNumber(dbData, mutation_type);
      const now = new Date().toISOString();

      // Simpan log mutasi stok tunggal
      dbData.stock_mutations.push({
        id: dbData.stock_mutations.length > 0 ? Math.max(...dbData.stock_mutations.map(m => m.id)) + 1 : 1,
        doc_number: docNo,
        mutation_type,
        date: now,
        description: `Penyesuaian stok (${mutation_type}) oleh ${creator_username || 'owner'}${description ? ' - ' + description : ''}`,
        reference_doc: null,
        items: mutationItems
      });

      writeDb(dbData);
      return sendJson(res, 200, {
        message: 'Penyesuaian stok berhasil disimpan',
        doc_number: docNo,
        items: mutationItems
      });
    }

    // 5. TRANSAKSI PENJUALAN (POS)
    if (reqPath === '/api/transactions' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { role_executed, cashier_name, cashier_username, items, amount_paid, payment_method, payment_status } = body;

      if (!items || items.length === 0) {
        return sendJson(res, 400, { error: 'Keranjang belanja tidak boleh kosong' });
      }

      const dbData = readDb();
      let totalPrice = 0;
      const validatedItems = [];

      // Validasi ketersediaan stok
      for (const cartItem of items) {
        const item = dbData.items.find(i => i.id === cartItem.itemId);
        if (!item) {
          return sendJson(res, 404, { error: `Barang dengan ID ${cartItem.itemId} tidak ditemukan` });
        }

        if (item.stock < cartItem.qty) {
          return sendJson(res, 400, { error: `Stok barang "${item.name}" tidak mencukupi. Tersedia: ${item.stock}, diminta: ${cartItem.qty}` });
        }

        let price = item.price_retail;
        let priceType = 'retail';

        if (cartItem.priceType === 'wholesale') {
          price = item.price_wholesale;
          priceType = 'wholesale';
        }

        const subtotal = price * cartItem.qty;
        totalPrice += subtotal;

        validatedItems.push({
          itemId: item.id,
          name: item.name,
          code: item.code,
          qty: cartItem.qty,
          price_type: priceType,
          price,
          subtotal,
          originalStock: item.stock
        });
      }

      let checkAmountPaid = parseInt(amount_paid) || 0;
      let payStatus = payment_status || 'lunas';
      let payMethod = payment_method || 'cash';
      let changeDue = 0;

      let midtransTrxId = null;
      let midtransOrderId = null;
      let midtransQrUrl = null;

      if (payMethod === 'cash') {
        if (checkAmountPaid < totalPrice) {
          return sendJson(res, 400, { error: `Uang pembayaran kurang. Total: Rp ${totalPrice.toLocaleString('id-ID')}, Bayar: Rp ${checkAmountPaid.toLocaleString('id-ID')}` });
        }
        changeDue = checkAmountPaid - totalPrice;
      } else {
        // QRIS: Bayar pas (exact change) & status awal bisa pending / lunas
        if (payStatus === 'lunas') {
          checkAmountPaid = totalPrice;
        } else {
          checkAmountPaid = 0; // belum lunas
        }
        changeDue = 0;
      }

      const docNoTrx = getNextDocumentNumber(dbData, 'TRX');
      const now = new Date().toISOString();

      if (payMethod === 'qris' && payStatus === 'pending') {
        midtransOrderId = `${docNoTrx}-${Date.now()}`;
        try {
          const chargeRes = await callMidtransAPI('POST', '/v2/charge', {
            payment_type: 'qris',
            transaction_details: {
              order_id: midtransOrderId,
              gross_amount: totalPrice
            },
            qris: {
              acquirer: 'gopay'
            }
          });

          if (chargeRes && chargeRes.actions) {
            const qrAction = chargeRes.actions.find(a => a.name === 'generate-qr-code');
            if (qrAction) {
              midtransTrxId = chargeRes.transaction_id;
              midtransQrUrl = qrAction.url;
            }
          }
        } catch (err) {
          console.warn('Gagal memanggil Midtrans API, beralih ke simulasi offline:', err.message);
          midtransTrxId = `SIMULATED-${Date.now()}`;
        }
      }

      // 1. Simpan Transaksi Penjualan
      const nextTrxId = dbData.transactions.length > 0 ? Math.max(...dbData.transactions.map(t => t.id)) + 1 : 1;
      const newTransaction = {
        id: nextTrxId,
        doc_number: docNoTrx,
        date: now,
        role_executed: role_executed || 'staff',
        cashier_name: cashier_name || (role_executed === 'owner' ? 'Owner' : 'Staff Kasir'),
        cashier_username: cashier_username || (role_executed === 'owner' ? 'owner' : 'staff'),
        total_price: totalPrice,
        amount_paid: checkAmountPaid,
        change_due: changeDue,
        payment_method: payMethod,
        payment_status: payStatus,
        midtrans_id: midtransTrxId,
        midtrans_order_id: midtransOrderId,
        midtrans_qr_url: midtransQrUrl,
        items: validatedItems.map(v => ({
          item_id: v.itemId,
          qty: v.qty,
          price_type: v.price_type,
          price: v.price,
          subtotal: v.subtotal
        }))
      };
      dbData.transactions.push(newTransaction);

      // 2. Potong stok katalog & log mutasi GI (1 GI tunggal untuk seluruh keranjang)
      const docNoGi = getNextDocumentNumber(dbData, 'GI');
      const mutationItems = [];

      for (const val of validatedItems) {
        // Kurangi stok di katalog
        const itemIndex = dbData.items.findIndex(i => i.id === val.itemId);
        const newStock = val.originalStock - val.qty;
        dbData.items[itemIndex].stock = newStock;

        mutationItems.push({
          item_id: val.itemId,
          qty_before: val.originalStock,
          qty_change: -val.qty,
          qty_after: newStock
        });
      }

      // Log Barang Keluar Tunggal
      dbData.stock_mutations.push({
        id: dbData.stock_mutations.length > 0 ? Math.max(...dbData.stock_mutations.map(m => m.id)) + 1 : 1,
        doc_number: docNoGi,
        mutation_type: 'GI',
        date: now,
        description: `Penjualan dilakukan oleh ${cashier_username || (role_executed === 'owner' ? 'owner' : 'staff')} untuk transaksi ${docNoTrx}`,
        reference_doc: docNoTrx,
        items: mutationItems
      });

      writeDb(dbData);

      // Response kembalikan detail lengkap beserta nama item untuk struk kasir
      return sendJson(res, 201, {
        id: newTransaction.id,
        doc_number: newTransaction.doc_number,
        date: newTransaction.date,
        total_price: newTransaction.total_price,
        amount_paid: newTransaction.amount_paid,
        change_due: newTransaction.change_due,
        payment_method: newTransaction.payment_method,
        payment_status: newTransaction.payment_status,
        midtrans_qr_url: newTransaction.midtrans_qr_url,
        items: validatedItems.map(v => ({
          name: v.name,
          code: v.code,
          qty: v.qty,
          price_type: v.price_type,
          price: v.price,
          subtotal: v.subtotal
        }))
      });
    }

    // 5.5 UPDATE PAYMENT STATUS FOR TRANSACTIONS (QRIS Confirm)
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/pay') && req.method === 'PUT') {
      const parts = reqPath.split('/');
      const trxId = parseInt(parts[3]);

      const dbData = readDb();
      const trxIndex = dbData.transactions.findIndex(t => t.id === trxId);
      if (trxIndex === -1) {
        return sendJson(res, 404, { error: 'Transaksi tidak ditemukan' });
      }

      // Update status menjadi lunas
      dbData.transactions[trxIndex].payment_status = 'lunas';
      dbData.transactions[trxIndex].amount_paid = dbData.transactions[trxIndex].total_price;

      writeDb(dbData);
      return sendJson(res, 200, dbData.transactions[trxIndex]);
    }

    // 5.7 CANCEL PENDING TRANSACTION (Restore stock)
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/cancel') && req.method === 'POST') {
      const parts = reqPath.split('/');
      const trxId = parseInt(parts[3]);

      const dbData = readDb();
      const trxIndex = dbData.transactions.findIndex(t => t.id === trxId);
      if (trxIndex === -1) {
        return sendJson(res, 404, { error: 'Transaksi tidak ditemukan' });
      }

      const trx = dbData.transactions[trxIndex];
      if (trx.payment_status !== 'pending') {
        return sendJson(res, 400, { error: 'Hanya transaksi tertunda (Pending) yang dapat dibatalkan' });
      }

      // 1. Kembalikan stok ke katalog
      for (const itemLine of trx.items) {
        const itemIndex = dbData.items.findIndex(i => i.id === itemLine.item_id);
        if (itemIndex !== -1) {
          dbData.items[itemIndex].stock += itemLine.qty;
        }
      }

      // 2. Hapus log GI mutation yang berasosiasi dengan TRX ini
      const mutationIndex = dbData.stock_mutations.findIndex(m => m.reference_doc === trx.doc_number);
      if (mutationIndex !== -1) {
        dbData.stock_mutations.splice(mutationIndex, 1);
      }

      // 3. Hapus transaksi dari database
      dbData.transactions.splice(trxIndex, 1);

      writeDb(dbData);
      return sendJson(res, 200, { message: 'Transaksi berhasil dibatalkan dan stok dikembalikan' });
    }

    // 5.8 CHECK TRANSACTION STATUS (Polled by client)
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/status-check') && req.method === 'GET') {
      const parts = reqPath.split('/');
      const trxId = parseInt(parts[3]);

      const dbData = readDb();
      const trxIndex = dbData.transactions.findIndex(t => t.id === trxId);
      if (trxIndex === -1) {
        return sendJson(res, 404, { error: 'Transaksi tidak ditemukan' });
      }

      const trx = dbData.transactions[trxIndex];
      if (trx.payment_status === 'lunas') {
        return sendJson(res, 200, { payment_status: 'lunas', amount_paid: trx.total_price });
      }

      // Jika menggunakan Midtrans dan bukan simulasi
      if (trx.midtrans_id && !trx.midtrans_id.startsWith('SIMULATED-')) {
        try {
          const statusRes = await callMidtransAPI('GET', `/v2/${trx.midtrans_order_id}/status`);
          if (statusRes && (statusRes.transaction_status === 'settlement' || statusRes.transaction_status === 'capture')) {
            // Update to lunas
            dbData.transactions[trxIndex].payment_status = 'lunas';
            dbData.transactions[trxIndex].amount_paid = trx.total_price;
            writeDb(dbData);
            return sendJson(res, 200, { payment_status: 'lunas', amount_paid: trx.total_price });
          }
        } catch (err) {
          console.error('Gagal mengambil status dari Midtrans:', err.message);
        }
      }

      return sendJson(res, 200, { payment_status: trx.payment_status });
    }

    // USER AUTHENTICATION & MANAGEMENT
    if (reqPath === '/api/users/login' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { username, password } = body;
      
      if (!username || !password) {
        return sendJson(res, 400, { error: 'Username dan password harus diisi!' });
      }

      const dbData = readDb();
      const user = dbData.users.find(u => u.username.toLowerCase() === username.toLowerCase() && u.password === password);
      
      if (!user) {
        return sendJson(res, 401, { error: 'Username atau password salah!' });
      }

      return sendJson(res, 200, {
        username: user.username,
        name: user.name,
        role: user.role
      });
    }

    if (reqPath === '/api/users' && req.method === 'GET') {
      const dbData = readDb();
      const sanitizedUsers = dbData.users.map(u => ({
        username: u.username,
        name: u.name,
        role: u.role
      }));
      return sendJson(res, 200, sanitizedUsers);
    }

    if (reqPath === '/api/users' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { username, name, password } = body;

      if (!username || !name || !password) {
        return sendJson(res, 400, { error: 'Semua kolom harus diisi!' });
      }

      const dbData = readDb();
      if (dbData.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
        return sendJson(res, 400, { error: 'Username sudah terdaftar!' });
      }

      const newUser = {
        username,
        name,
        password, // already hashed by client
        role: 'staff'
      };

      dbData.users.push(newUser);
      writeDb(dbData);

      return sendJson(res, 201, {
        username: newUser.username,
        name: newUser.name,
        role: newUser.role
      });
    }

    if (reqPath.startsWith('/api/users/') && req.method === 'PUT') {
      const parts = reqPath.split('/');
      const targetUsername = parts[3];
      const body = await getRequestBody(req);
      const { name, password } = body;

      const dbData = readDb();
      const userIndex = dbData.users.findIndex(u => u.username.toLowerCase() === targetUsername.toLowerCase());

      if (userIndex === -1) {
        return sendJson(res, 404, { error: 'User tidak ditemukan!' });
      }

      if (name) dbData.users[userIndex].name = name;
      if (password) dbData.users[userIndex].password = password;

      writeDb(dbData);
      return sendJson(res, 200, { success: true });
    }

    if (reqPath.startsWith('/api/users/') && req.method === 'DELETE') {
      const parts = reqPath.split('/');
      const targetUsername = parts[3];

      if (targetUsername.toLowerCase() === 'owner') {
        return sendJson(res, 400, { error: 'Tidak dapat menghapus user owner!' });
      }

      const dbData = readDb();
      const userIndex = dbData.users.findIndex(u => u.username.toLowerCase() === targetUsername.toLowerCase());

      if (userIndex === -1) {
        return sendJson(res, 404, { error: 'Staff tidak ditemukan!' });
      }

      dbData.users.splice(userIndex, 1);
      writeDb(dbData);
      return sendJson(res, 200, { success: true });
    }

    // TRANSACTION CANCELLATION REQUESTS (Staff)
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/request-cancel') && req.method === 'POST') {
      const parts = reqPath.split('/');
      const trxId = parseInt(parts[3]);

      const dbData = readDb();
      const trxIndex = dbData.transactions.findIndex(t => t.id === trxId);
      if (trxIndex === -1) {
        return sendJson(res, 404, { error: 'Transaksi tidak ditemukan' });
      }

      const trx = dbData.transactions[trxIndex];
      if (trx.payment_status !== 'lunas') {
        return sendJson(res, 400, { error: 'Hanya transaksi lunas yang dapat diajukan pembatalan' });
      }

      // Check if transaction was done today
      const todayStr = new Date().toISOString().split('T')[0];
      const trxDateStr = new Date(trx.date).toISOString().split('T')[0];
      if (todayStr !== trxDateStr) {
        return sendJson(res, 400, { error: 'Pengajuan pembatalan hanya dapat dilakukan pada hari yang sama dengan transaksi' });
      }

      // Set cancel request details
      trx.cancel_status = 'pending';
      trx.cancel_requested_at = new Date().toISOString();

      writeDb(dbData);
      return sendJson(res, 200, { message: 'Pengajuan pembatalan berhasil dikirim. Menunggu persetujuan owner.' });
    }

    // TRANSACTION CANCELLATION APPROVAL (Owner)
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/approve-cancel') && req.method === 'POST') {
      const parts = reqPath.split('/');
      const trxId = parseInt(parts[3]);
      const body = await getRequestBody(req);
      const { action } = body; // 'approve' | 'reject'

      if (!action || !['approve', 'reject'].includes(action)) {
        return sendJson(res, 400, { error: 'Aksi tidak valid (harus approve atau reject)' });
      }

      const dbData = readDb();
      const trxIndex = dbData.transactions.findIndex(t => t.id === trxId);
      if (trxIndex === -1) {
        return sendJson(res, 404, { error: 'Transaksi tidak ditemukan' });
      }

      const trx = dbData.transactions[trxIndex];
      if (trx.cancel_status !== 'pending') {
        return sendJson(res, 400, { error: 'Transaksi ini tidak memiliki pengajuan pembatalan yang tertunda' });
      }

      if (action === 'approve') {
        trx.cancel_status = 'approved';
        trx.payment_status = 'batal';
        trx.cancel_action_at = new Date().toISOString();

        // 1. Kembalikan stok katalog
        for (const tItem of trx.items) {
          const catalogItemIndex = dbData.items.findIndex(i => i.id === tItem.item_id);
          if (catalogItemIndex !== -1) {
            dbData.items[catalogItemIndex].stock += tItem.qty;
          }
        }

        // 2. Catat log mutasi masuk (GR) untuk reversal
        const docNoGr = getNextDocumentNumber(dbData, 'GR');
        const mutationItems = trx.items.map(tItem => {
          const catalogItem = dbData.items.find(i => i.id === tItem.item_id) || {};
          return {
            item_id: tItem.item_id,
            qty_before: catalogItem.stock - tItem.qty,
            qty_change: tItem.qty,
            qty_after: catalogItem.stock
          };
        });

        dbData.stock_mutations.push({
          id: dbData.stock_mutations.length > 0 ? Math.max(...dbData.stock_mutations.map(m => m.id)) + 1 : 1,
          doc_number: docNoGr,
          mutation_type: 'GR',
          date: new Date().toISOString(),
          description: `Pembatalan transaksi ${trx.doc_number} oleh Owner`,
          reference_doc: trx.doc_number,
          items: mutationItems
        });
      } else {
        trx.cancel_status = 'rejected';
        trx.cancel_action_at = new Date().toISOString();
      }

      writeDb(dbData);
      return sendJson(res, 200, { message: `Pengajuan pembatalan berhasil ${action === 'approve' ? 'disetujui' : 'ditolak'}.` });
    }

    // APPROVALS LIST & HISTORY FOR OWNER
    if (reqPath === '/api/approvals' && req.method === 'GET') {
      const dbData = readDb();
      const pending = dbData.transactions.filter(t => t.cancel_status === 'pending');
      const history = dbData.transactions.filter(t => t.cancel_status === 'approved' || t.cancel_status === 'rejected');
      
      return sendJson(res, 200, { pending, history });
    }

    // 6. REPORT PENJUALAN PERIODE HARIAN - BULANAN
    if (reqPath === '/api/reports/sales' && req.method === 'GET') {
      const period = parsedUrl.query.period; // 'daily' atau 'monthly'
      const dateVal = parsedUrl.query.date; // 'YYYY-MM-DD' atau 'YYYY-MM'

      if (!period || !dateVal) {
        return sendJson(res, 400, { error: 'Parameter period dan date wajib diisi' });
      }

      const dbData = readDb();
      // Filter transaksi berdasarkan awalan tanggal
      const filteredTransactions = dbData.transactions.filter(t => t.date.startsWith(dateVal));
      
      let totalOmset = 0;
      let successTrxCount = 0;
      const transactionsWithDetails = filteredTransactions.map(t => {
        if (t.payment_status === 'lunas') {
          totalOmset += t.total_price;
          successTrxCount++;
        }
        // Map item_id ke detail nama barang
        const itemsDetail = t.items.map(ti => {
          const item = dbData.items.find(i => i.id === ti.item_id) || {};
          return {
            ...ti,
            name: item.name || 'Barang Dihapus',
            code: item.code || ''
          };
        });
        return {
          ...t,
          items: itemsDetail
        };
      });

      // Urutkan dari tanggal terbaru
      transactionsWithDetails.sort((a, b) => b.date.localeCompare(a.date));

      return sendJson(res, 200, {
        period,
        filter_date: dateVal,
        transaction_count: successTrxCount,
        total_omset: totalOmset,
        transactions: transactionsWithDetails
      });
    }

    // 7. REPORT MUTASI STOK
    if (reqPath === '/api/reports/mutations' && req.method === 'GET') {
      const dbData = readDb();
      const mutationsWithDetails = dbData.stock_mutations.map(m => {
        const mappedItems = m.items.map(mi => {
          const item = dbData.items.find(i => i.id === mi.item_id) || {};
          return {
            ...mi,
            item_name: item.name || 'Barang Dihapus',
            item_code: item.code || ''
          };
        });
        return {
          id: m.id,
          doc_number: m.doc_number,
          mutation_type: m.mutation_type,
          date: m.date,
          description: m.description,
          reference_doc: m.reference_doc,
          items: mappedItems
        };
      });

      // Urutkan dari tanggal terbaru
      mutationsWithDetails.sort((a, b) => b.date.localeCompare(a.date));
      return sendJson(res, 200, mutationsWithDetails);
    }

    // 8. REPORT STOK AVAILABLE
    if (reqPath === '/api/reports/stock' && req.method === 'GET') {
      const dbData = readDb();
      
      const itemsValuation = dbData.items.map(i => {
        return {
          id: i.id,
          code: i.code,
          name: i.name,
          stock: i.stock,
          price_cost: i.price_cost,
          price_retail: i.price_retail,
          price_wholesale: i.price_wholesale,
          total_cost_value: i.stock * i.price_cost
        };
      });

      const totalValuation = itemsValuation.reduce((sum, i) => sum + i.total_cost_value, 0);

      itemsValuation.sort((a, b) => a.name.localeCompare(b.name));

      return sendJson(res, 200, {
        total_asset_valuation: totalValuation,
        items: itemsValuation
      });
    }

    // Jika routing API tidak cocok, maka serahkan ke file static frontend
    serveStatic(res, reqPath);

  } catch (error) {
    console.error('Request error:', error);
    sendJson(res, 500, { error: 'Kesalahan internal server: ' + error.message });
  }
});

// Jalankan Server
server.listen(PORT, '0.0.0.0', () => {
  console.log(`==================================================`);
  console.log(`Server Toko POS (Zero Dependency) aktif!`);
  console.log(`Akses Lokal: http://localhost:${PORT}`);
  
  // Mencoba mencari alamat IP lokal komputer untuk akses HP
  const { networkInterfaces } = require('os');
  const nets = networkInterfaces();
  console.log(`Akses dari HP (Satu Wi-Fi):`);
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      // Cari IPv4 non-internal
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  http://${net.address}:${PORT}`);
      }
    }
  }
  console.log(`==================================================`);
});
