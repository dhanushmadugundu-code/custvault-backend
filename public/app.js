// Member 6: Hidden-auth API client, structured order notes parser, and XSS-safe DOM controller.
// Maps DB statuses to Pending/Confirmed/On Hold and keeps authentication silent in localStorage.
'use strict';

(() => {
  const TOKEN_KEY = 'custvault_token';
  const MAX_NOTES_LENGTH = 500;

  const STATUS_LABELS = {
    Pending: 'Pending',
    Active: 'Confirmed',
    Suspended: 'On Hold',
  };

  const initialFilters = () => ({
    search: '',
    status: '',
    page: 1,
    limit: 10,
  });

  const state = {
    user: null,
    summary: { total: 0, active: 0, pending: 0, suspended: 0 },
    records: [],
    totalRecords: 0,
    currentPage: 1,
    totalPages: 1,
    filters: initialFilters(),
    editingRecord: null,
    detailRecord: null,
    deleteTarget: null,
    searchTimer: null,
  };

  /* -------------------- Safe DOM Helpers -------------------- */

  const $ = (id) => document.getElementById(id);

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') {
          node.className = v;
        } else if (k === 'textContent') {
          node.textContent = String(v);
        } else if (k === 'dataset' && typeof v === 'object') {
          for (const [dk, dv] of Object.entries(v)) {
            node.dataset[dk] = String(dv);
          }
        } else {
          node.setAttribute(k, v === true ? '' : String(v));
        }
      }
    }
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof child === 'string' || typeof child === 'number') {
        node.appendChild(document.createTextNode(String(child)));
      } else {
        node.appendChild(child);
      }
    }
    return node;
  }

  function replaceChildren(container, ...nodes) {
    container.replaceChildren(...nodes.filter(Boolean));
  }

  function isAdmin() {
    return Boolean(state.user && state.user.role === 'admin');
  }

  function statusLabel(dbStatus) {
    return STATUS_LABELS[dbStatus] || 'Pending';
  }

  function statusPillClass(dbStatus) {
    if (dbStatus === 'Active') return 'status-pill pill-active';
    if (dbStatus === 'Suspended') return 'status-pill pill-suspended';
    return 'status-pill pill-pending';
  }

  function computeInitials(name) {
    const parts = String(name || 'CV').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'CV';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  /* -------------------- Structured Order Notes Packing & Parsing -------------------- */

  function sanitizeSegment(val) {
    return String(val || '').replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim();
  }

  function packOrderNotes() {
    const segments = [];
    const product = sanitizeSegment($('f-product').value);
    const qty = sanitizeSegment($('f-qty').value);
    const size = sanitizeSegment($('f-size').value);
    const address = sanitizeSegment($('f-address').value);
    const extra = sanitizeSegment($('f-extra-note').value);

    if (product) segments.push(`Product: ${product}`);
    if (qty) segments.push(`Qty: ${qty}`);
    if (size) segments.push(`Size: ${size}`);
    if (address) segments.push(`Address: ${address}`);
    if (extra) segments.push(`Note: ${extra}`);

    return segments.join(' | ');
  }

  function parseOrderNotes(rawNotes) {
    const raw = typeof rawNotes === 'string' ? rawNotes.trim() : '';
    const empty = {
      isStructured: false,
      product: '',
      qty: '',
      size: '',
      address: '',
      note: '',
      raw,
    };

    if (!raw) return empty;

    const pattern = /^(?:Product|Qty|Size|Address|Note):\s*/i;
    if (!pattern.test(raw)) {
      return empty;
    }

    const parts = raw.split(/\s*\|\s*(?=(?:Product|Qty|Size|Address|Note):\s*)/i);
    const parsed = { ...empty, isStructured: true };

    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx === -1) continue;
      const key = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (key === 'product') parsed.product = val;
      else if (key === 'qty') parsed.qty = val;
      else if (key === 'size') parsed.size = val;
      else if (key === 'address') parsed.address = val;
      else if (key === 'note') parsed.note = val;
    }

    return parsed;
  }

  function updateNotesCounter() {
    const packed = packOrderNotes();
    const counter = $('f-notes-counter');
    counter.textContent = `${packed.length} / ${MAX_NOTES_LENGTH}`;
    counter.classList.toggle('is-over', packed.length > MAX_NOTES_LENGTH);
    return packed;
  }

  /* -------------------- Token Storage -------------------- */

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function setToken(token) {
    try {
      if (token) {
        localStorage.setItem(TOKEN_KEY, token);
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch {
      // Proceed in-memory if storage is restricted.
    }
  }

  /* -------------------- API Client -------------------- */

  async function apiRequest(method, path, options = {}) {
    const headers = {};
    const token = getToken();

    if (options.body !== undefined && options.body !== null) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.auth !== false && token) {
      headers.Authorization = `Bearer ${token}`;
    }

    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      return {
        ok: false,
        status: 0,
        data: { success: false, message: 'Unable to reach the server. Please check your connection.' },
      };
    }

    let data = null;
    const raw = await response.text();
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = { success: response.ok, message: raw };
      }
    }

    if (response.status === 401 && options.auth !== false && !options.skipExpiry && state.user) {
      clearSessionAndShowAuth('Session expired. Please sign in again.', true);
    }

    return { ok: response.ok, status: response.status, data };
  }

  /* -------------------- Toasts & Alerts -------------------- */

  function showToast(message, kind = 'success') {
    const stack = $('toast-stack');
    const closeBtn = el('button', {
      type: 'button',
      className: 'toast-close',
      'aria-label': 'Dismiss notification',
      textContent: '×',
    });
    const toast = el(
      'div',
      { className: `toast toast-${kind}`, role: 'status' },
      el('span', { textContent: message }),
      closeBtn
    );
    const dismiss = () => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    };
    toast.addEventListener('click', dismiss);
    stack.appendChild(toast);
    window.setTimeout(dismiss, 3500);
  }

  function showAlert(id, message, isNotice = false) {
    const node = $(id);
    node.textContent = message;
    node.className = `inline-alert${isNotice ? ' is-notice' : ''}`;
  }

  function hideAlert(id) {
    $(id).classList.add('hidden');
  }

  /* -------------------- Auth View -------------------- */

  const CUSTOMER_HEADING = 'Order requests and fulfillment tracking.';
  const CUSTOMER_DESC = 'Submit structured buyer orders, track confirmation status, and manage fulfillment inside a single role-isolated workspace.';
  const ADMIN_HEADING = 'Store Admin Portal';
  const ADMIN_DESC = 'Review all customer orders, confirm or hold requests, and manage account deletions.';

  function isAdminRoute() {
    const p = window.location.pathname;
    return p === '/admin' || p === '/admin/';
  }

  function navigateTo(targetPath, replace = false) {
    if (window.location.pathname === targetPath) return;
    if (replace) {
      window.history.replaceState({}, '', targetPath);
    } else {
      window.history.pushState({}, '', targetPath);
    }
  }

  function resetAuthForms() {
    $('form-login').reset();
    $('form-register').reset();
    $('form-admin-login').reset();
    $('login-password').type = 'password';
    $('btn-login-pw-toggle').textContent = 'Show';
    $('reg-password').type = 'password';
    $('btn-reg-pw-toggle').textContent = 'Show';
    $('admin-password').type = 'password';
    $('btn-admin-pw-toggle').textContent = 'Show';
  }

  function switchAuthTab(mode) {
    const loginMode = mode === 'login';
    $('auth-tab-login').classList.toggle('active', loginMode);
    $('auth-tab-login').setAttribute('aria-selected', String(loginMode));
    $('auth-tab-register').classList.toggle('active', !loginMode);
    $('auth-tab-register').setAttribute('aria-selected', String(!loginMode));

    $('form-login').classList.toggle('hidden', !loginMode);
    $('form-register').classList.toggle('hidden', loginMode);
    hideAlert('auth-alert');
  }

  function renderAuthPortalMode(showAdmin, notice = null, isNotice = false) {
    $('boot-screen').classList.add('hidden');
    $('app-view').classList.add('hidden');
    $('customer-admin-guard').classList.add('hidden');
    $('auth-view').classList.remove('hidden');

    $('customer-auth-section').classList.toggle('hidden', showAdmin);
    $('admin-auth-section').classList.toggle('hidden', !showAdmin);
    $('auth-brand-heading').textContent = showAdmin ? ADMIN_HEADING : CUSTOMER_HEADING;
    $('auth-brand-desc').textContent = showAdmin ? ADMIN_DESC : CUSTOMER_DESC;

    hideAlert('auth-alert');
    hideAlert('admin-auth-alert');

    if (showAdmin) {
      if (notice) showAlert('admin-auth-alert', notice, isNotice);
    } else {
      switchAuthTab('login');
      if (notice) showAlert('auth-alert', notice, isNotice);
    }
  }

  function showCustomerAdminGuard() {
    $('boot-screen').classList.add('hidden');
    $('auth-view').classList.add('hidden');
    $('app-view').classList.add('hidden');
    $('customer-admin-guard').classList.remove('hidden');
    $('guard-message').textContent = `You are currently signed in as ${state.user.email} (Customer). Only the Store Admin can access the Admin Portal.`;
  }

  function clearSessionAndShowAuth(notice = null, isNotice = false, forceAdminView = null) {
    const wasAdmin = isAdmin();
    setToken('');
    state.user = null;
    state.records = [];
    state.summary = { total: 0, active: 0, pending: 0, suspended: 0 };
    state.totalRecords = 0;
    state.currentPage = 1;
    state.totalPages = 1;
    state.filters = initialFilters();

    $('search-input').value = '';
    $('status-filter').value = '';
    $('limit-select').value = '10';
    resetAuthForms();

    closeAllOverlays();
    closeSidebar();

    const goAdmin = forceAdminView !== null ? forceAdminView : (wasAdmin || isAdminRoute());
    navigateTo(goAdmin ? '/admin' : '/', true);
    renderAuthPortalMode(goAdmin, notice, isNotice);
  }

  function enterPortal(user) {
    state.user = user;
    const admin = isAdmin();

    if (admin) {
      navigateTo('/admin', true);
    } else if (isAdminRoute()) {
      showCustomerAdminGuard();
      return;
    }

    $('boot-screen').classList.add('hidden');
    $('auth-view').classList.add('hidden');
    $('customer-admin-guard').classList.add('hidden');
    $('app-view').classList.remove('hidden');

    $('nav-primary-label').textContent = admin ? 'All Orders' : 'My Orders';
    $('page-title').textContent = admin ? 'All Orders' : 'My Orders';
    $('page-subtitle').textContent = admin
      ? 'Review all customer order requests, confirm or hold orders, and manage deletions'
      : 'Submit and track your personal or business order requests';
    $('th-created-by').classList.toggle('hidden', !admin);

    $('account-monogram').textContent = computeInitials(user.fullName);
    $('account-fullname').textContent = user.fullName;
    $('account-email').textContent = user.email;
    $('account-role-pill').textContent = admin ? 'Admin' : 'Customer';

    syncFilterControls();
    fetchOrders();
  }

  async function handleAdminLogin(e) {
    e.preventDefault();
    hideAlert('admin-auth-alert');

    const identifier = $('admin-identifier').value.trim();
    const password = $('admin-password').value;
    if (!identifier || !password) {
      showAlert('admin-auth-alert', 'Admin username or email and password are required.');
      return;
    }

    const btn = $('btn-admin-submit');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const res = await apiRequest('POST', '/api/auth/login', {
        auth: false,
        body: { identifier, password, portal: 'admin' },
      });
      if (!res.ok || !res.data || !res.data.token || !res.data.user) {
        showAlert('admin-auth-alert', (res.data && res.data.message) || 'Invalid credentials.');
        return;
      }

      setToken(res.data.token);
      $('admin-password').value = '';
      enterPortal(res.data.user);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in to Admin Portal';
    }
  }

  function syncViewWithCurrentUrl() {
    const onAdmin = isAdminRoute();
    if (!state.user) {
      renderAuthPortalMode(onAdmin);
      return;
    }
    if (isAdmin()) {
      if (!onAdmin) navigateTo('/admin', true);
      if ($('app-view').classList.contains('hidden')) {
        enterPortal(state.user);
      }
      return;
    }
    if (onAdmin) {
      showCustomerAdminGuard();
    } else if ($('app-view').classList.contains('hidden')) {
      enterPortal(state.user);
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    hideAlert('auth-alert');

    const email = $('login-email').value.trim();
    const password = $('login-password').value;
    if (!email || !password) {
      showAlert('auth-alert', 'Email and password are required.');
      return;
    }

    const btn = $('btn-login-submit');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const res = await apiRequest('POST', '/api/auth/login', {
        auth: false,
        body: { email, password },
      });
      if (!res.ok || !res.data || !res.data.token || !res.data.user) {
        showAlert('auth-alert', (res.data && res.data.message) || 'Invalid email or password.');
        return;
      }

      setToken(res.data.token);
      $('login-password').value = '';
      enterPortal(res.data.user);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    hideAlert('auth-alert');

    const fullName = $('reg-fullname').value.trim();
    const email = $('reg-email').value.trim();
    const password = $('reg-password').value;

    if (!fullName || !email || !password) {
      showAlert('auth-alert', 'Full name, email, and password are required.');
      return;
    }
    if (password.length < 8) {
      showAlert('auth-alert', 'Password must be at least 8 characters long.');
      return;
    }

    const btn = $('btn-register-submit');
    btn.disabled = true;
    btn.textContent = 'Creating account...';
    try {
      const res = await apiRequest('POST', '/api/auth/register', {
        auth: false,
        body: { fullName, email, password },
      });
      if (!res.ok || !res.data || !res.data.token || !res.data.user) {
        showAlert('auth-alert', (res.data && res.data.message) || 'Could not create account.');
        return;
      }

      setToken(res.data.token);
      $('reg-password').value = '';
      showToast('Account created successfully.', 'success');
      enterPortal(res.data.user);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create account';
    }
  }

  /* -------------------- Sidebar -------------------- */

  function openSidebar() {
    $('sidebar').classList.add('is-open');
    $('sidebar-backdrop').classList.remove('hidden');
    $('btn-open-sidebar').setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    $('sidebar').classList.remove('is-open');
    $('sidebar-backdrop').classList.add('hidden');
    $('btn-open-sidebar').setAttribute('aria-expanded', 'false');
  }

  /* -------------------- Data Fetching & Table -------------------- */

  function syncFilterControls() {
    const activeStatus = state.filters.status;
    $('status-filter').value = activeStatus;

    document.querySelectorAll('.nav-item').forEach((item) => {
      item.classList.toggle('active', item.dataset.navStatus === activeStatus);
    });
    document.querySelectorAll('.kpi-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.kpiStatus === activeStatus);
    });

    const hasFilters = Boolean(state.filters.search.trim() || state.filters.status);
    $('btn-reset-filters').classList.toggle('hidden', !hasFilters);
  }

  function renderSummary() {
    const s = state.summary;
    $('nav-count-total').textContent = String(s.total);
    $('nav-count-active').textContent = String(s.active);
    $('nav-count-pending').textContent = String(s.pending);
    $('nav-count-suspended').textContent = String(s.suspended);

    $('kpi-total').textContent = String(s.total);
    $('kpi-active').textContent = String(s.active);
    $('kpi-pending').textContent = String(s.pending);
    $('kpi-suspended').textContent = String(s.suspended);
  }

  function renderLoadingTable() {
    const colSpan = isAdmin() ? 9 : 8;
    replaceChildren(
      $('orders-tbody'),
      el('tr', null, el('td', { colSpan, className: 'table-state', textContent: 'Loading orders...' }))
    );
  }

  async function fetchOrders() {
    renderLoadingTable();

    const params = new URLSearchParams();
    params.set('page', String(state.filters.page));
    params.set('limit', String(state.filters.limit));
    if (state.filters.status) params.set('status', state.filters.status);
    if (state.filters.search.trim()) params.set('search', state.filters.search.trim());

    const res = await apiRequest('GET', `/api/customers?${params.toString()}`);

    if (!res.ok || !res.data) {
      if (res.status !== 401) {
        const msg = (res.data && res.data.message) || 'Failed to load orders.';
        const colSpan = isAdmin() ? 9 : 8;
        replaceChildren(
          $('orders-tbody'),
          el('tr', null, el('td', { colSpan, className: 'table-state', textContent: msg }))
        );
        showToast(msg, 'error');
      }
      return;
    }

    state.records = Array.isArray(res.data.data) ? res.data.data : [];
    state.totalRecords = typeof res.data.totalRecords === 'number' ? res.data.totalRecords : state.records.length;
    state.currentPage = typeof res.data.currentPage === 'number' ? res.data.currentPage : 1;
    state.totalPages = typeof res.data.totalPages === 'number' && res.data.totalPages > 0 ? res.data.totalPages : 1;
    state.summary = res.data.summary || { total: 0, active: 0, pending: 0, suspended: 0 };

    if (state.filters.page > state.totalPages) {
      state.filters.page = state.totalPages;
      fetchOrders();
      return;
    }

    renderSummary();
    renderTable();
  }

  function buildOrderSummaryCell(notes) {
    const parsed = parseOrderNotes(notes);
    if (parsed.isStructured) {
      const top = parsed.product || parsed.note || parsed.address || 'Order details';
      const metaParts = [];
      if (parsed.qty) metaParts.push(`Qty ${parsed.qty}`);
      if (parsed.size) metaParts.push(parsed.size);
      const sub = metaParts.join(' · ') || (parsed.address ? parsed.address : '');
      return el(
        'td',
        null,
        el('div', { className: 'cell-primary cell-summary', textContent: top }),
        sub ? el('div', { className: 'cell-muted cell-summary', textContent: sub }) : null
      );
    }

    if (parsed.raw) {
      return el('td', null, el('div', { className: 'cell-muted cell-summary', textContent: parsed.raw }));
    }

    return el('td', null, el('span', { className: 'cell-muted', textContent: '—' }));
  }

  function renderTable() {
    const tbody = $('orders-tbody');
    const admin = isAdmin();
    const colSpan = admin ? 9 : 8;
    const hasFilters = Boolean(state.filters.search.trim() || state.filters.status);

    if (!state.records.length) {
      const actionBtn = hasFilters
        ? el('button', { type: 'button', className: 'btn btn-secondary btn-sm', dataset: { emptyAction: 'clear' }, textContent: 'Clear filters' })
        : el('button', { type: 'button', className: 'btn btn-primary btn-sm', dataset: { emptyAction: 'create' }, textContent: '+ New Order' });

      replaceChildren(
        tbody,
        el(
          'tr',
          null,
          el(
            'td',
            { colSpan, className: 'table-state' },
            el(
              'div',
              { className: 'empty-state' },
              el('strong', { textContent: hasFilters ? 'No matching orders' : 'No orders yet' }),
              el('p', {
                textContent: hasFilters
                  ? 'No order records match your current search or status filter.'
                  : 'Create your first order request to start tracking fulfillment.',
              }),
              actionBtn
            )
          )
        )
      );
    } else {
      const rows = state.records.map((rec) => {
        const ownerName = rec.createdBy && rec.createdBy.fullName ? rec.createdBy.fullName : '—';
        const ownerEmail = rec.createdBy && rec.createdBy.email ? rec.createdBy.email : '';

        const actionButtons = [
          el('button', { type: 'button', className: 'action-link', dataset: { action: 'view', id: rec._id }, textContent: 'View' }),
          el('button', { type: 'button', className: 'action-link', dataset: { action: 'edit', id: rec._id }, textContent: 'Edit' }),
        ];

        if (admin) {
          actionButtons.push(
            el('button', {
              type: 'button',
              className: 'action-link action-delete',
              dataset: { action: 'delete', id: rec._id },
              textContent: 'Delete',
            })
          );
        }

        return el(
          'tr',
          null,
          el('td', null, el('span', { className: 'sub-id-pill', textContent: rec.customerCode })),
          el(
            'td',
            null,
            el('div', { className: 'cell-primary', textContent: rec.fullName }),
            el('div', { className: 'cell-muted', textContent: rec.email })
          ),
          buildOrderSummaryCell(rec.notes),
          el('td', { className: 'tabular', textContent: rec.phone }),
          el('td', { textContent: rec.company || 'Individual' }),
          el('td', null, el('span', { className: statusPillClass(rec.accountStatus), textContent: statusLabel(rec.accountStatus) })),
          admin
            ? el(
                'td',
                null,
                el('div', { className: 'cell-primary', textContent: ownerName }),
                el('div', { className: 'cell-muted', textContent: ownerEmail })
              )
            : null,
          el('td', { className: 'tabular cell-muted', textContent: formatDate(rec.updatedAt) }),
          el('td', { className: 'col-actions' }, el('div', { className: 'row-actions' }, ...actionButtons))
        );
      });
      replaceChildren(tbody, ...rows);
    }

    if (state.totalRecords === 0) {
      $('pagination-summary').textContent = '0 orders';
    } else {
      const start = (state.currentPage - 1) * state.filters.limit + 1;
      const end = Math.min(start + state.records.length - 1, state.totalRecords);
      $('pagination-summary').textContent = `Showing ${start}–${end} of ${state.totalRecords} order${state.totalRecords === 1 ? '' : 's'}`;
    }

    $('pagination-page').textContent = `Page ${state.currentPage} of ${state.totalPages}`;
    $('btn-prev').disabled = state.currentPage <= 1;
    $('btn-next').disabled = state.currentPage >= state.totalPages;
  }

  /* -------------------- Drawers & Modals -------------------- */

  function closeAllOverlays() {
    $('drawer-form').classList.add('hidden');
    $('modal-detail').classList.add('hidden');
    $('modal-delete').classList.add('hidden');
    state.editingRecord = null;
    state.detailRecord = null;
    state.deleteTarget = null;
  }

  function openCreateDrawer() {
    const admin = isAdmin();
    state.editingRecord = null;
    hideAlert('form-alert');
    $('form-order').reset();
    $('f-code').disabled = false;
    $('f-code').readOnly = false;
    $('f-code-hint').textContent = 'Leave blank to auto-assign the next ORD-XXX number.';
    $('f-company').value = 'Individual';
    $('f-status').value = 'Pending';

    $('drawer-form-title').textContent = 'New Order Request';
    $('btn-submit-form').textContent = 'Create Order';

    $('f-status-admin-wrap').classList.toggle('hidden', !admin);
    $('f-status-customer-wrap').classList.toggle('hidden', admin);
    $('f-status-customer-create').classList.remove('hidden');
    $('f-status-customer-edit').classList.add('hidden');

    updateNotesCounter();
    $('drawer-form').classList.remove('hidden');
    $('f-fullname').focus();
  }

  function openEditDrawer(rec) {
    const admin = isAdmin();
    state.editingRecord = rec;
    hideAlert('form-alert');

    $('f-code').value = rec.customerCode || '';
    $('f-code').disabled = true;
    $('f-code-hint').textContent = 'Order ID is immutable after creation.';
    $('f-fullname').value = rec.fullName || '';
    $('f-phone').value = rec.phone || '';
    $('f-email').value = rec.email || '';
    $('f-company').value = rec.company || 'Individual';
    $('f-status').value = rec.accountStatus || 'Pending';

    const parsed = parseOrderNotes(rec.notes);
    if (parsed.isStructured) {
      $('f-product').value = parsed.product;
      $('f-qty').value = parsed.qty;
      $('f-size').value = parsed.size;
      $('f-address').value = parsed.address;
      $('f-extra-note').value = parsed.note;
    } else {
      $('f-product').value = '';
      $('f-qty').value = '';
      $('f-size').value = '';
      $('f-address').value = '';
      $('f-extra-note').value = parsed.raw;
    }

    $('drawer-form-title').textContent = `Edit Order · ${rec.customerCode}`;
    $('btn-submit-form').textContent = 'Save Changes';

    $('f-status-admin-wrap').classList.toggle('hidden', !admin);
    $('f-status-customer-wrap').classList.toggle('hidden', admin);
    $('f-status-customer-create').classList.add('hidden');
    $('f-status-customer-edit').classList.remove('hidden');
    $('f-status-badge').className = statusPillClass(rec.accountStatus);
    $('f-status-badge').textContent = statusLabel(rec.accountStatus);

    updateNotesCounter();
    $('drawer-form').classList.remove('hidden');
    $('f-fullname').focus();
  }

  async function handleFormSubmit(e) {
    e.preventDefault();
    hideAlert('form-alert');

    const packedNotes = updateNotesCounter();
    if (packedNotes.length > MAX_NOTES_LENGTH) {
      showAlert('form-alert', `Order details exceed the ${MAX_NOTES_LENGTH}-character limit (${packedNotes.length} characters). Please shorten address or notes.`);
      return;
    }

    const editing = Boolean(state.editingRecord);
    const payload = {
      fullName: $('f-fullname').value.trim(),
      email: $('f-email').value.trim(),
      phone: $('f-phone').value.trim(),
      company: $('f-company').value.trim() || 'Individual',
      notes: packedNotes,
    };

    if (!editing) {
      const manualCode = $('f-code').value.trim().toUpperCase();
      if (manualCode) {
        payload.customerCode = manualCode;
      }
    }
    if (isAdmin()) {
      payload.accountStatus = $('f-status').value;
    }

    const btn = $('btn-submit-form');
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = editing ? 'Saving...' : 'Creating...';

    try {
      const res = editing
        ? await apiRequest('PUT', `/api/customers/${encodeURIComponent(state.editingRecord._id)}`, { body: payload })
        : await apiRequest('POST', '/api/customers', { body: payload });

      if (!res.ok || !res.data || !res.data.data) {
        if (res.status !== 401) {
          showAlert('form-alert', (res.data && res.data.message) || 'Could not save order.');
        }
        return;
      }

      const saved = res.data.data;
      $('drawer-form').classList.add('hidden');
      state.editingRecord = null;
      showToast(
        editing
          ? `Order '${saved.customerCode}' updated.`
          : `Order '${saved.customerCode}' created.`,
        'success'
      );
      await fetchOrders();
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  async function openDetailModal(id) {
    const res = await apiRequest('GET', `/api/customers/${encodeURIComponent(id)}`);
    if (!res.ok || !res.data || !res.data.data) {
      if (res.status !== 401) {
        showToast((res.data && res.data.message) || 'Unable to load order details.', 'error');
      }
      return;
    }

    const rec = res.data.data;
    state.detailRecord = rec;

    $('detail-code-heading').textContent = rec.customerCode;
    $('detail-status-pill').className = statusPillClass(rec.accountStatus);
    $('detail-status-pill').textContent = statusLabel(rec.accountStatus);

    const ownerText =
      rec.createdBy && rec.createdBy.fullName
        ? `${rec.createdBy.fullName} (${rec.createdBy.email})`
        : '—';

    const buyerPairs = [
      ['Buyer Name', rec.fullName, ''],
      ['Buyer Email', rec.email, ''],
      ['Buyer Phone', rec.phone, 'tabular'],
      ['Shop / Business', rec.company || 'Individual', ''],
      ['Account Owner', ownerText, ''],
      ['Created', formatDate(rec.createdAt), 'tabular'],
      ['Last Updated', formatDate(rec.updatedAt), 'tabular'],
    ];

    replaceChildren(
      $('detail-buyer-grid'),
      ...buyerPairs.map(([label, value, cls]) =>
        el(
          'div',
          { className: 'detail-pair' },
          el('dt', { className: 'detail-label', textContent: label }),
          el('dd', { className: `detail-value${cls ? ` ${cls}` : ''}`, textContent: value })
        )
      )
    );

    const parsed = parseOrderNotes(rec.notes);
    const itemsWrap = $('detail-order-items');
    if (parsed.isStructured) {
      const orderPairs = [
        ['Product Name', parsed.product || '—', false],
        ['Quantity', parsed.qty || '—', false],
        ['Size / Variant', parsed.size || '—', false],
        ['Delivery Address', parsed.address || '—', true],
        ['Extra Note', parsed.note || '—', true],
      ];
      replaceChildren(
        itemsWrap,
        el(
          'dl',
          { className: 'detail-notes-grid' },
          ...orderPairs.map(([label, value, full]) =>
            el(
              'div',
              { className: `detail-pair${full ? ' detail-pair-full' : ''}` },
              el('dt', { className: 'detail-label', textContent: label }),
              el('dd', { className: 'detail-value', textContent: value })
            )
          )
        )
      );
    } else {
      replaceChildren(
        itemsWrap,
        el('p', { className: 'detail-notes-text', textContent: parsed.raw || 'No order details added.' })
      );
    }

    $('btn-detail-delete').classList.toggle('hidden', !isAdmin());
    $('modal-detail').classList.remove('hidden');
  }

  function openDeleteModal(rec) {
    state.deleteTarget = rec;
    $('delete-body-text').textContent = `You are about to permanently remove ${rec.customerCode} (${rec.fullName}) from MongoDB. This action cannot be undone.`;
    $('modal-delete').classList.remove('hidden');
  }

  async function confirmDelete() {
    if (!state.deleteTarget) return;
    const target = state.deleteTarget;
    const btn = $('btn-confirm-delete');
    btn.disabled = true;
    btn.textContent = 'Deleting...';

    try {
      const res = await apiRequest('DELETE', `/api/customers/${encodeURIComponent(target._id)}`);
      if (!res.ok) {
        if (res.status !== 401) {
          showToast((res.data && res.data.message) || 'Delete failed.', 'error');
        }
        return;
      }
      closeAllOverlays();
      showToast((res.data && res.data.message) || `Order '${target.customerCode}' deleted permanently.`, 'success');
      await fetchOrders();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Delete Order';
    }
  }

  function applyStatusFilter(status) {
    state.filters.status = status;
    state.filters.page = 1;
    syncFilterControls();
    closeSidebar();
    fetchOrders();
  }

  function clearFilters() {
    state.filters.search = '';
    state.filters.status = '';
    state.filters.page = 1;
    $('search-input').value = '';
    syncFilterControls();
    fetchOrders();
  }

  function findRecord(id) {
    return (
      state.records.find((r) => r._id === id) ||
      (state.detailRecord && state.detailRecord._id === id ? state.detailRecord : null)
    );
  }

  /* -------------------- Event Binding -------------------- */

  function bindEvents() {
    $('auth-tab-login').addEventListener('click', () => switchAuthTab('login'));
    $('auth-tab-register').addEventListener('click', () => switchAuthTab('register'));
    $('form-login').addEventListener('submit', handleLogin);
    $('form-register').addEventListener('submit', handleRegister);
    $('form-admin-login').addEventListener('submit', handleAdminLogin);

    $('btn-open-admin-portal').addEventListener('click', () => {
      navigateTo('/admin');
      renderAuthPortalMode(true);
      $('admin-identifier').focus();
    });

    $('btn-back-customer').addEventListener('click', () => {
      navigateTo('/');
      renderAuthPortalMode(false);
    });

    $('btn-fill-admin-defaults').addEventListener('click', () => {
      $('admin-identifier').value = 'admin';
      $('admin-password').value = 'admin123';
      hideAlert('admin-auth-alert');
      $('btn-admin-submit').focus();
    });

    $('btn-guard-my-orders').addEventListener('click', () => {
      navigateTo('/');
      if (state.user) enterPortal(state.user);
    });

    $('btn-guard-switch-admin').addEventListener('click', () => {
      clearSessionAndShowAuth(null, false, true);
    });

    window.addEventListener('popstate', syncViewWithCurrentUrl);

    $('btn-admin-pw-toggle').addEventListener('click', () => {
      const input = $('admin-password');
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      $('btn-admin-pw-toggle').textContent = showing ? 'Show' : 'Hide';
    });

    $('btn-login-pw-toggle').addEventListener('click', () => {
      const input = $('login-password');
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      $('btn-login-pw-toggle').textContent = showing ? 'Show' : 'Hide';
    });

    $('btn-reg-pw-toggle').addEventListener('click', () => {
      const input = $('reg-password');
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      $('btn-reg-pw-toggle').textContent = showing ? 'Show' : 'Hide';
    });

    document.querySelectorAll('.nav-item').forEach((item) => {
      item.addEventListener('click', () => applyStatusFilter(item.dataset.navStatus));
    });
    document.querySelectorAll('.kpi-card').forEach((card) => {
      card.addEventListener('click', () => applyStatusFilter(card.dataset.kpiStatus));
    });

    $('btn-open-sidebar').addEventListener('click', openSidebar);
    $('btn-close-sidebar').addEventListener('click', closeSidebar);
    $('sidebar-backdrop').addEventListener('click', closeSidebar);
    $('btn-signout').addEventListener('click', () => clearSessionAndShowAuth());

    $('btn-new-order').addEventListener('click', openCreateDrawer);
    $('btn-refresh').addEventListener('click', fetchOrders);
    $('btn-reset-filters').addEventListener('click', clearFilters);

    $('search-input').addEventListener('input', () => {
      window.clearTimeout(state.searchTimer);
      state.searchTimer = window.setTimeout(() => {
        state.filters.search = $('search-input').value;
        state.filters.page = 1;
        syncFilterControls();
        fetchOrders();
      }, 300);
    });

    $('status-filter').addEventListener('change', () => applyStatusFilter($('status-filter').value));

    $('limit-select').addEventListener('change', () => {
      state.filters.limit = Number($('limit-select').value) || 10;
      state.filters.page = 1;
      fetchOrders();
    });

    $('btn-prev').addEventListener('click', () => {
      if (state.currentPage > 1) {
        state.filters.page = state.currentPage - 1;
        fetchOrders();
      }
    });
    $('btn-next').addEventListener('click', () => {
      if (state.currentPage < state.totalPages) {
        state.filters.page = state.currentPage + 1;
        fetchOrders();
      }
    });

    $('orders-tbody').addEventListener('click', (e) => {
      const emptyBtn = e.target.closest('[data-empty-action]');
      if (emptyBtn) {
        if (emptyBtn.dataset.emptyAction === 'clear') {
          clearFilters();
        } else {
          openCreateDrawer();
        }
        return;
      }

      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const { action, id } = btn.dataset;

      if (action === 'view') {
        openDetailModal(id);
      } else if (action === 'edit') {
        const rec = findRecord(id);
        if (rec) openEditDrawer(rec);
      } else if (action === 'delete') {
        const rec = findRecord(id);
        if (rec) openDeleteModal(rec);
      }
    });

    $('f-code').addEventListener('input', () => {
      if (!state.editingRecord) {
        const start = $('f-code').selectionStart;
        const end = $('f-code').selectionEnd;
        $('f-code').value = $('f-code').value.toUpperCase();
        if (typeof start === 'number' && typeof end === 'number') {
          $('f-code').setSelectionRange(start, end);
        }
      }
    });

    ['f-product', 'f-qty', 'f-size', 'f-address', 'f-extra-note'].forEach((fieldId) => {
      $(fieldId).addEventListener('input', updateNotesCounter);
    });
    $('form-order').addEventListener('submit', handleFormSubmit);

    const closeForm = () => {
      $('drawer-form').classList.add('hidden');
      state.editingRecord = null;
    };
    $('btn-close-form').addEventListener('click', closeForm);
    $('btn-cancel-form').addEventListener('click', closeForm);
    $('drawer-form').addEventListener('click', (e) => {
      if (e.target === $('drawer-form')) closeForm();
    });

    const closeDetail = () => {
      $('modal-detail').classList.add('hidden');
      state.detailRecord = null;
    };
    $('btn-close-detail').addEventListener('click', closeDetail);
    $('btn-detail-close').addEventListener('click', closeDetail);
    $('modal-detail').addEventListener('click', (e) => {
      if (e.target === $('modal-detail')) closeDetail();
    });
    $('btn-detail-edit').addEventListener('click', () => {
      if (state.detailRecord) {
        const rec = state.detailRecord;
        closeDetail();
        openEditDrawer(rec);
      }
    });
    $('btn-detail-delete').addEventListener('click', () => {
      if (state.detailRecord) {
        const rec = state.detailRecord;
        closeDetail();
        openDeleteModal(rec);
      }
    });

    const closeDelete = () => {
      $('modal-delete').classList.add('hidden');
      state.deleteTarget = null;
    };
    $('btn-close-delete').addEventListener('click', closeDelete);
    $('btn-cancel-delete').addEventListener('click', closeDelete);
    $('modal-delete').addEventListener('click', (e) => {
      if (e.target === $('modal-delete')) closeDelete();
    });
    $('btn-confirm-delete').addEventListener('click', confirmDelete);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeDelete();
        closeDetail();
        closeForm();
        closeSidebar();
      }
    });
  }

  /* -------------------- Init -------------------- */

  async function init() {
    bindEvents();

    const token = getToken();
    if (!token) {
      clearSessionAndShowAuth(null, false, isAdminRoute());
      return;
    }

    const res = await apiRequest('GET', '/api/auth/me', { skipExpiry: true });
    if (res.ok && res.data && res.data.user) {
      enterPortal(res.data.user);
    } else {
      clearSessionAndShowAuth('Session expired. Please sign in again.', true, isAdminRoute());
    }
  }

  init();
})();
