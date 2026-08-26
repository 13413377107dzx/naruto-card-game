const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const https = require('https');

// ============= 配置 =============
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'naruto_card_game_secret_2024';
const AIFADIAN_USER_ID = '9178B';
const AIFADIAN_TOKEN = process.env.AIFADIAN_TOKEN || '';
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'naruto_app.db');

// ============= sql.js 数据库封装（兼容 better-sqlite3 API） =============
class Database {
  constructor(sqlDb) {
    this._db = sqlDb;
  }

  prepare(sql) {
    const self = this;
    return {
      get(...params) {
        const stmt = self._db.prepare(sql);
        if (params.length > 0) stmt.bind(params);
        let row = undefined;
        if (stmt.step()) {
          row = stmt.getAsObject();
        }
        stmt.free();
        return row;
      },
      all(...params) {
        const stmt = self._db.prepare(sql);
        if (params.length > 0) stmt.bind(params);
        const rows = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        stmt.free();
        return rows;
      },
      run(...params) {
        self._db.run(sql, params);
        const result = self._db.exec('SELECT last_insert_rowid() as id');
        const lastInsertRowid = (result.length > 0 && result[0].values.length > 0)
          ? result[0].values[0][0] : 0;
        const changes = self._db.getRowsModified();
        self._save();
        return { lastInsertRowid, changes };
      }
    };
  }

  exec(sql) {
    this._db.exec(sql);
    this._save();
  }

  _save() {
    try {
      const data = this._db.export();
      fs.writeFileSync(DB_PATH, Buffer.from(data));
    } catch (e) {
      console.error('数据库保存失败:', e.message);
    }
  }
}

// ============= 应用初始化 =============
const app = express();
app.use(cors());
app.use(bodyParser.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 全局数据库引用，在 initDatabase 中赋值
let db;

// ============= 数据库初始化 =============
async function initDatabase() {
  const SQL = await initSqlJs();

  let sqlDb;
  if (fs.existsSync(DB_PATH)) {
    console.log(`加载已有数据库: ${DB_PATH}`);
    const fileBuffer = fs.readFileSync(DB_PATH);
    sqlDb = new SQL.Database(fileBuffer);
  } else {
    console.log(`创建新数据库: ${DB_PATH}`);
    sqlDb = new SQL.Database();
  }

  db = new Database(sqlDb);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      aifadian_account TEXT,
      aifadian_token TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS game_saves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      device_id TEXT,
      save_data TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS connected_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      device_name TEXT NOT NULL,
      device_id TEXT NOT NULL,
      last_sync DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS pending_gold (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount INTEGER NOT NULL DEFAULT 0,
      claimed INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS recharge_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      order_id TEXT UNIQUE,
      amount REAL,
      gold_amount INTEGER,
      item_id TEXT,
      status TEXT DEFAULT 'pending',
      raw_data TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
  `);

  console.log('数据库初始化完成');
}

// ============= JWT 认证中间件 =============
function authMiddleware(req, res, next) {
  const token = req.headers['authorization'];
  if (!token) return res.status(401).json({ error: '未登录' });
  try {
    const decoded = jwt.verify(token.replace('Bearer ', ''), JWT_SECRET);
    req.userId = decoded.userId;
    req.username = decoded.username;
    next();
  } catch (e) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
}

// ============= 爱发电API调用 =============
function aifadianRequest(endpoint) {
  return new Promise((resolve, reject) => {
    const url = `https://ifdian.net/api/v1/${endpoint}`;
    https.get(url, {
      headers: {
        'User-Agent': 'NarutoCardGame/1.0',
        'Authorization': `Bearer ${AIFADIAN_TOKEN}`
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

// 检查爱发电赞助者订单
async function checkAifadianSponsors(userId) {
  try {
    const response = await aifadianRequest(`sponsor/${AIFADIAN_USER_ID}/orders?page=1&per_page=50`);
    if (response && response.data && response.data.list) {
      for (const order of response.data.list) {
        const existing = db.prepare('SELECT id FROM recharge_orders WHERE order_id = ?').get(order.order_id);
        if (!existing) {
          const goldAmount = Math.floor((order.amount || 0) * 100);
          db.prepare(`
            INSERT INTO recharge_orders (user_id, order_id, amount, gold_amount, item_id, status, raw_data)
            VALUES (?, ?, ?, ?, ?, 'completed', ?)
          `).run(userId, order.order_id, order.amount, goldAmount, order.item_id || '', JSON.stringify(order));
          db.prepare('UPDATE pending_gold SET amount = amount + ? WHERE user_id = ?').run(goldAmount, userId);
        }
      }
      return { success: true, message: '订单同步完成' };
    }
    return { success: true, message: '暂无新订单' };
  } catch (e) {
    return { success: false, error: '爱发电API调用失败: ' + e.message };
  }
}

// ============= 用户认证 API =============

// 注册
app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });
  if (username.length < 3 || password.length < 6) return res.status(400).json({ error: '用户名至少3位，密码至少6位' });

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) return res.status(400).json({ error: '用户名已存在' });

  const hashedPassword = bcrypt.hashSync(password, 10);
  const result = db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run(username, hashedPassword);
  db.prepare('INSERT INTO pending_gold (user_id, amount) VALUES (?, 0)').run(result.lastInsertRowid);

  const token = jwt.sign({ userId: result.lastInsertRowid, username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ success: true, token, username, userId: result.lastInsertRowid });
});

// 登录
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) return res.status(400).json({ error: '用户名或密码错误' });

  const valid = bcrypt.compareSync(password, user.password);
  if (!valid) return res.status(400).json({ error: '用户名或密码错误' });

  const token = jwt.sign({ userId: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ success: true, token, username: user.username, userId: user.id, aifadianAccount: user.aifadian_account });
});

// 获取用户信息
app.get('/api/auth/profile', authMiddleware, (req, res) => {
  const user = db.prepare('SELECT id, username, aifadian_account, aifadian_token, created_at FROM users WHERE id = ?').get(req.userId);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  res.json({ ...user, aifadian_token: user.aifadian_token ? '***' : null });
});

// 绑定爱发电账号
app.post('/api/auth/bind-aifadian', authMiddleware, (req, res) => {
  const { aifadianAccount, aifadianToken } = req.body;
  if (!aifadianAccount) return res.status(400).json({ error: '请输入爱发电账号' });
  db.prepare('UPDATE users SET aifadian_account = ?, aifadian_token = ? WHERE id = ?').run(aifadianAccount, aifadianToken || '', req.userId);
  res.json({ success: true, message: '爱发电账号绑定成功' });
});

// 退出登录
app.post('/api/auth/logout', authMiddleware, (req, res) => {
  res.json({ success: true, message: '已退出登录' });
});

// ============= 云存档 API =============

// 上传存档（手环→云端）
app.post('/api/sync/upload', authMiddleware, (req, res) => {
  const { deviceId, saveData } = req.body;
  if (!saveData) return res.status(400).json({ error: '存档数据不能为空' });

  const existing = db.prepare('SELECT id FROM game_saves WHERE user_id = ? AND device_id = ?').get(req.userId, deviceId || 'default');
  if (existing) {
    db.prepare('UPDATE game_saves SET save_data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(JSON.stringify(saveData), existing.id);
  } else {
    db.prepare('INSERT INTO game_saves (user_id, device_id, save_data) VALUES (?, ?, ?)').run(req.userId, deviceId || 'default', JSON.stringify(saveData));
  }

  if (deviceId) {
    const dev = db.prepare('SELECT id FROM connected_devices WHERE user_id = ? AND device_id = ?').get(req.userId, deviceId);
    if (dev) {
      db.prepare('UPDATE connected_devices SET last_sync = CURRENT_TIMESTAMP WHERE id = ?').run(dev.id);
    }
  }

  res.json({ success: true, message: '存档上传成功' });
});

// 下载存档（云端→手环/手机）
app.get('/api/sync/download', authMiddleware, (req, res) => {
  const { deviceId } = req.query;
  let save;
  if (deviceId) {
    save = db.prepare('SELECT * FROM game_saves WHERE user_id = ? AND device_id = ? ORDER BY updated_at DESC LIMIT 1').get(req.userId, deviceId);
  } else {
    save = db.prepare('SELECT * FROM game_saves WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1').get(req.userId);
  }
  if (!save) return res.status(404).json({ error: '未找到云端存档，请先上传' });
  res.json({ success: true, saveData: JSON.parse(save.save_data), updatedAt: save.updated_at, deviceId: save.device_id });
});

// 获取所有存档列表
app.get('/api/sync/saves', authMiddleware, (req, res) => {
  const saves = db.prepare('SELECT id, device_id, updated_at FROM game_saves WHERE user_id = ? ORDER BY updated_at DESC').all(req.userId);
  res.json(saves);
});

// 删除存档
app.delete('/api/sync/saves/:id', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM game_saves WHERE id = ? AND user_id = ?').run(req.params.id, req.userId);
  res.json({ success: true });
});

// ============= 设备管理 API =============

app.get('/api/devices', authMiddleware, (req, res) => {
  const devices = db.prepare('SELECT * FROM connected_devices WHERE user_id = ? ORDER BY last_sync DESC').all(req.userId);
  res.json(devices);
});

app.post('/api/devices/register', authMiddleware, (req, res) => {
  const { deviceName, deviceId } = req.body;
  if (!deviceName || !deviceId) return res.status(400).json({ error: '设备信息不完整' });
  const existing = db.prepare('SELECT id FROM connected_devices WHERE user_id = ? AND device_id = ?').get(req.userId, deviceId);
  if (existing) {
    db.prepare('UPDATE connected_devices SET device_name = ?, last_sync = CURRENT_TIMESTAMP WHERE id = ?').run(deviceName, existing.id);
  } else {
    db.prepare('INSERT INTO connected_devices (user_id, device_name, device_id) VALUES (?, ?, ?)').run(req.userId, deviceName, deviceId);
  }
  res.json({ success: true, message: '设备已注册' });
});

// 下发存档到手环
app.post('/api/devices/push-save', authMiddleware, (req, res) => {
  const { deviceId } = req.body;
  const save = db.prepare('SELECT * FROM game_saves WHERE user_id = ? AND device_id = ? ORDER BY updated_at DESC LIMIT 1').get(req.userId, deviceId);
  if (!save) return res.status(404).json({ error: '未找到该设备的存档' });
  res.json({ success: true, saveData: JSON.parse(save.save_data), message: '存档已准备下发，请在手环上点击"从手机下载存档"' });
});

// ============= 金币充值 API =============

// 获取待领取金币
app.get('/api/gold/pending', authMiddleware, (req, res) => {
  const gold = db.prepare('SELECT * FROM pending_gold WHERE user_id = ?').get(req.userId);
  res.json(gold || { amount: 0, claimed: 0 });
});

// 推送金币到手环
app.post('/api/gold/push', authMiddleware, (req, res) => {
  const gold = db.prepare('SELECT * FROM pending_gold WHERE user_id = ?').get(req.userId);
  if (!gold) return res.status(404).json({ error: '无待领取金币' });
  const unclaimed = gold.amount - gold.claimed;
  if (unclaimed <= 0) return res.status(400).json({ error: '没有待领取的金币' });

  db.prepare('UPDATE pending_gold SET claimed = amount WHERE user_id = ?').run(req.userId);
  res.json({ success: true, goldAmount: unclaimed, message: `已推送 ${unclaimed} 金币到手环` });
});

// 手动检查爱发电订单
app.post('/api/aifadian/check', authMiddleware, async (req, res) => {
  const user = db.prepare('SELECT aifadian_account, aifadian_token FROM users WHERE id = ?').get(req.userId);
  if (!user || !user.aifadian_account) return res.status(400).json({ error: '请先绑定爱发电账号' });

  const result = await checkAifadianSponsors(req.userId);
  if (result.success) {
    const gold = db.prepare('SELECT * FROM pending_gold WHERE user_id = ?').get(req.userId);
    const unclaimed = (gold ? gold.amount - gold.claimed : 0);
    res.json({ success: true, message: result.message, pendingGold: unclaimed, newGold: unclaimed > 0 });
  } else {
    res.status(500).json(result);
  }
});

// 获取充值订单历史
app.get('/api/aifadian/orders', authMiddleware, (req, res) => {
  const orders = db.prepare('SELECT id, order_id, amount, gold_amount, status, created_at FROM recharge_orders WHERE user_id = ? ORDER BY created_at DESC').all(req.userId);
  res.json(orders);
});

// ============= 排行榜 API =============
app.get('/api/leaderboard', (req, res) => {
  res.json({ message: '排行榜功能开发中，敬请期待', data: [] });
});

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString(), db: DB_PATH });
});

// ============= 前端 SPA 路由 =============
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ============= 启动服务器 =============
initDatabase().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`火影抽卡同步服务器运行在端口 ${PORT}`);
    console.log(`数据库路径: ${DB_PATH}`);
    console.log(`爱发电作者ID: ${AIFADIAN_USER_ID}`);
  });
}).catch(err => {
  console.error('数据库初始化失败:', err);
  process.exit(1);
});

// 优雅退出：保存数据库
process.on('SIGINT', () => {
  console.log('收到 SIGINT，保存数据库并退出...');
  if (db && db._db) {
    const data = db._db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
    console.log('数据库已保存');
  }
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('收到 SIGTERM，保存数据库并退出...');
  if (db && db._db) {
    const data = db._db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
    console.log('数据库已保存');
  }
  process.exit(0);
});