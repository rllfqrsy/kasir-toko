/**
 * Synchronizes the product catalog and stock with a shared Supabase project.
 */
const SupabaseSync = {
  config: null,
  session: null,
  pending: { products: {}, deletedIds: [] },
  lastSyncedAt: null,
  pollTimer: null,
  flushTimer: null,
  syncing: false,

  async init() {
    this.config = await DB.getSetting('supabase_config', null);
    this.restorePending();
    try {
      this.session = JSON.parse(sessionStorage.getItem('qorsya_supabase_session') || 'null');
      if (this.session && this.session.user) {
        this.lastSyncedAt = sessionStorage.getItem(this.cursorStorageKey()) || null;
      }
    } catch (error) {
      sessionStorage.removeItem('qorsya_supabase_session');
      console.warn('Sesi Supabase lokal tidak dapat dibaca:', error);
    }

    if (this.session && this.config && this.isConfigured()) {
      try {
        await this.ensureSyncIds(await DB.getAllProducts());
        this.startPolling();
        if (navigator.onLine) {
          this.setStatus('syncing', 'Menghubungkan ke Supabase...');
          this.syncNow();
        } else {
          this.setStatus('offline', 'Perangkat offline. Perubahan stok tetap disimpan lokal.');
        }
      } catch (error) {
        this.setStatus('offline', `Sinkronisasi tertunda: ${error.message}`);
      }
    } else {
      this.setStatus('offline', 'Supabase belum dikonfigurasi pada perangkat ini.');
    }
    window.addEventListener('online', () => this.syncNow());
    window.addEventListener('offline', () => {
      this.setStatus('offline', 'Perangkat offline. Perubahan stok tetap disimpan lokal.');
    });
  },

  isConfigured() {
    return Boolean(this.config && this.config.url && this.config.anonKey && this.config.email);
  },

  restorePending() {
    try {
      this.pending = JSON.parse(localStorage.getItem(this.pendingStorageKey()) || '{"products":{},"deletedIds":[]}');
      if (!this.pending || typeof this.pending !== 'object') throw new Error('Format antrean tidak valid.');
      this.pending.products = this.pending.products || {};
      this.pending.deletedIds = this.pending.deletedIds || [];
    } catch (error) {
      console.error('Antrean sinkronisasi Supabase rusak:', error);
      this.pending = { products: {}, deletedIds: [] };
      this.persistPending();
    }
  },

  persistPending() {
    localStorage.setItem(this.pendingStorageKey(), JSON.stringify(this.pending));
  },

  pendingStorageKey() {
    const email = this.config && this.config.email ? this.config.email.trim().toLowerCase() : 'unconfigured';
    return `qorsya_supabase_pending:${encodeURIComponent(email)}`;
  },

  setStatus(status, detail) {
    const badge = document.getElementById('supabaseSyncStatus');
    const text = document.getElementById('supabaseSyncDetail');
    if (badge) {
      badge.className = `status-badge ${status === 'connected' ? 'status-online' : status === 'syncing' ? 'status-warning' : 'status-offline'}`;
      badge.innerHTML = `<span class="status-dot"></span> ${status === 'connected' ? 'Supabase Terhubung' : status === 'syncing' ? 'Menyinkronkan...' : 'Belum Terhubung'}`;
    }
    if (text) text.textContent = detail || '';
  },

  async saveConfig(config) {
    const url = (config.url || '').trim().replace(/\/+$/, '');
    const anonKey = (config.anonKey || '').trim();
    const email = (config.email || '').trim();
    if (!/^https:\/\/[^/]+$/.test(url)) throw new Error('URL Supabase harus berupa https://project-id.supabase.co.');
    if (!anonKey || !email) throw new Error('Anon key dan email akun Supabase wajib diisi.');

    const previousEmail = this.config && this.config.email;
    this.config = { url, anonKey, email };
    if (previousEmail && previousEmail.toLowerCase() !== email.toLowerCase()) {
      this.restorePending();
    }
    await DB.saveSetting('supabase_config', this.config);
  },

  async connect(config, password, mode) {
    await this.saveConfig(config);
    if (!password) throw new Error('Masukkan password akun Supabase.');
    clearInterval(this.pollTimer);
    this.session = null;
    sessionStorage.removeItem('qorsya_supabase_session');
    await this.ensureSyncIds(await DB.getAllProducts());

    const response = await this.fetchWithTimeout(`${this.config.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: this.config.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: this.config.email, password })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.msg || result.message || result.error_description || 'Login Supabase gagal.');

    this.setSession(result);
    this.lastSyncedAt = null;
    sessionStorage.removeItem(this.cursorStorageKey());
    this.setStatus('syncing', mode === 'upload' ? 'Mengirim data produk dan stok perangkat ini.' : 'Mengambil data produk dan stok bersama.');
    if (mode === 'upload') {
      const products = await this.ensureSyncIds(await DB.getAllProducts());
      await this.writeRows(products.map(product => this.productRow(product)));
      products.forEach(product => delete this.pending.products[product.syncId]);
      this.persistPending();
    }
    await this.refreshProducts();
    await this.flushPending();
    this.startPolling();
    if (!Object.keys(this.pending.products).length && !this.pending.deletedIds.length) {
      this.setStatus('connected', 'Katalog dan stok tersinkron otomatis setiap beberapa detik.');
    } else {
      this.setStatus('offline', 'Sebagian perubahan masih menunggu pengiriman.');
    }
  },

  setSession(session) {
    this.session = {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: Date.now() + (Number(session.expires_in) || 3600) * 1000,
      user: session.user
    };
    sessionStorage.setItem('qorsya_supabase_session', JSON.stringify(this.session));
    this.lastSyncedAt = sessionStorage.getItem(this.cursorStorageKey()) || null;
  },

  cursorStorageKey() {
    return `qorsya_supabase_cursor:${encodeURIComponent(this.config.url)}:${this.ownerId}`;
  },

  async getAccessToken() {
    if (!this.session || !this.session.refresh_token) throw new Error('Sesi Supabase berakhir. Hubungkan ulang akun.');
    if (this.session.expires_at > Date.now() + 60000) return this.session.access_token;

    const response = await this.fetchWithTimeout(`${this.config.url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: this.config.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: this.session.refresh_token })
    });
    const result = await response.json();
    if (!response.ok) {
      this.session = null;
      sessionStorage.removeItem('qorsya_supabase_session');
      throw new Error(result.msg || result.message || 'Sesi Supabase berakhir. Hubungkan ulang akun.');
    }
    this.setSession(result);
    return this.session.access_token;
  },

  async request(path, options = {}) {
    if (!this.config || !this.session) throw new Error('Hubungkan akun Supabase terlebih dahulu.');
    const token = await this.getAccessToken();
    const response = await this.fetchWithTimeout(`${this.config.url}${path}`, {
      ...options,
      headers: {
        apikey: this.config.anonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const responseText = await response.text();
    const result = responseText ? JSON.parse(responseText) : null;
    if (!response.ok) {
      throw new Error((result && (result.message || result.msg || result.error)) || `Permintaan Supabase gagal (${response.status}).`);
    }
    return result;
  },

  async fetchWithTimeout(url, options = {}) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeout = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
      return await fetch(url, {
        ...options,
        ...(controller ? { signal: controller.signal } : {})
      });
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  },

  get ownerId() {
    return this.session && this.session.user ? this.session.user.id : '';
  },

  async ensureSyncIds(products) {
    const db = await DB.getDB();
    const storeTx = db.transaction('products', 'readwrite');
    const store = storeTx.objectStore('products');
    const normalized = products.map(product => {
      if (!product.syncId) product.syncId = this.createId();
      store.put(product);
      return product;
    });
    await new Promise((resolve, reject) => {
      storeTx.oncomplete = resolve;
      storeTx.onerror = () => reject(storeTx.error);
      storeTx.onabort = () => reject(storeTx.error || new Error('Gagal menyiapkan ID sinkronisasi produk.'));
    });
    return normalized;
  },

  createId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  },

  productRow(product) {
    const data = { ...product };
    delete data.id;
    return {
      owner_id: this.ownerId,
      sync_id: product.syncId,
      data,
      deleted: false,
      updated_at: product.updatedAt || new Date().toISOString()
    };
  },

  async writeRows(rows) {
    if (!rows.length) return;
    const batchSize = 500;
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      await this.request('/rest/v1/stock_products?on_conflict=owner_id,sync_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows.slice(offset, offset + batchSize))
      });
    }
  },

  async fetchProductRows(since = null) {
    const batchSize = 500;
    const rows = [];
    const updatedFilter = since ? `&updated_at=gte.${encodeURIComponent(since)}&order=updated_at.asc,sync_id.asc` : '';
    for (let offset = 0; ; offset += batchSize) {
      const page = await this.request(
        `/rest/v1/stock_products?select=sync_id,data,deleted,updated_at&owner_id=eq.${encodeURIComponent(this.ownerId)}${updatedFilter}`,
        { headers: { Range: `${offset}-${offset + batchSize - 1}`, 'Range-Unit': 'items' } }
      );
      if (!Array.isArray(page)) throw new Error('Supabase mengirim format daftar produk yang tidak valid.');
      rows.push(...page);
      if (page.length < batchSize) return rows;
    }
  },

  queueProducts(products, deletedSyncIds = []) {
    products.forEach(product => {
      if (!product.syncId) product.syncId = this.createId();
      this.pending.products[product.syncId] = { ...product };
    });
    deletedSyncIds.forEach(syncId => {
      if (!syncId) return;
      delete this.pending.products[syncId];
      if (!this.pending.deletedIds.includes(syncId)) this.pending.deletedIds.push(syncId);
    });
    this.persistPending();
    if (this.session && navigator.onLine) {
      clearTimeout(this.flushTimer);
      this.flushTimer = setTimeout(() => this.flushPending(), 400);
    } else if (!navigator.onLine) {
      this.setStatus('offline', 'Perangkat offline. Perubahan stok tetap disimpan lokal.');
    }
  },

  async flushPending() {
    if (this.syncing || !this.session || !navigator.onLine) return;
    const productIds = Object.keys(this.pending.products);
    const deletedIds = this.pending.deletedIds.slice();
    const productsToWrite = {};
    productIds.forEach(id => {
      productsToWrite[id] = { ...this.pending.products[id] };
    });
    if (!productIds.length && !deletedIds.length) return;

    this.syncing = true;
    this.setStatus('syncing', 'Mengirim perubahan stok ke Supabase.');
    try {
      await this.writeRows(productIds.map(id => this.productRow(productsToWrite[id])));
      if (deletedIds.length) {
        const rows = deletedIds.map(syncId => ({
          owner_id: this.ownerId,
          sync_id: syncId,
          data: {},
          deleted: true,
          updated_at: new Date().toISOString()
        }));
        await this.writeRows(rows);
      }
      productIds.forEach(id => {
        if (JSON.stringify(this.pending.products[id]) === JSON.stringify(productsToWrite[id])) {
          delete this.pending.products[id];
        }
      });
      this.pending.deletedIds = this.pending.deletedIds.filter(id => !deletedIds.includes(id));
      this.persistPending();
      this.setStatus('connected', 'Katalog dan stok tersinkron otomatis setiap beberapa detik.');
    } catch (error) {
      this.setStatus('offline', `Perubahan belum terkirim: ${error.message}`);
      console.error('Gagal mengirim perubahan stok ke Supabase:', error);
    } finally {
      this.syncing = false;
    }
  },

  async refreshProducts() {
    if (!this.session || !navigator.onLine) return;
    const cursor = this.lastSyncedAt
      ? new Date(Date.parse(this.lastSyncedAt) - 60000).toISOString()
      : null;
    const rows = await this.fetchProductRows(cursor);
    const db = await DB.getDB();
    const tx = db.transaction('products', 'readwrite');
    const store = tx.objectStore('products');
    const getAll = store.getAll();

    await new Promise((resolve, reject) => {
      getAll.onsuccess = () => {
        const localProducts = getAll.result || [];
        const localBySyncId = new Map(localProducts.filter(product => product.syncId).map(product => [product.syncId, product]));
        const localByBarcode = new Map(localProducts.filter(product => product.barcode).map(product => [String(product.barcode).trim().toLowerCase(), product]));
        const localByCode = new Map(localProducts.filter(product => product.code).map(product => [String(product.code).trim().toLowerCase(), product]));
        rows.forEach(row => {
          if (this.pending.products[row.sync_id] || this.pending.deletedIds.includes(row.sync_id)) return;
          const remoteData = row.data || {};
          const identityMatch = (remoteData.barcode
            ? localByBarcode.get(String(remoteData.barcode).trim().toLowerCase())
            : null) || (remoteData.code
              ? localByCode.get(String(remoteData.code).trim().toLowerCase())
              : null);
          const local = localBySyncId.get(row.sync_id) || (row.deleted ? null : identityMatch);
          if (row.deleted) {
            if (local) store.delete(local.id);
            return;
          }
          const product = { ...remoteData, syncId: row.sync_id };
          if (local) {
            product.id = local.id;
            store.put(product);
          } else {
            delete product.id;
            store.add(product);
          }
        });
      };
      getAll.onerror = () => reject(getAll.error);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Gagal menerapkan data Supabase ke perangkat.'));
    });

    if (rows.length) {
      const newestUpdate = rows.reduce((newest, row) => row.updated_at > newest ? row.updated_at : newest, this.lastSyncedAt || '');
      if (newestUpdate) {
        this.lastSyncedAt = newestUpdate;
        sessionStorage.setItem(this.cursorStorageKey(), newestUpdate);
      }
    } else if (!this.lastSyncedAt) {
      this.lastSyncedAt = new Date(Date.now() - 60000).toISOString();
      sessionStorage.setItem(this.cursorStorageKey(), this.lastSyncedAt);
    }

    if (typeof State !== 'undefined') await State.refreshProducts();
  },

  startPolling() {
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(async () => {
      if (!navigator.onLine || !this.session || this.syncing) return;
      try {
        await this.refreshProducts();
        await this.flushPending();
        if (Object.keys(this.pending.products).length || this.pending.deletedIds.length) {
          this.setStatus('offline', 'Sebagian perubahan masih menunggu pengiriman.');
        } else {
          this.setStatus('connected', 'Katalog dan stok tersinkron otomatis setiap beberapa detik.');
        }
      } catch (error) {
        this.setStatus('offline', `Sinkronisasi tertunda: ${error.message}`);
        console.error('Gagal mengambil pembaruan Supabase:', error);
      }
    }, 8000);
  },

  async syncNow() {
    if (!this.session || !navigator.onLine) return;
    try {
      await this.flushPending();
      await this.refreshProducts();
      if (!Object.keys(this.pending.products).length && !this.pending.deletedIds.length) {
        this.setStatus('connected', 'Katalog dan stok tersinkron otomatis setiap beberapa detik.');
      }
    } catch (error) {
      this.setStatus('offline', `Sinkronisasi tertunda: ${error.message}`);
      console.error('Sinkronisasi Supabase gagal:', error);
    }
  }
};
