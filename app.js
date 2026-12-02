'use strict';

// ---------- Helpers ----------
const PAGE_SIZE = 5;
const GROUP_PAGE_SIZE = 5;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '');
const parseInterests = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);

function storeGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function storeSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* storage unavailable */ }
}
function storeRemove(key) {
  try { localStorage.removeItem(key); } catch (e) { /* storage unavailable */ }
}

// ---------- State ----------
const state = {
  token: storeGet('token'),
  user: null,
  pages: { notes: 1, groups: 1, userPosts: 1, adminUsers: 1, adminNotes: 1 },
  notes: new Map(),
  adminUsers: new Map(),
  editingNoteId: null,
  editingUserId: null,
  viewedUser: null,
};

// ---------- Messages ----------
let msgTimer;
let waking = false;

function showMsg(text, isError = false, sticky = false) {
  const el = $('#msg');
  el.textContent = text;
  el.className = isError ? 'error' : 'ok';
  el.hidden = false;
  clearTimeout(msgTimer);
  if (!isError && !sticky) msgTimer = setTimeout(clearMsg, 4000);
}

function clearMsg() {
  const el = $('#msg');
  el.hidden = true;
  el.textContent = '';
}

// Wakes up the backend (it may be idle) and tells the visitor if it takes a while.
async function pingServer() {
  const timer = setTimeout(() => {
    waking = true;
    showMsg('Waking up the server. The first request can take up to a minute.', false, true);
  }, 1500);
  try {
    await fetch(`${API_BASE_URL}/health`);
  } catch (e) {
    /* the next real request will report the problem */
  } finally {
    clearTimeout(timer);
    if (waking) {
      waking = false;
      clearMsg();
    }
  }
}

// ---------- API ----------
async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new Error('Cannot reach the server. If it was idle, wait a few seconds and try again.');
  }

  let data = null;
  try { data = await res.json(); } catch (e) { /* empty or non-JSON body */ }

  if (!res.ok) {
    const isAuthCall = path.startsWith('/auth/login') || path.startsWith('/auth/register');
    if (res.status === 401 && state.token && !isAuthCall) {
      logout();
      throw new Error('Your session has expired. Please log in again.');
    }
    throw new Error((data && data.error) || `Request failed (${res.status}).`);
  }
  return data;
}

async function fetchMe() {
  const me = await api('/auth/me');
  return me.user || me;
}

async function withBusy(root, fn) {
  const buttons = $$('button', root);
  buttons.forEach((b) => { b.disabled = true; });
  try {
    return await fn();
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
  }
}

function pagerHtml(key, meta) {
  if (!meta) return '';
  if (meta.totalPages <= 1) return `<p class="muted">${meta.total} total</p>`;
  return `<div class="pager">
    <button type="button" data-page-key="${key}" data-page="${meta.page - 1}" ${meta.page <= 1 ? 'disabled' : ''}>Previous</button>
    <span>Page ${meta.page} of ${meta.totalPages} (${meta.total} total)</span>
    <button type="button" data-page-key="${key}" data-page="${meta.page + 1}" ${meta.page >= meta.totalPages ? 'disabled' : ''}>Next</button>
  </div>`;
}

// ---------- Session and views ----------
function renderWho() {
  $('#who').textContent = `${state.user.name} (${state.user.role})`;
  $('#whoami').hidden = false;
  $('#admin-tab-btn').hidden = state.user.role !== 'admin';
}

function showAuth() {
  $('#auth-view').hidden = false;
  $('#app-view').hidden = true;
  $('#whoami').hidden = true;
}

function showApp() {
  $('#auth-view').hidden = true;
  $('#app-view').hidden = false;
  renderWho();
  setTab('notes');
}

function setSession(token, user) {
  state.token = token;
  state.user = user;
  storeSet('token', token);
  showApp();
}

function logout() {
  state.token = null;
  state.user = null;
  state.viewedUser = null;
  storeRemove('token');
  resetNoteForm();
  resetUserForm();
  showAuth();
}

function setTab(tab) {
  $$('#tabs button').forEach((b) => {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $$('section.panel').forEach((p) => { p.hidden = p.id !== `tab-${tab}`; });
  if (tab === 'notes') loadNotes();
  if (tab === 'community') { loadGroups(); loadUserPosts(); }
  if (tab === 'admin') { loadAdminUsers(); loadAdminNotes(); }
}

// ---------- Notes ----------
function noteHtml(n) {
  return `<article class="card">
    <h3>${esc(n.title)}</h3>
    <p class="body">${esc(n.content)}</p>
    <p class="muted">${esc(fmtDate(n.createdAt))}</p>
    <div class="row">
      <button type="button" data-action="edit-note" data-id="${esc(n._id)}">Edit</button>
      <button type="button" class="danger" data-action="delete-note" data-id="${esc(n._id)}">Delete</button>
    </div>
  </article>`;
}

async function loadNotes() {
  const box = $('#notes-list');
  try {
    const { data, meta } = await api(`/notes?page=${state.pages.notes}&limit=${PAGE_SIZE}`);
    if (data.length === 0 && meta.page > 1) {
      state.pages.notes = Math.max(meta.totalPages, 1);
      return loadNotes();
    }
    state.notes = new Map(data.map((n) => [n._id, n]));
    box.innerHTML = data.length ? data.map(noteHtml).join('') : '<p class="muted">No notes yet. Add your first note above.</p>';
    $('#notes-pager').innerHTML = pagerHtml('notes', meta);
  } catch (e) {
    showMsg(e.message, true);
  }
}

function resetNoteForm() {
  state.editingNoteId = null;
  $('#note-form').reset();
  $('#note-form-title').textContent = 'New note';
  $('#note-submit').textContent = 'Add note';
  $('#note-cancel').hidden = true;
}

$('#note-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { title: $('#note-title').value.trim(), content: $('#note-content').value.trim() };
  await withBusy(e.target, async () => {
    try {
      if (state.editingNoteId) {
        await api(`/notes/${state.editingNoteId}`, { method: 'PATCH', body });
        showMsg('Note saved.');
      } else {
        await api('/notes', { method: 'POST', body });
        showMsg('Note added.');
        state.pages.notes = 1;
      }
      resetNoteForm();
      await loadNotes();
    } catch (err) {
      showMsg(err.message, true);
    }
  });
});

// ---------- Community: groups, posts ----------
async function loadGroups() {
  const box = $('#groups-list');
  try {
    const { data, meta } = await api(`/users/grouped-by-interests?page=${state.pages.groups}&limit=${GROUP_PAGE_SIZE}`);
    if (data.length === 0 && meta.page > 1) {
      state.pages.groups = Math.max(meta.totalPages, 1);
      return loadGroups();
    }
    box.innerHTML = data.length
      ? data.map((g) => `<article class="card">
          <h3>${esc(g.interest)} <span class="muted">(${g.count} ${g.count === 1 ? 'user' : 'users'})</span></h3>
          <div class="chips">${g.users.map((u) => `<button type="button" class="chip" data-action="view-posts" data-id="${esc(u._id)}" data-name="${esc(u.name)}">${esc(u.name)}</button>`).join('')}</div>
          ${g.count > g.users.length ? `<p class="muted">Showing ${g.users.length} of ${g.count} users.</p>` : ''}
        </article>`).join('')
      : '<p class="muted">No interests yet. Register a user with interests to see groups here.</p>';
    $('#groups-pager').innerHTML = pagerHtml('groups', meta);
  } catch (e) {
    showMsg(e.message, true);
  }
}

async function loadUserPosts() {
  const box = $('#user-posts');
  const viewed = state.viewedUser;
  if (!viewed) {
    $('#user-posts-title').textContent = 'Posts';
    box.innerHTML = '<p class="muted">Select a user above, or choose "View my posts", to read posts here.</p>';
    $('#user-posts-pager').innerHTML = '';
    return;
  }
  try {
    const res = await api(`/users/${encodeURIComponent(viewed.id)}/posts?page=${state.pages.userPosts}&limit=${PAGE_SIZE}`);
    if (res.data.length === 0 && res.meta.page > 1) {
      state.pages.userPosts = Math.max(res.meta.totalPages, 1);
      return loadUserPosts();
    }
    $('#user-posts-title').textContent = `Posts by ${res.user.name}`;
    box.innerHTML = res.data.length
      ? res.data.map((p) => `<article class="card"><p class="body">${esc(p.content)}</p><p class="muted">${esc(fmtDate(p.createdAt))}</p></article>`).join('')
      : '<p class="muted">This user has no posts yet.</p>';
    $('#user-posts-pager').innerHTML = pagerHtml('userPosts', res.meta);
  } catch (e) {
    showMsg(e.message, true);
  }
}

$('#post-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await withBusy(e.target, async () => {
    try {
      await api('/posts', { method: 'POST', body: { content: $('#post-content').value.trim() } });
      $('#post-form').reset();
      showMsg('Post published.');
      if (state.viewedUser && state.viewedUser.id === state.user._id) {
        state.pages.userPosts = 1;
        await loadUserPosts();
      }
    } catch (err) {
      showMsg(err.message, true);
    }
  });
});

// ---------- Admin ----------
function userRowHtml(u) {
  const isSelf = u._id === state.user._id;
  return `<tr>
    <td>${esc(u.name)}</td>
    <td>${esc(u.email)}</td>
    <td>${esc(u.role)}</td>
    <td>${esc((u.interests || []).join(', '))}</td>
    <td><div class="row">
      <button type="button" data-action="edit-user" data-id="${esc(u._id)}">Edit</button>
      <button type="button" class="danger" data-action="delete-user" data-id="${esc(u._id)}" ${isSelf ? 'disabled title="You cannot delete your own account"' : ''}>Delete</button>
    </div></td>
  </tr>`;
}

async function loadAdminUsers() {
  const box = $('#admin-users');
  try {
    const { data, meta } = await api(`/admin/users?page=${state.pages.adminUsers}&limit=${PAGE_SIZE}`);
    if (data.length === 0 && meta.page > 1) {
      state.pages.adminUsers = Math.max(meta.totalPages, 1);
      return loadAdminUsers();
    }
    state.adminUsers = new Map(data.map((u) => [u._id, u]));
    box.innerHTML = data.length
      ? `<div class="scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Interests</th><th>Actions</th></tr></thead><tbody>${data.map(userRowHtml).join('')}</tbody></table></div>`
      : '<p class="muted">No users.</p>';
    $('#admin-users-pager').innerHTML = pagerHtml('adminUsers', meta);
  } catch (e) {
    showMsg(e.message, true);
  }
}

async function loadAdminNotes() {
  const box = $('#admin-notes');
  try {
    const { data, meta } = await api(`/admin/notes?page=${state.pages.adminNotes}&limit=${PAGE_SIZE}`);
    if (data.length === 0 && meta.page > 1) {
      state.pages.adminNotes = Math.max(meta.totalPages, 1);
      return loadAdminNotes();
    }
    box.innerHTML = data.length
      ? `<div class="scroll"><table><thead><tr><th>Title</th><th>Owner</th><th>Content</th><th>Created</th></tr></thead><tbody>${data.map((n) => `<tr>
          <td>${esc(n.title)}</td>
          <td>${esc(n.owner ? n.owner.name : 'Unknown')}<br><span class="muted">${esc(n.owner ? n.owner.email : '')}</span></td>
          <td>${esc(n.content.length > 80 ? `${n.content.slice(0, 80)}...` : n.content)}</td>
          <td>${esc(fmtDate(n.createdAt))}</td>
        </tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">No notes yet.</p>';
    $('#admin-notes-pager').innerHTML = pagerHtml('adminNotes', meta);
  } catch (e) {
    showMsg(e.message, true);
  }
}

function resetUserForm() {
  state.editingUserId = null;
  $('#user-form').reset();
  $('#user-form-title').textContent = 'Add user';
  $('#user-submit').textContent = 'Add user';
  $('#u-password-label').textContent = 'Password (8 to 72 characters)';
  $('#u-role').disabled = false;
  $('#user-cancel').hidden = true;
}

$('#user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {
    name: $('#u-name').value.trim(),
    email: $('#u-email').value.trim(),
    interests: parseInterests($('#u-interests').value),
  };
  const password = $('#u-password').value;
  if (password) body.password = password;

  await withBusy(e.target, async () => {
    try {
      if (state.editingUserId) {
        const editingSelf = state.editingUserId === state.user._id;
        if (!editingSelf) body.role = $('#u-role').value; // the server blocks changing your own role
        await api(`/admin/users/${state.editingUserId}`, { method: 'PATCH', body });
        if (editingSelf) {
          state.user = await fetchMe();
          renderWho();
        }
        showMsg('User saved.');
      } else {
        if (!password) throw new Error('A password is required for a new user.');
        body.role = $('#u-role').value;
        await api('/admin/users', { method: 'POST', body });
        state.pages.adminUsers = 1;
        showMsg('User added.');
      }
      resetUserForm();
      await loadAdminUsers();
    } catch (err) {
      showMsg(err.message, true);
    }
  });
});

// ---------- Auth forms ----------
async function login(email, password) {
  const data = await api('/auth/login', { method: 'POST', body: { email, password } });
  setSession(data.token, data.user);
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await withBusy(e.target, async () => {
    try {
      await login($('#login-email').value.trim(), $('#login-password').value);
      $('#login-form').reset();
      clearMsg();
    } catch (err) {
      showMsg(err.message, true);
    }
  });
});

$('#register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = {
    name: $('#reg-name').value.trim(),
    email: $('#reg-email').value.trim(),
    password: $('#reg-password').value,
    interests: parseInterests($('#reg-interests').value),
  };
  await withBusy(e.target, async () => {
    try {
      const data = await api('/auth/register', { method: 'POST', body });
      $('#register-form').reset();
      setSession(data.token, data.user);
      showMsg('Account created. Welcome!');
    } catch (err) {
      showMsg(err.message, true);
    }
  });
});

$('#logout').addEventListener('click', () => {
  logout();
  showMsg('You are logged out.');
});

// ---------- Click handling (tabs, pagers, row actions, demo buttons) ----------
const loaders = {
  notes: loadNotes,
  groups: loadGroups,
  userPosts: loadUserPosts,
  adminUsers: loadAdminUsers,
  adminNotes: loadAdminNotes,
};

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.tab) return setTab(btn.dataset.tab);

  if (btn.dataset.pageKey) {
    state.pages[btn.dataset.pageKey] = Number(btn.dataset.page);
    return loaders[btn.dataset.pageKey]();
  }

  if (btn.dataset.demo) {
    const account = DEMO_ACCOUNTS[btn.dataset.demo];
    return withBusy($('#demo'), async () => {
      try {
        await login(account.email, account.password);
        clearMsg();
      } catch (err) {
        showMsg(err.message, true);
      }
    });
  }

  const id = btn.dataset.id;
  switch (btn.dataset.action) {
    case 'edit-note': {
      const note = state.notes.get(id);
      if (!note) return;
      state.editingNoteId = id;
      $('#note-title').value = note.title;
      $('#note-content').value = note.content;
      $('#note-form-title').textContent = 'Edit note';
      $('#note-submit').textContent = 'Save changes';
      $('#note-cancel').hidden = false;
      $('#note-title').focus();
      break;
    }
    case 'cancel-note-edit':
      resetNoteForm();
      break;
    case 'delete-note':
      if (!confirm('Delete this note?')) return;
      try {
        await api(`/notes/${id}`, { method: 'DELETE' });
        showMsg('Note deleted.');
        if (state.editingNoteId === id) resetNoteForm();
        await loadNotes();
      } catch (err) {
        showMsg(err.message, true);
      }
      break;
    case 'view-posts':
      state.viewedUser = { id, name: btn.dataset.name };
      state.pages.userPosts = 1;
      await loadUserPosts();
      $('#user-posts-title').scrollIntoView();
      break;
    case 'view-my-posts':
      state.viewedUser = { id: state.user._id, name: state.user.name };
      state.pages.userPosts = 1;
      await loadUserPosts();
      $('#user-posts-title').scrollIntoView();
      break;
    case 'edit-user': {
      const user = state.adminUsers.get(id);
      if (!user) return;
      state.editingUserId = id;
      $('#u-name').value = user.name;
      $('#u-email').value = user.email;
      $('#u-role').value = user.role;
      $('#u-role').disabled = id === state.user._id; // cannot change your own role
      $('#u-interests').value = (user.interests || []).join(', ');
      $('#u-password').value = '';
      $('#u-password-label').textContent = 'New password (leave blank to keep the current one)';
      $('#user-form-title').textContent = 'Edit user';
      $('#user-submit').textContent = 'Save user';
      $('#user-cancel').hidden = false;
      $('#u-name').focus();
      break;
    }
    case 'cancel-user-edit':
      resetUserForm();
      break;
    case 'delete-user':
      if (!confirm('Delete this user and all of their notes and posts?')) return;
      try {
        await api(`/admin/users/${id}`, { method: 'DELETE' });
        showMsg('User deleted.');
        if (state.editingUserId === id) resetUserForm();
        await Promise.all([loadAdminUsers(), loadAdminNotes()]);
      } catch (err) {
        showMsg(err.message, true);
      }
      break;
    default:
      break;
  }
});

// ---------- Start ----------
async function boot() {
  $('#demo-admin-cred').textContent = `${DEMO_ACCOUNTS.admin.email} / ${DEMO_ACCOUNTS.admin.password}`;
  $('#demo-user-cred').textContent = `${DEMO_ACCOUNTS.user.email} / ${DEMO_ACCOUNTS.user.password}`;
  pingServer();

  if (!state.token) {
    showAuth();
    return;
  }
  try {
    state.user = await fetchMe();
    showApp();
  } catch (err) {
    showAuth();
    showMsg(err.message, true);
  }
}

boot();
