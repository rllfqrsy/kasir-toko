/**
 * Synchronizes the product catalog and stock with a shared Supabase project.
 */
const SupabaseSync = {
  config: null,
  legacyConfig: null,
  session: null,
  pending: { products: {}, deletedIds: [] },
  lastSyncedAt: null,
  pollTimer: null,
  flushTimer: null,
  syncing: false,

  async init() {
    this.config = window.QORSYA_SUPABASE_CONFIG || {};
    this.legacyConfig = await DB.getSetting('supabase_config', null);
    try {
      const savedSession = localStorage.getItem('qorsya_supabase_session')
        || sessionStorage.getItem('qorsya_supabase_session');
      this.session = JSON.parse(savedSession || 'null');
      if (this.isAuthenticated()) {
        localStorage.setItem('qorsya_supabase_session', JSON.stringify(this.session));
        sessionStorage.removeItem('qorsya_supabase_session');
        this.lastSyncedAt = sessionStorage.getItem(this.cursorStorageKey()) || null;
        this.restorePending();
      } else {
        this.session = null;
      }
    } catch (error) {
      this.session = null;
      localStorage.removeItem('qorsya_supabase_session');
      sessionStorage.removeItem('qorsya_supabase_session');
      console.warn('Sesi Supabase lokal tidak dapat dibaca:', error);
    }

    if (this.isAuthenticated()) {
      try {
        await this.ensureSyncIds(await DB.getAllProducts());
        if (this.isConfigured()) {
          this.startPolling();
          if (navigator.onLine) {
            this.setStatus('syncing', 'Menghubungkan ke Supabase...');
            this.syncNow();
          } else {
            this.setStatus('offline', 'Perangkat offline. Perubahan stok tetap disimpan lokal.');
          }
        } else {
          this.setStatus('offline', 'Perangkat offline. Perubahan stok tetap disimpan lokal.');
        }
      } catch (error) {
        this.setStatus('offline', `Sinkronisasi tertunda: ${error.message}`);
      }
    } else {
      this.setStatus('offline', 'Silakan login untuk mengakses toko.');
    }
    window.addEventListener('online', () => this.syncNow());
    window.addEventListener('offline', () => {
      this.setStatus('offline', 'Perangkat offline. Perubahan stok tetap disimpan lokal.');
    });
  },

  isConfigured() {
    return Boolean(this.config && this.config.url && this.config.anonKey);
  },

  isAuthenticated() {
    const metadata = this.session && this.session.user && this.session.user.app_metadata;
    const boundStoreId = localStorage.getItem('qorsya_bound_store_id');
    return Boolean(
      this.session &&
      this.session.access_token &&
      this.session.refresh_token &&
      metadata &&
      metadata.owner_id &&
      boundStoreId === metadata.owner_id &&
      ['owner', 'admin', 'cashier'].includes(metadata.role)
    );
  },

  hasRole(...roles) {
    return this.isAuthenticated() && roles.includes(this.session.user.app_metadata.role);
  },

  restorePending() {
    try {
      const stored = JSON.parse(localStorage.getItem(this.pendingStorageKey()) || '{"products":{},"deletedIds":[]}');
      this.pending = stored;
      if (!this.pending || typeof this.pending !== 'object') throw new Error('Format antrean tidak valid.');
      this.pending.products = this.pending.products || {};
      this.pending.deletedIds = this.pending.deletedIds || [];
      this.migrateLegacyPending();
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
    return `qorsya_supabase_pending:${this.ownerId || 'unconfigured'}`;
  },

  migrateLegacyPending() {
    const legacyEmail = this.legacyConfig && this.legacyConfig.email;
    if (!legacyEmail || !this.ownerId) return;
    const migrationKey = `qorsya_supabase_pending_migrated:${this.ownerId}`;
    if (localStorage.getItem(migrationKey)) return;
    const legacyKey = `qorsya_supabase_pending:${encodeURIComponent(legacyEmail.trim().toLowerCase())}`;
    const legacy = JSON.parse(localStorage.getItem(legacyKey) || '{"products":{},"deletedIds":[]}');
    this.pending.products = { ...legacy.products, ...this.pending.products };
    this.pending.deletedIds = [...new Set([...(legacy.deletedIds || []), ...this.pending.deletedIds])];
    this.persistPending();
    localStorage.setItem(migrationKey, 'true');
  },

  setStatus(status, detail) {
    const badge = document.getElementById('supabaseSyncStatus');
    const text = document.getElementById('supabaseSyncDetail');
    if (badge) {
      badge.className = `status-badge ${status === 'connected' ? 'status-online' : status === 'syncing' ? 'status-warning' : 'status-offline'}`;
      badge.innerHTML = `<span class="status-dot"></span> ${status === 'connected' ? 'Supabase Terhubung' : status === 'syncing' ? 'Menyinkronkan...' : 'Belum Terhubung'}`;
    }
    if (text) text.textContent = detail || '';
    const loginStatus = document.getElementById('loginStatus');
    if (loginStatus && status !== 'connected') {
      loginStatus.classList.remove('login-error');
      loginStatus.textContent = detail || '';
    }
  },

  async login(username, password) {
    if (!this.isConfigured()) throw new Error('Konfigurasi Supabase aplikasi belum tersedia.');
    const cleanUsername = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(cleanUsername)) {
      throw new Error('Masukkan username yang valid.');
    }
    if (!password) throw new Error('Masukkan password.');
    clearInterval(this.pollTimer);
    this.session = null;
    localStorage.removeItem('qorsya_supabase_session');
    const response = await this.fetchWithTimeout(`${this.config.url}/functions/v1/login`, {
      method: 'POST',
      headers: { apikey: this.config.anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: cleanUsername, password })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Username atau password salah.');
    const ownerId = result.user && result.user.app_metadata && result.user.app_metadata.owner_id;
    const boundStoreId = localStorage.getItem('qorsya_bound_store_id');
    if (!ownerId || (boundStoreId && boundStoreId !== ownerId)) {
      if (result.access_token) {
        try {
          await this.fetchWithTimeout(`${this.config.url}/auth/v1/logout?scope=local`, {
            method: 'POST',
            headers: {
              apikey: this.config.anonKey,
              Authorization: `Bearer ${result.access_token}`
            }
          });
        } catch (error) {
          console.warn('Sesi login toko lain tidak dapat dicabut:', error);
        }
      }
      throw new Error(boundStoreId
        ? 'Perangkat ini sudah terhubung ke toko lain. Gunakan perangkat khusus untuk setiap toko.'
        : 'Akun toko tidak valid.');
    }

    localStorage.setItem('qorsya_bound_store_id', ownerId);
    this.setSession(result);
    this.restorePending();
    this.lastSyncedAt = null;
    sessionStorage.removeItem(this.cursorStorageKey());
    await this.ensureSyncIds(await DB.getAllProducts());
    this.startPolling();
    try {
      await this.syncNow();
      await this.reconcileLocalProducts();
      await this.flushPending();
    } catch (error) {
      this.setStatus('offline', `Login berhasil; sinkronisasi akan dicoba kembali: ${error.message}`);
      console.error('Sinkronisasi awal setelah login gagal:', error);
    }
    return this.session;
  },

  async logout() {
    const token = this.session && this.session.access_token;
    if (token && this.isConfigured() && navigator.onLine) {
      try {
        await this.fetchWithTimeout(`${this.config.url}/auth/v1/logout?scope=local`, {
          method: 'POST',
          headers: {
            apikey: this.config.anonKey,
            Authorization: `Bearer ${token}`
          }
        });
      } catch (error) {
        console.warn('Sesi cloud tidak dapat dicabut saat logout:', error);
      }
    }
    clearInterval(this.pollTimer);
    clearTimeout(this.flushTimer);
    this.session = null;
    localStorage.removeItem('qorsya_supabase_session');
    sessionStorage.removeItem('qorsya_supabase_session');
    this.setStatus('offline', 'Silakan login untuk mengakses toko.');
  },

  setSession(session) {
    this.session = {
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_at: Date.now() + (Number(session.expires_in) || 3600) * 1000,
      user: session.user
    };
    localStorage.setItem('qorsya_supabase_session', JSON.stringify(this.session));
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
      localStorage.removeItem('qorsya_supabase_session');
      if (typeof App !== 'undefined') App.requireLogin('Sesi berakhir. Silakan login kembali saat online.');
      throw new Error(result.msg || result.message || 'Sesi Supabase berakhir. Hubungkan ulang akun.');
    }
    this.setSession(result);
    return this.session.access_token;
  },

  async invokeFunction(name, payload) {
    if (!this.isConfigured() || !this.session) throw new Error('Sesi login tidak valid.');
    const token = await this.getAccessToken();
    const response = await this.fetchWithTimeout(`${this.config.url}/functions/v1/${name}`, {
      method: 'POST',
      headers: {
        apikey: this.config.anonKey,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (response.status === 401 && typeof App !== 'undefined') {
      await App.requireLogin('Akun tidak aktif atau sesi berakhir. Silakan login kembali saat online.');
    }
    if (!response.ok) throw new Error(result.error || `Permintaan Supabase gagal (${response.status}).`);
    return result;
  },

  async listUsers() {
    if (!this.hasRole('owner')) throw new Error('Hanya Owner yang dapat mengelola akun.');
    const result = await this.invokeFunction('manage-users', { action: 'list' });
    return result.users || [];
  },

  async createUser(account) {
    if (!this.hasRole('owner')) throw new Error('Hanya Owner yang dapat mengelola akun.');
    return this.invokeFunction('manage-users', { action: 'create', ...account });
  },

  async updateUser(account) {
    if (!this.hasRole('owner')) throw new Error('Hanya Owner yang dapat mengelola akun.');
    return this.invokeFunction('manage-users', { action: 'update', ...account });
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
    const user = this.session && this.session.user;
    return user && user.app_metadata ? user.app_metadata.owner_id || '' : '';
  },

  get username() {
    const metadata = this.session && this.session.user && this.session.user.app_metadata;
    return metadata ? metadata.username || '' : '';
  },

  get role() {
    const metadata = this.session && this.session.user && this.session.user.app_metadata;
    return metadata ? metadata.role || '' : '';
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
      await this.invokeFunction('sync-products', {
        action: 'upsert',
        rows: rows.slice(offset, offset + batchSize)
      });
    }
  },

  async fetchProductRows(since = null) {
    const batchSize = 500;
    const rows = [];
    for (let offset = 0; ; offset += batchSize) {
      const result = await this.invokeFunction('sync-products', {
        action: 'list',
        since,
        offset,
        limit: batchSize
      });
      if (!Array.isArray(result.rows)) throw new Error('Supabase mengirim format daftar produk yang tidak valid.');
      rows.push(...result.rows);
      if (result.rows.length < batchSize) return rows;
    }
  },

  async reconcileLocalProducts() {
    if (!this.session || !navigator.onLine) return;
    if (this.role === 'cashier') return;
    const cloudRows = await this.fetchProductRows();
    const cloudIds = new Set(cloudRows.map(row => row.sync_id));
    const cloudBarcodes = new Set(cloudRows
      .filter(row => !row.deleted && row.data && row.data.barcode)
      .map(row => String(row.data.barcode).trim().toLowerCase()));
    const cloudCodes = new Set(cloudRows
      .filter(row => !row.deleted && row.data && row.data.code)
      .map(row => String(row.data.code).trim().toLowerCase()));
    const localProducts = await DB.getAllProducts();
    const localOnly = localProducts.filter(product => {
      if (this.pending.deletedIds.includes(product.syncId)) return false;
      if (cloudIds.has(product.syncId)) return false;
      const barcode = String(product.barcode || '').trim().toLowerCase();
      const code = String(product.code || '').trim().toLowerCase();
      return !(barcode && cloudBarcodes.has(barcode)) && !(code && cloudCodes.has(code));
    });
    await this.writeRows(localOnly.map(product => this.productRow(product)));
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
