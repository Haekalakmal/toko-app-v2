const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const url = require('url');

const { pool, initDatabase, getNextDocumentNumber, generateGUID } = require('./database');

// MIDTRANS CONFIGURATION
const MIDTRANS_CONFIG = {
  serverKey: process.env.MIDTRANS_SERVER_KEY || 'SB-Mid-server-xM3qI2R9c2o5s4D9W6t5f5K9',
  isProduction: false,
  payoutBank: 'BCA',
  payoutAccount: '6470569661',
  payoutName: 'BCA CORIZA'
};

const PORT = process.env.PORT || 3000;

// Initialize MySQL
initDatabase();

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

// Helper: Midtrans REST API Call
function callMidtransAPI(method, apiPath, body = null) {
  return new Promise((resolve, reject) => {
    const serverKey = MIDTRANS_CONFIG.serverKey;
    const authHeader = 'Basic ' + Buffer.from(serverKey + ':').toString('base64');
    const host = MIDTRANS_CONFIG.isProduction ? 'api.midtrans.com' : 'api.sandbox.midtrans.com';
    const options = {
      hostname: host, port: 443, path: apiPath, method: method,
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Authorization': authHeader }
    };
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(JSON.parse(data));
          else reject(new Error(`Midtrans API error: ${res.statusCode} - ${data}`));
        } catch (e) { reject(e); }
      });
    });
    req.on('error', e => reject(e));
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// Helper utility send JSON response
function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store, no-cache, must-revalidate'
  });
  res.end(JSON.stringify(data));
}

// Serve static assets
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon'
};

function serveStatic(res, reqPath) {
  let safePath = reqPath === '/' || reqPath === '' ? 'index.html' : reqPath;
  const filePath = path.join(__dirname, 'public', safePath);
  if (!filePath.startsWith(path.join(__dirname, 'public'))) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Akses dilarang');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (safePath === 'index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<h1>Aplikasi Toko POS</h1><p>Folder public/index.html belum dibuat.</p>');
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('File tidak ditemukan');
    } else {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(data);
    }
  });
}

// HTTP Server
const server = http.createServer(async (req, res) => {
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

  try {
    // ============================================================
    // MASTER DATA: KATEGORI
    // ============================================================

    // GET ALL CATEGORIES
    if (reqPath === '/api/categories' && req.method === 'GET') {
      const [rows] = await pool.query('SELECT * FROM categories ORDER BY name ASC');
      return sendJson(res, 200, rows);
    }

    // CREATE CATEGORY
    if (reqPath === '/api/categories' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { name, description, user_id } = body;
      if (!name || !name.trim()) return sendJson(res, 400, { error: 'Nama kategori wajib diisi' });

      const id = generateGUID();
      try {
        await pool.query(
          'INSERT INTO categories (id, name, description, created_by, updated_by) VALUES (?, ?, ?, ?, ?)',
          [id, name.trim(), description || null, user_id || 'system', user_id || 'system']
        );
        const [newRow] = await pool.query('SELECT * FROM categories WHERE id = ?', [id]);
        return sendJson(res, 201, newRow[0]);
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') return sendJson(res, 400, { error: `Kategori "${name}" sudah terdaftar` });
        throw e;
      }
    }

    // UPDATE CATEGORY
    if (reqPath.startsWith('/api/categories/') && req.method === 'PUT') {
      const id = reqPath.split('/')[3];
      const body = await getRequestBody(req);
      const { name, description, user_id } = body;
      if (!name || !name.trim()) return sendJson(res, 400, { error: 'Nama kategori wajib diisi' });

      try {
        await pool.query(
          'UPDATE categories SET name = ?, description = ?, updated_by = ? WHERE id = ?',
          [name.trim(), description || null, user_id || 'system', id]
        );
        const [rows] = await pool.query('SELECT * FROM categories WHERE id = ?', [id]);
        if (rows.length === 0) return sendJson(res, 404, { error: 'Kategori tidak ditemukan' });
        return sendJson(res, 200, rows[0]);
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') return sendJson(res, 400, { error: `Kategori "${name}" sudah terdaftar` });
        throw e;
      }
    }

    // DELETE CATEGORY
    if (reqPath.startsWith('/api/categories/') && req.method === 'DELETE') {
      const id = reqPath.split('/')[3];
      // Check if used by any item
      const [usedRows] = await pool.query('SELECT COUNT(*) as count FROM items WHERE category_id = ?', [id]);
      if (usedRows[0].count > 0) {
        return sendJson(res, 400, { error: `Kategori ini digunakan oleh ${usedRows[0].count} barang dan tidak dapat dihapus` });
      }
      await pool.query('DELETE FROM categories WHERE id = ?', [id]);
      return sendJson(res, 200, { success: true });
    }

    // ============================================================
    // MASTER DATA: SATUAN
    // ============================================================

    // GET ALL UNITS
    if (reqPath === '/api/units' && req.method === 'GET') {
      const [rows] = await pool.query('SELECT * FROM units ORDER BY name ASC');
      return sendJson(res, 200, rows);
    }

    // CREATE UNIT
    if (reqPath === '/api/units' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { name, code, user_id } = body;
      if (!name || !name.trim()) return sendJson(res, 400, { error: 'Nama satuan wajib diisi' });
      if (!code || !code.trim()) return sendJson(res, 400, { error: 'Kode satuan wajib diisi' });

      const id = generateGUID();
      try {
        await pool.query(
          'INSERT INTO units (id, name, code, created_by, updated_by) VALUES (?, ?, ?, ?, ?)',
          [id, name.trim(), code.trim().toUpperCase(), user_id || 'system', user_id || 'system']
        );
        const [newRow] = await pool.query('SELECT * FROM units WHERE id = ?', [id]);
        return sendJson(res, 201, newRow[0]);
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') return sendJson(res, 400, { error: `Kode satuan "${code.toUpperCase()}" sudah terdaftar` });
        throw e;
      }
    }

    // UPDATE UNIT
    if (reqPath.startsWith('/api/units/') && req.method === 'PUT') {
      const id = reqPath.split('/')[3];
      const body = await getRequestBody(req);
      const { name, code, user_id } = body;
      if (!name || !name.trim()) return sendJson(res, 400, { error: 'Nama satuan wajib diisi' });
      if (!code || !code.trim()) return sendJson(res, 400, { error: 'Kode satuan wajib diisi' });

      try {
        await pool.query(
          'UPDATE units SET name = ?, code = ?, updated_by = ? WHERE id = ?',
          [name.trim(), code.trim().toUpperCase(), user_id || 'system', id]
        );
        const [rows] = await pool.query('SELECT * FROM units WHERE id = ?', [id]);
        if (rows.length === 0) return sendJson(res, 404, { error: 'Satuan tidak ditemukan' });
        return sendJson(res, 200, rows[0]);
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') return sendJson(res, 400, { error: `Kode satuan "${code.toUpperCase()}" sudah terdaftar` });
        throw e;
      }
    }

    // DELETE UNIT
    if (reqPath.startsWith('/api/units/') && req.method === 'DELETE') {
      const id = reqPath.split('/')[3];
      const [usedRows] = await pool.query('SELECT COUNT(*) as count FROM items WHERE unit_id = ?', [id]);
      if (usedRows[0].count > 0) {
        return sendJson(res, 400, { error: `Satuan ini digunakan oleh ${usedRows[0].count} barang dan tidak dapat dihapus` });
      }
      await pool.query('DELETE FROM units WHERE id = ?', [id]);
      return sendJson(res, 200, { success: true });
    }

    // ============================================================
    // MASTER DATA: PRODUK / BARANG
    // ============================================================

    // GET ALL ITEMS (with category & unit info)
    if (reqPath === '/api/items' && req.method === 'GET') {
      const [rows] = await pool.query(`
        SELECT i.*, 
               c.name as category_name, 
               u.name as unit_name, u.code as unit_code
        FROM items i
        LEFT JOIN categories c ON i.category_id = c.id
        LEFT JOIN units u ON i.unit_id = u.id
        ORDER BY i.name ASC
      `);
      return sendJson(res, 200, rows);
    }

    // GET ITEM BY BARCODE (for scanner lookup)
    if (reqPath.startsWith('/api/items/barcode/') && req.method === 'GET') {
      const barcode = reqPath.split('/api/items/barcode/')[1];
      const [rows] = await pool.query(`
        SELECT i.*, 
               c.name as category_name, 
               u.name as unit_name, u.code as unit_code
        FROM items i
        LEFT JOIN categories c ON i.category_id = c.id
        LEFT JOIN units u ON i.unit_id = u.id
        WHERE i.code = ?
      `, [barcode]);
      if (rows.length === 0) return sendJson(res, 404, { error: `Barang dengan barcode "${barcode}" tidak ditemukan` });
      return sendJson(res, 200, rows[0]);
    }

    // CREATE NEW ITEM
    if (reqPath === '/api/items' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { code, name, category_id, unit_id, price_cost, price_retail, price_wholesale, wholesale_min_qty, stock, description, image, user_id } = body;
      if (!code) return sendJson(res, 400, { error: 'Kode Barcode wajib diisi' });
      if (!name) return sendJson(res, 400, { error: 'Nama Barang wajib diisi' });

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [existing] = await connection.query('SELECT id FROM items WHERE code = ?', [code]);
        if (existing.length > 0) {
          throw new Error(`Barang dengan kode barcode ${code} sudah terdaftar`);
        }

        const newId = generateGUID();
        await connection.query(`
          INSERT INTO items (id, code, name, category_id, unit_id, price_cost, price_retail, price_wholesale, wholesale_min_qty, stock, image, created_by, updated_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [newId, code, name, category_id || null, unit_id || null, price_cost || 0, price_retail || 0, price_wholesale || 0, wholesale_min_qty || 12, stock || 0, image || null, user_id || 'system', user_id || 'system']);

        if (stock > 0) {
          const docNo = await getNextDocumentNumber('GR');
          const mutId = generateGUID();
          await connection.query(`
            INSERT INTO stock_mutations (id, doc_number, mutation_type, date, description)
            VALUES (?, ?, 'GR', NOW(), ?)
          `, [mutId, docNo, `Stok awal barang baru oleh ${user_id || 'owner'}${description ? ' - ' + description : ''}`]);
          await connection.query(`
            INSERT INTO stock_mutation_items (id, mutation_id, item_id, qty_before, qty_change, qty_after)
            VALUES (?, ?, ?, 0, ?, ?)
          `, [generateGUID(), mutId, newId, stock, stock]);
        }
        await connection.commit();
        const [newItem] = await pool.query(`
          SELECT i.*, c.name as category_name, u.name as unit_name, u.code as unit_code
          FROM items i
          LEFT JOIN categories c ON i.category_id = c.id
          LEFT JOIN units u ON i.unit_id = u.id
          WHERE i.id = ?
        `, [newId]);
        return sendJson(res, 201, newItem[0]);
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // BATCH CREATE NEW ITEMS (Multiple items at once)
    if (reqPath === '/api/items/batch' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { items, user_id } = body;
      if (!Array.isArray(items) || items.length === 0) {
        return sendJson(res, 400, { error: 'Daftar barang tidak boleh kosong' });
      }

      // Check duplicate barcodes within payload
      const seenCodes = new Set();
      for (const it of items) {
        const c = (it.code || '').trim();
        if (!c) return sendJson(res, 400, { error: `Ada barang tanpa kode barcode` });
        if (!it.name || !it.name.trim()) return sendJson(res, 400, { error: `Barang dengan barcode ${c} tidak memiliki nama` });
        if (seenCodes.has(c)) {
          return sendJson(res, 400, { error: `Kode barcode ${c} duplikat dalam daftar yang akan disimpan` });
        }
        seenCodes.add(c);
      }

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();

        // Check if any code already exists in DB
        const codesArray = Array.from(seenCodes);
        const [existing] = await connection.query(
          `SELECT code, name FROM items WHERE code IN (${codesArray.map(() => '?').join(',')})`,
          codesArray
        );
        if (existing.length > 0) {
          throw new Error(`Kode barcode "${existing[0].code}" sudah terdaftar untuk barang "${existing[0].name}"`);
        }

        const insertedItems = [];
        const itemsWithStock = [];

        for (const it of items) {
          const newId = generateGUID();
          const code = it.code.trim();
          const name = it.name.trim();
          const category_id = it.category_id || null;
          const unit_id = it.unit_id || null;
          const price_cost = parseInt(it.price_cost) || 0;
          const price_retail = parseInt(it.price_retail) || 0;
          const price_wholesale = parseInt(it.price_wholesale) || 0;
          const wholesale_min_qty = parseInt(it.wholesale_min_qty) || 12;
          const stock = parseInt(it.stock) || 0;
          const uId = user_id || 'system';

          await connection.query(`
            INSERT INTO items (id, code, name, category_id, unit_id, price_cost, price_retail, price_wholesale, wholesale_min_qty, stock, image, created_by, updated_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
          `, [newId, code, name, category_id, unit_id, price_cost, price_retail, price_wholesale, wholesale_min_qty, stock, uId, uId]);

          insertedItems.push({ id: newId, code, name, stock });
          if (stock > 0) {
            itemsWithStock.push({ id: newId, stock });
          }
        }

        // If any item has initial stock, record in a single stock mutation (GR)
        if (itemsWithStock.length > 0) {
          const docNo = await getNextDocumentNumber('GR');
          const mutId = generateGUID();
          await connection.query(`
            INSERT INTO stock_mutations (id, doc_number, mutation_type, date, description)
            VALUES (?, ?, 'GR', NOW(), ?)
          `, [mutId, docNo, `Stok awal input batch (${itemsWithStock.length} barang) oleh ${user_id || 'owner'}`]);

          for (const itemStock of itemsWithStock) {
            await connection.query(`
              INSERT INTO stock_mutation_items (id, mutation_id, item_id, qty_before, qty_change, qty_after)
              VALUES (?, ?, ?, 0, ?, ?)
            `, [generateGUID(), mutId, itemStock.id, itemStock.stock, itemStock.stock]);
          }
        }

        await connection.commit();
        return sendJson(res, 201, { success: true, count: insertedItems.length, items: insertedItems });
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // UPDATE ITEM DETAILS (harga, nama, kategori, satuan, gambar)
    if (reqPath.startsWith('/api/items/') && reqPath.endsWith('/price') && req.method === 'PUT') {
      const parts = reqPath.split('/');
      const itemId = parts[3];
      const body = await getRequestBody(req);

      const updates = [];
      const values = [];
      ['name', 'category_id', 'unit_id', 'price_cost', 'price_retail', 'price_wholesale', 'wholesale_min_qty', 'image'].forEach(key => {
        if (body[key] !== undefined) {
          updates.push(`${key} = ?`);
          values.push(body[key]);
        }
      });

      if (body.user_id) {
        updates.push('updated_by = ?');
        values.push(body.user_id);
      }

      if (updates.length > 0) {
        values.push(itemId);
        await pool.query(`UPDATE items SET ${updates.join(', ')} WHERE id = ?`, values);
      }

      const [rows] = await pool.query(`
        SELECT i.*, c.name as category_name, u.name as unit_name, u.code as unit_code
        FROM items i
        LEFT JOIN categories c ON i.category_id = c.id
        LEFT JOIN units u ON i.unit_id = u.id
        WHERE i.id = ?
      `, [itemId]);
      if (rows.length === 0) return sendJson(res, 404, { error: 'Barang tidak ditemukan' });
      return sendJson(res, 200, rows[0]);
    }

    // DELETE ITEM
    if (reqPath.startsWith('/api/items/') && req.method === 'DELETE') {
      const parts = reqPath.split('/');
      const itemId = parts[3];
      // Check if used in transactions
      const [usedInTrx] = await pool.query('SELECT COUNT(*) as count FROM transaction_items WHERE item_id = ?', [itemId]);
      if (usedInTrx[0].count > 0) {
        return sendJson(res, 400, { error: 'Barang ini memiliki riwayat transaksi dan tidak dapat dihapus' });
      }
      await pool.query('DELETE FROM stock_mutation_items WHERE item_id = ?', [itemId]);
      await pool.query('DELETE FROM items WHERE id = ?', [itemId]);
      return sendJson(res, 200, { success: true });
    }

    // SCAN BARCODE - Update stok barang yang sudah ada
    if (reqPath === '/api/items/scan-update' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { code, qty_change, mutation_type, description, user_id } = body;
      if (!code) return sendJson(res, 400, { error: 'Kode barcode wajib diisi' });

      const [itemRows] = await pool.query('SELECT * FROM items WHERE code = ?', [code]);
      if (itemRows.length === 0) {
        return sendJson(res, 404, { error: `Barang dengan barcode "${code}" tidak ditemukan`, not_found: true, code });
      }

      const item = itemRows[0];
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const qtyBefore = item.stock;
        let qtyAfter = qtyBefore;
        let actualChange = parseInt(qty_change) || 0;
        const mType = mutation_type || 'GR';

        if (mType === 'GR') {
          if (actualChange <= 0) throw new Error('Kuantitas masuk harus > 0');
          qtyAfter += actualChange;
        } else if (mType === 'GI') {
          if (actualChange <= 0) throw new Error('Kuantitas keluar harus > 0');
          if (qtyBefore < actualChange) throw new Error(`Stok tidak mencukupi. Tersedia: ${qtyBefore}`);
          qtyAfter -= actualChange;
          actualChange = -actualChange;
        } else if (mType === 'OPN') {
          qtyAfter = actualChange;
          if (qtyAfter < 0) throw new Error('Stok fisik tidak boleh < 0');
          actualChange = qtyAfter - qtyBefore;
        }

        await connection.query('UPDATE items SET stock = ?, updated_by = ? WHERE id = ?', [qtyAfter, user_id || 'system', item.id]);

        const docNo = await getNextDocumentNumber(mType);
        const mutId = generateGUID();
        await connection.query(`
          INSERT INTO stock_mutations (id, doc_number, mutation_type, date, description)
          VALUES (?, ?, ?, NOW(), ?)
        `, [mutId, docNo, mType, `${description || 'Update via scan barcode'} oleh ${user_id || 'system'}`]);
        await connection.query(`
          INSERT INTO stock_mutation_items (id, mutation_id, item_id, qty_before, qty_change, qty_after)
          VALUES (?, ?, ?, ?, ?, ?)
        `, [generateGUID(), mutId, item.id, qtyBefore, actualChange, qtyAfter]);

        await connection.commit();
        const [updatedItem] = await pool.query(`
          SELECT i.*, c.name as category_name, u.name as unit_name, u.code as unit_code
          FROM items i
          LEFT JOIN categories c ON i.category_id = c.id
          LEFT JOIN units u ON i.unit_id = u.id
          WHERE i.id = ?
        `, [item.id]);
        return sendJson(res, 200, { message: 'Stok berhasil diperbarui', item: updatedItem[0], doc_number: docNo });
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // ============================================================
    // STOCK ADJUSTMENT
    // ============================================================
    if (reqPath === '/api/stock/adjust' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { mutation_type, description, items, creator_username } = body;
      if (!mutation_type || !items || !Array.isArray(items) || items.length === 0) return sendJson(res, 400, { error: 'Invalid payload' });
      if (!['GR', 'GI', 'OPN'].includes(mutation_type)) return sendJson(res, 400, { error: 'Tipe mutasi tidak valid' });

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const docNo = await getNextDocumentNumber(mutation_type);
        const mutId = generateGUID();
        await connection.query(`
          INSERT INTO stock_mutations (id, doc_number, mutation_type, date, description)
          VALUES (?, ?, ?, NOW(), ?)
        `, [mutId, docNo, mutation_type, `Penyesuaian stok (${mutation_type}) oleh ${creator_username || 'owner'} - ${description || ''}`]);
        const mutationItemsRes = [];

        for (const adjustItem of items) {
          const [itemRows] = await connection.query('SELECT * FROM items WHERE id = ? FOR UPDATE', [adjustItem.item_id]);
          if (itemRows.length === 0) throw new Error(`Barang ID ${adjustItem.item_id} tidak ditemukan`);
          const item = itemRows[0];
          let qtyBefore = item.stock;
          let qtyAfter = qtyBefore;
          let actualChange = parseInt(adjustItem.qty_change);

          if (mutation_type === 'GR') {
            if (actualChange <= 0) throw new Error(`Kuantitas masuk harus > 0`);
            qtyAfter += actualChange;
          } else if (mutation_type === 'GI') {
            if (actualChange <= 0) throw new Error(`Kuantitas keluar harus > 0`);
            if (qtyBefore < actualChange) throw new Error(`Stok "${item.name}" tidak mencukupi`);
            qtyAfter -= actualChange;
            actualChange = -actualChange;
          } else if (mutation_type === 'OPN') {
            qtyAfter = actualChange;
            if (qtyAfter < 0) throw new Error(`Stok fisik tidak boleh < 0`);
            actualChange = qtyAfter - qtyBefore;
          }

          await connection.query('UPDATE items SET stock = ?, updated_by = ? WHERE id = ?', [qtyAfter, creator_username || 'system', item.id]);
          await connection.query(`
            INSERT INTO stock_mutation_items (id, mutation_id, item_id, qty_before, qty_change, qty_after)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [generateGUID(), mutId, item.id, qtyBefore, actualChange, qtyAfter]);

          mutationItemsRes.push({ item_id: item.id, qty_before: qtyBefore, qty_change: actualChange, qty_after: qtyAfter });
        }
        await connection.commit();
        return sendJson(res, 200, { message: 'Berhasil', doc_number: docNo, items: mutationItemsRes });
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // ============================================================
    // TRANSAKSI PENJUALAN
    // ============================================================
    if (reqPath === '/api/transactions' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { role_executed, cashier_name, cashier_username, items, amount_paid, payment_method, payment_status, customer_name } = body;
      if (!items || items.length === 0) return sendJson(res, 400, { error: 'Keranjang kosong' });

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        let totalPrice = 0;
        const validatedItems = [];

        for (const cartItem of items) {
          const [itemRows] = await connection.query('SELECT * FROM items WHERE id = ? FOR UPDATE', [cartItem.itemId]);
          if (itemRows.length === 0) throw new Error(`Barang ID ${cartItem.itemId} tidak ditemukan`);
          const item = itemRows[0];
          if (item.stock < cartItem.qty) throw new Error(`Stok "${item.name}" tidak cukup. Tersedia: ${item.stock}`);

          let price = (cartItem.priceType === 'wholesale' && item.price_wholesale && Number(item.price_wholesale) > 0)
            ? item.price_wholesale 
            : item.price_retail;
          let subtotal = price * cartItem.qty;
          totalPrice += subtotal;

          validatedItems.push({
            itemId: item.id, name: item.name, code: item.code, qty: cartItem.qty,
            price_type: cartItem.priceType || 'retail', price, subtotal, originalStock: item.stock
          });
        }

        let checkAmountPaid = Math.max(0, parseInt(amount_paid) || 0);
        let payStatus = payment_status || 'lunas';
        let payMethod = 'cash';
        let changeDue = 0;

        if (checkAmountPaid < totalPrice) {
          if (payStatus !== 'belum_lunas') throw new Error('Uang kurang');
          changeDue = 0;
        } else {
          payStatus = 'lunas';
          changeDue = checkAmountPaid - totalPrice;
        }

        const docNoTrx = await getNextDocumentNumber('TRX');
        const trxId = generateGUID();
        const custName = customer_name ? String(customer_name).trim() || null : null;

        await connection.query(`
          INSERT INTO transactions (id, doc_number, date, role_executed, cashier_name, cashier_username, customer_name, total_price, amount_paid, change_due, payment_method, payment_status, created_by)
          VALUES (?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [trxId, docNoTrx, role_executed || 'staff', cashier_name || 'Staff Kasir', cashier_username || 'staff', custName, totalPrice, checkAmountPaid, changeDue, payMethod, payStatus, cashier_username || 'staff']);

        const docNoGi = await getNextDocumentNumber('GI');
        const mutId = generateGUID();
        await connection.query(`
          INSERT INTO stock_mutations (id, doc_number, mutation_type, date, description, reference_doc)
          VALUES (?, ?, 'GI', NOW(), ?, ?)
        `, [mutId, docNoGi, `Penjualan oleh ${cashier_username || 'staff'}`, docNoTrx]);

        for (const v of validatedItems) {
          const newStock = v.originalStock - v.qty;
          await connection.query('UPDATE items SET stock = ?, updated_by = ? WHERE id = ?', [newStock, cashier_username || 'staff', v.itemId]);
          await connection.query(`
            INSERT INTO transaction_items (id, transaction_id, item_id, qty, price_type, price, subtotal)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `, [generateGUID(), trxId, v.itemId, v.qty, v.price_type, v.price, v.subtotal]);
          await connection.query(`
            INSERT INTO stock_mutation_items (id, mutation_id, item_id, qty_before, qty_change, qty_after)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [generateGUID(), mutId, v.itemId, v.originalStock, -v.qty, newStock]);
        }

        await connection.commit();

        const [finalTrx] = await connection.query('SELECT * FROM transactions WHERE id = ?', [trxId]);
        const resData = { ...finalTrx[0], items: validatedItems };
        return sendJson(res, 201, resData);
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // UPDATE PAYMENT STATUS
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/pay') && req.method === 'PUT') {
      const trxId = reqPath.split('/')[3];
      const [rows] = await pool.query('SELECT * FROM transactions WHERE id = ?', [trxId]);
      if (rows.length === 0) return sendJson(res, 404, { error: 'Not found' });

      await pool.query('UPDATE transactions SET payment_status = "lunas", amount_paid = total_price WHERE id = ?', [trxId]);
      const [updated] = await pool.query('SELECT * FROM transactions WHERE id = ?', [trxId]);

      const [items] = await pool.query(`
        SELECT ti.*, i.name 
        FROM transaction_items ti 
        JOIN items i ON ti.item_id = i.id 
        WHERE ti.transaction_id = ?
      `, [trxId]);
      const trx = updated[0];
      trx.items = items;

      return sendJson(res, 200, trx);
    }

    // CANCEL PENDING TRX
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/cancel') && req.method === 'POST') {
      const trxId = reqPath.split('/')[3];
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [trxRows] = await connection.query('SELECT * FROM transactions WHERE id = ? FOR UPDATE', [trxId]);
        if (trxRows.length === 0) throw new Error('Not found');
        const trx = trxRows[0];
        if (trx.payment_status !== 'pending') throw new Error('Hanya pending yang bisa dibatalkan');

        const [items] = await connection.query('SELECT * FROM transaction_items WHERE transaction_id = ?', [trxId]);
        for (const item of items) {
          await connection.query('UPDATE items SET stock = stock + ? WHERE id = ?', [item.qty, item.item_id]);
        }

        await connection.query('DELETE FROM stock_mutations WHERE reference_doc = ?', [trx.doc_number]);
        await connection.query('DELETE FROM transaction_items WHERE transaction_id = ?', [trxId]);
        await connection.query('DELETE FROM transactions WHERE id = ?', [trxId]);
        await connection.commit();
        return sendJson(res, 200, { message: 'Dibatalkan' });
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // STATUS CHECK
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/status-check') && req.method === 'GET') {
      const trxId = reqPath.split('/')[3];
      const [rows] = await pool.query('SELECT * FROM transactions WHERE id = ?', [trxId]);
      if (rows.length === 0) return sendJson(res, 404, { error: 'Not found' });
      const trx = rows[0];

      const fetchItems = async () => {
        const [items] = await pool.query(`
          SELECT ti.*, i.name 
          FROM transaction_items ti 
          JOIN items i ON ti.item_id = i.id 
          WHERE ti.transaction_id = ?
        `, [trxId]);
        trx.items = items;
      };

      if (trx.payment_status === 'lunas') {
        await fetchItems();
        return sendJson(res, 200, trx);
      }
      if (trx.midtrans_id && !trx.midtrans_id.startsWith('SIMULATED-')) {
        try {
          const statusRes = await callMidtransAPI('GET', `/v2/${trx.midtrans_order_id}/status`);
          if (statusRes && ['settlement', 'capture'].includes(statusRes.transaction_status)) {
            await pool.query('UPDATE transactions SET payment_status = "lunas", amount_paid = total_price WHERE id = ?', [trxId]);
            trx.payment_status = 'lunas';
            trx.amount_paid = trx.total_price;
            await fetchItems();
            return sendJson(res, 200, trx);
          }
        } catch (e) {}
      }
      return sendJson(res, 200, { payment_status: trx.payment_status });
    }

    // ============================================================
    // USER API
    // ============================================================
    if (reqPath === '/api/users/login' && req.method === 'POST') {
      const { username, password } = await getRequestBody(req);
      const [rows] = await pool.query('SELECT * FROM users WHERE username = ? AND password = ?', [username, password]);
      if (rows.length === 0) return sendJson(res, 401, { error: 'Salah' });
      return sendJson(res, 200, { id: rows[0].id, username: rows[0].username, name: rows[0].name, role: rows[0].role });
    }

    if (reqPath === '/api/users' && req.method === 'GET') {
      const [rows] = await pool.query('SELECT id, username, name, role FROM users');
      return sendJson(res, 200, rows);
    }
    if (reqPath === '/api/users' && req.method === 'POST') {
      const { username, name, password } = await getRequestBody(req);
      if (!username || !name || !password) return sendJson(res, 400, { error: 'Kosong' });
      try {
        await pool.query('INSERT INTO users (id, username, name, password, role) VALUES (?, ?, ?, ?, "staff")', [generateGUID(), username, name, password]);
        return sendJson(res, 201, { username, name, role: 'staff' });
      } catch (e) { return sendJson(res, 400, { error: 'Terdaftar' }); }
    }
    if (reqPath.startsWith('/api/users/') && req.method === 'PUT') {
      const targetUsername = reqPath.split('/')[3];
      const { name, password } = await getRequestBody(req);
      const updates = []; const values = [];
      if (name) { updates.push('name = ?'); values.push(name); }
      if (password) { updates.push('password = ?'); values.push(password); }
      if (updates.length > 0) {
        values.push(targetUsername);
        await pool.query(`UPDATE users SET ${updates.join(', ')} WHERE username = ?`, values);
      }
      return sendJson(res, 200, { success: true });
    }
    if (reqPath.startsWith('/api/users/') && req.method === 'DELETE') {
      const targetUsername = reqPath.split('/')[3];
      if (targetUsername === 'owner') return sendJson(res, 400, { error: 'Owner tidak bisa dihapus' });
      await pool.query('DELETE FROM users WHERE username = ?', [targetUsername]);
      return sendJson(res, 200, { success: true });
    }

    // TRANSACTION CANCELLATION REQUESTS (Staff)
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/request-cancel') && req.method === 'POST') {
      const parts = reqPath.split('/');
      const trxId = parts[3];
      const body = await getRequestBody(req);
      const cancelReason = (body && body.reason) ? body.reason.trim() : 'Permintaan pembatalan oleh kasir';

      const [trxRows] = await pool.query('SELECT * FROM transactions WHERE id = ?', [trxId]);
      if (trxRows.length === 0) return sendJson(res, 404, { error: 'Transaksi tidak ditemukan' });
      const trx = trxRows[0];

      if (trx.payment_status !== 'lunas') return sendJson(res, 400, { error: 'Hanya transaksi lunas yang dapat diajukan pembatalan' });

      await pool.query('UPDATE transactions SET cancel_status = "pending", cancel_reason = ?, cancel_requested_at = NOW() WHERE id = ?', [cancelReason, trxId]);
      return sendJson(res, 200, { message: 'Pengajuan pembatalan berhasil dikirim. Menunggu persetujuan owner.' });
    }

    // TRANSACTION CANCELLATION APPROVAL (Owner)
    if (reqPath.startsWith('/api/transactions/') && reqPath.endsWith('/approve-cancel') && req.method === 'POST') {
      const parts = reqPath.split('/');
      const trxId = parts[3];
      const { action } = await getRequestBody(req);

      if (!['approve', 'reject'].includes(action)) return sendJson(res, 400, { error: 'Aksi tidak valid' });

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [trxRows] = await connection.query('SELECT * FROM transactions WHERE id = ? FOR UPDATE', [trxId]);
        if (trxRows.length === 0) throw new Error('Transaksi tidak ditemukan');
        const trx = trxRows[0];

        if (trx.cancel_status !== 'pending') throw new Error('Transaksi tidak memiliki pengajuan pembatalan tertunda');

        if (action === 'approve') {
          await connection.query('UPDATE transactions SET cancel_status = "approved", payment_status = "batal", cancel_action_at = NOW() WHERE id = ?', [trxId]);

          const [tItems] = await connection.query('SELECT * FROM transaction_items WHERE transaction_id = ?', [trxId]);
          const docNoGr = await getNextDocumentNumber('GR');
          const mutId = generateGUID();
          await connection.query(`
            INSERT INTO stock_mutations (id, doc_number, mutation_type, date, description, reference_doc)
            VALUES (?, ?, 'GR', NOW(), ?, ?)
          `, [mutId, docNoGr, `Pembatalan transaksi ${trx.doc_number} oleh Owner`, trx.doc_number]);

          for (const tItem of tItems) {
            const [cItemRows] = await connection.query('SELECT stock FROM items WHERE id = ?', [tItem.item_id]);
            const cStock = cItemRows.length > 0 ? cItemRows[0].stock : 0;
            const newStock = cStock + tItem.qty;
            await connection.query('UPDATE items SET stock = ? WHERE id = ?', [newStock, tItem.item_id]);
            await connection.query(`
              INSERT INTO stock_mutation_items (id, mutation_id, item_id, qty_before, qty_change, qty_after)
              VALUES (?, ?, ?, ?, ?, ?)
            `, [generateGUID(), mutId, tItem.item_id, cStock, tItem.qty, newStock]);
          }
        } else {
          await connection.query('UPDATE transactions SET cancel_status = "rejected", cancel_action_at = NOW() WHERE id = ?', [trxId]);
        }
        await connection.commit();
        return sendJson(res, 200, { message: `Pengajuan pembatalan berhasil ${action === 'approve' ? 'disetujui' : 'ditolak'}.` });
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // APPROVALS LIST & HISTORY FOR OWNER
    if (reqPath === '/api/approvals' && req.method === 'GET') {
      const [pending] = await pool.query('SELECT * FROM transactions WHERE cancel_status = "pending" ORDER BY cancel_requested_at DESC');
      const [history] = await pool.query('SELECT * FROM transactions WHERE cancel_status IN ("approved", "rejected") ORDER BY cancel_action_at DESC');

      for (const t of pending) {
        const [items] = await pool.query(`
          SELECT ti.*, i.name as item_name, i.code as item_code
          FROM transaction_items ti
          LEFT JOIN items i ON ti.item_id = i.id
          WHERE ti.transaction_id = ?
        `, [t.id]);
        t.items = items;
      }
      for (const t of history) {
        const [items] = await pool.query(`
          SELECT ti.*, i.name as item_name, i.code as item_code
          FROM transaction_items ti
          LEFT JOIN items i ON ti.item_id = i.id
          WHERE ti.transaction_id = ?
        `, [t.id]);
        t.items = items;
      }

      return sendJson(res, 200, { pending, history });
    }

    // ============================================================
    // DRAFT TRANSAKSI (stok tidak dipotong)
    // ============================================================
    if (reqPath === '/api/drafts' && req.method === 'GET') {
      const { username, role } = parsedUrl.query;
      let rows;
      if (role === 'owner') {
        [rows] = await pool.query('SELECT * FROM transaction_drafts ORDER BY updated_at DESC');
      } else {
        [rows] = await pool.query('SELECT * FROM transaction_drafts WHERE cashier_username = ? ORDER BY updated_at DESC', [username || '']);
      }
      rows.forEach(r => { try { r.items = JSON.parse(r.items); } catch (e) { r.items = []; } });
      return sendJson(res, 200, rows);
    }

    if (reqPath === '/api/drafts' && req.method === 'POST') {
      const body = await getRequestBody(req);
      const { id, cashier_username, cashier_name, role_executed, items, total_estimate, note } = body;
      if (!Array.isArray(items) || items.length === 0) return sendJson(res, 400, { error: 'Keranjang kosong, tidak ada yang disimpan' });
      const itemsJson = JSON.stringify(items);
      if (id) {
        const [ex] = await pool.query('SELECT id FROM transaction_drafts WHERE id = ?', [id]);
        if (ex.length > 0) {
          await pool.query('UPDATE transaction_drafts SET items = ?, total_estimate = ?, note = ? WHERE id = ?', [itemsJson, parseInt(total_estimate) || 0, note || null, id]);
          const [r] = await pool.query('SELECT * FROM transaction_drafts WHERE id = ?', [id]);
          return sendJson(res, 200, r[0]);
        }
      }
      const newId = generateGUID();
      const draftNo = await getNextDocumentNumber('DRF');
      await pool.query(`
        INSERT INTO transaction_drafts (id, draft_number, cashier_username, cashier_name, role_executed, items, total_estimate, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [newId, draftNo, cashier_username || 'staff', cashier_name || null, role_executed || 'staff', itemsJson, parseInt(total_estimate) || 0, note || null]);
      const [r] = await pool.query('SELECT * FROM transaction_drafts WHERE id = ?', [newId]);
      return sendJson(res, 201, r[0]);
    }

    if (reqPath.startsWith('/api/drafts/') && req.method === 'DELETE') {
      const draftId = reqPath.split('/')[3];
      await pool.query('DELETE FROM transaction_drafts WHERE id = ?', [draftId]);
      return sendJson(res, 200, { success: true });
    }

    // ============================================================
    // OUTSTANDING TRANSAKSI (HUTANG) & PEMBAYARAN HUTANG
    // ============================================================
    if (reqPath === '/api/debts' && req.method === 'GET') {
      const statusFilter = parsedUrl.query.status || 'belum_lunas';
      let rows;
      if (statusFilter === 'lunas') {
        [rows] = await pool.query(`
          SELECT t.* FROM transactions t
          WHERE t.payment_status = 'lunas'
            AND EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id = t.id)
          ORDER BY t.date DESC
        `);
      } else if (statusFilter === 'all') {
        [rows] = await pool.query(`
          SELECT t.* FROM transactions t
          WHERE t.payment_status = 'belum_lunas'
            OR EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id = t.id)
          ORDER BY (t.payment_status = 'belum_lunas') DESC, t.date DESC
        `);
      } else {
        [rows] = await pool.query(`
          SELECT t.* FROM transactions t
          WHERE t.payment_status = 'belum_lunas'
          ORDER BY t.date DESC
        `);
      }

      for (const t of rows) {
        const [items] = await pool.query(`
          SELECT ti.*, i.name, i.code
          FROM transaction_items ti
          LEFT JOIN items i ON ti.item_id = i.id
          WHERE ti.transaction_id = ?
        `, [t.id]);
        const [payments] = await pool.query(`
          SELECT * FROM debt_payments WHERE transaction_id = ? ORDER BY payment_date DESC
        `, [t.id]);
        t.items = items;
        t.payments = payments;
        t.remaining_debt = Math.max(0, (t.total_price || 0) - (t.amount_paid || 0));
      }
      return sendJson(res, 200, rows);
    }

    if (reqPath.startsWith('/api/debts/') && reqPath.endsWith('/pay') && req.method === 'POST') {
      const trxId = reqPath.split('/')[3];
      const body = await getRequestBody(req);
      const payAmount = parseInt(body.amount, 10) || 0;
      const cashierUsername = body.cashier_username || 'staff';
      const cashierName = body.cashier_name || cashierUsername;
      const note = body.note ? String(body.note).trim() || null : null;

      if (payAmount <= 0) return sendJson(res, 400, { error: 'Nominal pembayaran harus lebih dari Rp 0' });

      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [trxRows] = await connection.query('SELECT * FROM transactions WHERE id = ? FOR UPDATE', [trxId]);
        if (trxRows.length === 0) throw new Error('Transaksi tidak ditemukan');
        const trx = trxRows[0];

        if (trx.payment_status !== 'belum_lunas') {
          throw new Error('Transaksi ini sudah lunas atau dibatalkan');
        }

        const remaining = Math.max(0, trx.total_price - trx.amount_paid);
        if (payAmount > remaining) {
          throw new Error(`Nominal melebihi sisa hutang (Rp ${remaining.toLocaleString('id-ID')})`);
        }

        const payDocNo = await getNextDocumentNumber('PAY');
        const payId = generateGUID();

        await connection.query(`
          INSERT INTO debt_payments (id, doc_number, transaction_id, payment_date, amount, cashier_username, cashier_name, note)
          VALUES (?, ?, ?, NOW(), ?, ?, ?, ?)
        `, [payId, payDocNo, trxId, payAmount, cashierUsername, cashierName, note]);

        const newAmountPaid = trx.amount_paid + payAmount;
        const newStatus = newAmountPaid >= trx.total_price ? 'lunas' : 'belum_lunas';

        await connection.query(`
          UPDATE transactions SET amount_paid = ?, payment_status = ? WHERE id = ?
        `, [newAmountPaid, newStatus, trxId]);

        await connection.commit();

        const [updatedRows] = await pool.query('SELECT * FROM transactions WHERE id = ?', [trxId]);
        const [items] = await pool.query(`
          SELECT ti.*, i.name, i.code FROM transaction_items ti LEFT JOIN items i ON ti.item_id = i.id WHERE ti.transaction_id = ?
        `, [trxId]);
        const [payments] = await pool.query('SELECT * FROM debt_payments WHERE transaction_id = ? ORDER BY payment_date DESC', [trxId]);
        const updatedTrx = {
          ...updatedRows[0],
          items,
          payments,
          remaining_debt: Math.max(0, updatedRows[0].total_price - updatedRows[0].amount_paid)
        };
        const [newPay] = await pool.query('SELECT * FROM debt_payments WHERE id = ?', [payId]);

        return sendJson(res, 200, { message: newStatus === 'lunas' ? 'Hutang lunas!' : 'Pembayaran sebagian berhasil dicatat', transaction: updatedTrx, payment: newPay[0] });
      } catch (err) {
        await connection.rollback();
        return sendJson(res, 400, { error: err.message });
      } finally {
        connection.release();
      }
    }

    // DETAIL TRANSAKSI (untuk cetak ulang struk)
    if (/^\/api\/transactions\/[^/]+$/.test(reqPath) && req.method === 'GET') {
      const trxId = reqPath.split('/')[3];
      const [rows] = await pool.query('SELECT * FROM transactions WHERE id = ? OR doc_number = ?', [trxId, trxId]);
      if (rows.length === 0) return sendJson(res, 404, { error: 'Transaksi tidak ditemukan' });
      const trx = rows[0];
      const [items] = await pool.query(`
        SELECT ti.*, i.name, i.code
        FROM transaction_items ti
        LEFT JOIN items i ON ti.item_id = i.id
        WHERE ti.transaction_id = ?
      `, [trx.id]);
      trx.items = items;
      return sendJson(res, 200, trx);
    }

    // REPORTS
    if (reqPath === '/api/reports/sales' && req.method === 'GET') {
      const period = parsedUrl.query.period;
      const dateVal = parsedUrl.query.date;
      let transactions;
      let debtPayments;
      if (period === 'range') {
        const start = parsedUrl.query.start;
        const end = parsedUrl.query.end;
        if (!start || !end) return sendJson(res, 400, { error: 'Parameter start dan end wajib' });
        [transactions] = await pool.query('SELECT * FROM transactions WHERE DATE(date) BETWEEN ? AND ? ORDER BY date DESC', [start, end]);
        [debtPayments] = await pool.query(`
          SELECT dp.*, t.doc_number as trx_doc_number, t.customer_name, t.total_price as trx_total_price, t.payment_status as trx_payment_status
          FROM debt_payments dp
          JOIN transactions t ON dp.transaction_id = t.id
          WHERE DATE(dp.payment_date) BETWEEN ? AND ?
          ORDER BY dp.payment_date DESC
        `, [start, end]);
      } else {
        if (!period || !dateVal) return sendJson(res, 400, { error: 'Parameter period dan date wajib' });
        [transactions] = await pool.query('SELECT * FROM transactions WHERE date LIKE ? ORDER BY date DESC', [dateVal + '%']);
        [debtPayments] = await pool.query(`
          SELECT dp.*, t.doc_number as trx_doc_number, t.customer_name, t.total_price as trx_total_price, t.payment_status as trx_payment_status
          FROM debt_payments dp
          JOIN transactions t ON dp.transaction_id = t.id
          WHERE dp.payment_date LIKE ?
          ORDER BY dp.payment_date DESC
        `, [dateVal + '%']);
      }

      let totalOmset = 0;
      let successTrxCount = 0;
      let totalPiutang = 0;
      let debtTrxCount = 0;
      const transactionsWithDetails = [];

      for (const t of transactions) {
        if (t.payment_status === 'lunas') {
          totalOmset += t.total_price;
          successTrxCount++;
        } else if (t.payment_status === 'belum_lunas') {
          totalPiutang += Math.max(0, t.total_price - t.amount_paid);
          debtTrxCount++;
        }
        const [items] = await pool.query(`
          SELECT ti.*, i.name, i.code 
          FROM transaction_items ti 
          LEFT JOIN items i ON ti.item_id = i.id 
          WHERE ti.transaction_id = ?
        `, [t.id]);
        transactionsWithDetails.push({ ...t, items });
      }

      const totalDebtPayments = debtPayments.reduce((sum, dp) => sum + (dp.amount || 0), 0);

      return sendJson(res, 200, {
        period, filter_date: dateVal, transaction_count: successTrxCount, total_omset: totalOmset,
        debt_trx_count: debtTrxCount, total_piutang: totalPiutang,
        debt_payments: debtPayments, total_debt_payments: totalDebtPayments,
        transactions: transactionsWithDetails
      });
    }

    if (reqPath === '/api/reports/mutations' && req.method === 'GET') {
      const [mutations] = await pool.query('SELECT * FROM stock_mutations ORDER BY date DESC');
      const mutationsWithDetails = [];
      for (const m of mutations) {
        const [items] = await pool.query(`
          SELECT smi.*, i.name as item_name, i.code as item_code 
          FROM stock_mutation_items smi 
          LEFT JOIN items i ON smi.item_id = i.id 
          WHERE smi.mutation_id = ?
        `, [m.id]);
        mutationsWithDetails.push({ ...m, items });
      }
      return sendJson(res, 200, mutationsWithDetails);
    }

    if (reqPath === '/api/reports/stock' && req.method === 'GET') {
      const [items] = await pool.query(`
        SELECT i.id, i.code, i.name, i.stock, i.price_cost, i.price_retail, i.price_wholesale,
               c.name as category_name, u.name as unit_name, u.code as unit_code
        FROM items i
        LEFT JOIN categories c ON i.category_id = c.id
        LEFT JOIN units u ON i.unit_id = u.id
        ORDER BY i.name ASC
      `);
      let totalValuation = 0;
      const itemsValuation = items.map(i => {
        const total_cost_value = i.stock * i.price_cost;
        totalValuation += total_cost_value;
        return { ...i, total_cost_value };
      });
      return sendJson(res, 200, { total_asset_valuation: totalValuation, items: itemsValuation });
    }

    if (reqPath === '/api/reports/stock-card' && req.method === 'GET') {
      const itemId = parsedUrl.query.item_id;
      const filterType = parsedUrl.query.filter_type || 'all';
      if (!itemId) return sendJson(res, 400, { error: 'item_id wajib' });

      let typeCondition = '';
      if (filterType === 'incoming') typeCondition = "AND sm.mutation_type IN ('GR', 'OPN')";
      else if (filterType === 'outgoing') typeCondition = "AND sm.mutation_type = 'GI'";

      const [mutations] = await pool.query(`
        SELECT smi.*, sm.doc_number, sm.mutation_type, sm.date, sm.description
        FROM stock_mutation_items smi
        JOIN stock_mutations sm ON smi.mutation_id = sm.id
        WHERE smi.item_id = ? ${typeCondition}
        ORDER BY sm.date DESC
      `, [itemId]);
      return sendJson(res, 200, mutations);
    }

    // Fallback to static
    serveStatic(res, reqPath);
  } catch (error) {
    console.error('Request error:', error);
    sendJson(res, 500, { error: error.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server Toko POS (MySQL + GUID) aktif di port ${PORT}!`);
});
