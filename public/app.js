// Member 6: CustVault v7 dual-portal frontend controller (Smart Order Management Platform).
// Hidden HS256 JWT auth, XSS-safe DOM rendering, full-page Order Details, chips/date/sort filters.
'use strict';

(() => {
  const TOKEN_KEY = 'custvault_token';
  const PAGE_SIZE_PREF_KEY = 'custvault_page_size';
  const SIDEBAR_PREF_KEY = 'custvault_sidebar_collapsed';
  const MAX_NOTES_LENGTH = 500;
  const EMAIL_REGEX = /^\S+@\S+\.\S+$/;
  const PHONE_REGEX = /^[0-9+\-\s]{10,15}$/;
  const CODE_REGEX = /^[A-Z0-9-]+$/;

  const STATUS_LABELS = {
    Pending: 'Pending',
    Active: 'Confirmed',
    Suspended: 'On Hold',
  };

  function getSavedPageSize() {
    try {
      const val = Number(localStorage.getItem(PAGE_SIZE_PREF_KEY));
      if (val === 10 || val === 20 || val === 50) return val;
    } catch {
      // Ignore storage access errors.
    }
    return 10;
  }

  function savePageSize(val) {
    try {
      localStorage.setItem(PAGE_SIZE_PREF_KEY, String(val));
    } catch {
      // Ignore storage access errors.
    }
  }

  function getSavedCollapsed() {
    try {
      return localStorage.getItem(SIDEBAR_PREF_KEY) === '1';
    } catch {
      return false;
    }
  }

  function saveCollapsed(collapsed) {
    try {
      localStorage.setItem(SIDEBAR_PREF_KEY, collapsed ? '1' : '0');
    } catch {
      // Ignore storage access errors.
    }
  }

  const state = {
    user: null,
    view: 'dashboard',
    prevView: 'orders',
    summary: { total: 0, active: 0, pending: 0, suspended: 0 },
    recentOrders: [],
    pendingOrders: [],
    orders: [],
    totalRecords: 0,
    currentPage: 1,
    totalPages: 1,
    filters: {
      search: '',
      status: '',
      dateRange: '',
      sort: 'newest',
      page: 1,
      limit: getSavedPageSize(),
    },
    editingOrder: null,
    detailOrderId: null,
    detailOrder: null,
    deleteTarget: null,
    lastCreatedOrder: null,
    isSubmitting: false,
    searchTimer: null,
    globalSearchTimer: null,
    sidebarCollapsed: getSavedCollapsed(),
    groupedCustomers: [],
    groupedTruncated: false,
    health: { ok: false, status: 'Checking...', service: 'CustVault API', latency: 0 },
  };

  /* -------------------- XSS-Safe DOM Helpers -------------------- */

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

  function replace(container, ...nodes) {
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

  function initials(name) {
    const parts = String(name || 'CV').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'CV';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }

  function firstName(name) {
    return String(name || '').trim().split(/\s+/)[0] || 'there';
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function hasActiveOrderFilters() {
    return Boolean(
      state.filters.search.trim() ||
      state.filters.status ||
      state.filters.dateRange ||
      state.filters.sort !== 'newest'
    );
  }

  /* -------------------- Structured Notes Pack / Parse -------------------- */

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
    const empty = { isStructured: false, product: '', qty: '', size: '', address: '', note: '', raw };
    if (!raw) return empty;
    if (!/^(?:Product|Qty|Size|Address|Note):\s*/i.test(raw)) return empty;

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

  /* -------------------- Hidden Token Storage & API Client -------------------- */

  function getToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }

  function setToken(token) {
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Ignore storage access errors.
    }
  }

  async function apiRequest(method, path, options = {}) {
    const headers = {};
    const token = getToken();
    if (options.body !== undefined && options.body !== null) {
      headers['Content-Type'] = 'application/json';
    }
    if (options.auth !== false && token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const start = performance.now();
    let res;
    try {
      res = await fetch(path, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } catch {
      return {
        ok: false,
        status: 0,
        latency: Math.round(performance.now() - start),
        data: { success: false, message: 'Unable to reach the server. Please check your connection.' },
      };
    }

    const latency = Math.round(performance.now() - start);
    let data = null;
    const raw = await res.text();
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = { success: res.ok, message: raw };
      }
    }

    if (res.status === 401 && options.auth !== false && !options.skipExpiry && state.user) {
      clearSessionAndShowAuth('Session expired. Please sign in again.', true);
    }

    return { ok: res.ok, status: res.status, latency, data };
  }

  /* -------------------- Alerts, Field Errors & Toasts -------------------- */

  function showToast(message, kind = 'success') {
    const stack = $('toast-stack');
    const closeBtn = el('button', {
      type: 'button',
      className: 'toast-close',
      'aria-label': 'Dismiss notification',
      textContent: '×',
    });
    const node = el(
      'div',
      { className: `toast toast-${kind}`, role: 'status' },
      el('span', { textContent: message }),
      closeBtn
    );
    const remove = () => {
      if (node.parentNode) node.parentNode.removeChild(node);
    };
    closeBtn.addEventListener('click', remove);
    stack.appendChild(node);
    window.setTimeout(remove, 3800);
  }

  function showAlert(id, message, isNotice = false) {
    const node = $(id);
    node.textContent = message;
    node.className = `alert${isNotice ? ' is-notice' : ''}`;
  }

  function hideAlert(id) {
    $(id).classList.add('hidden');
  }

  function setFieldError(inputId, errorId, message) {
    const input = inputId ? $(inputId) : null;
    const err = $(errorId);
    if (message) {
      if (input) input.classList.add('is-invalid');
      if (err) {
        err.textContent = message;
        err.classList.remove('hidden');
      }
    } else {
      if (input) input.classList.remove('is-invalid');
      if (err) {
        err.textContent = '';
        err.classList.add('hidden');
      }
    }
  }

  function clearFieldErrors(pairs) {
    for (const [inp, err] of pairs) setFieldError(inp, err, '');
  }

  /* -------------------- URL & Auth Routing -------------------- */

  const CUSTOMER_ASIDE_BADGE = 'Order Operations';
  const CUSTOMER_ASIDE_TITLE = 'Precision order intake and fulfillment visibility.';
  const CUSTOMER_ASIDE_DESC = 'Submit, track, and verify customer order requests inside a clean, role-isolated enterprise workspace.';
  const ADMIN_ASIDE_BADGE = 'Administrator Console';
  const ADMIN_ASIDE_TITLE = 'Centralized command for every order request.';
  const ADMIN_ASIDE_DESC = 'Audit all customer submissions, approve or hold requests, and maintain clean single-admin governance.';

  function isAdminRoute() {
    const p = window.location.pathname;
    return p === '/admin' || p === '/admin/';
  }

  function navigateTo(targetPath, replaceHistory = false) {
    if (window.location.pathname === targetPath) return;
    if (replaceHistory) window.history.replaceState({}, '', targetPath);
    else window.history.pushState({}, '', targetPath);
  }

  function resetAuthForms() {
    $('form-login').reset();
    $('form-register').reset();
    $('form-admin-login').reset();
    ['login-password', 'reg-password', 'reg-confirm-password', 'admin-password'].forEach((id) => {
      $(id).type = 'password';
    });
    ['btn-login-pw-toggle', 'btn-reg-pw-toggle', 'btn-reg-confirm-pw-toggle', 'btn-admin-pw-toggle'].forEach((id) => {
      $(id).textContent = 'Show';
    });
    clearFieldErrors([
      ['login-email', 'err-login-email'],
      ['login-password', 'err-login-password'],
      ['reg-fullname', 'err-reg-fullname'],
      ['reg-email', 'err-reg-email'],
      ['reg-password', 'err-reg-password'],
      ['reg-confirm-password', 'err-reg-confirm-password'],
      ['admin-identifier', 'err-admin-identifier'],
      ['admin-password', 'err-admin-password'],
    ]);
  }

  function switchAuthTab(mode) {
    const isLogin = mode === 'login';
    $('auth-tab-login').classList.toggle('active', isLogin);
    $('auth-tab-login').setAttribute('aria-selected', String(isLogin));
    $('auth-tab-register').classList.toggle('active', !isLogin);
    $('auth-tab-register').setAttribute('aria-selected', String(!isLogin));
    $('form-login').classList.toggle('hidden', !isLogin);
    $('form-register').classList.toggle('hidden', isLogin);
    hideAlert('auth-alert');
  }

  function renderAuthMode(showAdmin, notice = null, isNotice = false) {
    $('boot-screen').classList.add('hidden');
    $('app-view').classList.add('hidden');
    $('customer-admin-guard').classList.add('hidden');
    $('auth-view').classList.remove('hidden');

    $('customer-auth-section').classList.toggle('hidden', showAdmin);
    $('admin-auth-section').classList.toggle('hidden', !showAdmin);
    $('auth-art-customer').classList.toggle('hidden', showAdmin);
    $('auth-art-admin').classList.toggle('hidden', !showAdmin);
    $('auth-aside-badge').textContent = showAdmin ? ADMIN_ASIDE_BADGE : CUSTOMER_ASIDE_BADGE;
    $('auth-aside-title').textContent = showAdmin ? ADMIN_ASIDE_TITLE : CUSTOMER_ASIDE_TITLE;
    $('auth-aside-desc').textContent = showAdmin ? ADMIN_ASIDE_DESC : CUSTOMER_ASIDE_DESC;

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
    $('guard-message').textContent = `You are signed in as ${state.user.email} (Customer). Only the authorized administrator can access the Admin Portal.`;
  }

  function clearSessionAndShowAuth(notice = null, isNotice = false, forceAdminView = null) {
    const wasAdmin = isAdmin();
    setToken('');
    state.user = null;
    state.summary = { total: 0, active: 0, pending: 0, suspended: 0 };
    state.recentOrders = [];
    state.pendingOrders = [];
    state.orders = [];
    state.groupedCustomers = [];
    state.lastCreatedOrder = null;
    state.detailOrder = null;
    state.detailOrderId = null;
    state.filters = {
      search: '',
      status: '',
      dateRange: '',
      sort: 'newest',
      page: 1,
      limit: getSavedPageSize(),
    };

    $('global-search').value = '';
    $('orders-search').value = '';
    $('orders-date-filter').value = '';
    $('orders-sort-select').value = 'newest';
    $('orders-limit-select').value = String(state.filters.limit);
    $('created-order-banner').classList.add('hidden');
    resetAuthForms();
    closeAllOverlays();
    closeAccountMenu();
    closeMobileSidebar();

    const goAdmin = forceAdminView !== null ? forceAdminView : (wasAdmin || isAdminRoute());
    navigateTo(goAdmin ? '/admin' : '/', true);
    renderAuthMode(goAdmin, notice, isNotice);
  }

  /* -------------------- Auth Handlers -------------------- */

  async function handleLogin(e) {
    e.preventDefault();
    hideAlert('auth-alert');
    clearFieldErrors([
      ['login-email', 'err-login-email'],
      ['login-password', 'err-login-password'],
    ]);

    const email = $('login-email').value.trim();
    const password = $('login-password').value;
    let invalid = false;
    if (!email || !EMAIL_REGEX.test(email)) {
      setFieldError('login-email', 'err-login-email', 'Enter a valid email address.');
      invalid = true;
    }
    if (!password) {
      setFieldError('login-password', 'err-login-password', 'Password is required.');
      invalid = true;
    }
    if (invalid) return;

    const btn = $('btn-login-submit');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const res = await apiRequest('POST', '/api/auth/login', {
        auth: false,
        body: { email, password },
      });
      if (!res.ok || !res.data || !res.data.token || !res.data.user) {
        showAlert('auth-alert', (res.data && res.data.message) || 'Invalid credentials.');
        return;
      }
      setToken(res.data.token);
      $('login-password').value = '';
      showToast(`Signed in as ${res.data.user.fullName}.`, 'success');
      enterPortal(res.data.user);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    hideAlert('auth-alert');
    clearFieldErrors([
      ['reg-fullname', 'err-reg-fullname'],
      ['reg-email', 'err-reg-email'],
      ['reg-password', 'err-reg-password'],
      ['reg-confirm-password', 'err-reg-confirm-password'],
    ]);

    const fullName = $('reg-fullname').value.trim();
    const email = $('reg-email').value.trim();
    const password = $('reg-password').value;
    const confirmPassword = $('reg-confirm-password').value;
    let invalid = false;

    if (fullName.length < 2 || fullName.length > 80) {
      setFieldError('reg-fullname', 'err-reg-fullname', 'Full name must be 2–80 characters.');
      invalid = true;
    }
    if (!email || !EMAIL_REGEX.test(email)) {
      setFieldError('reg-email', 'err-reg-email', 'Enter a valid email address.');
      invalid = true;
    }
    if (password.length < 8) {
      setFieldError('reg-password', 'err-reg-password', 'Password must be at least 8 characters.');
      invalid = true;
    }
    if (!confirmPassword || confirmPassword !== password) {
      setFieldError('reg-confirm-password', 'err-reg-confirm-password', 'Passwords do not match.');
      invalid = true;
    }
    if (invalid) return;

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
      $('reg-confirm-password').value = '';
      showToast('Account created successfully.', 'success');
      enterPortal(res.data.user);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create account';
    }
  }

  async function handleAdminLogin(e) {
    e.preventDefault();
    hideAlert('admin-auth-alert');
    clearFieldErrors([
      ['admin-identifier', 'err-admin-identifier'],
      ['admin-password', 'err-admin-password'],
    ]);

    const identifier = $('admin-identifier').value.trim();
    const password = $('admin-password').value;
    let invalid = false;
    if (!identifier) {
      setFieldError('admin-identifier', 'err-admin-identifier', 'Enter your admin username or email.');
      invalid = true;
    }
    if (!password) {
      setFieldError('admin-password', 'err-admin-password', 'Password is required.');
      invalid = true;
    }
    if (invalid) return;

    const btn = $('btn-admin-submit');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    try {
      const res = await apiRequest('POST', '/api/auth/admin/login', {
        auth: false,
        body: { identifier, password },
      });
      if (!res.ok || !res.data || !res.data.token || !res.data.user) {
        showAlert('admin-auth-alert', (res.data && res.data.message) || 'Invalid credentials.');
        return;
      }
      setToken(res.data.token);
      $('admin-password').value = '';
      showToast('Welcome to the Admin Portal.', 'success');
      enterPortal(res.data.user);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in to Admin Portal';
    }
  }

  /* -------------------- Portal Entry & Role Chrome -------------------- */

  function enterPortal(user) {
    state.user = user;
    const admin = isAdmin();

    if (admin) navigateTo('/admin', true);
    else if (isAdminRoute()) {
      showCustomerAdminGuard();
      return;
    }

    $('boot-screen').classList.add('hidden');
    $('auth-view').classList.add('hidden');
    $('customer-admin-guard').classList.add('hidden');
    $('app-view').classList.remove('hidden');

    $('sidebar').classList.toggle('is-admin', admin);
    $('app-view').classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
    $('btn-collapse-sidebar').setAttribute('aria-expanded', String(!state.sidebarCollapsed));

    document.querySelectorAll('.admin-only').forEach((n) => n.classList.toggle('hidden', !admin));
    document.querySelectorAll('.customer-only').forEach((n) => n.classList.toggle('hidden', admin));

    $('sidebar-portal-sub').textContent = admin ? 'Admin Portal' : 'Customer Portal';
    $('nav-dashboard-label').textContent = admin ? 'Admin Dashboard' : 'My Dashboard';
    $('nav-orders-label').textContent = admin ? 'All Orders' : 'My Orders';

    const userInitials = initials(user.fullName);
    $('sidebar-avatar').textContent = userInitials;
    $('header-avatar').textContent = userInitials;
    $('sidebar-user-name').textContent = user.fullName;
    $('sidebar-user-role').textContent = admin ? 'Administrator' : 'Customer';
    $('menu-user-name').textContent = user.fullName;
    $('menu-user-email').textContent = user.email;

    $('kpi-label-active').textContent = admin ? 'Confirmed Orders' : 'Confirmed Orders';
    $('kpi-label-pending').textContent = admin ? 'Pending Requests' : 'Pending Orders';
    $('kpi-sub-total').textContent = admin ? 'Across all customer accounts' : 'Orders linked to your account';

    $('welcome-title').textContent = admin
      ? 'Welcome back, Administrator'
      : `Welcome back, ${firstName(user.fullName)}`;
    $('welcome-sub').textContent = admin
      ? 'Oversee incoming customer requests, update fulfillment statuses, and audit all accounts.'
      : 'Review your live order pipeline, inspect status updates, and place new requests.';
    $('recent-sub').textContent = admin
      ? 'Latest order requests across all customer accounts.'
      : 'Your most recently submitted order requests.';
    $('bd-title').textContent = admin ? 'Order Status Distribution' : 'Order Status Overview';

    $('orders-limit-select').value = String(state.filters.limit);
    $('pref-page-size').value = String(state.filters.limit);

    renderRecentTableHead();
    renderOrdersTableHead();
    setView('dashboard');
  }

  function syncViewWithUrl() {
    const onAdmin = isAdminRoute();
    if (!state.user) {
      renderAuthMode(onAdmin);
      return;
    }
    if (isAdmin()) {
      if (!onAdmin) navigateTo('/admin', true);
      if ($('app-view').classList.contains('hidden')) enterPortal(state.user);
      return;
    }
    if (onAdmin) showCustomerAdminGuard();
    else if ($('app-view').classList.contains('hidden')) enterPortal(state.user);
  }

  /* -------------------- View Switching & Chrome Controls -------------------- */

  function getPageTitle(viewName, statusFilter) {
    const admin = isAdmin();
    if (viewName === 'dashboard') return admin ? 'Admin Dashboard' : 'My Dashboard';
    if (viewName === 'customers') return 'Customer Orders';
    if (viewName === 'profile') return 'Account / Profile';
    if (viewName === 'support') return 'Help & Support';
    if (viewName === 'settings') return 'Settings';
    if (viewName === 'order-detail') {
      return state.detailOrder ? state.detailOrder.customerCode : 'Order Details';
    }
    if (statusFilter === 'Pending') return 'Pending Orders';
    if (statusFilter === 'Active') return 'Confirmed Orders';
    if (statusFilter === 'Suspended') return 'On Hold Orders';
    return admin ? 'All Orders' : 'My Orders';
  }

  function syncBreadcrumb(viewName, title) {
    const parentEl = $('breadcrumb-parent');
    const sepEl = $('breadcrumb-sep');
    if (viewName === 'order-detail') {
      parentEl.textContent = isAdmin() ? 'All Orders' : 'My Orders';
      parentEl.classList.remove('hidden');
      sepEl.classList.remove('hidden');
      $('breadcrumb-current').textContent = state.detailOrder ? state.detailOrder.customerCode : 'Order Details';
    } else {
      parentEl.classList.add('hidden');
      sepEl.classList.add('hidden');
      $('breadcrumb-current').textContent = title;
    }
  }

  function syncActiveNav() {
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      const targetView = state.view === 'order-detail' ? 'orders' : state.view;
      const matchNav = btn.dataset.nav === targetView;
      const matchStatus = btn.dataset.nav !== 'orders' || (btn.dataset.status || '') === state.filters.status;
      btn.classList.toggle('active', matchNav && matchStatus);
    });
  }

  function syncStatusChips() {
    document.querySelectorAll('.chip[data-chip-status]').forEach((chip) => {
      chip.classList.toggle('active', (chip.dataset.chipStatus || '') === state.filters.status);
    });
  }

  function syncOrdersHeaderAndClear() {
    const title = getPageTitle('orders', state.filters.status);
    $('orders-view-title').textContent = title;
    $('orders-view-sub').textContent = isAdmin()
      ? 'Search, filter, sort, update statuses, or manage all customer orders.'
      : 'Search, filter, sort, and inspect your submitted order requests.';
    $('orders-date-filter').value = state.filters.dateRange;
    $('orders-sort-select').value = state.filters.sort;
    $('btn-clear-filters').classList.toggle('hidden', !hasActiveOrderFilters());
    syncStatusChips();
  }

  function setView(viewName, statusOverride = null) {
    if (viewName !== 'order-detail' && state.view !== 'order-detail') {
      state.prevView = state.view;
    }
    if (viewName === 'orders' && statusOverride !== null) {
      state.filters.status = statusOverride;
      state.filters.page = 1;
    }

    state.view = viewName;
    const title = getPageTitle(viewName, state.filters.status);
    $('page-title').textContent = title;
    syncBreadcrumb(viewName, title);

    ['dashboard', 'orders', 'order-detail', 'customers', 'profile', 'support', 'settings'].forEach((v) => {
      $(`view-${v}`).classList.toggle('hidden', v !== viewName);
    });

    syncOrdersHeaderAndClear();
    syncActiveNav();
    closeMobileSidebar();
    closeAccountMenu();

    if (viewName === 'dashboard') loadDashboard();
    else if (viewName === 'orders') loadOrders();
    else if (viewName === 'customers') loadGroupedCustomers();
    else if (viewName === 'profile') loadProfileView();
    else if (viewName === 'settings') loadSettingsView();
  }

  function openMobileSidebar() {
    $('sidebar').classList.add('is-open');
    $('sidebar-backdrop').classList.remove('hidden');
    $('btn-open-sidebar').setAttribute('aria-expanded', 'true');
  }

  function closeMobileSidebar() {
    $('sidebar').classList.remove('is-open');
    $('sidebar-backdrop').classList.add('hidden');
    $('btn-open-sidebar').setAttribute('aria-expanded', 'false');
  }

  function toggleCollapseSidebar() {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    saveCollapsed(state.sidebarCollapsed);
    $('app-view').classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
    $('btn-collapse-sidebar').setAttribute('aria-expanded', String(!state.sidebarCollapsed));
  }

  function closeAccountMenu() {
    $('account-menu').classList.add('hidden');
    $('btn-account-menu').setAttribute('aria-expanded', 'false');
  }

  /* -------------------- Skeleton & Empty Helpers -------------------- */

  function renderSkeletonRows(tbody, colCount, rows = 4) {
    const trs = [];
    for (let i = 0; i < rows; i += 1) {
      const tds = [];
      for (let j = 0; j < colCount; j += 1) {
        const cls = j === 0 ? 'skeleton-bar skeleton-pill' : j === colCount - 1 ? 'skeleton-bar skeleton-short' : 'skeleton-bar';
        tds.push(el('td', null, el('span', { className: cls })));
      }
      trs.push(el('tr', null, ...tds));
    }
    replace(tbody, ...trs);
  }

  function createEmptyRow(colSpan, title, description, buttonLabel = null, actionType = null) {
    const svgNs = 'http://www.w3.org/2000/svg';
    const iconSvg = document.createElementNS(svgNs, 'svg');
    iconSvg.setAttribute('viewBox', '0 0 24 24');
    iconSvg.setAttribute('width', '20');
    iconSvg.setAttribute('height', '20');
    iconSvg.setAttribute('fill', 'none');
    iconSvg.setAttribute('stroke', 'currentColor');
    iconSvg.setAttribute('stroke-width', '1.8');
    iconSvg.setAttribute('stroke-linecap', 'round');
    iconSvg.setAttribute('stroke-linejoin', 'round');
    const pathEl = document.createElementNS(svgNs, 'path');
    pathEl.setAttribute('d', 'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2');
    const rectEl = document.createElementNS(svgNs, 'rect');
    rectEl.setAttribute('x', '9');
    rectEl.setAttribute('y', '3');
    rectEl.setAttribute('width', '6');
    rectEl.setAttribute('height', '4');
    rectEl.setAttribute('rx', '1');
    iconSvg.append(pathEl, rectEl);

    return el(
      'tr',
      null,
      el(
        'td',
        { colSpan, className: 'table-state' },
        el(
          'div',
          { className: 'empty-state' },
          el('div', { className: 'empty-icon', 'aria-hidden': 'true' }, iconSvg),
          el('strong', { textContent: title }),
          el('p', { textContent: description }),
          buttonLabel
            ? el('button', {
                type: 'button',
                className: actionType === 'clear' ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm',
                dataset: { emptyAction: actionType },
                textContent: buttonLabel,
              })
            : null
        )
      )
    );
  }

  function createErrorRow(colSpan, message, retryAction) {
    return el(
      'tr',
      null,
      el(
        'td',
        { colSpan, className: 'table-state' },
        el(
          'div',
          { className: 'empty-state' },
          el('strong', { textContent: 'Unable to load records' }),
          el('p', { textContent: message }),
          el('button', {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            dataset: { retry: retryAction },
            textContent: 'Retry',
          })
        )
      )
    );
  }

  /* -------------------- Summary Rendering -------------------- */

  function renderSummary() {
    const s = state.summary;
    const total = s.total || 0;

    $('nav-count-total').textContent = String(total);
    $('nav-count-pending').textContent = String(s.pending || 0);
    $('nav-count-active').textContent = String(s.active || 0);
    $('nav-count-suspended').textContent = String(s.suspended || 0);

    $('chip-count-all').textContent = String(total);
    $('chip-count-pending').textContent = String(s.pending || 0);
    $('chip-count-active').textContent = String(s.active || 0);
    $('chip-count-suspended').textContent = String(s.suspended || 0);

    $('kpi-total').textContent = String(total);
    $('kpi-active').textContent = String(s.active || 0);
    $('kpi-pending').textContent = String(s.pending || 0);
    $('kpi-suspended').textContent = String(s.suspended || 0);

    const pct = (count) => (total > 0 ? Math.round((count / total) * 100) : 0);
    const actPct = pct(s.active || 0);
    const penPct = pct(s.pending || 0);
    const susPct = pct(s.suspended || 0);

    $('bd-active-meta').textContent = `${s.active || 0} (${actPct}%)`;
    $('bd-active-meter').value = actPct;
    $('bd-pending-meta').textContent = `${s.pending || 0} (${penPct}%)`;
    $('bd-pending-meter').value = penPct;
    $('bd-suspended-meta').textContent = `${s.suspended || 0} (${susPct}%)`;
    $('bd-suspended-meter').value = susPct;

    $('dist-seg-active').style.width = `${total > 0 ? (s.active / total) * 100 : 0}%`;
    $('dist-seg-pending').style.width = `${total > 0 ? (s.pending / total) * 100 : 0}%`;
    $('dist-seg-suspended').style.width = `${total > 0 ? (s.suspended / total) * 100 : 0}%`;
  }

  /* -------------------- Dashboard Loading & Render -------------------- */

  function renderRecentTableHead() {
    const headers = isAdmin()
      ? ['Order ID', 'Customer', 'Product', 'Qty', 'Date', 'Status', 'Actions']
      : ['Order ID', 'Product', 'Qty', 'Date', 'Status', 'Actions'];

    replace(
      $('recent-thead'),
      el(
        'tr',
        null,
        ...headers.map((text, idx) =>
          el('th', { className: idx === headers.length - 1 ? 'col-actions' : '', textContent: text })
        )
      )
    );
  }

  async function loadDashboard() {
    const colCount = isAdmin() ? 7 : 6;
    renderSkeletonRows($('recent-tbody'), colCount, 4);

    const requests = [apiRequest('GET', '/api/customers?page=1&limit=6&sort=newest')];
    if (isAdmin()) {
      requests.push(apiRequest('GET', '/api/customers?page=1&limit=4&status=Pending&sort=oldest'));
    }

    const [recentRes, pendingRes] = await Promise.all(requests);
    if (!recentRes.ok || !recentRes.data) {
      if (recentRes.status !== 401) {
        replace(
          $('recent-tbody'),
          createErrorRow(colCount, (recentRes.data && recentRes.data.message) || 'Network error.', 'dashboard')
        );
      }
      return;
    }

    state.summary = recentRes.data.summary || { total: 0, active: 0, pending: 0, suspended: 0 };
    state.recentOrders = Array.isArray(recentRes.data.data) ? recentRes.data.data : [];
    state.pendingOrders =
      pendingRes && pendingRes.ok && pendingRes.data && Array.isArray(pendingRes.data.data)
        ? pendingRes.data.data
        : [];

    renderSummary();
    renderDashboardSide();
    renderRecentTable();
  }

  function renderDashboardSide() {
    const body = $('dash-side-body');
    if (isAdmin()) {
      $('dash-side-title').textContent = 'Pending Requests Queue';
      $('dash-side-sub').textContent = 'Oldest awaiting review first.';
      $('btn-dash-side-link').textContent = 'View all pending';

      if (!state.pendingOrders.length) {
        replace(
          body,
          el(
            'div',
            { className: 'empty-state' },
            el('strong', { textContent: 'Queue is clear' }),
            el('p', { textContent: 'All pending customer requests have been processed.' })
          )
        );
        return;
      }

      const items = state.pendingOrders.map((rec) => {
        const parsed = parseOrderNotes(rec.notes);
        const prod = parsed.product || parsed.raw || 'Order request';
        const qty = parsed.qty ? `Qty ${parsed.qty}` : '';
        return el(
          'div',
          { className: 'pending-mini-item' },
          el(
            'div',
            null,
            el(
              'div',
              { className: 'pending-mini-title' },
              el('span', { className: 'code-pill', textContent: rec.customerCode }),
              el('span', { textContent: rec.fullName })
            ),
            el('div', { className: 'pending-mini-meta', textContent: [prod, qty, formatDate(rec.createdAt)].filter(Boolean).join(' · ') })
          ),
          el(
            'div',
            { className: 'pending-mini-actions' },
            el('button', {
              type: 'button',
              className: 'btn btn-success btn-sm',
              dataset: { quickStatus: 'Active', id: rec._id },
              textContent: 'Confirm',
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-danger-outline btn-sm',
              dataset: { quickStatus: 'Suspended', id: rec._id },
              textContent: 'Hold',
            }),
            el('button', {
              type: 'button',
              className: 'btn btn-outline btn-sm',
              dataset: { action: 'view', id: rec._id },
              textContent: 'View',
            })
          )
        );
      });
      replace(body, el('div', { className: 'pending-mini-list' }, ...items));
    } else {
      $('dash-side-title').textContent = 'Account & Quick Actions';
      $('dash-side-sub').textContent = 'Shortcuts for your workspace.';
      $('btn-dash-side-link').textContent = 'My Orders';

      const u = state.user;
      replace(
        body,
        el(
          'div',
          { className: 'account-snapshot' },
          el('div', { className: 'avatar', textContent: initials(u.fullName) }),
          el(
            'div',
            null,
            el('strong', { textContent: u.fullName }),
            el('span', { textContent: u.email })
          )
        ),
        el(
          'div',
          { className: 'quick-actions-list' },
          el(
            'button',
            { type: 'button', className: 'quick-action-btn', dataset: { quickNav: 'new' } },
            el('div', null, el('strong', { textContent: 'Create New Order' }), el('span', { textContent: 'Auto-assigns the next ORD-XXX Order ID' }))
          ),
          el(
            'button',
            { type: 'button', className: 'quick-action-btn', dataset: { quickNav: 'pending' } },
            el('div', null, el('strong', { textContent: `Pending Orders (${state.summary.pending || 0})` }), el('span', { textContent: 'Track requests awaiting review' }))
          ),
          el(
            'button',
            { type: 'button', className: 'quick-action-btn', dataset: { quickNav: 'profile' } },
            el('div', null, el('strong', { textContent: 'Account Profile' }), el('span', { textContent: 'View your verified account details' }))
          )
        )
      );
    }
  }

  function renderRecentTable() {
    const tbody = $('recent-tbody');
    const admin = isAdmin();
    const colCount = admin ? 7 : 6;

    if (!state.recentOrders.length) {
      replace(
        tbody,
        createEmptyRow(
          colCount,
          'No orders yet',
          admin
            ? 'Orders placed by customers will appear here.'
            : 'Submit your first order request to see it listed here.',
          'Create New Order',
          'create'
        )
      );
      return;
    }

    const rows = state.recentOrders.map((rec) => {
      const parsed = parseOrderNotes(rec.notes);
      const product = parsed.isStructured ? parsed.product || '—' : parsed.raw || '—';
      const qty = parsed.isStructured && parsed.qty ? parsed.qty : '—';

      const cells = [
        el('td', { 'data-label': 'Order ID' }, el('span', { className: 'code-pill', textContent: rec.customerCode })),
      ];

      if (admin) {
        cells.push(
          el(
            'td',
            { 'data-label': 'Customer' },
            el('div', { className: 'cell-primary', textContent: rec.fullName }),
            el('div', { className: 'cell-muted', textContent: rec.email })
          )
        );
      }

      cells.push(
        el(
          'td',
          { 'data-label': 'Product' },
          el('div', { className: 'cell-ellipsis', textContent: product }),
          !admin ? el('div', { className: 'cell-muted', textContent: rec.fullName }) : null
        ),
        el('td', { 'data-label': 'Qty', className: 'tabular', textContent: qty }),
        el('td', { 'data-label': 'Date', className: 'tabular cell-muted', textContent: formatDate(rec.createdAt) }),
        el('td', { 'data-label': 'Status' }, el('span', { className: statusPillClass(rec.accountStatus), textContent: statusLabel(rec.accountStatus) })),
        el(
          'td',
          { 'data-label': 'Actions', className: 'col-actions' },
          el(
            'div',
            { className: 'row-actions' },
            el('button', { type: 'button', className: 'action-btn', dataset: { action: 'view', id: rec._id }, textContent: 'View' }),
            el('button', { type: 'button', className: 'action-btn', dataset: { action: 'edit', id: rec._id }, textContent: 'Edit' })
          )
        )
      );

      return el('tr', null, ...cells);
    });
    replace(tbody, ...rows);
  }

  /* -------------------- Orders Table View -------------------- */

  function renderOrdersTableHead() {
    const headers = isAdmin()
      ? ['Order ID', 'Customer', 'Email', 'Product', 'Quantity', 'Order Date', 'Status', 'Actions']
      : ['Order ID', 'Product', 'Quantity', 'Order Date', 'Status', 'Actions'];

    replace(
      $('orders-thead'),
      el(
        'tr',
        null,
        ...headers.map((text, idx) =>
          el('th', { className: idx === headers.length - 1 ? 'col-actions' : '', textContent: text })
        )
      )
    );
  }

  async function loadOrders() {
    const colCount = isAdmin() ? 8 : 6;
    renderSkeletonRows($('orders-tbody'), colCount, 5);

    const params = new URLSearchParams();
    params.set('page', String(state.filters.page));
    params.set('limit', String(state.filters.limit));
    params.set('sort', state.filters.sort || 'newest');
    if (state.filters.status) params.set('status', state.filters.status);
    if (state.filters.dateRange) params.set('dateRange', state.filters.dateRange);
    if (state.filters.search.trim()) params.set('search', state.filters.search.trim());

    const res = await apiRequest('GET', `/api/customers?${params.toString()}`);
    if (!res.ok || !res.data) {
      if (res.status !== 401) {
        const msg = (res.data && res.data.message) || 'Failed to load orders.';
        replace($('orders-tbody'), createErrorRow(colCount, msg, 'orders'));
        showToast(msg, 'error');
      }
      return;
    }

    state.orders = Array.isArray(res.data.data) ? res.data.data : [];
    state.totalRecords = typeof res.data.totalRecords === 'number' ? res.data.totalRecords : state.orders.length;
    state.currentPage = typeof res.data.currentPage === 'number' ? res.data.currentPage : 1;
    state.totalPages = typeof res.data.totalPages === 'number' && res.data.totalPages > 0 ? res.data.totalPages : 1;
    state.summary = res.data.summary || { total: 0, active: 0, pending: 0, suspended: 0 };

    if (state.filters.page > state.totalPages) {
      state.filters.page = state.totalPages;
      loadOrders();
      return;
    }

    renderSummary();
    renderOrdersTable();
  }

  function renderOrdersTable() {
    const tbody = $('orders-tbody');
    const admin = isAdmin();
    const colCount = admin ? 8 : 6;
    const filtered = hasActiveOrderFilters();

    if (!state.orders.length) {
      replace(
        tbody,
        createEmptyRow(
          colCount,
          filtered ? 'No matching orders' : 'No orders yet',
          filtered
            ? 'No order records match your current search, status, or date filter.'
            : 'Create your first order request to start tracking fulfillment.',
          filtered ? 'Clear filters' : 'Create New Order',
          filtered ? 'clear' : 'create'
        )
      );
    } else {
      const rows = state.orders.map((rec) => {
        const parsed = parseOrderNotes(rec.notes);
        const productText = parsed.isStructured ? parsed.product || '—' : parsed.raw || '—';
        const qtyText = parsed.isStructured && parsed.qty ? parsed.qty : '—';

        const actions = [
          el('button', { type: 'button', className: 'action-btn', dataset: { action: 'view', id: rec._id }, textContent: 'View' }),
          el('button', { type: 'button', className: 'action-btn', dataset: { action: 'edit', id: rec._id }, textContent: 'Edit' }),
        ];

        if (admin) {
          if (rec.accountStatus !== 'Active') {
            actions.push(
              el('button', {
                type: 'button',
                className: 'action-btn action-confirm',
                dataset: { quickStatus: 'Active', id: rec._id },
                textContent: 'Confirm',
              })
            );
          } else {
            actions.push(
              el('button', {
                type: 'button',
                className: 'action-btn',
                dataset: { quickStatus: 'Suspended', id: rec._id },
                textContent: 'Hold',
              })
            );
          }
          actions.push(
            el('button', {
              type: 'button',
              className: 'action-btn action-delete',
              dataset: { action: 'delete', id: rec._id },
              textContent: 'Delete',
            })
          );
        }

        if (admin) {
          const ownerSub = rec.createdBy && rec.createdBy.fullName ? `via ${rec.createdBy.fullName}` : (rec.company || 'Individual');
          return el(
            'tr',
            null,
            el('td', { 'data-label': 'Order ID' }, el('span', { className: 'code-pill', textContent: rec.customerCode })),
            el(
              'td',
              { 'data-label': 'Customer' },
              el('div', { className: 'cell-primary', textContent: rec.fullName }),
              el('div', { className: 'cell-muted', textContent: ownerSub })
            ),
            el('td', { 'data-label': 'Email', className: 'cell-ellipsis', textContent: rec.email }),
            el('td', { 'data-label': 'Product', className: 'cell-ellipsis', textContent: productText }),
            el('td', { 'data-label': 'Quantity', className: 'tabular', textContent: qtyText }),
            el('td', { 'data-label': 'Order Date', className: 'tabular cell-muted', textContent: formatDate(rec.createdAt) }),
            el('td', { 'data-label': 'Status' }, el('span', { className: statusPillClass(rec.accountStatus), textContent: statusLabel(rec.accountStatus) })),
            el('td', { 'data-label': 'Actions', className: 'col-actions' }, el('div', { className: 'row-actions' }, ...actions))
          );
        }

        return el(
          'tr',
          null,
          el('td', { 'data-label': 'Order ID' }, el('span', { className: 'code-pill', textContent: rec.customerCode })),
          el(
            'td',
            { 'data-label': 'Product' },
            el('div', { className: 'cell-primary cell-ellipsis', textContent: productText }),
            el('div', { className: 'cell-muted', textContent: `${rec.fullName} · ${rec.company || 'Individual'}` })
          ),
          el('td', { 'data-label': 'Quantity', className: 'tabular', textContent: qtyText }),
          el('td', { 'data-label': 'Order Date', className: 'tabular cell-muted', textContent: formatDate(rec.createdAt) }),
          el('td', { 'data-label': 'Status' }, el('span', { className: statusPillClass(rec.accountStatus), textContent: statusLabel(rec.accountStatus) })),
          el('td', { 'data-label': 'Actions', className: 'col-actions' }, el('div', { className: 'row-actions' }, ...actions))
        );
      });
      replace(tbody, ...rows);
    }

    if (state.totalRecords === 0) {
      $('pagination-summary').textContent = '0 orders';
    } else {
      const start = (state.currentPage - 1) * state.filters.limit + 1;
      const end = Math.min(start + state.orders.length - 1, state.totalRecords);
      $('pagination-summary').textContent = `Showing ${start}–${end} of ${state.totalRecords} order${state.totalRecords === 1 ? '' : 's'}`;
    }

    $('pagination-page').textContent = `Page ${state.currentPage} of ${state.totalPages}`;
    $('btn-prev').disabled = state.currentPage <= 1;
    $('btn-next').disabled = state.currentPage >= state.totalPages;
  }

  /* -------------------- Dedicated Full-Page Order Details View -------------------- */

  async function openOrderDetailPage(id) {
    if (state.view !== 'order-detail') {
      state.prevView = state.view;
    }
    state.detailOrderId = id;
    state.detailOrder = null;
    state.view = 'order-detail';

    ['dashboard', 'orders', 'order-detail', 'customers', 'profile', 'support', 'settings'].forEach((v) => {
      $(`view-${v}`).classList.toggle('hidden', v !== 'order-detail');
    });

    $('detail-loading').classList.remove('hidden');
    $('detail-error').classList.add('hidden');
    $('detail-content').classList.add('hidden');
    $('page-title').textContent = 'Order Details';
    syncBreadcrumb('order-detail', 'Order Details');
    syncActiveNav();
    closeMobileSidebar();
    closeAccountMenu();

    const res = await apiRequest('GET', `/api/customers/${encodeURIComponent(id)}`);
    $('detail-loading').classList.add('hidden');

    if (!res.ok || !res.data || !res.data.data) {
      if (res.status !== 401) {
        $('detail-error-msg').textContent = (res.data && res.data.message) || 'Unable to load order details.';
        $('detail-error').classList.remove('hidden');
      }
      return;
    }

    renderOrderDetail(res.data.data);
  }

  function renderOrderDetail(rec) {
    state.detailOrder = rec;
    const admin = isAdmin();

    $('page-title').textContent = rec.customerCode;
    syncBreadcrumb('order-detail', rec.customerCode);

    $('detail-code-heading').textContent = rec.customerCode;
    $('detail-status-pill').className = statusPillClass(rec.accountStatus);
    $('detail-status-pill').textContent = statusLabel(rec.accountStatus);
    $('detail-hero-meta').textContent = `Placed ${formatDateTime(rec.createdAt)} · Last modified ${formatDateTime(rec.updatedAt)}`;

    const parsed = parseOrderNotes(rec.notes);
    if (parsed.isStructured) {
      $('detail-product-dl').classList.remove('hidden');
      $('detail-plain-notes').classList.add('hidden');
      renderDl($('detail-product-dl'), [
        ['Product Name', parsed.product || '—'],
        ['Quantity', parsed.qty || '—'],
        ['Size / Variant', parsed.size || '—'],
      ]);
      $('detail-address-text').textContent = parsed.address || 'No delivery address provided.';
      $('detail-extra-note-text').textContent = parsed.note || 'No additional notes provided.';
    } else {
      $('detail-product-dl').classList.add('hidden');
      $('detail-plain-notes').classList.remove('hidden');
      $('detail-plain-notes').textContent = parsed.raw || 'No structured product details supplied.';
      $('detail-address-text').textContent = 'Not specified separately.';
      $('detail-extra-note-text').textContent = parsed.raw || 'No additional notes provided.';
    }

    renderDl($('detail-customer-dl'), [
      ['Full Name', rec.fullName],
      ['Email Address', rec.email],
      ['Phone Number', rec.phone],
      ['Company Name', rec.company || 'Individual'],
    ]);

    const metaPairs = [
      ['Order ID', rec.customerCode],
      ['Status', statusLabel(rec.accountStatus)],
      ['Created Date', formatDateTime(rec.createdAt)],
      ['Last Modified', formatDateTime(rec.updatedAt)],
    ];
    if (admin) {
      const ownerText =
        rec.createdBy && rec.createdBy.fullName
          ? `${rec.createdBy.fullName} (${rec.createdBy.email})`
          : '—';
      metaPairs.push(['Created By', ownerText]);
    }
    renderDl($('detail-meta-dl'), metaPairs);

    $('detail-admin-actions').classList.toggle('hidden', !admin);
    $('detail-customer-status-note').classList.toggle('hidden', admin);
    $('btn-detail-delete').classList.toggle('hidden', !admin);

    if (admin) {
      $('btn-detail-confirm').disabled = rec.accountStatus === 'Active';
      $('btn-detail-hold').disabled = rec.accountStatus === 'Suspended';
      $('btn-detail-pending').disabled = rec.accountStatus === 'Pending';
    }

    $('detail-content').classList.remove('hidden');
  }

  /* -------------------- Admin Customer Orders (Grouped) -------------------- */

  async function loadGroupedCustomers() {
    const tbody = $('customers-group-tbody');
    renderSkeletonRows(tbody, 8, 4);

    const allOrders = [];
    let page = 1;
    let totalPages = 1;
    const maxPages = 5;

    while (page <= totalPages && page <= maxPages) {
      const res = await apiRequest('GET', `/api/customers?page=${page}&limit=50`);
      if (!res.ok || !res.data) {
        if (res.status !== 401) {
          replace(tbody, createErrorRow(8, (res.data && res.data.message) || 'Could not load orders.', 'customers'));
        }
        return;
      }
      state.summary = res.data.summary || state.summary;
      renderSummary();
      const batch = Array.isArray(res.data.data) ? res.data.data : [];
      allOrders.push(...batch);
      totalPages = res.data.totalPages || 1;
      page += 1;
    }

    state.groupedTruncated = totalPages > maxPages;
    const map = new Map();
    for (const order of allOrders) {
      const owner = order.createdBy || {};
      const key = owner._id || owner.email || 'unknown';
      if (!map.has(key)) {
        map.set(key, {
          name: owner.fullName || 'Unknown Account',
          email: owner.email || '—',
          total: 0,
          pending: 0,
          active: 0,
          suspended: 0,
          latestAt: order.createdAt || null,
        });
      }
      const entry = map.get(key);
      entry.total += 1;
      if (order.accountStatus === 'Pending') entry.pending += 1;
      if (order.accountStatus === 'Active') entry.active += 1;
      if (order.accountStatus === 'Suspended') entry.suspended += 1;
      if (order.createdAt && (!entry.latestAt || new Date(order.createdAt) > new Date(entry.latestAt))) {
        entry.latestAt = order.createdAt;
      }
    }

    state.groupedCustomers = Array.from(map.values()).sort((a, b) => b.total - a.total);
    $('customers-group-sub').textContent = state.groupedTruncated
      ? `Grouped from the latest ${allOrders.length} orders (capped at 250 records).`
      : `Grouped from all ${allOrders.length} order record${allOrders.length === 1 ? '' : 's'} in MongoDB.`;

    if (!state.groupedCustomers.length) {
      replace(tbody, createEmptyRow(8, 'No customer orders yet', 'Accounts will appear once orders are created.'));
      return;
    }

    const rows = state.groupedCustomers.map((g) =>
      el(
        'tr',
        null,
        el('td', { 'data-label': 'Customer Account', className: 'cell-primary', textContent: g.name }),
        el('td', { 'data-label': 'Email', textContent: g.email }),
        el('td', { 'data-label': 'Total Orders', className: 'tabular cell-primary', textContent: String(g.total) }),
        el('td', { 'data-label': 'Pending', className: 'tabular', textContent: String(g.pending) }),
        el('td', { 'data-label': 'Confirmed', className: 'tabular', textContent: String(g.active) }),
        el('td', { 'data-label': 'On Hold', className: 'tabular', textContent: String(g.suspended) }),
        el('td', { 'data-label': 'Latest Order', className: 'tabular cell-muted', textContent: formatDate(g.latestAt) }),
        el(
          'td',
          { 'data-label': 'Actions', className: 'col-actions' },
          el('button', {
            type: 'button',
            className: 'btn btn-outline btn-sm',
            dataset: { filterOwnerEmail: g.email },
            textContent: 'View Orders',
          })
        )
      )
    );
    replace(tbody, ...rows);
  }

  /* -------------------- Profile & Settings Views -------------------- */

  function renderDl(container, pairs) {
    const nodes = [];
    for (const [label, value] of pairs) {
      nodes.push(el('dt', { textContent: label }));
      nodes.push(el('dd', { textContent: value }));
    }
    replace(container, ...nodes);
  }

  async function loadProfileView() {
    const [meRes, ordersRes] = await Promise.all([
      apiRequest('GET', '/api/auth/me'),
      apiRequest('GET', '/api/customers?page=1&limit=1'),
    ]);
    if (meRes.ok && meRes.data && meRes.data.user) state.user = meRes.data.user;
    if (ordersRes.ok && ordersRes.data && ordersRes.data.summary) {
      state.summary = ordersRes.data.summary;
      renderSummary();
    }

    const u = state.user;
    $('profile-avatar').textContent = initials(u.fullName);
    $('profile-name').textContent = u.fullName;
    $('profile-email').textContent = u.email;
    $('profile-role-badge').textContent = isAdmin() ? 'Administrator' : 'Customer';

    renderDl($('profile-dl'), [
      ['Full Name', u.fullName],
      ['Email Address', u.email],
      ['Account Role', isAdmin() ? 'Administrator' : 'Customer'],
      ['Member Since', formatDate(u.createdAt)],
    ]);

    renderDl($('profile-stats-dl'), [
      ['Total Orders', String(state.summary.total || 0)],
      ['Confirmed', String(state.summary.active || 0)],
      ['Pending', String(state.summary.pending || 0)],
      ['On Hold', String(state.summary.suspended || 0)],
    ]);
  }

  async function checkServiceHealth() {
    const res = await apiRequest('GET', '/api/health', { auth: false });
    state.health = {
      ok: res.ok && res.data && res.data.status === 'OK',
      status: res.ok && res.data && res.data.status === 'OK' ? 'Operational' : `Unavailable (${res.status || 'network'})`,
      service: (res.data && res.data.service) || 'CustVault API',
      latency: res.latency,
    };
    renderDl($('health-dl'), [
      ['Status', state.health.status],
      ['Service', state.health.service],
      ['Response Time', `${state.health.latency} ms`],
    ]);
  }

  async function loadSettingsView() {
    const [meRes, ordersRes] = await Promise.all([
      apiRequest('GET', '/api/auth/me'),
      apiRequest('GET', '/api/customers?page=1&limit=1'),
      checkServiceHealth(),
    ]);
    if (meRes.ok && meRes.data && meRes.data.user) state.user = meRes.data.user;
    if (ordersRes.ok && ordersRes.data && ordersRes.data.summary) {
      state.summary = ordersRes.data.summary;
      renderSummary();
    }

    const u = state.user;
    renderDl($('admin-profile-dl'), [
      ['Full Name', u.fullName],
      ['Email Address', u.email],
      ['Role', 'Administrator (singleton enforced)'],
      ['Created', formatDate(u.createdAt)],
    ]);

    renderDl($('settings-stats-dl'), [
      ['Total Orders', String(state.summary.total || 0)],
      ['Confirmed Orders', String(state.summary.active || 0)],
      ['Pending Requests', String(state.summary.pending || 0)],
      ['Orders On Hold', String(state.summary.suspended || 0)],
    ]);

    $('pref-page-size').value = String(state.filters.limit);
  }

  /* -------------------- Create / Edit / Delete Modals -------------------- */

  function closeAllOverlays() {
    $('modal-order').classList.add('hidden');
    $('modal-delete').classList.add('hidden');
    state.editingOrder = null;
    state.deleteTarget = null;
  }

  function clearOrderFormErrors() {
    clearFieldErrors([
      ['f-code', 'err-f-code'],
      ['f-fullname', 'err-f-fullname'],
      ['f-phone', 'err-f-phone'],
      ['f-email', 'err-f-email'],
      ['f-qty', 'err-f-qty'],
      [null, 'err-f-notes'],
    ]);
    hideAlert('form-alert');
  }

  function openCreateModal() {
    const admin = isAdmin();
    state.editingOrder = null;
    clearOrderFormErrors();
    $('form-order').reset();
    $('f-code').disabled = false;
    $('f-code-hint').textContent = 'Leave blank to auto-generate the next ORD-XXX ID.';
    $('f-company').value = 'Individual';
    $('f-status').value = 'Pending';

    $('modal-order-title').textContent = 'Create New Order';
    $('modal-order-sub').textContent = 'Complete the three sections below to submit an order request.';
    $('btn-submit-form').textContent = 'Create Order';

    $('f-status-admin-wrap').classList.toggle('hidden', !admin);
    $('f-status-customer-wrap').classList.toggle('hidden', admin);
    $('f-status-customer-create').classList.remove('hidden');
    $('f-status-customer-edit').classList.add('hidden');

    updateNotesCounter();
    $('modal-order').classList.remove('hidden');
    $('f-fullname').focus();
  }

  function openEditModal(rec) {
    const admin = isAdmin();
    state.editingOrder = rec;
    clearOrderFormErrors();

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

    $('modal-order-title').textContent = `Edit Order · ${rec.customerCode}`;
    $('modal-order-sub').textContent = admin
      ? 'Update customer, product, delivery, or status details.'
      : 'Update customer contact details, product specs, or delivery notes.';
    $('btn-submit-form').textContent = 'Save Changes';

    $('f-status-admin-wrap').classList.toggle('hidden', !admin);
    $('f-status-customer-wrap').classList.toggle('hidden', admin);
    $('f-status-customer-create').classList.add('hidden');
    $('f-status-customer-edit').classList.remove('hidden');
    $('f-status-badge').className = statusPillClass(rec.accountStatus);
    $('f-status-badge').textContent = statusLabel(rec.accountStatus);

    updateNotesCounter();
    $('modal-order').classList.remove('hidden');
    $('f-fullname').focus();
  }

  async function handleOrderSubmit(e) {
    e.preventDefault();
    if (state.isSubmitting) return;
    clearOrderFormErrors();

    const editing = Boolean(state.editingOrder);
    const manualCode = $('f-code').value.trim().toUpperCase();
    const fullName = $('f-fullname').value.trim();
    const phone = $('f-phone').value.trim();
    const email = $('f-email').value.trim();
    const company = $('f-company').value.trim() || 'Individual';
    const qtyRaw = $('f-qty').value.trim();
    const packedNotes = updateNotesCounter();

    let invalid = false;
    if (!editing && manualCode) {
      if (manualCode.length < 3 || manualCode.length > 24 || !CODE_REGEX.test(manualCode)) {
        setFieldError('f-code', 'err-f-code', 'Use 3–24 uppercase letters, numbers, or hyphens (e.g., ORD-101).');
        invalid = true;
      }
    }
    if (fullName.length < 2 || fullName.length > 100) {
      setFieldError('f-fullname', 'err-f-fullname', 'Full name must be 2–100 characters.');
      invalid = true;
    }
    if (!PHONE_REGEX.test(phone)) {
      setFieldError('f-phone', 'err-f-phone', 'Use 10–15 characters (digits, spaces, +, or -).');
      invalid = true;
    }
    if (!EMAIL_REGEX.test(email)) {
      setFieldError('f-email', 'err-f-email', 'Enter a valid email address.');
      invalid = true;
    }
    if (qtyRaw && (!/^\d+$/.test(qtyRaw) || Number(qtyRaw) < 1)) {
      setFieldError('f-qty', 'err-f-qty', 'Quantity must be a positive whole number.');
      invalid = true;
    }
    if (packedNotes.length > MAX_NOTES_LENGTH) {
      setFieldError(null, 'err-f-notes', `Combined order details exceed ${MAX_NOTES_LENGTH} characters (${packedNotes.length}).`);
      invalid = true;
    }
    if (invalid) return;

    const payload = { fullName, email, phone, company, notes: packedNotes };
    if (!editing && manualCode) payload.customerCode = manualCode;
    if (isAdmin()) payload.accountStatus = $('f-status').value;

    state.isSubmitting = true;
    const btn = $('btn-submit-form');
    btn.disabled = true;
    const origText = btn.textContent;
    btn.textContent = editing ? 'Saving...' : 'Creating...';

    try {
      const res = editing
        ? await apiRequest('PUT', `/api/customers/${encodeURIComponent(state.editingOrder._id)}`, { body: payload })
        : await apiRequest('POST', '/api/customers', { body: payload });

      if (!res.ok || !res.data || !res.data.data) {
        if (res.status !== 401) {
          showAlert('form-alert', (res.data && res.data.message) || 'Could not save order.');
        }
        return;
      }

      const saved = res.data.data;
      $('modal-order').classList.add('hidden');
      state.editingOrder = null;

      if (!editing) {
        state.lastCreatedOrder = saved;
        $('created-order-code').textContent = saved.customerCode;
        $('created-order-banner').classList.remove('hidden');
        showToast(`Order ${saved.customerCode} created successfully.`, 'success');
      } else {
        showToast(`Order ${saved.customerCode} updated.`, 'success');
      }

      if (state.view === 'order-detail' && state.detailOrderId === saved._id) {
        renderOrderDetail(saved);
      } else {
        await refreshCurrentView();
      }
    } finally {
      state.isSubmitting = false;
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  async function updateOrderStatus(id, nextStatus) {
    const res = await apiRequest('PUT', `/api/customers/${encodeURIComponent(id)}`, {
      body: { accountStatus: nextStatus },
    });
    if (!res.ok || !res.data || !res.data.data) {
      if (res.status !== 401) {
        showToast((res.data && res.data.message) || 'Failed to update status.', 'error');
      }
      return;
    }
    const updated = res.data.data;
    showToast(`${updated.customerCode} marked ${statusLabel(nextStatus)}.`, 'success');
    if (state.view === 'order-detail' && state.detailOrderId === updated._id) {
      renderOrderDetail(updated);
    }
    await refreshBackgroundSummaryOrView();
  }

  function openDeleteModal(rec) {
    state.deleteTarget = rec;
    $('delete-body-text').textContent = `You are about to permanently remove ${rec.customerCode} (${rec.fullName}) from MongoDB. This action cannot be undone.`;
    $('modal-delete').classList.remove('hidden');
  }

  async function confirmDelete() {
    if (!state.deleteTarget || state.isSubmitting) return;
    const target = state.deleteTarget;
    state.isSubmitting = true;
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
      if (state.lastCreatedOrder && state.lastCreatedOrder._id === target._id) {
        state.lastCreatedOrder = null;
        $('created-order-banner').classList.add('hidden');
      }
      closeAllOverlays();
      showToast((res.data && res.data.message) || `Order ${target.customerCode} deleted.`, 'success');

      if (state.view === 'order-detail' && state.detailOrderId === target._id) {
        setView(state.prevView === 'dashboard' ? 'dashboard' : 'orders');
      } else {
        await refreshCurrentView();
      }
    } finally {
      state.isSubmitting = false;
      btn.disabled = false;
      btn.textContent = 'Delete Order';
    }
  }

  async function refreshBackgroundSummaryOrView() {
    if (state.view === 'order-detail') {
      const res = await apiRequest('GET', '/api/customers?page=1&limit=1');
      if (res.ok && res.data && res.data.summary) {
        state.summary = res.data.summary;
        renderSummary();
      }
      return;
    }
    await refreshCurrentView();
  }

  function refreshCurrentView() {
    if (state.view === 'dashboard') return loadDashboard();
    if (state.view === 'orders') return loadOrders();
    if (state.view === 'customers') return loadGroupedCustomers();
    if (state.view === 'profile') return loadProfileView();
    if (state.view === 'settings') return loadSettingsView();
    if (state.view === 'order-detail' && state.detailOrderId) {
      return openOrderDetailPage(state.detailOrderId);
    }
    return Promise.resolve();
  }

  function findKnownOrder(id) {
    return (
      state.orders.find((r) => r._id === id) ||
      state.recentOrders.find((r) => r._id === id) ||
      state.pendingOrders.find((r) => r._id === id) ||
      (state.detailOrder && state.detailOrder._id === id ? state.detailOrder : null)
    );
  }

  function clearOrderFilters() {
    state.filters.search = '';
    state.filters.status = '';
    state.filters.dateRange = '';
    state.filters.sort = 'newest';
    state.filters.page = 1;
    $('orders-search').value = '';
    $('global-search').value = '';
    $('orders-date-filter').value = '';
    $('orders-sort-select').value = 'newest';
    syncOrdersHeaderAndClear();
    syncActiveNav();
    const title = getPageTitle('orders', '');
    $('page-title').textContent = title;
    syncBreadcrumb('orders', title);
    loadOrders();
  }

  /* -------------------- Event Delegation -------------------- */

  function handleActionClick(e) {
    const retryBtn = e.target.closest('[data-retry]');
    if (retryBtn) {
      refreshCurrentView();
      return;
    }

    const emptyBtn = e.target.closest('[data-empty-action]');
    if (emptyBtn) {
      if (emptyBtn.dataset.emptyAction === 'clear') clearOrderFilters();
      else openCreateModal();
      return;
    }

    const quickNavBtn = e.target.closest('[data-quick-nav]');
    if (quickNavBtn) {
      const target = quickNavBtn.dataset.quickNav;
      if (target === 'new') openCreateModal();
      else if (target === 'pending') setView('orders', 'Pending');
      else if (target === 'profile') setView('profile');
      return;
    }

    const statusBtn = e.target.closest('[data-quick-status]');
    if (statusBtn) {
      updateOrderStatus(statusBtn.dataset.id, statusBtn.dataset.quickStatus);
      return;
    }

    const ownerBtn = e.target.closest('[data-filter-owner-email]');
    if (ownerBtn) {
      state.filters.search = ownerBtn.dataset.filterOwnerEmail;
      state.filters.status = '';
      state.filters.dateRange = '';
      state.filters.page = 1;
      $('orders-search').value = state.filters.search;
      $('global-search').value = state.filters.search;
      setView('orders', '');
      return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { action, id } = btn.dataset;
    if (action === 'view') {
      openOrderDetailPage(id);
    } else if (action === 'edit') {
      const rec = findKnownOrder(id);
      if (rec) openEditModal(rec);
    } else if (action === 'delete') {
      const rec = findKnownOrder(id);
      if (rec) openDeleteModal(rec);
    }
  }

  function wirePasswordToggle(btnId, inputId) {
    $(btnId).addEventListener('click', () => {
      const input = $(inputId);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      $(btnId).textContent = show ? 'Hide' : 'Show';
    });
  }

  function bindEvents() {
    // Auth
    $('auth-tab-login').addEventListener('click', () => switchAuthTab('login'));
    $('auth-tab-register').addEventListener('click', () => switchAuthTab('register'));
    $('form-login').addEventListener('submit', handleLogin);
    $('form-register').addEventListener('submit', handleRegister);
    $('form-admin-login').addEventListener('submit', handleAdminLogin);

    wirePasswordToggle('btn-login-pw-toggle', 'login-password');
    wirePasswordToggle('btn-reg-pw-toggle', 'reg-password');
    wirePasswordToggle('btn-reg-confirm-pw-toggle', 'reg-confirm-password');
    wirePasswordToggle('btn-admin-pw-toggle', 'admin-password');

    $('btn-open-admin-portal').addEventListener('click', () => {
      navigateTo('/admin');
      renderAuthMode(true);
      $('admin-identifier').focus();
    });
    $('btn-back-customer').addEventListener('click', () => {
      navigateTo('/');
      renderAuthMode(false);
    });
    $('btn-guard-my-orders').addEventListener('click', () => {
      navigateTo('/');
      if (state.user) enterPortal(state.user);
    });
    $('btn-guard-switch-admin').addEventListener('click', () => {
      clearSessionAndShowAuth(null, false, true);
    });
    window.addEventListener('popstate', syncViewWithUrl);

    // Sidebar navigation
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.dataset.nav;
        const status = view === 'orders' ? (btn.dataset.status || '') : null;
        setView(view, status);
      });
    });

    $('btn-open-sidebar').addEventListener('click', openMobileSidebar);
    $('btn-close-sidebar').addEventListener('click', closeMobileSidebar);
    $('sidebar-backdrop').addEventListener('click', closeMobileSidebar);
    $('btn-collapse-sidebar').addEventListener('click', toggleCollapseSidebar);
    $('btn-sidebar-logout').addEventListener('click', () => clearSessionAndShowAuth());

    // Account menu
    $('btn-account-menu').addEventListener('click', (e) => {
      e.stopPropagation();
      const open = $('account-menu').classList.toggle('hidden') === false;
      $('btn-account-menu').setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.account-menu-wrap')) closeAccountMenu();
    });
    $('menu-item-profile').addEventListener('click', () => setView('profile'));
    $('menu-item-support').addEventListener('click', () => setView('support'));
    $('menu-item-settings').addEventListener('click', () => setView('settings'));
    $('menu-item-logout').addEventListener('click', () => clearSessionAndShowAuth());

    // CTAs & Search
    $('btn-new-order').addEventListener('click', openCreateModal);
    $('btn-dash-create').addEventListener('click', openCreateModal);
    $('btn-orders-create').addEventListener('click', openCreateModal);
    $('btn-dash-review-pending').addEventListener('click', () => setView('orders', 'Pending'));

    $('global-search').addEventListener('input', () => {
      window.clearTimeout(state.globalSearchTimer);
      state.globalSearchTimer = window.setTimeout(() => {
        const q = $('global-search').value;
        state.filters.search = q;
        state.filters.page = 1;
        $('orders-search').value = q;
        if (state.view !== 'orders') setView('orders', state.filters.status);
        else {
          syncOrdersHeaderAndClear();
          loadOrders();
        }
      }, 300);
    });

    // Created order banner
    $('btn-view-created-order').addEventListener('click', () => {
      if (state.lastCreatedOrder) openOrderDetailPage(state.lastCreatedOrder._id);
    });
    $('btn-dismiss-created-banner').addEventListener('click', () => {
      $('created-order-banner').classList.add('hidden');
      state.lastCreatedOrder = null;
    });

    // Dashboard
    document.querySelectorAll('.kpi-card[data-jump-status]').forEach((card) => {
      card.addEventListener('click', () => setView('orders', card.dataset.jumpStatus));
    });
    $('btn-dash-refresh').addEventListener('click', loadDashboard);
    $('btn-recent-view-all').addEventListener('click', () => setView('orders', ''));
    $('btn-dash-side-link').addEventListener('click', () => {
      setView('orders', isAdmin() ? 'Pending' : '');
    });

    // Orders filter chips, search, date, sort, page size
    document.querySelectorAll('.chip[data-chip-status]').forEach((chip) => {
      chip.addEventListener('click', () => {
        setView('orders', chip.dataset.chipStatus || '');
      });
    });

    $('orders-search').addEventListener('input', () => {
      window.clearTimeout(state.searchTimer);
      state.searchTimer = window.setTimeout(() => {
        const q = $('orders-search').value;
        state.filters.search = q;
        state.filters.page = 1;
        $('global-search').value = q;
        syncOrdersHeaderAndClear();
        loadOrders();
      }, 300);
    });

    $('orders-date-filter').addEventListener('change', () => {
      state.filters.dateRange = $('orders-date-filter').value;
      state.filters.page = 1;
      syncOrdersHeaderAndClear();
      loadOrders();
    });

    $('orders-sort-select').addEventListener('change', () => {
      state.filters.sort = $('orders-sort-select').value || 'newest';
      state.filters.page = 1;
      syncOrdersHeaderAndClear();
      loadOrders();
    });

    $('orders-limit-select').addEventListener('change', () => {
      const limit = Number($('orders-limit-select').value) || 10;
      state.filters.limit = limit;
      state.filters.page = 1;
      savePageSize(limit);
      $('pref-page-size').value = String(limit);
      loadOrders();
    });

    $('btn-clear-filters').addEventListener('click', clearOrderFilters);
    $('btn-orders-refresh').addEventListener('click', loadOrders);
    $('btn-customers-refresh').addEventListener('click', loadGroupedCustomers);
    $('btn-check-health').addEventListener('click', checkServiceHealth);

    $('pref-page-size').addEventListener('change', () => {
      const limit = Number($('pref-page-size').value) || 10;
      state.filters.limit = limit;
      state.filters.page = 1;
      savePageSize(limit);
      $('orders-limit-select').value = String(limit);
      showToast(`Default rows per page set to ${limit}.`, 'success');
    });

    // Pagination
    $('btn-prev').addEventListener('click', () => {
      if (state.currentPage > 1) {
        state.filters.page = state.currentPage - 1;
        loadOrders();
      }
    });
    $('btn-next').addEventListener('click', () => {
      if (state.currentPage < state.totalPages) {
        state.filters.page = state.currentPage + 1;
        loadOrders();
      }
    });

    // Full-page Order Details actions
    $('btn-detail-back').addEventListener('click', () => {
      const target = state.prevView === 'dashboard' || state.prevView === 'customers' ? state.prevView : 'orders';
      setView(target);
    });
    $('btn-detail-retry').addEventListener('click', () => {
      if (state.detailOrderId) openOrderDetailPage(state.detailOrderId);
    });
    $('btn-detail-edit').addEventListener('click', () => {
      if (state.detailOrder) openEditModal(state.detailOrder);
    });
    $('btn-detail-delete').addEventListener('click', () => {
      if (state.detailOrder) openDeleteModal(state.detailOrder);
    });
    $('btn-detail-confirm').addEventListener('click', () => {
      if (state.detailOrder) updateOrderStatus(state.detailOrder._id, 'Active');
    });
    $('btn-detail-hold').addEventListener('click', () => {
      if (state.detailOrder) updateOrderStatus(state.detailOrder._id, 'Suspended');
    });
    $('btn-detail-pending').addEventListener('click', () => {
      if (state.detailOrder) updateOrderStatus(state.detailOrder._id, 'Pending');
    });

    // Delegated actions
    $('recent-tbody').addEventListener('click', handleActionClick);
    $('orders-tbody').addEventListener('click', handleActionClick);
    $('dash-side-body').addEventListener('click', handleActionClick);
    $('customers-group-tbody').addEventListener('click', handleActionClick);

    // Order modal
    $('f-code').addEventListener('input', () => {
      if (!state.editingOrder) {
        const s = $('f-code').selectionStart;
        const e = $('f-code').selectionEnd;
        $('f-code').value = $('f-code').value.toUpperCase();
        if (typeof s === 'number' && typeof e === 'number') $('f-code').setSelectionRange(s, e);
      }
    });
    ['f-product', 'f-qty', 'f-size', 'f-address', 'f-extra-note'].forEach((id) => {
      $(id).addEventListener('input', updateNotesCounter);
    });
    $('form-order').addEventListener('submit', handleOrderSubmit);

    const closeForm = () => {
      $('modal-order').classList.add('hidden');
      state.editingOrder = null;
    };
    $('btn-close-form').addEventListener('click', closeForm);
    $('btn-cancel-form').addEventListener('click', closeForm);
    $('modal-order').addEventListener('click', (e) => {
      if (e.target === $('modal-order')) closeForm();
    });

    // Delete modal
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

    // Keyboard accessibility
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeDelete();
        closeForm();
        closeAccountMenu();
        closeMobileSidebar();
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
