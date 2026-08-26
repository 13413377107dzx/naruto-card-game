// ============= 全局状态 =============
let authToken = localStorage.getItem('naruto_token');
let currentUser = null;
const API_BASE = '';

// ============= API 请求 =============
async function api(url, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  const res = await fetch(API_BASE + url, { ...options, headers });
  return res.json();
}

// ============= 页面切换 =============
function showPage(pageId) {
  document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
  document.getElementById(pageId).style.display = 'block';
}

function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelector(`.tab-btn[onclick="switchTab('${tab}')"]`).classList.add('active');
  document.getElementById(`tab-${tab}`).classList.add('active');
  if (tab === 'device') { refreshDevices(); refreshSaves(); loadPendingGold(); }
  if (tab === 'account') loadAccountInfo();
}

function switchAuthTab(tab) {
  document.querySelectorAll('.auth-tab').forEach(b => b.classList.remove('active'));
  document.querySelector(`.auth-tab[onclick="switchAuthTab('${tab}')"]`).classList.add('active');
  document.getElementById('login-form').style.display = tab === 'login' ? 'flex' : 'none';
  document.getElementById('register-form').style.display = tab === 'register' ? 'flex' : 'none';
  document.getElementById('auth-error').textContent = '';
}

// ============= 认证 =============
async function handleLogin() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const errEl = document.getElementById('auth-error');
  if (!username || !password) { errEl.textContent = '请填写用户名和密码'; return; }
  try {
    const res = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    if (res.error) { errEl.textContent = res.error; return; }
    authToken = res.token;
    localStorage.setItem('naruto_token', authToken);
    currentUser = res.username;
    showMainPage();
  } catch (e) { errEl.textContent = '网络错误，请重试'; }
}

async function handleRegister() {
  const username = document.getElementById('reg-username').value.trim();
  const password = document.getElementById('reg-password').value;
  const password2 = document.getElementById('reg-password2').value;
  const errEl = document.getElementById('auth-error');
  if (!username || !password) { errEl.textContent = '请填写用户名和密码'; return; }
  if (password !== password2) { errEl.textContent = '两次密码不一致'; return; }
  if (username.length < 3) { errEl.textContent = '用户名至少3位'; return; }
  if (password.length < 6) { errEl.textContent = '密码至少6位'; return; }
  try {
    const res = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username, password }) });
    if (res.error) { errEl.textContent = res.error; return; }
    authToken = res.token;
    localStorage.setItem('naruto_token', authToken);
    currentUser = res.username;
    showMainPage();
  } catch (e) { errEl.textContent = '网络错误，请重试'; }
}

function handleLogout() {
  localStorage.removeItem('naruto_token');
  authToken = null;
  currentUser = null;
  showPage('auth-page');
}

function showMainPage() {
  showPage('main-page');
  document.getElementById('header-username').textContent = currentUser;
  switchTab('leaderboard');
}

// ============= 设备管理 =============
async function refreshDevices() {
  const list = document.getElementById('device-list');
  try {
    const res = await api('/api/devices');
    if (res.length === 0) {
      list.innerHTML = '<p class="placeholder-text">暂无已连接设备</p>';
      return;
    }
    list.innerHTML = res.map(d => `
      <div class="device-item">
        <div>
          <div class="name">${d.device_name}</div>
          <div class="time">最后同步: ${d.last_sync || '从未'}</div>
        </div>
        <div class="actions">
          <button class="small-btn" onclick="pushSaveToDevice('${d.device_id}')">下发存档</button>
        </div>
      </div>`).join('');
  } catch (e) { list.innerHTML = '<p class="placeholder-text">加载失败</p>'; }
}

async function pushSaveToDevice(deviceId) {
  try {
    const res = await api('/api/devices/push-save', { method: 'POST', body: JSON.stringify({ deviceId }) });
    if (res.error) { alert(res.error); return; }
    alert('存档已下发到设备');
  } catch (e) { alert('操作失败'); }
}

async function refreshSaves() {
  const list = document.getElementById('save-list');
  try {
    const res = await api('/api/sync/saves');
    if (res.length === 0) {
      list.innerHTML = '<p class="placeholder-text">暂无存档</p>';
      return;
    }
    list.innerHTML = res.map(s => `
      <div class="save-item">
        <div>
          <div class="name">设备: ${s.device_id || '未知'}</div>
          <div class="time">更新: ${s.updated_at}</div>
        </div>
      </div>`).join('');
  } catch (e) { list.innerHTML = '<p class="placeholder-text">加载失败</p>'; }
}

async function loadPendingGold() {
  try {
    const res = await api('/api/gold/pending');
    const unclaimed = (res.amount || 0) - (res.claimed || 0);
    document.getElementById('pending-gold-info').textContent = `待领取金币: ${unclaimed}`;
  } catch (e) {}
}

async function pushGold() {
  try {
    const res = await api('/api/gold/push', { method: 'POST' });
    if (res.error) { alert(res.error); return; }
    alert(res.message);
    loadPendingGold();
  } catch (e) { alert('推送失败'); }
}

// ============= 账号 =============
async function loadAccountInfo() {
  try {
    const res = await api('/api/auth/profile');
    document.getElementById('account-username').textContent = `用户名: ${res.username}`;
    document.getElementById('account-aifadian').textContent = `爱发电账号: ${res.aifadian_account || '未绑定'}`;
  } catch (e) {}
}

function showBindAifadian() {
  document.getElementById('bind-aifadian-form').style.display = 'block';
}

async function bindAifadian() {
  const account = document.getElementById('aifadian-account').value.trim();
  const token = document.getElementById('aifadian-token').value.trim();
  if (!account) { alert('请输入爱发电账号'); return; }
  try {
    const res = await api('/api/auth/bind-aifadian', { method: 'POST', body: JSON.stringify({ aifadianAccount: account, aifadianToken: token }) });
    if (res.error) { alert(res.error); return; }
    alert('绑定成功');
    loadAccountInfo();
  } catch (e) { alert('绑定失败'); }
}

async function checkAifadianOrders() {
  try {
    const res = await api('/api/aifadian/check', { method: 'POST' });
    if (res.error) { alert(res.error); return; }
    alert('订单检查完成，共 ' + (res.orders ? res.orders.length : 0) + ' 条记录');
  } catch (e) { alert('检查失败'); }
}

// ============= 初始化 =============
(function init() {
  if (authToken) {
    api('/api/auth/profile').then(res => {
      if (res.username) {
        currentUser = res.username;
        showMainPage();
      } else {
        showPage('auth-page');
      }
    }).catch(() => showPage('auth-page'));
  } else {
    showPage('auth-page');
  }
})();