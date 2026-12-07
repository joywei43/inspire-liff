/**
 * INSPIRE 小魏JOY｜LINE 訂房・訂車系統
 * ------------------------------------------------------------
 * 兩個 LINE 官方帳號共用這一份程式（同一個 Webhook 網址）：
 *   ・客人帳號 @inspirekorea：會員登記、訂房、訂車、「我的預約」都在 LINE 彈窗（LIFF）裡完成
 *     彈窗頁面放在 GitHub Pages，透過這個網址的 API 讀寫資料
 *   ・小幫手帳號（例如 TEST）：通知你有新需求；你回覆訂房代號或「已經訂好了」，系統自動通知客人
 * 另有填單網頁，給你和助理直接建立訂房、查看所有紀錄。
 */

const TZ = 'Asia/Taipei';

// 試算表 ID（試算表網址 /d/ 和 /edit 中間那一段）。從試算表「擴充功能 → Apps Script」開的專案可以留空。
const SHEET_ID = '';

const CFG = {
  CHECKIN_TIME: '15:00',
  CHECKOUT_TIME: '11:00',
  TOWERS: ['輝映樓', '海洋樓'],          // 官網名稱：輝映樓 SUN TOWER、海洋樓 OCEAN TOWER（要加翠林樓就加進來）
  // 各樓可訂的房型（名稱照官網）
  ROOMS: {
    '輝映樓': ['豪華大床房', '豪華雙床房', '單間套房特大床', '輝映套房特大床', '輝映套房雙床', '迎仕柏套房特大床', '迎仕柏套房雙床', '輝映別墅 Villa'],
    '海洋樓': ['豪華大床房', '豪華雙床房', '海洋套房特大床', '海洋套房雙床', '迎仕柏套房特大床'],
  },
  MAX_ROOM_PEOPLE: 2,
  MAX_CAR_PAX: 10,
  NOTE_DEPART: '上車地點一律為 VIP LOBBY',
  TRASH_PASSPORT_AFTER_BIND: true,      // 護照照片只用來代辦會員卡，綁定完成後移到雲端硬碟垃圾桶
  NOTE_ARRIVE: '接機工作人員會舉著 INSPIRE 的牌子等候您',
  NOTE_VOIDED: '此筆訂單已取消，若非您本人申請，請聯繫公關小魏。',   // 已確認的訂單被取消時通知客人
  ACCOUNT_NAME: '韓國INSPIRE 小魏JOY',
  // 推播給小幫手的「Room Req / Car Req」文字（可直接複製貼到 Teams）
  REQ: {
    TEAM: 'Team China B',
    BILLING: 'BD Joy 900019',
    ROOM_POST: 'No',
    WAIVE_DEPOSIT: 'Yes',
    CONTACT: 'Joy Wei in Teams\nWhat\u2019s App',
    REMARK: 'Near Elevator',
    TIER: 'Royal',               // 「客人」工作表的 Casino Tier 有填就用那個
  },
  // 房型代號：樓 S=輝映 SUN / O=海洋 OCEAN
  ROOM_CODES: {
    '豪華大床房': 'DNK', '豪華雙床房': 'DNT',
    '輝映套房特大床': 'SNK', '輝映套房雙床': 'SNT', '海洋套房特大床': 'SNK', '海洋套房雙床': 'SNT',
    '單間套房特大床': 'SSK',
    '迎仕柏套房特大床': 'SIK', '迎仕柏套房雙床': 'SIT',
    '輝映別墅 Villa': 'VIL',
  },
};

const SHEETS = { CUST: '客人', ROOM: '訂房', CAR: '訂車', STAFF: '使用者', LOG: '紀錄', EVENT: '活動', AGENT: 'AGENT' };
const HEADERS = {
  '客人': ['LINE userId', 'LINE名稱', '會員ID', '中文姓名', '英文姓名', '狀態', '加入時間', '最後訊息', '備註',
          '登記狀態', '證件類型', '證件檔案', '登記時間', '綁定人', '綁定時間', '證件檔案ID', '通知訊息ID', '彈窗 userId', 'Casino Tier', '可訂房型', '後台備註', 'AGENT', '生日', '國籍'],
  '訂房': ['編號', '狀態', '訂房代號', '會員ID', '中文姓名', '英文姓名', '樓', '房型', '入住日期', '退房日期', '晚數', '人數',
           '來源', '處理人', '建立時間', '確認時間', 'LINE userId', '通知訊息ID', '備註', '改自'],
  '訂車': ['編號', '狀態', '類型', '會員ID', '中文姓名', '英文姓名', '航班', '航班時間', '上車時間', '人數',
           '來源', '處理人', '建立時間', '安排時間', 'LINE userId', '通知訊息ID', '備註', '訂車代號'],
  '使用者': ['名稱', '金鑰', '啟用', '建立時間', '小幫手 userId', '角色', '通知'],
  '紀錄': ['時間', '來源', '內容'],
  'AGENT': ['名稱', '金鑰', '啟用', '建立時間', '小幫手 userId', '備註'],
  '活動': ['顯示', '排序', '標題', '說明', '海報網址', '連結', '更新時間'],
};

const ST = {
  ROOM_PENDING: '待處理', ROOM_OK: '已確認',
  CAR_PENDING: '待安排', CAR_OK: '已安排',
  CANCELLED: '已取消', FAILED: '通知失敗',
};

const KW = {
  room: /^(我要訂房|訂房|預約訂房)$/,
  car: /^(我要訂車|訂車|接送|預約接送)$/,
  carArrive: /^(接機|我要接機)$/,
  carDepart: /^(送機|我要送機)$/,
  my: /^(我的預約|我的訂房|查詢訂房|訂房查詢|查詢預約|我的接送)$/,
  reg: /^(會員登記|修改資料|會員資料|修改會員資料)$/,
  about: /^(服務介紹|關於小魏|關於我們|帳號介紹|使用說明|專屬公關|認識小魏JOY)$/,
  event: /^(最新活動|近期活動|活動|latest events?)$/i,
  quit: /^(取消|算了|不用了|離開)$/,
};
const OK_WORDS = /^(已經?訂好了?|訂好了?|好了?|好的|ok|OK|Ok|已安排|安排好了?|done|搞定|完成)[!！。.~～]*$/;
const CANCEL_WORDS = /^(取消|無法安排|沒有了?|沒房|訂不到|不行)$/;

const C = {
  plum: '#2B1B3D', gold: '#C9A45C', goldSoft: '#F6F1E7', goldText: '#8A6F3A',
  ink: '#1F1A24', mute: '#8A8494', grey: '#5B5560', ok: '#2F7D4F', warnBg: '#FFF4D6', warn: '#7A5600',
};

/* ============================================================
 * 試算表選單
 * ============================================================ */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('LINE 訂房後台')
    .addItem('① 初始化工作表', 'setupSheets')
    .addItem('② 設定 LINE 金鑰與網址', 'setupKeys')
    .addItem('③ 新增使用者（填單連結＋小幫手綁定碼）', 'addStaff')
    .addSeparator()
    .addItem('查看所有填單連結', 'listStaffLinks')
    .addItem('重新產生小幫手綁定碼', 'newBindCode')
    .addItem('測試 LINE 連線', 'testLine')
    .addToUi();
}

/* ----- 不管是從試算表選單或從 Apps Script 編輯器執行都能用 ----- */
function ui_() { try { return SpreadsheetApp.getUi(); } catch (_) { return null; } }
function notify_(msg) { const ui = ui_(); if (ui) ui.alert(msg); console.log(msg); return msg; }

/**
 * 從 Apps Script 編輯器直接執行（上方選函式 → 執行）。結果看下方「執行記錄」。
 *   初始化            建立工作表（第一次）
 *   測試連線          檢查兩個 LINE 帳號的金鑰
 *   新增使用者_小魏    產生小魏的填單網址與小幫手綁定碼
 *   新增使用者_助理    產生助理的填單網址與小幫手綁定碼
 *   查看填單連結       列出所有人的填單網址
 * LINE 金鑰、網址等設定放在「專案設定 → 指令碼屬性」：
 *   LINE_TOKEN（客人帳號）、HELPER_TOKEN（小幫手）、WEBAPP_URL、LIFF_ID
 */
function 初始化() { setupSheets(); }
function 測試連線() { testLine(); }
function 新增使用者_小魏() { addStaffNamed_('小魏'); }
function 新增使用者_助理() { addStaffNamed_('助理'); }
function 新增使用者_公務機() { addStaffNamed_('公務機'); }
function 設定每日提醒() { setupDailyTriggers(); }
function 查看填單連結() { listStaffLinks(); }

function setupSheets() {
  const props = PropertiesService.getScriptProperties();
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (_) {}
  if (!ss) {
    const id = props.getProperty('SS_ID') || SHEET_ID;
    if (!id) throw new Error('找不到試算表：請在程式最上面的 SHEET_ID 填入試算表網址中的 ID。');
    ss = SpreadsheetApp.openById(id);
  }
  props.setProperty('SS_ID', ss.getId());
  Object.keys(HEADERS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const head = HEADERS[name];
    if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, head.length).setValues([head])
      .setFontWeight('bold').setBackground(C.plum).setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@');
  });
  const blank = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
  notify_('✅ 工作表建立完成：客人、訂房、訂車、使用者、紀錄。\n\n下一步：部署網頁應用程式，然後設定 LINE 金鑰與網址。');
}

function setupKeys() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const ask = function (title, msg) {
    const r = ui.prompt(title, msg, ui.ButtonSet.OK_CANCEL);
    return r.getSelectedButton() === ui.Button.OK ? r.getResponseText().trim() : null;
  };

  const t1 = ask('② 設定（1/4）客人帳號金鑰',
    '貼上 @inspirekorea 的 Channel access token（長期）。\n留空＝保留原本的設定。');
  if (t1 === null) return;
  if (t1) props.setProperty('LINE_TOKEN', t1);

  const t2 = ask('② 設定（2/4）小幫手帳號金鑰',
    '貼上小幫手帳號（例如 TEST）的 Channel access token（長期）。\n留空＝保留原本的設定。');
  if (t2 === null) return;
  if (t2) props.setProperty('HELPER_TOKEN', t2);

  const url = ask('② 設定（3/4）網頁網址', '貼上「部署 → 網頁應用程式」的網址（結尾是 /exec）。\n留空＝保留原本的設定。');
  if (url === null) return;
  if (url) {
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) {
      ui.alert('網址看起來不對，應該是 https://script.google.com/…/exec，請重新設定一次。');
      return;
    }
    props.setProperty('WEBAPP_URL', url);
  }

  const liff = ask('② 設定（4/4）彈窗 LIFF ID', '貼上 LINE Developers 裡 LIFF 的 LIFF ID（像 2009829088-AbCdEfGh）。\n留空＝保留原本的設定。');
  if (liff === null) return;
  if (liff) {
    if (!/^\d{6,}-[A-Za-z0-9]+$/.test(liff)) { ui.alert('LIFF ID 格式不對，應該像 2009829088-AbCdEfGh。'); return; }
    props.setProperty('LIFF_ID', liff);
    props.setProperty('LOGIN_CHANNEL_ID', liff.split('-')[0]);
  }
  testLine();
}

function addStaff() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('③ 新增使用者', '請輸入名稱（例如：小魏、助理 Amy）', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  addStaffNamed_(r.getResponseText().trim());
}

function addStaffNamed_(name) {
  if (!name) return;
  const exist = readRows_(SHEETS.STAFF).filter(function (s) { return s['名稱'] === name && isOn_(s['啟用']); })[0];
  if (exist) { showStaffDialog_(name, exist['金鑰'], name + '（已存在，重新產生綁定碼）'); return; }
  const key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  appendText_(sheet_(SHEETS.STAFF), [name, key, '是', now_(), '']);
  showStaffDialog_(name, key, '已新增使用者');
}

function newBindCode() {
  const ui = SpreadsheetApp.getUi();
  const rows = readRows_(SHEETS.STAFF).filter(function (s) { return isOn_(s['啟用']); });
  if (!rows.length) { ui.alert('還沒有使用者，請先執行「③ 新增使用者」。'); return; }
  const r = ui.prompt('重新產生小幫手綁定碼', '要產生給誰？請輸入名稱：\n' + rows.map(function (s) { return '・' + s['名稱']; }).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const s = rows.filter(function (x) { return x['名稱'] === r.getResponseText().trim(); })[0];
  if (!s) { ui.alert('找不到這個名稱。'); return; }
  showStaffDialog_(s['名稱'], s['金鑰'], '小幫手綁定碼');
}

function showStaffDialog_(name, key, title) {
  const code = makeBindCode_(key);
  const link = staffLink_(key);
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif;font-size:14px;line-height:1.6">' +
    '<p style="margin:0 0 6px"><b>' + esc_(name) + '</b> 的填單網頁連結：</p>' +
    (link
      ? '<textarea style="width:100%;height:64px;font-size:12px" onclick="this.select()" readonly>' + esc_(link) + '</textarea>'
      : '<p style="color:#b00">還沒設定網頁網址，設定後到「查看所有填單連結」取得。</p>') +
    '<p style="margin:14px 0 6px"><b>小幫手綁定</b>：用 ' + esc_(name) + ' 的 LINE 加小幫手帳號好友，然後傳：</p>' +
    '<div style="font-size:22px;font-weight:bold;letter-spacing:2px;background:#F6F1E7;padding:10px;border-radius:8px;text-align:center">綁定 ' + code + '</div>' +
    '<p style="color:#666;font-size:12px">綁定碼 24 小時內有效、只能用一次。連結等同鑰匙，請私下傳給對方。<br>要停用某人時，把「使用者」工作表裡的「啟用」改成「否」。</p>' +
    '</div>').setWidth(460).setHeight(380);
  const ui = ui_();
  if (ui) ui.showModalDialog(html, title);
  console.log(title + '｜' + name + '\n填單網址：' + (link || '（還沒設定 WEBAPP_URL）') + '\n小幫手綁定：用 ' + name + ' 的 LINE 傳「綁定 ' + code + '」給小幫手帳號（24 小時內有效）');
}

function makeBindCode_(key) {
  const cache = CacheService.getScriptCache();
  let code;
  for (let i = 0; i < 10; i++) {
    code = String(Math.floor(100000 + Math.random() * 900000));
    if (!cache.get('bind:' + code)) break;
  }
  cache.put('bind:' + code, key, 21600); // Apps Script 快取上限 6 小時
  PropertiesService.getScriptProperties().setProperty('BIND_' + code, JSON.stringify({ key: key, exp: Date.now() + 86400000 }));
  return code;
}

function listStaffLinks() {
  const rows = readRows_(SHEETS.STAFF);
  const items = rows.map(function (r) {
    const on = isOn_(r['啟用']);
    return '<li style="margin-bottom:10px"><b>' + esc_(r['名稱']) + '</b>' + (on ? '' : '（已停用）') +
      (r['小幫手 userId'] ? '　<span style="color:#2F7D4F">✓ 已綁定小幫手</span>' : '　<span style="color:#999">未綁定小幫手</span>') +
      '<br><input style="width:100%;font-size:12px" readonly onclick="this.select()" value="' + esc_(staffLink_(r['金鑰']) || '（尚未設定網址）') + '"></li>';
  }).join('');
  const ui = ui_();
  if (ui) ui.showModalDialog(
    HtmlService.createHtmlOutput('<ul style="font-family:sans-serif;font-size:14px;padding-left:18px">' + (items || '<li>還沒有使用者</li>') + '</ul>')
      .setWidth(500).setHeight(340),
    '所有填單連結');
  rows.forEach(function (r) { console.log(r['名稱'] + (isOn_(r['啟用']) ? '' : '（已停用）') + (r['小幫手 userId'] ? '｜已綁定小幫手' : '｜未綁定小幫手') + '\n' + (staffLink_(r['金鑰']) || '（尚未設定網址）')); });
}

function testLine() {
  const props = PropertiesService.getScriptProperties();
  const lines = [];
  ['c', 'h'].forEach(function (who) {
    const label = who === 'c' ? '客人帳號' : '小幫手帳號';
    try {
      const info = lineFetch_(who, 'get', '/v2/bot/info');
      props.setProperty(who === 'c' ? 'CUSTOMER_BOT_ID' : 'HELPER_BOT_ID', info.userId);
      const q = getQuota_(who, true);
      lines.push('✅ ' + label + '：' + info.displayName + '（' + (info.premiumId ? '@' + info.premiumId : info.basicId) + '）' +
        '　本月已用 ' + q.used + (q.limit ? '/' + q.limit : '') + ' 則');
    } catch (err) {
      lines.push('❌ ' + label + '：' + err.message);
    }
  });
  lines.push('網頁網址：' + (props.getProperty('WEBAPP_URL') || '尚未設定'));
  lines.push('彈窗 LIFF：' + (props.getProperty('LIFF_ID') ? 'https://liff.line.me/' + props.getProperty('LIFF_ID') : '尚未設定'));
  const liff = props.getProperty('LIFF_ID');
  if (liff && !props.getProperty('LOGIN_CHANNEL_ID')) props.setProperty('LOGIN_CHANNEL_ID', liff.split('-')[0]);
  notify_('LINE 連線測試\n\n' + lines.join('\n'));
}

/* ============================================================
 * 網頁入口與 Webhook
 * ============================================================ */

function doGet(e) {
  const akey = (e && e.parameter && e.parameter.a) || '';
  if (akey) {
    const ag = findAgent_(akey);
    if (!ag) return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1"><p style="font-family:sans-serif;padding:32px;color:#555">這個 AGENT 連結已失效，請向小魏索取新連結。</p>').setTitle('AGENT');
    const at = HtmlService.createTemplateFromFile('Agent');
    at.keyJson = safeJson_(akey);
    at.nameJson = safeJson_(ag.name);
    return at.evaluate().setTitle('AGENT｜' + ag.name).addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
  }
  const key = (e && e.parameter && e.parameter.k) || '';
  const staff = findStaff_(key);
  if (!staff) {
    return HtmlService.createHtmlOutput(
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<p style="font-family:sans-serif;padding:32px;color:#555">請使用你的專屬填單連結開啟。</p>')
      .setTitle('訂房後台');
  }
  const t = HtmlService.createTemplateFromFile('Admin');
  t.keyJson = safeJson_(key);
  t.staffJson = safeJson_(staff.name);
  return t.evaluate()
    .setTitle('訂房後台｜小魏JOY')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.api) {
      return ContentService.createTextOutput(JSON.stringify(handleApi_(body))).setMimeType(ContentService.MimeType.JSON);
    }
    const role = roleOf_(body.destination);
    (body.events || []).forEach(function (ev) {
      try {
        if (role === 'helper') handleHelper_(ev); else handleCustomer_(ev);
      } catch (err) {
        log_('webhook ' + role, err.message + ' ' + JSON.stringify(ev).slice(0, 300));
      }
    });
  } catch (err) {
    log_('webhook', err.message);
  }
  return ContentService.createTextOutput('{"ok":true}').setMimeType(ContentService.MimeType.JSON);
}

/** 依 Webhook 的 destination 判斷是哪個帳號收到的 */
function roleOf_(dest) {
  const props = PropertiesService.getScriptProperties();
  let helperId = props.getProperty('HELPER_BOT_ID');
  if (!helperId && props.getProperty('HELPER_TOKEN')) {
    try { helperId = lineFetch_('h', 'get', '/v2/bot/info').userId; props.setProperty('HELPER_BOT_ID', helperId); } catch (_) {}
  }
  return dest && helperId && dest === helperId ? 'helper' : 'customer';
}

/* ============================================================
 * 客人帳號：聊天室只回簡短文字＋「打開彈窗」按鈕
 * ============================================================ */

function handleCustomer_(ev) {
  const uid = ev.source && ev.source.type === 'user' ? ev.source.userId : '';
  if (!uid) return;

  if (ev.type === 'unfollow') { setCustomerStatus_(uid, '已封鎖'); return; }
  if (ev.type !== 'follow' && ev.type !== 'message' && ev.type !== 'postback') return;

  const cust = upsertCustomer_(uid);
  if (!cust) return;
  const reply = function (msgs) { replyC_(ev.replyToken, msgs); };
  const reg = isRegistered_(cust);
  const waiting = cust['登記狀態'] === REG.WAIT_BIND || cust['登記狀態'] === REG.APPLYING;
  const needReg = function () {
    if (cust['登記狀態'] === REG.APPLYING) return linkText_('小魏正在幫您辦會員卡，好了會馬上通知您 🙏', [['📋 查看進度', 'my']], uid);
    return linkText_('預約前請先綁定會員卡（只需要一次）：\n直接在這裡輸入您的 INSPIRE 會員卡號就可以 😊\n\n還沒有會員卡？點下方「申請會員卡」。', [['📘 申請會員卡', 'reg']], uid);
  };
  const askMid = function (lead) {
    return linkText_((lead ? lead + '\n\n' : '') + '請直接輸入您的 INSPIRE 會員卡號（例如 80018959），馬上就能綁定 LINE、開始訂房訂車 😊\n\n還沒有會員卡？點下方「申請會員卡」，上傳護照小魏幫您辦。',
      [['📘 申請會員卡', 'reg']], uid);
  };
  const qr = function (text, items) {
    return { type: 'text', text: text, quickReply: { items: items.map(function (b) {
      return { type: 'action', action: { type: 'postback', label: b[0], data: b[1], displayText: b[0] } };
    }) } };
  };
  const tryBind = function (mid, nameEn) {
    try {
      const r = selfBind_(uid, mid, nameEn);
      clearState_('c', uid);
      reply([menuText_(r.msg, uid)]);
    } catch (err) { reply([text_('⚠ ' + err.message)]); }
  };

  // 客人按「是我本人／不是」
  if (ev.type === 'postback') {
    if (reg) { reply([menuText_('您已經綁定會員卡了，需要訂房、訂車點下面就可以 👇', uid)]); return; }
    const pb = parseQS_(ev.postback.data);
    const st = loadState_('c', uid);
    if (pb.a === 'sbok' && st && st.await === 'sbok' && st.mid === pb.m) { tryBind(pb.m, ''); return; }
    if (pb.a === 'sbno') { clearState_('c', uid); reply([text_('好的，請再輸入一次會員卡號；如果卡號沒錯但姓名不對，請直接留言給小魏 🙏')]); return; }
    return;
  }

  if (ev.type === 'follow') {
    reply([reg
      ? menuText_('歡迎回來，' + cust['中文姓名'] + '！需要訂房、訂車，或查看預約，點下面的按鈕就可以 👇', uid)
      : askMid('歡迎加入 ' + CFG.ACCOUNT_NAME + '！\n我是 INSPIRE 度假村的台灣貴賓專屬公關小魏 😊')]);
    return;
  }

  const txt = ev.message && ev.message.type === 'text' ? String(ev.message.text || '').trim() : '';
  if (!txt) return;

  // 還沒綁定：輸入會員卡號 → 確認姓名 → 綁定
  if (!reg) {
    const st = loadState_('c', uid);
    if (st && st.await === 'sbname' && !/^\d[\d\s-]{4,}$/.test(txt)) {
      if (/^[A-Za-z][A-Za-z ,.'-]{1,59}$/.test(txt)) { tryBind(st.mid, txt); return; }
      reply([text_('請輸入護照上的英文姓名，例如 TAI CHIN MAN（或重新輸入會員卡號）。')]);
      return;
    }
    if (/^\d[\d\s-]{4,14}$/.test(txt)) {
      try {
        selfBindTry_(uid);
        const L = selfBindLookup_(uid, txt);
        if (L.status === 'taken') { reply([text_('這個會員卡號已經綁定在其他 LINE 帳號，請直接留言給小魏處理 🙏')]); return; }
        if (L.status === 'found') {
          saveState_('c', uid, { await: 'sbok', mid: L.mid });
          reply([qr('會員卡號 ' + L.mid + '\n姓名：' + L.masked + '\n\n請問是您本人嗎？', [['是我本人', 'a=sbok&m=' + L.mid], ['不是', 'a=sbno']])]);
          return;
        }
        saveState_('c', uid, { await: 'sbname', mid: L.mid });
        reply([text_('會員卡號 ' + L.mid + '\n請再輸入您護照上的英文姓名（例如 TAI CHIN MAN），就完成綁定了。')]);
      } catch (err) { reply([text_('⚠ ' + err.message)]); }
      return;
    }
  }

  if (KW.event.test(txt)) { reply(eventMessages_(uid)); return; }
  if (KW.about.test(txt)) { reply([menuText_(aboutText_(), uid)]); return; }
  if (KW.reg.test(txt)) { reply([reg ? linkText_('點下方按鈕查看會員資料 👇', [['🪪 會員資料', 'reg']], uid) : needReg()]); return; }
  if (KW.my.test(txt)) { reply([linkText_('點下方按鈕查看您的訂房和接送 👇', [['📋 我的預約', 'my']], uid)]); return; }
  if (KW.room.test(txt)) { reply([reg ? linkText_('點下方按鈕填寫訂房需求 👇', [['🏨 我要訂房', 'room']], uid) : needReg()]); return; }
  if (KW.car.test(txt) || KW.carArrive.test(txt) || KW.carDepart.test(txt)) {
    reply([reg ? linkText_('點下方按鈕填寫接送需求 👇', [['🚗 我要訂車', 'car']], uid) : needReg()]);
    return;
  }
  // 其他訊息：一般聊天，由小魏在 LINE 官方帳號後台手動回覆
}

/** 彈窗網址；page = reg | room | car | my */
function liffUrl_(page, id, uid) {
  const liffId = PropertiesService.getScriptProperties().getProperty('LIFF_ID');
  if (!liffId) return '';
  return 'https://liff.line.me/' + liffId + '?p=' + page + (id ? '&id=' + encodeURIComponent(id) : '') +
    (uid ? '&t=' + makeLinkToken_(uid) : '');
}

/* ----- 彈窗身分連結 -----
 * 如果彈窗（LIFF）和客人帳號在同一個 LINE 服務提供者，彈窗拿到的 userId 就是客人的 userId，直接用。
 * 如果不在同一個（例如找不到原本的開發者帳號），客人第一次從聊天室的按鈕打開時，
 * 網址裡帶有簽章過的連結碼，系統會把「彈窗 userId」記到這位客人身上，之後從選單打開也認得。 */
function linkSecret_() {
  const props = PropertiesService.getScriptProperties();
  let k = props.getProperty('LINK_SECRET');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('LINK_SECRET', k); }
  return k;
}

function makeLinkToken_(uid) {
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400;
  const body = uid + '.' + exp;
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body, linkSecret_())).replace(/=+$/, '').slice(0, 22);
  return Utilities.base64EncodeWebSafe(body).replace(/=+$/, '') + '.' + sig;
}

function readLinkToken_(t) {
  const parts = String(t || '').split('.');
  if (parts.length !== 2) return '';
  let body;
  try { body = Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0] + '==='.slice((parts[0].length + 3) % 4))).getDataAsString(); }
  catch (_) { return ''; }
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(body, linkSecret_())).replace(/=+$/, '').slice(0, 22);
  if (sig !== parts[1]) return '';
  const m = body.match(/^(U[0-9a-f]{32}|U[A-Za-z0-9_]+)\.(\d+)$/);
  if (!m || Number(m[2]) < Date.now() / 1000) return '';
  return m[1];
}

/** 彈窗 userId → 客人帳號的 userId；回傳 '' 代表需要從聊天室按鈕打開一次 */
function resolveLiffUser_(sub, t) {
  const rows = readRows_(SHEETS.CUST);
  for (let i = 0; i < rows.length; i++) if (rows[i]['LINE userId'] === sub) return sub;       // 同一個服務提供者
  for (let i = 0; i < rows.length; i++) if (rows[i]['彈窗 userId'] === sub) return rows[i]['LINE userId'];
  const uid = readLinkToken_(t);
  if (!uid) return '';
  return withLock_(function () {
    const found = findRow_(SHEETS.CUST, 'LINE userId', uid);
    if (!found) return '';
    const cur = found.data['彈窗 userId'];
    if (cur && cur !== sub) throw new Error('這個按鈕屬於另一個 LINE 帳號，請從您自己和小魏的聊天室打開。');
    if (!cur) setCells_(SHEETS.CUST, found.row, { '彈窗 userId': sub });
    return uid;
  });
}

/** 文字訊息＋快速按鈕（打開彈窗） */
function linkText_(text, buttons, uid) {
  const items = buttons.map(function (b) {
    const url = liffUrl_(b[1], b[2], uid);
    return url ? { type: 'action', action: { type: 'uri', label: b[0].slice(0, 20), uri: url } } : null;
  }).filter(Boolean);
  const msg = { type: 'text', text: text };
  if (items.length) msg.quickReply = { items: items };
  else if (!PropertiesService.getScriptProperties().getProperty('LIFF_ID')) log_('彈窗', '還沒設定 LIFF ID，按鈕沒有顯示');
  return msg;
}

/** 選單「最新活動」：回覆活動海報（工作表「活動」裡「顯示」是 Y 的；有填「排序」的排前面，其餘新的在前；最多 4 張） */
function eventMessages_(uid) {
  const rows = activeEvents_().slice(0, 4);
  if (!rows.length) return [menuText_('目前還沒有新的活動消息，有最新活動小魏會第一時間通知您 😊', uid)];
  const msgs = rows.map(function (r) {
    const url = r['海報網址'];
    return { type: 'image', originalContentUrl: url, previewImageUrl: /lh3\.googleusercontent\.com\/d\//.test(url) ? url + '=w1000' : url };
  });
  const lines = rows.filter(function (r) { return r['標題']; }).map(function (r) {
    return '▪️ ' + r['標題'] + (r['說明'] ? '\n' + r['說明'] : '') + (r['連結'] ? '\n' + r['連結'] : '');
  });
  msgs.push(menuText_('🎉 INSPIRE 最新活動\n\n' + (lines.length ? lines.join('\n\n') + '\n\n' : '') + '想參加或需要安排，直接留言給小魏 🙏', uid));
  return msgs;
}

function isOnFlag_(v) { return /^(Y|是|TRUE|V|✓|✔)$/i.test(String(v || '').trim()); }
function activeEvents_() {
  let rows = [];
  try { rows = readRows_(SHEETS.EVENT); } catch (_) {}
  return rows.filter(function (r) { return isOnFlag_(r['顯示']) && /^https:\/\//.test(r['海報網址']); })
    .sort(function (a, b) {
      const na = Number(a['排序']) || 0, nb = Number(b['排序']) || 0;
      if (na || nb) return (na || 9999) - (nb || 9999);
      return a['更新時間'] < b['更新時間'] ? 1 : -1;
    });
}

/* ----- 在小幫手傳海報 → 自動上架到「最新活動」 ----- */
function eventFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('EVENT_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (_) {} }
  const folder = DriveApp.createFolder('INSPIRE 小魏JOY｜最新活動海報（公開）');
  props.setProperty('EVENT_FOLDER_ID', folder.getId());
  return folder;
}

/** 下載小幫手收到的圖片，存到雲端硬碟（知道連結的人可看），在「活動」工作表新增一列並上架；回傳列號 */
function saveEventPoster_(messageId, staffName) {
  const res = UrlFetchApp.fetch('https://api-data.line.me/v2/bot/message/' + messageId + '/content',
    { headers: { Authorization: 'Bearer ' + token_('h') }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('海報下載失敗（' + res.getResponseCode() + '），請再傳一次。');
  const blob = res.getBlob();
  const ct = String(blob.getContentType() || '').toLowerCase();
  if (!/^image\/(jpeg|jpg|png)$/.test(ct)) throw new Error('海報請傳 JPG 或 PNG 圖片。');
  if (blob.getBytes().length > 10 * 1024 * 1024) throw new Error('海報超過 10MB，請壓小一點再傳。');
  blob.setName('活動海報_' + now_().replace(/[-: ]/g, '') + (ct === 'image/png' ? '.png' : '.jpg'));
  const f = eventFolder_().createFile(blob);
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const url = 'https://lh3.googleusercontent.com/d/' + f.getId();
  const row = withLock_(function () { return appendText_(sheet_(SHEETS.EVENT), ['Y', '', '', '', url, '', now_()]); });
  log_('最新活動', staffName + ' 上架海報（第 ' + (row - 1) + ' 號）');
  return row;
}

function eventListText_() {
  const rows = readRows_(SHEETS.EVENT);
  if (!rows.length) return '還沒有活動海報。直接在這裡傳海報圖片，就會自動上架到「最新活動」。';
  const shown = activeEvents_().slice(0, 4).map(function (r) { return r['海報網址']; });
  return '🎉 活動海報清單\n\n' + rows.map(function (r, i) {
    const on = isOnFlag_(r['顯示']);
    return (i + 1) + '. ' + (on ? (shown.indexOf(r['海報網址']) >= 0 ? '✅ 上架中' : '⏸ 上架（超過 4 張，暫不顯示）') : '⛔ 已下架') +
      '｜' + (r['標題'] || '（沒有名稱）') + '｜' + String(r['更新時間'] || '').slice(5, 10);
  }).join('\n') + '\n\n客人最多看到 4 張，新的在前。\n傳「下架 1」或「上架 1」切換，傳「改名 1 活動名稱」修改名稱。';
}

/** 選單「服務介紹」：介紹這個官方帳號能做什麼 */
function aboutText_() {
  return '您好！我是 INSPIRE 度假村（韓國仁川）台灣貴賓專屬公關小魏 JOY 😊\n\n' +
    '在這個帳號，您可以：\n' +
    '🏨 我要訂房：輝映樓・海洋樓各房型，訂好後會收到訂房代號\n' +
    '🚗 我要訂車：機場接機・送機，安排好會通知您\n' +
    '🪪 我的會員：輸入會員卡號綁定 LINE，查看當前和過去的預約\n\n' +
    '演唱會、活動安排或任何問題，直接在聊天室留言，小魏會親自回覆您 🙏';
}

function menuText_(text, uid) {
  return linkText_(text, [['🏨 我要訂房', 'room'], ['🚗 我要訂車', 'car'], ['📋 我的預約', 'my']], uid);
}

/* ----- 推給客人的簡短通知（取代原本的大卡片） ----- */

function roomNotice_(b, mode) {
  let t;
  if (mode === 'confirmed') {
    t = '✅ 訂房確認\n\n' + b.nameZh + ' ' + b.nameEn + '\n' + b.tower + '・' + b.room +
      '\n入住日期：' + fmtYmd_(b.ci) + ' ' + CFG.CHECKIN_TIME + '\n退房日期：' + fmtYmd_(b.co) + ' ' + CFG.CHECKOUT_TIME +
      '\n訂房代號：' + b.code;
  } else if (mode === 'voided') {
    t = '❌ 訂房已取消\n\n' + b.nameZh + ' ' + b.nameEn + '\n' + b.tower + '・' + b.room +
      '\n入住日期：' + fmtYmd_(b.ci) + ' ' + CFG.CHECKIN_TIME + '\n退房日期：' + fmtYmd_(b.co) + ' ' + CFG.CHECKOUT_TIME +
      (b.code ? '\n訂房代號：' + b.code : '') + '\n\n' + CFG.NOTE_VOIDED;
  } else {
    t = '很抱歉，您 ' + fmtYmd_(b.ci) + ' 入住的訂房需求（' + b.id + '）目前無法安排，小魏會再與您聯繫。';
  }
  return linkText_(t, [['📋 查看我的預約', 'my', b.id]], b.uid);
}

function carNotice_(c, mode) {
  let t;
  if (mode === 'arranged') {
    t = '✅ ' + c.type + '已安排好\n\n航班：' + c.flight + '\n' + (c.type === '接機' ? '抵達：' : '起飛：') + fmtDT_(c.ftime) +
      (c.type === '送機' ? '\n上車：' + fmtDT_(c.pickup) + '\n📍 ' + CFG.NOTE_DEPART : '\n🪧 ' + CFG.NOTE_ARRIVE) +
      '\n上車人數：' + c.pax + ' 位' + (c.code ? '\n訂車代號：' + c.code : '');
  } else if (mode === 'voided') {
    t = '❌ ' + c.type + '已取消\n\n航班：' + c.flight + '\n' + (c.type === '接機' ? '抵達：' : '起飛：') + fmtDT_(c.ftime) +
      (c.type === '送機' ? '\n上車：' + fmtDT_(c.pickup) : '') + (c.code ? '\n訂車代號：' + c.code : '') + '\n\n' + CFG.NOTE_VOIDED;
  } else {
    t = '很抱歉，您 ' + c.flight + ' 的' + c.type + '需求（' + c.id + '）目前無法安排，小魏會再與您聯繫。';
  }
  return linkText_(t, [['📋 查看我的預約', 'my', c.id]], c.uid);
}

/* ============================================================
 * 會員登記：客人拍會員卡（或上傳護照代辦），小魏核對後綁定會員卡號
 * 照片存在你的 Google 雲端硬碟（不公開），護照照片在綁定後自動移到垃圾桶
 * ============================================================ */

const REG = { NONE: '', WAIT_BIND: '待綁定', APPLYING: '辦卡中', BOUND: '已綁定', PRE: '預先建立' };

/* ----- 預先建立的會員（還沒加 LINE）：用「M:會員ID」當代號 ----- */
/** 綁定時，把預先建立的同會員ID資料（AGENT、房型權限、備註…）併到這位客人，並刪掉預先建立的那列 */
function mergePreMember_(uid, memberId, row, c) {
  try {
    withLock_(function () {
      const rows = readRows_(SHEETS.CUST);
      for (let i = rows.length - 1; i >= 0; i--) {
        const p = rows[i];
        if (p['會員ID'] !== memberId || p['LINE userId'] || p['登記狀態'] !== REG.PRE) continue;
        const upd = {};
        ['AGENT', '可訂房型', 'Casino Tier', '後台備註', '中文姓名', '英文姓名', '生日', '國籍'].forEach(function (h) { if (p[h] && !c[h]) { upd[h] = p[h]; c[h] = p[h]; } });
        if (Object.keys(upd).length) setCells_(SHEETS.CUST, row, upd);
        sheet_(SHEETS.CUST).deleteRow(i + 2);
        if (i + 2 < row) row--;
      }
    });
  } catch (err) { log_('合併預先會員', err.message); }
}
function custKey_(r) { return r['LINE userId'] || ('M:' + r['會員ID']); }
function findCustByKey_(key) {
  key = String(key || '');
  if (key.indexOf('M:') === 0) {
    const mid = key.slice(2), rows = readRows_(SHEETS.CUST);
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i]['會員ID'] === mid && !rows[i]['LINE userId']) return { row: i + 2, data: rows[i] };
    return null;
  }
  return findRow_(SHEETS.CUST, 'LINE userId', key);
}
/** 英文姓名整理成護照格式：lin,sheng li → LIN SHENG LI */
function normEn_(s) { return String(s || '').replace(/[,，.\/]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase(); }

/** 批次預先建立會員：每行「會員ID 中文姓名 英文姓名」，可指定所屬 AGENT */
/** 後台貼上多筆訂房：每行「會員ID 房型代號 入住~退房 [訂房代號] [備註]」；SHARER 行會併到上一筆的備註 */
/** 多行貼上：每行一筆「會員ID 房型 日期 代號」；下一行若是英文姓名（例如 WU,HSIAO CHUAN）＝這筆的客人姓名；SHARER 和其他文字記在備註 */
function preBookBatch_(text, staffName, via, silent) {
  const lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
  const done = [], bad = [];
  let pending = null, extra = [];
  const flush = function () {
    if (!pending) return;
    if (extra.length) pending.note = [pending.note].concat(extra).filter(Boolean).join('；');
    const r = staffPreBook_(pending, staffName);
    (r.ok ? done : bad).push((r.ok ? r.id + ' ' : '') + pending.memberId + ' ' + pending.roomCode + ' ' + shortMD_(pending.ci) + '~' + shortMD_(pending.co) +
      (pending.nameEn ? ' ' + pending.nameEn : '') + (r.ok ? '' : '：' + r.msg));
    pending = null; extra = [];
  };
  lines.forEach(function (l) {
    const p = /^SHARER/i.test(l) ? null : parsePreBooking_(l);
    if (p && p.error) { flush(); bad.push(l + '：' + p.error); return; }
    if (p) { flush(); p.via = via; p.silent = !!silent; pending = p; return; }
    if (!pending) { bad.push(l); return; }
    const en = normEn_(l);
    if (!/^SHARER/i.test(l) && !pending.nameEn && !extra.length && /^[A-Z][A-Z '-]{1,59}$/.test(en)) { pending.nameEn = en; return; }
    extra.push(l.replace(/\s+/g, ' '));
  });
  flush();
  return { done: done, bad: bad };
}

function apiPreBookBatch(key, text) {
  const staff = auth_(key);
  const res = preBookBatch_(text, staff.name, '後台：', true), done = res.done, bad = res.bad;
  return { ok: true, msg: '建立 ' + done.length + ' 筆' + (bad.length ? '、' + bad.length + ' 筆有問題' : ''), done: done, bad: bad, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80) };
}

function apiBulkAddMembers(key, text, agent) {
  const staff = adminAuth_(key);
  agent = String(agent || '').trim();
  if (agent && !readRows_(SHEETS.AGENT).some(function (a) { return a['名稱'] === agent; })) throw new Error('找不到 AGENT「' + agent + '」。');
  const res = bulkAddMembers_(text, agent, staff.name);
  return Object.assign(res, { ok: true, customers: listCustomers_(), agents: listAgents_() });
}

/** 一次讀、一次寫：幾百筆也很快。已存在的會員只補空白的姓名（不覆蓋）、更新 AGENT／生日 */
function bulkAddMembers_(text, agent, staffName) {
  const added = [], updated = [], bad = [];
  withLock_(function () {
    const head = HEADERS[SHEETS.CUST], sh = sheet_(SHEETS.CUST);
    const rows = readRows_(SHEETS.CUST);
    const idxOf = {};
    rows.forEach(function (r, i) { if (r['會員ID']) idxOf[r['會員ID']] = i; });
    const newRows = [], seen = {};
    String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (line) {
      const m = line.match(/^([A-Za-z]*\d[A-Za-z0-9-]{2,29})\s*([㐀-鿿豈-﫿]{1,10})?\s*(.*)$/);
      if (!m) { bad.push(line); return; }
      let rest = m[3], bd = '';
      const bm = rest.match(/\s*((?:\d{4}[\/.-])?\d{1,2}[\/.-]\d{1,2})\s*$/);
      if (bm) { bd = normBirthday_(bm[1]); if (!bd) { bad.push(line); return; } rest = rest.slice(0, bm.index); }
      const mid = m[1].toUpperCase(), zh = (m[2] || '').trim(), en = normEn_(rest);
      if (en && !/^[A-Z][A-Z '-]{1,59}$/.test(en)) { bad.push(line); return; }
      if (seen[mid]) { bad.push(line + '（重複的會員ID，已略過）'); return; }
      seen[mid] = true;
      if (idxOf[mid] !== undefined) {
        const r = rows[idxOf[mid]], upd = {};
        if (agent) upd['AGENT'] = agent;
        if (zh && !r['中文姓名']) upd['中文姓名'] = zh;
        if (en && !r['英文姓名']) upd['英文姓名'] = en;
        if (bd) upd['生日'] = bd;
        if (Object.keys(upd).length) { setCells_(SHEETS.CUST, idxOf[mid] + 2, upd); updated.push(mid + ' ' + (r['中文姓名'] || zh || r['英文姓名'] || en)); }
        return;
      }
      const o = { '會員ID': mid, '中文姓名': zh, '英文姓名': en, '狀態': '未加入', '加入時間': now_(), '登記狀態': REG.PRE, 'AGENT': agent, '綁定人': staffName, '生日': bd };
      newRows.push(head.map(function (h) { return o[h] || ''; }));
      added.push([mid, zh, en].filter(Boolean).join(' ') + (bd ? ' 🎂' + birthdayLabel_(bd) : ''));
    });
    if (newRows.length) {
      const start = sh.getLastRow() + 1;
      sh.getRange(start, 1, newRows.length, head.length).setNumberFormat('@').setValues(newRows);
    }
  });
  log_('會員管理', staffName + ' 批次新增 ' + added.length + ' 位' + (agent ? '（AGENT ' + agent + '）' : ''));
  return { added: added, updated: updated, bad: bad,
    msg: '新增 ' + added.length + ' 位' + (updated.length ? '、更新 ' + updated.length + ' 位' : '') + (bad.length ? '、' + bad.length + ' 行看不懂' : '') };
}
const DOC = { card: '會員卡', passport: '護照' };

function validateRegistration_(d) {
  const nameZh = String(d.nameZh || '').trim();
  const nameEn = String(d.nameEn || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const docType = d.docType === 'passport' ? 'passport' : d.docType === 'card' ? 'card' : '';
  if (!nameZh || nameZh.length > 20) throw new Error('請輸入中文姓名（20 字以內）。');
  if (!/^[A-Z][A-Z ,.'-]{1,59}$/.test(nameEn)) throw new Error('英文姓名請用英文字母，例如 CHEN CHIH MING。');
  if (!docType) throw new Error('請選擇有沒有會員卡。');
  const m = String(d.image || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw new Error('請上傳' + DOC[docType] + '照片。');
  const bytes = Utilities.base64Decode(m[2]);
  if (bytes.length < 10 * 1024) throw new Error('照片太小或不清楚，請重新拍一張。');
  if (bytes.length > 8 * 1024 * 1024) throw new Error('照片太大了，請重新拍一張。');
  return { nameZh: nameZh, nameEn: nameEn, docType: docType, mime: 'image/' + m[1], bytes: bytes };
}

function submitRegistration_(uid, r) {
  let cust, row, oldFile;
  withLock_(function () {
    const found = findRow_(SHEETS.CUST, 'LINE userId', uid);
    if (!found) throw new Error('找不到您的資料，請重新開啟。');
    if (found.data['登記狀態'] === REG.BOUND) throw new Error('您的會員卡已經綁定了，要修改請直接傳訊息給小魏。');
    row = found.row; cust = found.data; oldFile = found.data['證件檔案ID'];
  });

  const folder = regFolder_();
  const ext = r.mime === 'image/png' ? 'png' : r.mime === 'image/webp' ? 'webp' : 'jpg';
  const name = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmm') + '_' + r.nameEn.replace(/[^A-Z]+/g, '-') + '_' + DOC[r.docType] + '.' + ext;
  const file = folder.createFile(Utilities.newBlob(r.bytes, r.mime, name));
  file.setDescription('LINE ' + (cust['LINE名稱'] || '') + '｜' + r.nameZh + ' ' + r.nameEn);
  if (oldFile) trashFile_(oldFile); // 重新上傳時，舊照片移到垃圾桶

  const status = r.docType === 'card' ? REG.WAIT_BIND : REG.APPLYING;
  setCells_(SHEETS.CUST, row, {
    '中文姓名': r.nameZh, '英文姓名': r.nameEn, '登記狀態': status, '證件類型': DOC[r.docType],
    '證件檔案ID': file.getId(), '證件檔案': file.getUrl(), '登記時間': now_(), '綁定人': '', '綁定時間': '', '通知訊息ID': '',
  });
  const fresh = findRow_(SHEETS.CUST, 'LINE userId', uid).data;
  notifyStaffReg_(fresh);
  return status;
}

function regFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('REG_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (_) {} }
  const folder = DriveApp.createFolder('INSPIRE 小魏JOY｜會員卡與護照（勿分享）');
  props.setProperty('REG_FOLDER_ID', folder.getId());
  return folder;
}

function trashFile_(fileId) {
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (err) { log_('刪除照片', fileId + '：' + err.message); }
}

function notifyStaffReg_(c) {
  const staff = notifyTargets_();
  if (!staff.length) { log_('小幫手', '沒有綁定任何使用者，' + c['中文姓名'] + ' 的會員登記沒有通知到人'); return; }
  const msg = staffRegFlex_(c);
  const ids = [];
  staff.forEach(function (s) {
    const res = push_('h', s['小幫手 userId'], [msg]);
    if (res.ok && res.ids) ids.push.apply(ids, res.ids);
    if (!res.ok) log_('小幫手通知失敗', s['名稱'] + '：' + res.error);
  });
  if (ids.length) {
    const found = findRow_(SHEETS.CUST, 'LINE userId', c['LINE userId']);
    if (found) setCells_(SHEETS.CUST, found.row, { '通知訊息ID': ids.join(',') });
  }
}

/** 綁定會員卡號（小幫手、網頁共用） */
function bindMember_(uid, memberId, staffName, quiet) {
  let c, row;
  memberId = String(memberId || '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z0-9-]{3,30}$/.test(memberId)) return { ok: false, msg: '會員卡號只能有英文字母和數字，請再確認一次。' };
  const err = withLock_(function () {
    const found = findRow_(SHEETS.CUST, 'LINE userId', uid);
    if (!found) return '找不到這位客人。';
    const other = readRows_(SHEETS.CUST).filter(function (x) {
      return x['會員ID'] === memberId && x['登記狀態'] === REG.BOUND && x['LINE userId'] !== uid;
    })[0];
    if (other) return '會員卡號 ' + memberId + ' 已經綁定在 ' + (other['中文姓名'] || other['LINE名稱']) + ' 的 LINE 上了，請確認。';
    if (found.data['登記狀態'] === REG.BOUND && found.data['會員ID'] === memberId) return found.data['中文姓名'] + ' 已經綁定 ' + memberId + ' 了。';
    row = found.row; c = found.data;
    setCells_(SHEETS.CUST, row, { '會員ID': memberId, '登記狀態': REG.BOUND, '綁定人': staffName, '綁定時間': now_() });
    return '';
  });
  if (err) return { ok: false, msg: err };
  mergePreMember_(uid, memberId, row, c);
  c = (findRow_(SHEETS.CUST, 'LINE userId', uid) || { data: c }).data;

  // 護照只用來代辦會員卡，綁定後移到垃圾桶
  if (c['證件類型'] === DOC.passport && CFG.TRASH_PASSPORT_AFTER_BIND && c['證件檔案ID']) {
    trashFile_(c['證件檔案ID']);
    setCells_(SHEETS.CUST, row, { '證件檔案ID': '', '證件檔案': '（護照照片已於綁定後刪除）' });
  }
  const applied = c['證件類型'] === DOC.passport;
  const pre = attachPreBookings_(uid, memberId, c);
  const text = (applied ? '🎉 您的 INSPIRE 會員卡辦好了！' : '✅ 會員卡綁定完成！') +
    '\n\n' + [c['中文姓名'], c['英文姓名']].filter(Boolean).join(' ') + '\n會員卡號：' + memberId +
    (pre ? '\n\n📋 小魏已經幫您安排好 ' + pre + ' 筆預約，點「我的預約」就能查看。' : '') +
    '\n\n現在可以直接在 LINE 裡訂房、訂車了 👇';
  if (quiet) return { ok: true, msg: text, pre: pre };
  const res = push_('c', uid, [menuText_(text, uid)]);
  const who = c['中文姓名'] + '（' + memberId + '）';
  if (!res.ok) return { ok: true, msg: '✅ 已綁定 ' + who + '，但通知客人失敗：' + res.error };
  return { ok: true, msg: '✅ 已綁定 ' + who + '，也通知客人了。' + (pre ? '\n已帶入先建立的 ' + pre + ' 筆預約。' : '') + (applied && CFG.TRASH_PASSPORT_AFTER_BIND ? '\n護照照片已刪除。' : '') };
}

/* ============================================================
 * 客人自助綁定：加好友後直接輸入會員卡號 → 確認姓名 → 綁定
 * ============================================================ */
function normMid_(s) { return String(s || '').replace(/[\s-]/g, '').toUpperCase(); }
/** 只露出姓氏和名字首字母：TAI CHIN MAN → TAI C*** M***；邵美影 → 邵**  */
function maskName_(en, zh) {
  en = String(en || '').trim(); zh = String(zh || '').trim();
  if (en) { const p = en.split(/\s+/); return [p[0]].concat(p.slice(1).map(function (w) { return w.charAt(0) + '***'; })).join(' '); }
  if (zh) return zh.charAt(0) + new Array(zh.length).join('*');
  return '';
}
/** 防止一直猜卡號：每個 LINE 帳號 6 小時內最多試 8 次 */
function selfBindTry_(uid) {
  const cache = CacheService.getScriptCache(), k = 'sb:' + uid;
  const n = Number(cache.get(k) || 0) + 1;
  cache.put(k, String(n), 6 * 3600);
  if (n > 8) throw new Error('輸入太多次了，請稍後再試，或直接留言給小魏 🙏');
}
/** 查卡號：found（名單裡有，回傳遮過的姓名）／new（名單沒有，要問英文姓名）／taken（已綁別人）／mine（已綁自己） */
function selfBindLookup_(uid, mid) {
  mid = normMid_(mid);
  if (!/^\d{8}$/.test(mid)) throw new Error('會員卡號是 8 位數字，請再確認一次（例如 80018959）。');
  const rows = readRows_(SHEETS.CUST).filter(function (r) { return r['會員ID'] === mid; });
  const bound = rows.filter(function (r) { return r['登記狀態'] === REG.BOUND && r['LINE userId']; })[0];
  if (bound) return { status: bound['LINE userId'] === uid ? 'mine' : 'taken', mid: mid };
  const known = rows.filter(function (r) { return r['英文姓名'] || r['中文姓名']; })[0];
  if (known) return { status: 'found', mid: mid, masked: maskName_(known['英文姓名'], known['中文姓名']) };
  return { status: 'new', mid: mid };
}
/** 綁定（found 直接綁；new 需要英文姓名）。回傳歡迎文字，並通知小魏 */
function selfBind_(uid, mid, nameEn) {
  const L = selfBindLookup_(uid, mid);
  if (L.status === 'taken') throw new Error('這個會員卡號已經綁定在其他 LINE 帳號，請直接留言給小魏處理 🙏');
  if (L.status === 'mine') return { ok: true, msg: '您已經綁定 ' + L.mid + ' 了 😊' };
  const f = findRow_(SHEETS.CUST, 'LINE userId', uid);
  if (!f) throw new Error('請先把「' + CFG.ACCOUNT_NAME + '」加為好友。');
  if (L.status === 'new') {
    const en = normEn_(nameEn);
    if (!/^[A-Z][A-Z '-]{1,59}$/.test(en)) throw new Error('請輸入護照上的英文姓名，例如 TAI CHIN MAN。');
    setCells_(SHEETS.CUST, f.row, { '英文姓名': en });
  }
  const r = bindMember_(uid, L.mid, '客人自助', true);
  if (!r.ok) throw new Error(r.msg);
  const c = findRow_(SHEETS.CUST, 'LINE userId', uid).data;
  pushStaff_('🪪 客人自助綁定' + (L.status === 'new' ? '（不在名單裡，新會員）' : '') + '\n' + L.mid + ' ' + [c['中文姓名'], c['英文姓名']].filter(Boolean).join(' ') +
    '\nLINE：' + (c['LINE名稱'] || '-') + (r.pre ? '\n已帶入 ' + r.pre + ' 筆預約' : '') + '\n\n不是本人的話，到後台「會員」改會員ID 或解除。');
  log_('會員登記', '客人自助綁定 ' + L.mid + '（' + (c['LINE名稱'] || uid) + '）' + (L.status === 'new' ? '・名單外' : ''));
  return r;
}

/* ============================================================
 * 小幫手「隨便貼」：從 Teams／WhatsApp 複製整段文字，抓出會員、訂房、訂車 → 先預覽，按確認才鍵入
 * ============================================================ */
const IMP_SKIP = /[(（]\s*[×xX✗✘]\s*[)）]|❌|✗|✘|取消|cancel/i;
const IMP_ROOMWORD = /豪華|豪华|大床|雙床|双床|套房|普通|房型|行程|連通|连通|同房|未知|接機|送機|接机|送机|航班|班機|人數|位/;
function impDates_(line, defCi) {
  const m = line.match(/((?:\d{4}[\/.])?\d{1,2}[\/.]\d{1,2})\s*[~～\-–—至到]\s*((?:\d{4}[\/.])?\d{1,2}(?:[\/.]\d{1,2})?)/);
  if (!m) return null;
  const ci = mdToYmd_(m[1]);
  if (!ci) return null;
  let to = m[2];
  if (!/[\/.]/.test(to)) to = ci.slice(5, 7) + '/' + to;     // 11/27～30
  const co = mdToYmd_(to, ci);
  return co && co > ci ? { ci: ci, co: co } : null;
}
function impEnName_(line) {
  let t = line.replace(/\d{8}/g, ' ').replace(/[(（][^)）]*[)）]/g, ' ')
    .replace(/\b[SsOoFf][A-Za-z]{3}\b/g, function (w) { return codeToRoom_(w) ? ' ' : w; })
    .replace(/\bR[A-Z0-9]{5}\b/g, ' ').replace(/[^A-Za-z ,.'-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(SHARER|PATRON|MMID|ROOM|CHECK|HOTEL|TOWER|BILLING|TEAM|CASINO|TIER|SPECIAL|REQUEST|WAIVE|DEPOSIT|CONTACT|POST)\b/i.test(t)) return '';
  const en = normEn_(t);
  return /^[A-Z][A-Z'-]*( [A-Z][A-Z'-]*){1,4}$/.test(en) ? en : '';
}
function parseImport_(text) {
  const lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); });
  let defDates = null, defDay = '';
  const blocks = [];
  let cur = null;
  lines.forEach(function (l) {
    if (!l || /^[\-—–ㅡ_=*~～·.]{3,}$/.test(l.replace(/\s/g, ''))) { cur = null; return; }
    const id = (l.match(/(?:^|\D)(\d{8})(?!\d)/) || [])[1];
    // Teams Room Req 格式：Patron MMID : 80156276
    if (/^Room Req\b/i.test(l) || (id && !(cur && cur.req && !cur.id))) { cur = { lines: [], id: id || '', req: /^Room Req\b/i.test(l) }; blocks.push(cur); }
    if (!cur) {                                        // 標題行：⭐️11/27～30行程⭐️
      const d = impDates_(l, null);
      if (d) defDates = d;
      const day = l.match(/(?:^|\D)(\d{1,2}[\/.]\d{1,2})(?!\s*[~～\-])/);
      if (!d && day) defDay = mdToYmd_(day[1]);
      return;
    }
    if (id && !cur.id) cur.id = id;
    cur.lines.push(l);
  });
  const out = { members: [], rooms: [], cars: [], skipped: [], problems: [] };
  const seen = {};
  blocks.forEach(function (b) {
    if (!b.id) return;
    const all = b.lines.join('\n');
    let en = '', zh = '';
    b.lines.forEach(function (l) {
      const pm = l.match(/^Patron\s*:\s*(.+)$/i);
      if (!en) en = pm ? normEn_(pm[1]) : impEnName_(l);
      if (!zh) { const z = l.replace(/[(（][^)）]*[)）]/g, ' ').match(/[㐀-鿿豈-﫿]{2,4}/g); if (z) zh = (z.filter(function (w) { return !IMP_ROOMWORD.test(w); })[0] || ''); }
    });
    const note = [];
    (all.match(/[(（]([^)）]{1,30})[)）]/g) || []).forEach(function (x) { const t = x.slice(1, -1).trim(); if (!/^[×xX✗✘✅]$/.test(t)) note.push(t.replace(/连同房|連同房|连通房/, '連通房')); });
    b.lines.forEach(function (l) { if (/^SHARER/i.test(l)) note.push(l.replace(/\s+/g, ' ')); });
    if (!seen[b.id]) { seen[b.id] = 1; out.members.push({ id: b.id, en: en, zh: zh }); }
    const label = b.id + (en ? ' ' + en : '');
    // 訂房
    const rc = (all.match(/\b[SsOoFf][A-Za-z]{3}\b/g) || []).filter(function (w) { return codeToRoom_(w); })[0] ||
      ((all.match(/Room Type\s*:\s*([A-Za-z]{4})/i) || [])[1] || '');
    if (rc) {
      const room = codeToRoom_(rc);
      const tm = all.match(/Check-?\s*IN\s*:\s*(\d{4}[\/.]\d{1,2}[\/.]\d{1,2})[\s\S]*Check-?\s*OUT\s*:\s*(\d{4}[\/.]\d{1,2}[\/.]\d{1,2})/i);
      const d = tm ? { ci: mdToYmd_(tm[1]), co: mdToYmd_(tm[2]) } : (impDates_(all) || defDates);
      const code = ((all.match(/\bR(?!\d{4}\b)[A-Z0-9]{5}\b/) || [])[0] || '');
      if (IMP_SKIP.test(all)) { out.skipped.push(label + ' ' + rc.toUpperCase() + (code ? ' ' + code : '') + '（標了取消／×）'); }
      else if (!room || !d) { out.problems.push(label + '：' + (!room ? '房型看不懂' : '找不到日期')); }
      else out.rooms.push({ memberId: b.id, nameEn: en, tower: room.tower, room: room.room, roomCode: rc.toUpperCase(), ci: d.ci, co: d.co,
        nights: daysBetween_(d.ci, d.co), code: code, note: note.join('；') });
    }
    // 訂車
    const type = /送機|送机|drop/i.test(all) ? '送機' : /接機|接机|pick/i.test(all) ? '接機' : '';
    const fl = (all.match(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{2,4})\b/) || []);
    if (type && fl[0]) {
      const day = (all.match(/(?:^|\D)(\d{1,2}[\/.]\d{1,2})(?!\d)/) || [])[1];
      const ymd = day ? mdToYmd_(day) : defDay;
      const times = all.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g) || [];
      const pax = parseInt((all.match(/(\d{1,2})\s*(?:位|人|pax)/i) || [])[1], 10) || 1;
      if (IMP_SKIP.test(all)) out.skipped.push(label + ' ' + type + ' ' + fl[0] + '（標了取消／×）');
      else if (!ymd || !times.length) out.problems.push(label + ' ' + type + '：' + (!ymd ? '找不到日期' : '找不到時間'));
      else {
        const ft = ymd + ' ' + ('0' + times[0]).slice(-5);
        let pick = '';
        if (type === '送機') pick = times[1] ? ymd + ' ' + ('0' + times[1]).slice(-5) : '';
        out.cars.push({ memberId: b.id, nameEn: en, type: type, flight: (fl[1] + fl[2]).toUpperCase(), ftime: ft, pickup: pick, pax: pax,
          done: /✅|已訂|已安排/.test(all), note: note.join('；') });
      }
    }
  });
  return out;
}
function importPreview_(r) {
  const known = {};
  readRows_(SHEETS.CUST).forEach(function (c) { if (c['會員ID']) known[c['會員ID']] = 1; });
  const L = [];
  const newM = r.members.filter(function (m) { return !known[m.id]; });
  L.push('📥 我讀到這些，確認後才會鍵入：');
  if (r.members.length) L.push('\n👤 會員 ' + r.members.length + ' 位' + (newM.length ? '（新的 ' + newM.length + ' 位）' : '（都已在名單）') +
    '\n' + r.members.map(function (m) { return (known[m.id] ? '・' : '🆕') + m.id + ' ' + [m.zh, m.en].filter(Boolean).join(' '); }).join('\n'));
  if (r.rooms.length) L.push('\n🏨 訂房 ' + r.rooms.length + ' 筆\n' + r.rooms.map(function (b) {
    return '・' + b.memberId + ' ' + b.roomCode + ' ' + shortMD_(b.ci) + '~' + shortMD_(b.co) + ' ' + (b.code || '（沒有代號）') + (b.note ? '｜' + b.note : ''); }).join('\n'));
  if (r.cars.length) L.push('\n🚗 訂車 ' + r.cars.length + ' 筆\n' + r.cars.map(function (c) {
    return '・' + c.memberId + ' ' + c.type + ' ' + c.flight + ' ' + c.ftime.slice(5).replace('-', '/') + (c.pickup ? '（上車 ' + c.pickup.slice(11) + '）' : '') + ' ' + c.pax + '位' + (c.done ? '・已安排' : ''); }).join('\n'));
  if (r.skipped.length) L.push('\n⏭ 略過\n' + r.skipped.join('\n'));
  if (r.problems.length) L.push('\n⚠ 看不懂（不會鍵入）\n' + r.problems.join('\n'));
  return L.join('\n');
}
function importApply_(r, staffName) {
  const lines = r.members.filter(function (m) { return m.en || m.zh; }).map(function (m) { return [m.id, m.zh, m.en].filter(Boolean).join(' '); });
  const mem = lines.length ? bulkAddMembers_(lines.join('\n'), '', staffName) : { added: [], updated: [] };
  const done = [], bad = [];
  r.rooms.forEach(function (b) {
    const res = staffPreBook_(Object.assign({}, b, { via: '小幫手：', silent: true }), staffName);
    (res.ok ? done : bad).push((res.ok ? res.id + ' ' : '') + b.memberId + ' ' + b.roomCode + ' ' + shortMD_(b.ci) + '~' + shortMD_(b.co) + (res.ok ? '' : '：' + res.msg));
  });
  const custs = readRows_(SHEETS.CUST);
  r.cars.forEach(function (c) {
    const cu = custs.filter(function (x) { return x['會員ID'] === c.memberId; }).sort(function (a, b) { return a['登記狀態'] === REG.BOUND ? -1 : 1; })[0] || {};
    let id;
    withLock_(function () {
      id = nextId_('C');
      appendText_(sheet_(SHEETS.CAR), [id, c.done ? ST.CAR_OK : ST.CAR_PENDING, c.type, c.memberId, cu['中文姓名'] || '', cu['英文姓名'] || c.nameEn || '',
        c.flight, c.ftime, c.pickup, String(c.pax), '小幫手：' + staffName, c.done ? staffName : '', now_(), c.done ? now_() : '',
        cu['登記狀態'] === REG.BOUND ? cu['LINE userId'] : '', '', c.note || '', '']);
    });
    done.push(id + ' ' + c.memberId + ' ' + c.type + ' ' + c.flight);
  });
  log_('小幫手匯入', staffName + '：會員 +' + mem.added.length + '、訂房／訂車 ' + done.length + ' 筆');
  return '✅ 鍵入完成' + (mem.added.length ? '\n👤 新增會員 ' + mem.added.length + ' 位' : '') + (mem.updated.length ? '\n👤 補上資料 ' + mem.updated.length + ' 位' : '') +
    (done.length ? '\n\n' + done.join('\n') : '') + (bad.length ? '\n\n⚠ 沒鍵入：\n' + bad.join('\n') : '') +
    '\n\n（沒有通知客人；客人綁定後查「我的預約」就看得到）';
}

/** 匯入飯店玩家名單：每行「會員ID|英文姓名|國籍|生日(YYYY-MM-DD)」。
 *  已有的會員：英文姓名改成飯店的正式寫法、補上國籍和生日（中文姓名不動）；沒有的就新增。一次讀寫，幾百筆也很快 */
function importPlayers_(text, staffName) {
  let added = 0, updated = 0, renamed = [];
  withLock_(function () {
    const sh = sheet_(SHEETS.CUST), head = HEADERS[SHEETS.CUST], last = sh.getLastRow();
    const col = function (h) { return head.indexOf(h); };
    const vals = last >= 2 ? sh.getRange(2, 1, last - 1, head.length).getDisplayValues() : [];
    const idx = {};
    vals.forEach(function (v, i) { const id = String(v[col('會員ID')]).trim(); if (id) (idx[id] = idx[id] || []).push(i); });
    const add = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      const p = line.split('|').map(function (x) { return String(x || '').trim(); });
      if (!/^\d{8}$/.test(p[0])) return;
      const id = p[0], en = normEn_(p[1]), cc = p[2].toUpperCase(), bd = /^\d{4}-\d{2}-\d{2}$/.test(p[3]) ? p[3] : '';
      if (idx[id]) {
        let changed = false;
        idx[id].forEach(function (i) {
          const v = vals[i];
          if (en && v[col('英文姓名')] !== en) { if (v[col('英文姓名')]) renamed.push(id + ' ' + v[col('英文姓名')] + ' → ' + en); v[col('英文姓名')] = en; changed = true; }
          if (cc && v[col('國籍')] !== cc) { v[col('國籍')] = cc; changed = true; }
          if (bd && v[col('生日')] !== bd) { v[col('生日')] = bd; changed = true; }
        });
        if (changed) updated++;
        return;
      }
      const o = { '會員ID': id, '英文姓名': en, '國籍': cc, '生日': bd, '狀態': '未加入', '加入時間': now_(), '登記狀態': REG.PRE, '綁定人': staffName };
      add.push(head.map(function (h) { return o[h] || ''; }));
      idx[id] = [];
      added++;
    });
    if (vals.length) sh.getRange(2, 1, vals.length, head.length).setNumberFormat('@').setValues(vals);
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, head.length).setNumberFormat('@').setValues(add);
  });
  log_('會員管理', staffName + ' 匯入玩家名單：新增 ' + added + '、更新 ' + updated);
  return { added: added, updated: updated, renamed: renamed };
}

/** 圖文選單（四格：訂房、訂車、我的會員、專屬公關），用 Messaging API 設成預設選單；在編輯器執行一次即可 */
function 設定圖文選單() {
  const liff = PropertiesService.getScriptProperties().getProperty('LIFF_ID');
  if (!liff) throw new Error('還沒設定 LIFF_ID');
  const u = function (p) { return { type: 'uri', label: p, uri: 'https://liff.line.me/' + liff + '?p=' + p }; };
  const area = function (x, y, action) { return { bounds: { x: x, y: y, width: 1250, height: 843 }, action: action }; };
  const rm = lineFetch_('c', 'post', '/v2/bot/richmenu', {
    size: { width: 2500, height: 1686 }, selected: true, name: 'INSPIRE 四格選單 ' + todayYmd_(), chatBarText: '選單',
    areas: [area(0, 0, u('room')), area(1250, 0, u('car')), area(0, 843, u('reg')),
      area(1250, 843, { type: 'message', label: '專屬公關', text: '認識小魏JOY' })],
  });
  const img = UrlFetchApp.fetch('https://inspirekorea.vercel.app/img/richmenu_v4.jpg?v=' + Date.now());
  if (img.getResponseCode() !== 200) throw new Error('選單圖片下載失敗：' + img.getResponseCode());
  const up = UrlFetchApp.fetch('https://api-data.line.me/v2/bot/richmenu/' + rm.richMenuId + '/content', {
    method: 'post', contentType: 'image/jpeg', payload: img.getBlob().getBytes(), muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token_('c') } });
  if (up.getResponseCode() !== 200) throw new Error('選單圖片上傳失敗：' + up.getContentText());
  lineFetch_('c', 'post', '/v2/bot/user/all/richmenu/' + rm.richMenuId);
  Logger.log('✅ 新的圖文選單已上線：' + rm.richMenuId);
  log_('圖文選單', '設定四格選單 ' + rm.richMenuId);
}

/** 照片不清楚等，請客人重新上傳 */
function rejectReg_(uid, reason, staffName) {
  const found = findRow_(SHEETS.CUST, 'LINE userId', uid);
  if (!found) return { ok: false, msg: '找不到這位客人。' };
  const c = found.data;
  if (c['登記狀態'] === REG.BOUND) return { ok: false, msg: c['中文姓名'] + ' 已經綁定了。' };
  if (c['證件檔案ID']) trashFile_(c['證件檔案ID']);
  setCells_(SHEETS.CUST, found.row, { '登記狀態': REG.NONE, '證件檔案ID': '', '證件檔案': '', '備註': '退件：' + reason + '（' + staffName + '）' });
  const res = push_('c', uid, [linkText_('不好意思，' + (reason || '照片看不太清楚') + '，麻煩再上傳一次 🙏', [['📷 重新上傳', 'reg']], uid)]);
  return { ok: true, msg: '已請 ' + (c['中文姓名'] || c['LINE名稱']) + ' 重新上傳' + (res.ok ? '。' : '，但通知失敗：' + res.error) };
}

function pendingRegs_() {
  return readRows_(SHEETS.CUST).filter(function (c) {
    return c['登記狀態'] === REG.WAIT_BIND || c['登記狀態'] === REG.APPLYING;
  });
}

function staffRegBubble_(c) {
  const applying = c['登記狀態'] === REG.APPLYING;
  const uid = c['LINE userId'];
  const footer = [];
  if (c['證件檔案']) footer.push({ type: 'button', style: 'secondary', height: 'sm',
    action: { type: 'uri', label: '查看' + c['證件類型'] + '照片', uri: c['證件檔案'] } });
  footer.push({ type: 'button', style: 'primary', color: C.plum, height: 'sm',
    action: { type: 'postback', label: applying ? '會員卡辦好了，輸入卡號' : '輸入會員卡號綁定', data: 'a=bind&u=' + uid, displayText: '綁定 ' + c['中文姓名'] + ' 的會員卡號' } });
  footer.push({ type: 'button', style: 'secondary', height: 'sm',
    action: { type: 'postback', label: '照片不清楚，請重傳', data: 'a=reject&u=' + uid } });
  footer.push({ type: 'text', text: '也可以長按這則訊息「回覆」會員卡號', size: 'xxs', color: C.mute, align: 'center', margin: 'sm' });
  return {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', paddingAll: '16px', backgroundColor: C.plum, contents: [
      { type: 'text', text: applying ? '📘 代辦會員卡（護照）' : '🪪 新會員登記', color: '#FFFFFF', weight: 'bold', size: 'md' },
    ] },
    body: { type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'sm', contents: [
      row_('客人', [c['中文姓名'], c['英文姓名']], { bold: true }),
      row_('LINE', c['LINE名稱'] || '-'),
      row_('上傳', c['證件類型'] + '・' + String(c['登記時間']).slice(5, 16)),
      row_('要做的事', applying ? '用護照幫客人辦 INSPIRE 會員卡，辦好後輸入卡號' : '看會員卡照片，輸入卡號綁定', { bold: true }),
    ] },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px', contents: footer },
  };
}

function staffRegFlex_(c) {
  return { type: 'flex', altText: (c['登記狀態'] === REG.APPLYING ? '📘 代辦會員卡：' : '🪪 新會員登記：') + c['中文姓名'] + ' ' + c['英文姓名'],
    contents: staffRegBubble_(c) };
}

/* ----- 網頁用 ----- */

function apiBind(key, uid, memberId) {
  const staff = auth_(key);
  const r = bindMember_(uid, memberId, staff.name);
  return { ok: r.ok, msg: r.msg, customers: listCustomers_() };
}

/** 會員管理：可訂房型、Casino Tier、後台備註、會員ID */
function apiSaveMember(key, uid, d) {
  const staff = adminAuth_(key);
  d = d || {};
  const access = ACCESS[d.access] ? d.access : DEFAULT_ACCESS;
  const tier = String(d.tier || '').trim().slice(0, 30);
  const note = String(d.note || '').trim().slice(0, 500);
  const memberId = String(d.memberId || '').trim().toUpperCase();
  const msg = withLock_(function () {
    const found = findCustByKey_(uid);
    if (!found) throw new Error('找不到這位客人，請重新整理。');
    const upd = { '可訂房型': access, 'Casino Tier': tier, '後台備註': note };
    if (d.agent !== undefined) {
      const an = String(d.agent || '').trim();
      if (an && !readRows_(SHEETS.AGENT).some(function (a) { return a['名稱'] === an; })) throw new Error('找不到 AGENT「' + an + '」。');
      upd['AGENT'] = an;
    }
    if (d.birthday !== undefined) {
      const raw = String(d.birthday || '').trim();
      const bd = raw ? normBirthday_(raw) : '';
      if (raw && !bd) throw new Error('生日格式看不懂，請填「3/15」或「1985/3/15」。');
      upd['生日'] = bd;
    }
    const nameZh = String(d.nameZh || '').trim().slice(0, 30);
    const nameEn = String(d.nameEn || '').trim().replace(/\s+/g, ' ').toUpperCase();
    if (nameZh) upd['中文姓名'] = nameZh;
    if (nameEn) {
      if (!/^[A-Z][A-Z ,.'-]{1,59}$/.test(nameEn)) throw new Error('英文姓名只能用英文字母。');
      upd['英文姓名'] = nameEn;
    }
    if (memberId && memberId !== found.data['會員ID']) {
      if (!/^[A-Z0-9-]{3,30}$/.test(memberId)) throw new Error('會員ID 格式不對。');
      const dup = readRows_(SHEETS.CUST).some(function (r) { return r['會員ID'] === memberId && r['LINE userId'] !== uid; });
      if (dup) throw new Error('會員ID ' + memberId + ' 已經綁定在另一位客人。');
      upd['會員ID'] = memberId;
    }
    setCells_(SHEETS.CUST, found.row, upd);
    if (upd['會員ID'] && found.data['登記狀態'] === REG.BOUND) attachPreBookings_(uid, upd['會員ID'], Object.assign({}, found.data, upd));
    log_('會員管理', staff.name + ' 更新 ' + (found.data['中文姓名'] || found.data['LINE名稱']) + '：' + access + (upd['會員ID'] ? '、會員ID ' + memberId : ''));
    return '已儲存 ' + (found.data['中文姓名'] || found.data['LINE名稱']);
  });
  return { ok: true, msg: msg, customers: listCustomers_() };
}

/* ============================================================
 * AGENT：看自己底下客人的預訂，幫客人送出訂房／訂車需求，綁定小幫手收通知
 * ============================================================ */
function agentLink_(key) {
  const url = PropertiesService.getScriptProperties().getProperty('WEBAPP_URL');
  return url ? url + '?a=' + key : '';
}
function findAgent_(key) {
  if (!key || String(key).length < 20) return null;
  let r = null;
  try { r = readRows_(SHEETS.AGENT).filter(function (x) { return x['金鑰'] === key && isOn_(x['啟用']); })[0]; } catch (_) {}
  return r ? { name: r['名稱'], key: key } : null;
}
function agentAuth_(key) {
  const a = findAgent_(key);
  if (!a) throw new Error('AGENT 連結已失效，請向小魏索取新連結。');
  return a;
}
function listAgents_() {
  let rows = [];
  try { rows = readRows_(SHEETS.AGENT); } catch (_) {}
  const custs = readRows_(SHEETS.CUST);
  return rows.map(function (r) {
    return { name: r['名稱'], on: isOn_(r['啟用']), bound: !!r['小幫手 userId'], link: agentLink_(r['金鑰']),
      count: custs.filter(function (c) { return c['AGENT'] === r['名稱']; }).length };
  });
}
function apiAddAgent(key, name) {
  adminAuth_(key);
  name = String(name || '').trim().slice(0, 30);
  if (!name) throw new Error('請輸入 AGENT 名稱。');
  const code = withLock_(function () {
    if (readRows_(SHEETS.AGENT).some(function (a) { return a['名稱'] === name; })) throw new Error('已經有叫「' + name + '」的 AGENT。');
    const k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    appendText_(sheet_(SHEETS.AGENT), [name, k, '是', now_(), '', '']);
    return makeBindCode_(k);
  });
  return { ok: true, msg: '已新增 AGENT ' + name, code: code, agents: listAgents_() };
}
function apiAgentBindCode(key, name) {
  adminAuth_(key);
  const f = findRow_(SHEETS.AGENT, '名稱', name);
  if (!f) throw new Error('找不到這個 AGENT。');
  return { ok: true, code: makeBindCode_(f.data['金鑰']) };
}
function apiSetAgentOn(key, name, on) {
  adminAuth_(key);
  const f = findRow_(SHEETS.AGENT, '名稱', name);
  if (!f) throw new Error('找不到這個 AGENT。');
  setCells_(SHEETS.AGENT, f.row, { '啟用': on ? '是' : '否' });
  return { ok: true, msg: name + (on ? ' 已啟用' : ' 已停用（連結和通知都會停止）'), agents: listAgents_() };
}

/** AGENT 網頁：他底下的客人＋預訂 */
function agentInit(key) {
  const ag = agentAuth_(key);
  const mine = readRows_(SHEETS.CUST).filter(function (c) { return c['AGENT'] === ag.name && (c['LINE userId'] || c['會員ID']); });
  const uids = mine.map(function (c) { return c['LINE userId']; }).filter(Boolean);
  const mids = mine.filter(function (c) { return !c['LINE userId']; }).map(function (c) { return c['會員ID']; });
  const owns = function (r) { return r['LINE userId'] ? uids.indexOf(r['LINE userId']) >= 0 : mids.indexOf(r['會員ID']) >= 0; };
  const since = addDays_(todayYmd_(), -60);
  const pub = function (x, kind) { const o = kind === 'room' ? publicRoom_(x) : publicCar_(x); o.uid = custKey_(x); o.source = x['來源']; return o; };
  return {
    agent: ag.name,
    customers: mine.map(function (c) {
      return { uid: custKey_(c), nameZh: c['中文姓名'] || c['LINE名稱'], nameEn: c['英文姓名'], memberId: c['會員ID'],
        registered: isRegistered_(c), pre: !c['LINE userId'], tier: c['Casino Tier'] || CFG.REQ.TIER, rooms: allowedRooms_(c) };
    }),
    rooms: readRows_(SHEETS.ROOM).filter(function (r) { return owns(r) && r['退房日期'] >= since; }).map(function (r) { return pub(r, 'room'); }).reverse(),
    cars: readRows_(SHEETS.CAR).filter(function (r) { return owns(r) && String(r['航班時間']).slice(0, 10) >= since; }).map(function (r) { return pub(r, 'car'); }).reverse(),
    cfg: { towers: CFG.TOWERS, maxRoomPeople: CFG.MAX_ROOM_PEOPLE, maxCarPax: CFG.MAX_CAR_PAX, checkin: CFG.CHECKIN_TIME, checkout: CFG.CHECKOUT_TIME, today: todayYmd_() },
  };
}
function agentCust_(ag, key) {
  const f = findCustByKey_(key);
  if (!f || f.data['AGENT'] !== ag.name) throw new Error('這位客人不在您的名單裡。');
  if (f.data['LINE userId'] && !isRegistered_(f.data)) throw new Error('這位客人還在等小魏綁定會員卡，綁定後就可以下單。');
  if (!f.data['會員ID']) throw new Error('這位客人還沒有會員ID。');
  return f.data;
}
function agentSubmitRoom(key, d) {
  const ag = agentAuth_(key);
  const cust = agentCust_(ag, d.uid);
  const b = createRoomRequest_(cust['LINE userId'] || '', cust, validateCustomerRoom_(d, cust), 'AGENT：' + ag.name);
  return { ok: true, msg: '已送出訂房需求 ' + b.id + '，小魏確認後會通知您和客人。', data: agentInit(key) };
}
/** AGENT 申請改日期：同房型、新日期 → 送出改期需求；小魏確認新代號後，原本那筆自動取消 */
function agentChangeRoom(key, id, d) {
  const ag = agentAuth_(key);
  const f = findRow_(SHEETS.ROOM, '編號', id);
  if (!f) throw new Error('找不到 ' + id + '。');
  const o = f.data;
  const cust = agentCust_(ag, custKey_(o));
  if (o['狀態'] === ST.CANCELLED) throw new Error(id + ' 已經取消了。');
  if (o['退房日期'] <= todayYmd_()) throw new Error(id + ' 已經退房了。');
  if (readRows_(SHEETS.ROOM).some(function (r) { return r['改自'] === id && r['狀態'] === ST.ROOM_PENDING; })) throw new Error(id + ' 已經有一筆改期需求在處理中了。');
  const r = validateCustomerRoom_({ tower: o['樓'], room: o['房型'], ci: d.ci, co: d.co, people: parseInt(o['人數'], 10) || 1 }, null);
  if (r.ci === o['入住日期'] && r.co === o['退房日期']) throw new Error('日期沒有變更。');
  const b = createRoomRequest_(o['LINE userId'] || '', cust, r, 'AGENT：' + ag.name, o);
  return { ok: true, msg: '已送出改期需求 ' + b.id + '（' + fmtMD_(r.ci) + '～' + fmtMD_(r.co) + '），小魏改好後原本的 ' + id + ' 會自動取消。', data: agentInit(key) };
}
/** 改期完成：沿用原訂房代號，新的這筆確認、原本那筆取消；通知 AGENT（不另外傳給客人，客人查「我的預約」就看得到） */
function confirmChange_(id, staffName) {
  let b, orig;
  const err = withLock_(function () {
    const f = findRow_(SHEETS.ROOM, '編號', id);
    if (!f) return '找不到 ' + id + '。';
    if (!f.data['改自']) return id + ' 不是改期需求。';
    if (f.data['狀態'] !== ST.ROOM_PENDING) return id + ' 已經是「' + f.data['狀態'] + '」' + (f.data['處理人'] ? '（' + f.data['處理人'] + '）' : '') + '，不用再處理。';
    const o = findRow_(SHEETS.ROOM, '編號', f.data['改自']);
    orig = o ? o.data : null;
    const code = orig ? orig['訂房代號'] : '';
    setCells_(SHEETS.ROOM, f.row, { '訂房代號': code, '狀態': ST.ROOM_OK, '處理人': staffName, '確認時間': now_(), '備註': '改期自 ' + f.data['改自'] });
    if (o && o.data['狀態'] !== ST.CANCELLED) setCells_(SHEETS.ROOM, o.row, { '狀態': ST.CANCELLED, '處理人': staffName, '備註': '已改期為 ' + id + '（' + now_() + '）' });
    b = rowToRoom_(Object.assign({}, f.data, { '訂房代號': code }));
    return '';
  });
  if (err) return { ok: false, msg: err };
  notifyAgent_(b.uid, '✅ 改期完成 ' + id + '（原 ' + b.from + '）\n' + b.nameZh + ' ' + b.nameEn + '\n' + b.tower + '・' + b.room + '\n' + fmtYmd_(b.ci) + ' → ' + fmtYmd_(b.co) + (b.code ? '\n訂房代號：' + b.code : ''), b.memberId);
  log_('改期', staffName + ' 完成 ' + id + '（原 ' + b.from + '）');
  return { ok: true, msg: '✅ ' + id + ' 改期完成：' + fmtMD_(b.ci) + '～' + fmtMD_(b.co) + (b.code ? '（代號 ' + b.code + '）' : '') + '，原本的 ' + b.from + ' 已取消，也通知 AGENT 了。' };
}
/** 無法改期：這筆需求取消，原訂房不變；把原因告訴 AGENT */
function rejectChange_(id, reason, staffName) {
  reason = String(reason || '').trim().slice(0, 200) || '飯店無法安排';
  let f;
  const err = withLock_(function () {
    f = findRow_(SHEETS.ROOM, '編號', id);
    if (!f) return '找不到 ' + id + '。';
    if (f.data['狀態'] !== ST.ROOM_PENDING) return id + ' 已經是「' + f.data['狀態'] + '」，不用再處理。';
    setCells_(SHEETS.ROOM, f.row, { '狀態': ST.CANCELLED, '處理人': staffName, '備註': '無法改期：' + reason });
    return '';
  });
  if (err) return { ok: false, msg: err };
  const d = f.data;
  notifyAgent_(d['LINE userId'], '❌ 無法改期 ' + id + '\n' + d['中文姓名'] + ' ' + d['英文姓名'] + '\n想改成 ' + fmtYmd_(d['入住日期']) + ' → ' + fmtYmd_(d['退房日期']) +
    '\n原因：' + reason + '\n原本的訂房 ' + d['改自'] + ' 維持不變。', d['會員ID']);
  log_('改期', staffName + ' 無法改期 ' + id + '：' + reason);
  return { ok: true, msg: '已回覆 ' + id + ' 無法改期（' + reason + '），已通知 AGENT，原訂房 ' + d['改自'] + ' 不變。' };
}
function apiChangeDone(key, id) {
  const staff = auth_(key);
  const r = confirmChange_(id, staff.name);
  return { ok: r.ok, msg: r.msg, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), quota: safeQuota_() };
}
function apiChangeReject(key, id, reason) {
  const staff = auth_(key);
  const r = rejectChange_(id, reason, staff.name);
  return { ok: r.ok, msg: r.msg, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), quota: safeQuota_() };
}

function origLabel_(id) {
  const f = findRow_(SHEETS.ROOM, '編號', id);
  if (!f) return id;
  return id + (f.data['訂房代號'] ? '・' + f.data['訂房代號'] : '') + '\n' + fmtMD_(f.data['入住日期']) + ' → ' + fmtMD_(f.data['退房日期']);
}
function changeNote_(o) {
  return '改期：原 ' + o['編號'] + (o['訂房代號'] ? ' 代號 ' + o['訂房代號'] : '') + '，' + o['入住日期'] + '~' + o['退房日期'];
}

function agentSubmitCar(key, d) {
  const ag = agentAuth_(key);
  const cust = agentCust_(ag, d.uid);
  const c = createCarRequest_(cust['LINE userId'] || '', cust, validateCustomerCar_(d), 'AGENT：' + ag.name);
  return { ok: true, msg: '已送出' + c.type + '需求 ' + c.id + '，小魏安排好會通知您和客人。', data: agentInit(key) };
}

/** 推播給客人所屬的 AGENT（AGENT 有綁定小幫手才會收到） */
function notifyAgent_(uid, text, memberId) {
  try {
    const c = uid ? findRow_(SHEETS.CUST, 'LINE userId', uid) : (memberId ? findCustByKey_('M:' + memberId) : null);
    const name = c && c.data['AGENT'];
    if (!name) return;
    const a = readRows_(SHEETS.AGENT).filter(function (x) { return x['名稱'] === name && isOn_(x['啟用']) && x['小幫手 userId']; })[0];
    if (!a) return;
    const res = push_('h', a['小幫手 userId'], [text_('【' + name + '】\n' + text)]);
    if (!res.ok) log_('AGENT 通知', name + '：' + res.error);
  } catch (err) { log_('AGENT 通知', err.message); }
}
function notifyAgentNew_(kind, x) {
  notifyAgent_(x.uid, (kind === 'room'
    ? (x.from ? '🔁 改期需求 ' + x.id + '（原 ' + x.from + '）' : '🏨 新訂房需求 ' + x.id) + '\n' + x.nameZh + ' ' + x.nameEn + '\n' + x.tower + '・' + x.room + '\n' + fmtYmd_(x.ci) + ' → ' + fmtYmd_(x.co) + '\n小魏確認後會再通知您。'
    : '🚗 新' + x.type + '需求 ' + x.id + '\n' + x.nameZh + ' ' + x.nameEn + '\n航班 ' + x.flight + '・' + fmtDT_(x.ftime) + '\n小魏安排好會再通知您。'), x.memberId);
}

function apiReject(key, uid, reason) {
  const staff = auth_(key);
  const r = rejectReg_(uid, String(reason || '照片看不太清楚').slice(0, 60), staff.name);
  return { ok: r.ok, msg: r.msg, customers: listCustomers_() };
}

/* ============================================================
 * 彈窗（LIFF）API：用 LINE 登入的身分驗證，只能看、改自己的資料
 * ============================================================ */

function handleApi_(body) {
  let sub, uid;
  try { sub = verifyIdToken_(body.idToken); }
  catch (err) { return { ok: false, auth: true, error: err.message }; }
  try { uid = resolveLiffUser_(sub, body.t); }
  catch (err) { return { ok: false, error: err.message }; }
  if (!uid) return { ok: false, needLink: true, error: '請從和小魏的聊天室裡的按鈕打開這個頁面（第一次需要）。' };

  const action = String(body.api || '');
  const d = body.data || {};
  try {
    const cust = upsertCustomer_(uid);
    if (!cust) return { ok: false, error: '請先把「' + CFG.ACCOUNT_NAME + '」加為好友，再打開這個頁面。', notFriend: true };

    if (action === 'me') return meResponse_(uid);
    if (action === 'bindself') {
      if (!d.confirm) {
        selfBindTry_(uid);
        const L = selfBindLookup_(uid, d.memberId);
        if (L.status === 'taken') return { ok: false, error: '這個會員卡號已經綁定在其他 LINE 帳號，請直接留言給小魏處理。' };
        if (L.status === 'found') return { ok: true, confirm: true, memberId: L.mid, masked: L.masked };
        if (L.status === 'new' && !d.nameEn) return { ok: true, needName: true, memberId: L.mid };
      }
      const r = selfBind_(uid, d.memberId, d.nameEn || '');
      return meResponse_(uid, { msg: '綁定完成', bound: true, pre: r.pre || 0 });
    }
    if (action === 'register') {
      const st = submitRegistration_(uid, validateRegistration_(d));
      return meResponse_(uid, { msg: st === REG.APPLYING ? '已收到護照照片' : '已收到會員卡照片' });
    }
    const fresh = findRow_(SHEETS.CUST, 'LINE userId', uid).data;
    if (!isRegistered_(fresh)) {
      const waiting = fresh['登記狀態'] === REG.WAIT_BIND || fresh['登記狀態'] === REG.APPLYING;
      return { ok: false, needReg: true, error: waiting ? '小魏還在幫您綁定會員卡，綁定好就可以預約了。' : '請先完成會員登記。' };
    }

    if (action === 'room') {
      const b = createRoomRequest_(uid, fresh, validateCustomerRoom_(d, fresh), '客人');
      return meResponse_(uid, { created: b.id, msg: '已收到您的訂房需求' });
    }
    if (action === 'car') {
      const c = createCarRequest_(uid, fresh, validateCustomerCar_(d), '客人');
      return meResponse_(uid, { created: c.id, msg: '已收到您的' + c.type + '需求' });
    }
    if (action === 'cancel') {
      const r = customerCancel_(uid, String(d.id || ''));
      return meResponse_(uid, { msg: r });
    }
    return { ok: false, error: '不支援的操作。' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function meResponse_(uid, extra) {
  const c = findRow_(SHEETS.CUST, 'LINE userId', uid).data;
  const today = todayYmd_();
  const since = addDays_(today, -400);   // 過去預約：保留一年多
  const rooms = readRows_(SHEETS.ROOM).filter(function (r) {
    return r['LINE userId'] === uid && r['退房日期'] >= since;
  }).map(publicRoom_);
  const cars = readRows_(SHEETS.CAR).filter(function (r) {
    return r['LINE userId'] === uid && r['航班時間'].slice(0, 10) >= since;
  }).map(publicCar_);
  return Object.assign({
    ok: true,
    profile: {
      memberId: isRegistered_(c) ? c['會員ID'] : '', nameZh: c['中文姓名'], nameEn: c['英文姓名'], registered: isRegistered_(c),
      tier: c['Casino Tier'] || CFG.REQ.TIER,
      regStatus: c['登記狀態'] || '', docType: c['證件類型'] || '', regAt: c['登記時間'] || '',
      rejected: !c['登記狀態'] && /^退件：/.test(c['備註'] || '') ? c['備註'].replace(/^退件：/, '').replace(/（.*）$/, '') : '',
    },
    rooms: rooms, cars: cars,
    cfg: {
      towers: CFG.TOWERS, rooms: CFG.ROOMS, allowed: allowedRooms_(c), maxRoomPeople: CFG.MAX_ROOM_PEOPLE, maxCarPax: CFG.MAX_CAR_PAX,
      checkin: CFG.CHECKIN_TIME, checkout: CFG.CHECKOUT_TIME, noteDepart: CFG.NOTE_DEPART, noteArrive: CFG.NOTE_ARRIVE,
      today: today,
    },
  }, extra || {});
}

/** 給客人看的欄位（不含內部備註、處理人、LINE userId） */
function publicRoom_(r) {
  const st = r['狀態'];
  return {
    kind: 'room', id: r['編號'], status: st === ST.FAILED ? ST.ROOM_OK : st, code: r['訂房代號'],
    memberId: r['會員ID'], nameZh: r['中文姓名'], nameEn: r['英文姓名'], tower: r['樓'], room: r['房型'],
    ci: r['入住日期'], co: r['退房日期'], nights: parseInt(r['晚數'], 10) || 0, people: parseInt(r['人數'], 10) || 1,
    created: r['建立時間'],
  };
}

function publicCar_(r) {
  const st = r['狀態'];
  return {
    kind: 'car', id: r['編號'], status: st === ST.FAILED ? ST.CAR_OK : st, type: r['類型'],
    nameZh: r['中文姓名'], nameEn: r['英文姓名'], flight: r['航班'], ftime: r['航班時間'], pickup: r['上車時間'],
    pax: parseInt(r['人數'], 10) || 1, created: r['建立時間'], code: st === ST.CANCELLED ? '' : (r['訂車代號'] || ''),
  };
}

/* ----- 每位客人可訂的房型等級（「客人」工作表的「可訂房型」：全部／套房／豪華客房） ----- */
const ACCESS = { '全部': 3, '套房': 2, '豪華客房': 1 };
function roomLevel_(room) { return /^豪華/.test(room) ? 1 : /^迎仕柏|別墅|villa/i.test(room) ? 3 : 2; }
const DEFAULT_ACCESS = '豪華客房';   // 沒特別設定的客人：只能訂豪華客房
function accessLevel_(cust) { return ACCESS[String((cust && cust['可訂房型']) || '').trim()] || ACCESS[DEFAULT_ACCESS]; }
function allowedRooms_(cust) {
  const lv = accessLevel_(cust), out = {};
  Object.keys(CFG.ROOMS).forEach(function (t) { out[t] = CFG.ROOMS[t].filter(function (r) { return roomLevel_(r) <= lv; }); });
  return out;
}

function validateCustomerRoom_(d, cust) {
  const r = {
    tower: String(d.tower || ''), room: String(d.room || ''),
    ci: String(d.ci || ''), co: String(d.co || ''), people: parseInt(d.people, 10),
  };
  if (CFG.TOWERS.indexOf(r.tower) < 0) throw new Error('請選擇樓。');
  if ((CFG.ROOMS[r.tower] || []).indexOf(r.room) < 0) throw new Error('請選擇房型。');
  if (cust && roomLevel_(r.room) > accessLevel_(cust)) throw new Error('這個房型請直接和小魏聯繫安排 🙏');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.ci) || !/^\d{4}-\d{2}-\d{2}$/.test(r.co)) throw new Error('請選擇入住和退房日期。');
  if (r.ci < todayYmd_()) throw new Error('入住日期不能是過去的日期。');
  r.nights = daysBetween_(r.ci, r.co);
  if (r.nights < 1) throw new Error('退房日期要晚於入住日期。');
  if (r.nights > 60) throw new Error('入住超過 60 晚，請確認日期。');
  if (!(r.people >= 1 && r.people <= CFG.MAX_ROOM_PEOPLE)) throw new Error('每間房最多 ' + CFG.MAX_ROOM_PEOPLE + ' 位。');
  return r;
}

function validateCustomerCar_(d) {
  const dt = function (v) { return String(v || '').replace('T', ' ').slice(0, 16); };
  const c = {
    type: String(d.type || ''), flight: String(d.flight || '').replace(/\s/g, '').toUpperCase(),
    ftime: dt(d.ftime), pickup: dt(d.pickup), pax: parseInt(d.pax, 10),
  };
  const isDT = function (v) { return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v); };
  if (c.type !== '接機' && c.type !== '送機') throw new Error('請選擇接機或送機。');
  if (!/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(c.flight)) throw new Error('請輸入正確的航班號碼，例如 BR160。');
  if (!isDT(c.ftime)) throw new Error('請選擇班機' + (c.type === '接機' ? '抵達' : '起飛') + '時間。');
  if (c.ftime.slice(0, 10) < todayYmd_()) throw new Error('班機日期不能是過去的日期。');
  if (c.type === '送機') {
    if (!isDT(c.pickup)) throw new Error('請選擇預計上車時間。');
    if (c.pickup >= c.ftime) throw new Error('上車時間要早於班機起飛時間。');
    if (minutesBetween_(c.pickup, c.ftime) > 24 * 60) throw new Error('上車時間離起飛超過 24 小時，請確認日期。');
  } else {
    c.pickup = '';
  }
  if (!(c.pax >= 1 && c.pax <= CFG.MAX_CAR_PAX)) throw new Error('上車人數請填 1～' + CFG.MAX_CAR_PAX + ' 位。');
  return c;
}

/** 客人自己取消「還在處理中」的需求 */
function customerCancel_(uid, id) {
  const kind = id.charAt(0) === 'R' ? 'room' : id.charAt(0) === 'C' ? 'car' : '';
  if (!kind) throw new Error('找不到這筆預約。');
  const sheetName = kind === 'room' ? SHEETS.ROOM : SHEETS.CAR;
  let item;
  withLock_(function () {
    const found = findRow_(sheetName, '編號', id);
    if (!found || found.data['LINE userId'] !== uid) throw new Error('找不到這筆預約。');
    const pending = found.data['狀態'] === ST.ROOM_PENDING || found.data['狀態'] === ST.CAR_PENDING;
    if (!pending) throw new Error('這筆已經安排好了，要取消請直接傳訊息給小魏。');
    setCells_(sheetName, found.row, { '狀態': ST.CANCELLED, '處理人': '客人', '備註': '客人於 ' + now_() + ' 自行取消' });
    item = kind === 'room' ? rowToRoom_(found.data) : rowToCar_(found.data);
  });
  const desc = kind === 'room'
    ? item.nameZh + '（' + fmtMD_(item.ci) + ' 入住，' + item.tower + item.room + '）'
    : item.nameZh + '（' + item.type + ' ' + item.flight + '）';
  notifyStaffText_('↩️ 客人取消了 ' + id + '\n' + desc + '\n不用再處理了。');
  return '已取消 ' + id;
}

function notifyStaffText_(text) {
  notifyTargets_().forEach(function (s) {
    const res = push_('h', s['小幫手 userId'], [text_(text)]);
    if (!res.ok) log_('小幫手通知失敗', s['名稱'] + '：' + res.error);
  });
}

/** 驗證彈窗傳來的 LINE ID Token，回傳 userId */
function verifyIdToken_(idToken) {
  if (!idToken || String(idToken).length < 20) throw new Error('請重新登入。');
  const cache = CacheService.getScriptCache();
  const ck = 'idt_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken));
  const hit = cache.get(ck);
  if (hit) return hit;
  const pp = PropertiesService.getScriptProperties();
  const channelId = pp.getProperty('LOGIN_CHANNEL_ID') || String(pp.getProperty('LIFF_ID') || '').split('-')[0];
  if (!channelId) throw new Error('系統還沒設定 LIFF，請聯繫小魏。');
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post', payload: { id_token: idToken, client_id: channelId }, muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('登入已過期，請重新開啟。');
  const info = JSON.parse(res.getContentText());
  if (!info.sub) throw new Error('登入資訊不正確，請重新開啟。');
  const ttl = Math.max(60, Math.min(1800, (info.exp || 0) - Math.floor(Date.now() / 1000) - 30));
  cache.put(ck, info.sub, ttl);
  return info.sub;
}

/* ============================================================
 * 建立需求、通知小幫手
 * ============================================================ */

function createRoomRequest_(uid, cust, d, source, orig) {
  const b = {
    uid: uid, memberId: cust['會員ID'], nameZh: cust['中文姓名'], nameEn: cust['英文姓名'],
    tower: d.tower, room: d.room, ci: d.ci, co: d.co, nights: d.nights, people: d.people, code: '',
  };
  if (orig) {   // 改期：記下原本那筆，確認後自動取消原本的
    b.from = orig['編號'];
    b.note = changeNote_(orig);
  }
  withLock_(function () {
    b.id = nextId_('R');
    appendText_(sheet_(SHEETS.ROOM), [b.id, ST.ROOM_PENDING, '', b.memberId, b.nameZh, b.nameEn, b.tower, b.room,
      b.ci, b.co, String(b.nights), String(b.people), source, '', now_(), '', uid, '', b.note || '', b.from || '']);
  });
  b.status = ST.ROOM_PENDING;
  notifyStaff_('room', b, cust);
  notifyAgentNew_('room', b);
  return b;
}

function createCarRequest_(uid, cust, d, source) {
  const c = {
    uid: uid, memberId: cust['會員ID'], nameZh: cust['中文姓名'], nameEn: cust['英文姓名'],
    type: d.type, flight: d.flight, ftime: d.ftime, pickup: d.type === '送機' ? d.pickup : '', pax: d.pax,
  };
  withLock_(function () {
    c.id = nextId_('C');
    appendText_(sheet_(SHEETS.CAR), [c.id, ST.CAR_PENDING, c.type, c.memberId, c.nameZh, c.nameEn, c.flight, c.ftime,
      c.pickup, String(c.pax), source, '', now_(), '', uid, '', '']);
  });
  c.status = ST.CAR_PENDING;
  notifyStaff_('car', c, cust);
  notifyAgentNew_('car', c);
  return c;
}

function notifyStaff_(kind, item, cust) {
  const staff = notifyTargets_();
  if (!staff.length) { log_('小幫手', '沒有綁定任何使用者，' + item.id + ' 沒有通知到人'); return; }
  const msg = kind === 'room' ? staffRoomFlex_(item, cust) : staffCarFlex_(item, cust);
  const req = kind === 'room' ? text_(roomReqText_(item, cust)) : null;   // 訂車不需要 Car Req
  const ids = [];
  staff.forEach(function (s) {
    const res = push_('h', s['小幫手 userId'], req ? [msg, req] : [msg]);
    if (res.ok && res.ids) ids.push.apply(ids, res.ids);
    if (!res.ok) log_('小幫手通知失敗', s['名稱'] + '：' + res.error);
  });
  if (ids.length) {
    const sheetName = kind === 'room' ? SHEETS.ROOM : SHEETS.CAR;
    const found = findRow_(sheetName, '編號', item.id);
    if (found) setCells_(sheetName, found.row, { '通知訊息ID': ids.join(',') });
  }
}

/* ============================================================
 * 小幫手帳號
 * ============================================================ */

function handleHelper_(ev) {
  const uid = ev.source && ev.source.type === 'user' ? ev.source.userId : '';
  if (!uid) return;
  const reply = function (msgs) { replyH_(ev.replyToken, msgs); };
  const staff = staffByHelperUid_(uid);

  if (ev.type === 'follow') {
    reply([text_(staff
      ? '歡迎回來，' + staff.name + '！有新的訂房、訂車需求會在這裡通知你。'
      : '你好！這是小魏的訂房小幫手。\n請傳「綁定 六位數綁定碼」完成綁定（綁定碼在試算表的「LINE 訂房後台」選單產生）。')]);
    return;
  }
  if (ev.type !== 'message' && ev.type !== 'postback') return;

  const txt = ev.type === 'message' && ev.message.type === 'text' ? String(ev.message.text).trim() : '';
  const bind = txt.match(/^綁定\s*(\d{6})$/) || (!staff && txt.match(/^(\d{6})$/));
  if (bind) { reply([text_(bindHelper_(uid, bind[1]))]); return; }
  if (!staff) {
    const ag = readRows_(SHEETS.AGENT).filter(function (a) { return a['小幫手 userId'] === uid && isOn_(a['啟用']); })[0];
    reply([text_(ag ? ag['名稱'] + ' 您好！這裡只會通知您客人的預訂狀況。\n查詢或幫客人送出需求，請用專屬網頁：\n' + agentLink_(ag['金鑰']) : '你還沒綁定。請傳「綁定 六位數綁定碼」。')]);
    return;
  }

  // 按鈕
  if (ev.type === 'postback') {
    const pb = parseQS_(ev.postback.data);
    if (pb.a === 'code') {
      const r = findRow_(SHEETS.ROOM, '編號', pb.id);
      if (!r) { reply([text_('找不到 ' + pb.id)]); return; }
      if (r.data['狀態'] !== ST.ROOM_PENDING) { reply([text_(pb.id + ' 已經是「' + r.data['狀態'] + '」' + (r.data['處理人'] ? '（' + r.data['處理人'] + '）' : '') + '，不用再處理。')]); return; }
      saveState_('h', uid, { await: 'code', id: pb.id });
      reply([text_('請輸入 ' + pb.id + '（' + r.data['中文姓名'] + '）的訂房代號：')]);
      return;
    }
    if (pb.a === 'chgok') { clearState_('h', uid); reply([text_(confirmChange_(pb.id, staff.name).msg)]); return; }
    if (pb.a === 'chgno') {
      const r = findRow_(SHEETS.ROOM, '編號', pb.id);
      if (!r || r.data['狀態'] !== ST.ROOM_PENDING) { reply([text_(pb.id + (r ? ' 已經是「' + r.data['狀態'] + '」，不用再處理。' : ' 找不到。'))]); return; }
      saveState_('h', uid, { await: 'chgreason', id: pb.id });
      reply([text_('請傳 ' + pb.id + ' 無法改期的原因（會轉告 AGENT，原訂房 ' + r.data['改自'] + ' 維持不變）：')]);
      return;
    }
    if (pb.a === 'codeok') { reply([text_(confirmRoom_(pb.id, pb.code, staff.name).msg)]); return; }
    if (pb.a === 'carok') {
      const r = findRow_(SHEETS.CAR, '編號', pb.id);
      if (!r) { reply([text_('找不到 ' + pb.id)]); return; }
      if (r.data['狀態'] !== ST.CAR_PENDING) { reply([text_(pb.id + ' 已經是「' + r.data['狀態'] + '」' + (r.data['處理人'] ? '（' + r.data['處理人'] + '）' : '') + '。要補訂車代號請傳「' + pb.id + ' 代號」。')]); return; }
      saveState_('h', uid, { await: 'carcode', id: pb.id });
      reply([qrText_('請輸入 ' + pb.id + '（' + r.data['中文姓名'] + '）的訂車代號。\n同事還沒給代號的話，按「沒有代號，直接通知」，之後再傳「' + pb.id + ' 代號」補上。',
        [['沒有代號，直接通知', 'a=carnocode&id=' + pb.id], ['先不要', 'a=noop']])]);
      return;
    }
    if (pb.a === 'carnocode') { clearState_('h', uid); reply([text_(arrangeCar_(pb.id, staff.name, '').msg)]); return; }
    if (pb.a === 'cancel') {
      reply([qrText_('確定 ' + pb.id + ' 無法安排嗎？會通知客人「小魏會再與您聯繫」。', [
        ['確定，通知客人', 'a=cancelok&id=' + pb.id], ['不要取消', 'a=noop'],
      ])]);
      return;
    }
    if (pb.a === 'cancelok') { reply([text_(cancelItem_(pb.id.charAt(0) === 'R' ? 'room' : 'car', pb.id, staff.name, true).msg)]); return; }
    if (pb.a === 'list') { reply(pendingList_()); return; }
    if (pb.a === 'bind') {
      const f = findRow_(SHEETS.CUST, 'LINE userId', pb.u);
      if (!f) { reply([text_('找不到這位客人。')]); return; }
      if (f.data['登記狀態'] === REG.BOUND) { reply([text_(f.data['中文姓名'] + ' 已經綁定 ' + f.data['會員ID'] + ' 了（' + f.data['綁定人'] + '）。')]); return; }
      saveState_('h', uid, { await: 'bind', u: pb.u });
      reply([text_('請輸入 ' + f.data['中文姓名'] + '（' + f.data['英文姓名'] + '）的會員卡號：')]);
      return;
    }
    if (pb.a === 'reject') {
      reply([qrText_('要請客人重新上傳的原因？', [
        ['照片模糊', 'a=rejectok&u=' + pb.u + '&r=' + encodeURIComponent('照片有點模糊')],
        ['看不到卡號', 'a=rejectok&u=' + pb.u + '&r=' + encodeURIComponent('照片看不到會員卡號')],
        ['不是會員卡/護照', 'a=rejectok&u=' + pb.u + '&r=' + encodeURIComponent('上傳的不是會員卡或護照資料頁')],
        ['不要退回', 'a=noop'],
      ])]);
      return;
    }
    if (pb.a === 'rejectok') { reply([text_(rejectReg_(pb.u, pb.r, staff.name).msg)]); return; }
    if (pb.a === 'noop') { reply([text_('好的，沒有變更。')]); return; }
    if (pb.a === 'impok') {
      const st = loadState_('h', uid);
      clearState_('h', uid);
      if (!st || st.await !== 'imp') { reply([text_('這份資料已經過期了，請再貼一次。')]); return; }
      reply([text_(importApply_(st.data, staff.name))]);
      return;
    }
    if (pb.a === 'impno') { clearState_('h', uid); reply([text_('好的，沒有鍵入。')]); return; }
    if (pb.a === 'evskip') { clearState_('h', uid); reply([text_('好的，海報已上架（沒有名稱）。傳「活動清單」可以管理。')]); return; }
    if (pb.a === 'evlist') { clearState_('h', uid); reply([text_(eventListText_())]); return; }
    return;
  }

  // 傳圖片＝上架最新活動海報
  if (ev.type === 'message' && ev.message.type === 'image') {
    try {
      const row = saveEventPoster_(ev.message.id, staff.name);
      saveState_('h', uid, { await: 'evtitle', row: row });
      reply([qrText_('🎉 海報已上架到「最新活動」（第 ' + (row - 1) + ' 號）！\n\n請傳這個活動的名稱，例如「12/24 聖誕晚宴」。第二行之後可以寫說明。\n不需要名稱就按「略過」。',
        [['略過', 'a=evskip'], ['活動清單', 'a=evlist']])]);
    } catch (err) { reply([text_('⚠ ' + err.message)]); }
    return;
  }

  if (!txt) return;

  // 活動海報管理
  if (/^(活動清單|活動列表|海報清單)$/.test(txt)) { clearState_('h', uid); reply([text_(eventListText_())]); return; }
  const evm = txt.match(/^(上架|下架)\s*(\d{1,3})$/) || txt.match(/^(改名)\s*(\d{1,3})\s+([\s\S]+)$/);
  if (evm) {
    clearState_('h', uid);
    const n = Number(evm[2]), rows = readRows_(SHEETS.EVENT);
    if (!(n >= 1 && n <= rows.length)) { reply([text_('找不到第 ' + n + ' 號海報。傳「活動清單」查看編號。')]); return; }
    const upd = evm[1] === '改名' ? { '標題': evm[3].split('\n')[0].trim().slice(0, 40), '說明': evm[3].split('\n').slice(1).join('\n').trim().slice(0, 300) }
      : { '顯示': evm[1] === '上架' ? 'Y' : 'N' };
    setCells_(SHEETS.EVENT, n + 1, upd);
    reply([text_('✅ 第 ' + n + ' 號已' + (evm[1] === '改名' ? '改名為「' + upd['標題'] + '」' : evm[1]) + '。\n\n' + eventListText_())]);
    return;
  }

  // 1) 引用（長按回覆）通知訊息
  const quoted = ev.message.quotedMessageId;
  if (quoted) {
    const hit = findByNoticeId_(quoted);
    if (hit && hit.kind === 'reg') { clearState_('h', uid); reply([text_(bindMember_(hit.id, txt, staff.name).msg)]); return; }
    if (hit) { clearState_('h', uid); reply([text_(handleStaffAnswer_(hit.kind, hit.id, txt, staff.name))]); return; }
  }

  // 預先建立訂房：「80060456 SSNK 11/27~11/30」（後面可加訂房代號）
  // 新增會員：「80018959 TAI, CHIN MAN」（可加中文名、可多行）
  const memLines = txt.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
  if (memLines.length && memLines.every(function (l) { return /^\d{6,10}\s+(?:[㐀-鿿豈-﫿]{1,10}\s*)?[A-Za-z][A-Za-z ,.'-]{1,59}$/.test(l); })) {
    clearState_('h', uid);
    const res = bulkAddMembers_(txt, '', staff.name);
    const touched = res.added.concat(res.updated).map(function (x) { return x.split(' ')[0]; });
    const same = memLines.map(function (l) { return l.split(/\s+/)[0]; }).filter(function (id) { return touched.indexOf(id) < 0 && !res.bad.some(function (b) { return b.indexOf(id) === 0; }); });
    reply([text_((res.added.length ? '✅ 新增會員 ' + res.added.length + ' 位\n' + res.added.join('\n') : '') +
      (res.updated.length ? (res.added.length ? '\n\n' : '') + '📝 補上資料 ' + res.updated.length + ' 位\n' + res.updated.join('\n') : '') +
      (same.length ? (res.added.length || res.updated.length ? '\n\n' : '') + 'ℹ️ 已經在名單裡（沒有變更）：' + same.join('、') : '') +
      (res.bad.length ? '\n\n⚠ 看不懂：\n' + res.bad.join('\n') : '') +
      '\n\n之後建房、在後台輸入會員ID 就會自動帶入姓名。')]);
    return;
  }
  if (/\n/.test(txt) && parsePreBooking_(txt.split(/\r?\n/)[0].trim())) {
    clearState_('h', uid);
    const res = preBookBatch_(txt, staff.name, '小幫手：');
    reply([text_((res.done.length ? '✅ 建立 ' + res.done.length + ' 筆\n' + res.done.join('\n') : '沒有建立任何訂房。') +
      (res.bad.length ? '\n\n⚠ 有問題：\n' + res.bad.join('\n') : ''))]);
    return;
  }
  const pre = parsePreBooking_(txt);
  if (pre) { clearState_('h', uid); reply([text_(pre.error ? '⚠ ' + pre.error : staffPreBook_(pre, staff.name).msg)]); return; }

  // 2) 「R0012 代號」或「C0007 已經訂好了」
  const m = txt.match(/^([RCrc]\d{4,})[\s:：,，]+(.+)$/);
  if (m) { clearState_('h', uid); reply([text_(handleStaffAnswer_(m[1].charAt(0).toUpperCase() === 'R' ? 'room' : 'car', m[1].toUpperCase(), m[2].trim(), staff.name))]); return; }

  // 3) 剛按了「輸入訂房代號」
  const hst = loadState_('h', uid);
  if (hst && hst.await === 'evtitle') {
    clearState_('h', uid);
    if (!/^(略過|不用|跳過|skip)$/i.test(txt)) {
      const lines = txt.split('\n');
      setCells_(SHEETS.EVENT, hst.row, { '標題': lines[0].trim().slice(0, 40), '說明': lines.slice(1).join('\n').trim().slice(0, 300) });
      reply([text_('✅ 活動名稱：「' + lines[0].trim().slice(0, 40) + '」\n客人點選單「最新活動」就會看到。\n傳「活動清單」可以管理或下架。')]);
    } else reply([text_('好的，海報已上架（沒有名稱）。')]);
    return;
  }
  if (hst && hst.await === 'bind') {
    clearState_('h', uid);
    if (CANCEL_WORDS.test(txt)) { reply([text_('好的，沒有變更。')]); return; }
    reply([text_(bindMember_(hst.u, txt, staff.name).msg)]);
    return;
  }
  if (hst && hst.await === 'carcode') {
    clearState_('h', uid);
    if (CANCEL_WORDS.test(txt)) { reply([text_('好的，沒有變更。')]); return; }
    reply([text_(arrangeCar_(hst.id, staff.name, OK_WORDS.test(txt) ? '' : txt).msg)]);
    return;
  }
  if (hst && hst.await === 'chgreason') {
    clearState_('h', uid);
    if (CANCEL_WORDS.test(txt) && txt.length <= 4) { reply([text_('好的，沒有變更。')]); return; }
    reply([text_(rejectChange_(hst.id, txt, staff.name).msg)]);
    return;
  }
  if (hst && hst.await === 'code') {
    clearState_('h', uid);
    if (CANCEL_WORDS.test(txt)) { reply([text_('好的，沒有變更。')]); return; }
    reply([text_(confirmRoom_(hst.id, txt, staff.name).msg)]);
    return;
  }

  if (/^(待處理|清單|列表|list)$/i.test(txt)) { reply(pendingList_()); return; }
  if (/^(今日入住|今天入住|今天誰入住)$/.test(txt)) { reply([text_(checkinReport_(todayYmd_()) || '今天沒有預計入住的客人。')]); return; }
  if (/^(未來預訂|未來預定|所有預訂|所有預定|預訂清單)$/.test(txt)) { reply(futureBookingsMsgs_(todayYmd_())); return; }
  if (/^(生日|生日提醒|壽星|近期生日)$/.test(txt)) { reply([text_(birthdayUpcomingText_(todayYmd_()))]); return; }
  if (/^(明日提醒|訂車提醒|明天訂車)$/.test(txt)) { reply([text_(carReminder_(addDays_(todayYmd_(), 1)) || '明天入住、退房的客人都已經訂好車了 👍')]); return; }

  // 隨便貼：有 8 位會員ID、又不是上面那些固定格式 → 先預覽
  if (/(?:^|\D)\d{8}(?!\d)/.test(txt)) {
    const imp = parseImport_(txt);
    if (imp.rooms.length || imp.cars.length || imp.members.some(function (m) { return m.en || m.zh; })) {
      saveState_('h', uid, { await: 'imp', data: imp });
      reply([qrText_(importPreview_(imp).slice(0, 4800), [['✅ 確認鍵入', 'a=impok'], ['取消', 'a=impno']])]);
      return;
    }
  }

  // 4) 只有一筆待處理時，直接回覆也可以
  const pend = pendingItems_();
  if (OK_WORDS.test(txt) && pend.cars.length === 1) {
    reply([text_(arrangeCar_(pend.cars[0].id, staff.name).msg)]);
    return;
  }
  if (looksLikeCode_(txt) && pend.rooms.length === 1) {
    const b = pend.rooms[0];
    reply([qrText_('要把訂房代號「' + txt + '」傳給 ' + b.id + ' ' + b.nameZh + '（' + fmtMD_(b.ci) + ' 入住）嗎？', [
      ['是，傳給客人', 'a=codeok&id=' + b.id + '&code=' + encodeURIComponent(txt)], ['不是', 'a=noop'],
    ])]);
    return;
  }
  reply(pendingList_(true));
}

function handleStaffAnswer_(kind, id, txt, staffName) {
  if (CANCEL_WORDS.test(txt)) {
    return '如果 ' + id + ' 確定無法安排，請按通知卡上的「無法安排」按鈕，避免誤按。';
  }
  if (kind === 'room') {
    const f = findRow_(SHEETS.ROOM, '編號', id);
    if (f && f.data['改自'] && f.data['狀態'] === ST.ROOM_PENDING) {
      if (OK_WORDS.test(txt) || /^(改好了|已改期|已完成|完成)$/.test(txt)) return confirmChange_(id, staffName).msg;
      const why = txt.match(/^(?:無法|不能|沒辦法)(?:改期)?[\s:：,，]*([\s\S]*)$/);
      if (why) return rejectChange_(id, why[1] || txt, staffName).msg;
      return id + ' 是改期需求：完成請按「已完成改期」，不行請按「無法改期」再傳原因。';
    }
    if (OK_WORDS.test(txt)) return '請回覆 ' + id + ' 的訂房代號（例如：' + id + ' INS2611-0502）。';
    return confirmRoom_(id, txt, staffName).msg;
  }
  return arrangeCar_(id, staffName, OK_WORDS.test(txt) ? '' : txt).msg;   // 回覆代號＝安排好並附上代號；回「已經訂好了」＝不填代號
}

/* ============================================================
 * 預先建立訂房（客人還沒綁定也可以，綁定時自動帶進「我的預約」）
 * 格式：會員ID 房型代號 入住~退房 [訂房代號]，例如「80060456 SSNK 11/27~11/30 RCA950」
 * ============================================================ */
const ROOM_ALIASES = { ODVT: 'ODNT', ODVK: 'ODNK', SDVT: 'SDNT', SDVK: 'SDNK',   // 飯店系統另一種寫法
  SDOK: 'SDNK', SDOT: 'SDNT', FDOK: 'FDNK', FDOT: 'FDNT' };                     // 商務房當一般豪華房   // 飯店系統另一種寫法
/** 飯店房型表上的其他代號（客人自己訂房看不到，只給小魏／小幫手登記用） */
const EXTRA_ROOMS = {
  SDAK: ['輝映樓', '無障礙大床房'], ODAK: ['海洋樓', '無障礙大床房'],
  FDAK: ['翠林樓', '無障礙大床房'], FDNK: ['翠林樓', '豪華大床房'], FDVK: ['翠林樓', '湖景豪華大床房'],
  FDNT: ['翠林樓', '豪華雙床房'], FDVT: ['翠林樓', '湖景豪華雙床房'], FFDT: ['翠林樓', '家庭豪華雙床房'],
  FSNK: ['翠林樓', '翠林套房特大床'],
};
/** 客人可訂的房型＋飯店其他代號，依樓分組（給後台用） */
function allRooms_() {
  const out = {};
  Object.keys(CFG.ROOMS).forEach(function (t) { out[t] = CFG.ROOMS[t].slice(); });
  Object.keys(EXTRA_ROOMS).forEach(function (k) {
    const t = EXTRA_ROOMS[k][0], r = EXTRA_ROOMS[k][1];
    (out[t] = out[t] || []); if (out[t].indexOf(r) < 0) out[t].push(r);
  });
  return out;
}
function codeToRoom_(code) {
  code = String(code || '').toUpperCase();
  code = ROOM_ALIASES[code] || code;
  if (EXTRA_ROOMS[code]) return { tower: EXTRA_ROOMS[code][0], room: EXTRA_ROOMS[code][1] };
  let hit = null;
  Object.keys(CFG.ROOMS).forEach(function (t) {
    CFG.ROOMS[t].forEach(function (r) { if (!hit && roomCode_(t, r) === code) hit = { tower: t, room: r }; });
  });
  return hit;
}

/** 11/27 → 最近一個未來（或 30 天內）的 11/27；也接受 2026/11/27 */
function mdToYmd_(s, after) {
  const p = String(s).split(/[\/.]/).map(Number);
  let y, m, d;
  if (p.length === 3) { y = p[0]; m = p[1]; d = p[2]; }
  else {
    m = p[0]; d = p[1];
    const base = after || addDays_(todayYmd_(), -30);
    y = Number(base.slice(0, 4));
    if (y + '-' + pad2_(m) + '-' + pad2_(d) <= base) y++;
  }
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
  const ymd = y + '-' + pad2_(m) + '-' + pad2_(d);
  return addDays_(ymd, 0) === ymd ? ymd : '';
}

function parsePreBooking_(txt) {
  // 也接受「會員ID 訂房代號 房型 日期」：80049239 RDD80B SDNK 11/23-11/25 → 換成標準順序
  const alt = String(txt).trim().match(/^([A-Za-z0-9-]*\d[A-Za-z0-9-]*)\s+(\S{2,40})\s+([SsOoFf][A-Za-z]{3})\s+(\S+\s*[~～\-–—至到]\s*\S+)(\s+[\s\S]*)?$/);
  if (alt && !codeToRoom_(alt[2]) && !/^\d{1,4}[\/.]/.test(alt[2])) txt = alt[1] + ' ' + alt[3] + ' ' + alt[4] + ' ' + alt[2] + (alt[5] || '');
  const m = String(txt).trim().match(/^([A-Za-z0-9-]*\d[A-Za-z0-9-]*)\s+([SsOoFf][A-Za-z]{3})\s+((?:\d{4}[\/.])?\d{1,2}[\/.]\d{1,2})\s*[~～\-–—至到]\s*((?:\d{4}[\/.])?(?:\d{1,2}[\/.])?\d{1,2})(?:\s+(\S{2,40}))?(?:\s+([\s\S]{1,200}))?$/);
  if (!m) return null;
  if (/^\d{1,2}$/.test(m[4])) m[4] = m[3].replace(/\d{1,2}$/, '') + m[4];   // 11/13~17 → 11/13~11/17
  const memberId = m[1].toUpperCase();
  if (memberId.length < 4) return null;
  const rc = codeToRoom_(m[2]);
  if (!rc) return { error: '看不懂房型代號「' + m[2].toUpperCase() + '」。可用：' + Object.keys(CFG.ROOMS).map(function (t) { return CFG.ROOMS[t].map(function (r) { return roomCode_(t, r); }).join(' '); }).join(' ') };
  const ci = mdToYmd_(m[3]);
  const co = ci ? mdToYmd_(m[4], ci) : '';
  if (!ci || !co) return { error: '日期看不懂，請用「11/27~11/30」這樣的格式。' };
  const nights = daysBetween_(ci, co);
  if (nights < 1 || nights > 60) return { error: '入住 ' + fmtYmd_(ci) + '、退房 ' + fmtYmd_(co) + '，日期好像不對，請確認。' };
  return { memberId: memberId, tower: rc.tower, room: rc.room, roomCode: m[2].toUpperCase(), ci: ci, co: co, nights: nights, code: m[5] || '', note: (m[6] || '').trim() };
}

function staffPreBook_(p, staffName) {
  const all = readRows_(SHEETS.CUST);
  const bound = all.filter(function (x) { return x['會員ID'] === p.memberId && x['登記狀態'] === REG.BOUND; })[0];
  const cust = bound || all.filter(function (x) { return x['會員ID'] === p.memberId; })[0];
  const uid = bound ? bound['LINE userId'] : '';
  let id;
  const err = withLock_(function () {
    if (p.code) {
      const dup = readRows_(SHEETS.ROOM).some(function (r) { return r['訂房代號'] === p.code && r['狀態'] !== ST.CANCELLED; });
      if (dup) return '訂房代號「' + p.code + '」已經存在了。';
    }
    id = nextId_('R');
    appendText_(sheet_(SHEETS.ROOM), [id, p.code ? ST.ROOM_OK : ST.ROOM_PENDING, p.code, p.memberId,
      cust ? cust['中文姓名'] : '', (cust && cust['英文姓名']) || p.nameEn || '', p.tower, p.room, p.ci, p.co, String(p.nights), '',
      (p.via || '小幫手：') + staffName, p.code ? staffName : '', now_(), p.code ? now_() : '', uid, '', p.note || '']);
    return '';
  });
  if (err) return { ok: false, msg: err };
  let notice = '';
  if (uid && p.code && !p.silent) {
    const found = findRow_(SHEETS.ROOM, '編號', id);
    const res = push_('c', uid, [roomNotice_(rowToRoom_(found.data), 'confirmed')]);
    notice = res.ok ? '\n📨 已通知 ' + bound['中文姓名'] : '\n⚠ 通知客人失敗：' + res.error;
    if (!res.ok) setCells_(SHEETS.ROOM, found.row, { '狀態': ST.FAILED, '備註': res.error });
  }
  return { ok: true, id: id, msg: '✅ 已建立 ' + id + '\n會員 ' + p.memberId + (bound ? '・' + bound['中文姓名'] : '（還沒綁定 LINE，綁定後客人就會在「我的預約」看到）') +
    '\n' + p.tower + '・' + p.room + '（' + p.roomCode + '）\n' + fmtYmd_(p.ci) + ' → ' + fmtYmd_(p.co) + '（' + p.nights + ' 晚）' +
    '\n訂房代號：' + (p.code || '未填，之後傳「' + id + ' 代號」補上') + notice };
}

/** 綁定會員卡時，把先建立好的訂房、訂車帶到這位客人身上；回傳筆數 */
function attachPreBookings_(uid, memberId, cust) {
  let n = 0;
  [SHEETS.ROOM, SHEETS.CAR].forEach(function (name) {
    const sh = sheet_(name), head = HEADERS[name], last = sh.getLastRow();
    if (last < 2) return;
    const vals = sh.getRange(2, 1, last - 1, head.length).getDisplayValues();
    vals.forEach(function (v, i) {
      const r = {}; head.forEach(function (h, j) { r[h] = String(v[j]).trim(); });
      if (r['會員ID'] !== memberId || r['LINE userId'] || r['狀態'] === ST.CANCELLED) return;
      const upd = { 'LINE userId': uid };
      if (!r['中文姓名']) upd['中文姓名'] = cust['中文姓名'] || '';
      if (!r['英文姓名']) upd['英文姓名'] = cust['英文姓名'] || '';
      setCells_(name, i + 2, upd);
      n++;
    });
  });
  return n;
}

/* ============================================================
 * 每日提醒（推播給所有綁定小幫手的使用者）
 *   12:00 今天預計入住的客人＋接送機狀況
 *   21:00 明天入住還沒訂接機、明天退房還沒訂送機
 * 在編輯器執行「設定每日提醒」一次即可。
 * ============================================================ */
function setupDailyTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['dailyNoonReport', 'dailyCarReminder'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyNoonReport').timeBased().everyDays(1).atHour(12).nearMinute(0).inTimezone(TZ).create();
  ScriptApp.newTrigger('dailyCarReminder').timeBased().everyDays(1).atHour(21).nearMinute(0).inTimezone(TZ).create();
  notify_('✅ 每日提醒設定好了：\n・每天 12:00 通知今天入住的客人\n・每天 21:00 提醒明天還沒訂車的訂房');
}

function dailyNoonReport() {
  const t = checkinReport_(todayYmd_()); if (t) pushStaff_(t);
  const b = birthdayReminder_(todayYmd_()); if (b) pushStaff_(b);
}

/** 小幫手「未來預訂」：還沒退房的訂房（含住宿中），依入住日排序。格式：會員ID _ 姓名 _ MM/DD ~ MM/DD _ 房型代號 */
function futureBookingsMsgs_(today) {
  const rooms = liveRooms_().filter(function (b) { return b.co > today; })
    .sort(function (a, b) { return a.ci < b.ci ? -1 : a.ci > b.ci ? 1 : (a.memberId < b.memberId ? -1 : 1); });
  if (!rooms.length) return [text_('目前沒有未來的預訂。')];
  const names = {};
  readRows_(SHEETS.CUST).forEach(function (c) { if (c['會員ID'] && !names[c['會員ID']]) names[c['會員ID']] = c['英文姓名'] || c['中文姓名'] || ''; });
  const lines = rooms.map(function (b) { return (b.memberId || '-') + ' _ ' + (b.nameEn || b.nameZh || names[b.memberId] || '（未填姓名）') + ' _ ' + b.ci.slice(5, 10).replace('-', '/') + ' ~ ' + b.co.slice(5, 10).replace('-', '/') + ' _ ' + roomCode_(b.tower, b.room); });
  // 依入住月份分段：【11月】【12月】【2027年1月】…
  const grouped = [], thisYear = today.slice(0, 4);
  let curMonth = '';
  rooms.forEach(function (b, i) {
    const ym = b.ci.slice(0, 7);
    if (ym !== curMonth) {
      curMonth = ym;
      const cnt = rooms.filter(function (x) { return x.ci.slice(0, 7) === ym; }).length;
      const label = (ym.slice(0, 4) === thisYear ? '' : ym.slice(0, 4) + '年') + Number(ym.slice(5, 7)) + '月';
      grouped.push((grouped.length ? '\n' : '') + '【' + label + '】' + cnt + ' 筆');
    }
    grouped.push(lines[i]);
  });
  lines.length = 0; Array.prototype.push.apply(lines, grouped);
  const msgs = [], per = 90;
  for (let i = 0; i < lines.length && msgs.length < 5; i += per) {
    msgs.push(text_((i === 0 ? '📋 未來預訂（共 ' + rooms.length + ' 筆）\n\n' : '') + lines.slice(i, i + per).join('\n')));
  }
  if (lines.length > per * 5) msgs[4].text += '\n\n…還有更多，請到後台「所有紀錄」查看';
  return msgs;
}

/* ----- 會員生日（「客人」工作表「生日」：MM-DD 或 YYYY-MM-DD） ----- */
const BIRTHDAY_AHEAD = 30;   // 生日前幾天提醒
function normBirthday_(s) {
  const p = String(s || '').trim().split(/[\/.\-]/).map(Number);
  let y = 0, m, d;
  if (p.length === 3) { y = p[0]; m = p[1]; d = p[2]; } else if (p.length === 2) { m = p[0]; d = p[1]; } else return '';
  if (y && (y < 1900 || y > Number(todayYmd_().slice(0, 4)))) return '';
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
  const chk = new Date(Date.UTC(y || 2000, m - 1, d));
  if (chk.getUTCMonth() !== m - 1) return '';
  return (y ? y + '-' : '') + pad2_(m) + '-' + pad2_(d);
}
function birthdayLabel_(bd) {
  const p = String(bd).split('-').map(Number);
  return p.length === 3 ? p[0] + '/' + p[1] + '/' + p[2] : p[0] + '/' + p[1];
}
/** 這位客人下一次生日（今天或以後）的 yyyy-MM-dd；2/29 在平年算 2/28 */
function nextBirthday_(bd, today) {
  const p = String(bd || '').split('-').map(Number);
  if (p.length < 2) return '';
  const m = p[p.length - 2], d = p[p.length - 1];
  const at = function (y) {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return y + '-' + pad2_(m) + '-' + pad2_(m === 2 && d === 29 && !leap ? 28 : d);
  };
  const y = Number(today.slice(0, 4));
  return at(y) >= today ? at(y) : at(y + 1);
}
function birthdayList_(today, from, to) {
  return readRows_(SHEETS.CUST).map(function (r) {
    const next = r['生日'] ? nextBirthday_(r['生日'], today) : '';
    return { r: r, next: next, days: next ? daysBetween_(today, next) : -1 };
  }).filter(function (x) { return x.next && x.days >= from && x.days <= to; })
    .sort(function (a, b) { return a.days - b.days; });
}
function birthdayLine_(x) {
  const r = x.r, p = String(r['生日']).split('-');
  const age = p.length === 3 ? '（滿 ' + (Number(x.next.slice(0, 4)) - Number(p[0])) + ' 歲）' : '';
  return '🎂 ' + shortMD_(x.next) + '  ' + (r['會員ID'] || '-') + ' ' + (r['中文姓名'] || '') + ' ' + (r['英文姓名'] || r['LINE名稱'] || '') + age +
    (r['AGENT'] ? '｜AGENT ' + r['AGENT'] : '') + (r['LINE userId'] ? '' : '｜未綁定 LINE');
}
/** 12:00：剛好 30 天後生日的客人 */
function birthdayReminder_(today) {
  const list = birthdayList_(today, BIRTHDAY_AHEAD, BIRTHDAY_AHEAD);
  if (!list.length) return '';
  return '🎉 生日提醒（一個月後）\n\n' + list.map(birthdayLine_).join('\n') + '\n\n可以先準備生日禮遇或邀請入住 🙌';
}
function birthdayUpcomingText_(today) {
  const list = birthdayList_(today, 0, 60);
  if (!list.length) return '接下來 60 天沒有客人生日。\n（生日在後台「會員」裡每位客人的資料填寫）';
  return '🎂 接下來 60 天的會員生日\n\n' + list.map(function (x) { return birthdayLine_(x) + (x.days === 0 ? '  👈 今天' : ''); }).join('\n');
}
function dailyCarReminder() { const t = carReminder_(addDays_(todayYmd_(), 1)); if (t) pushStaff_(t); }

function pushStaff_(text) {
  notifyTargets_().forEach(function (s) {
    const res = push_('h', s['小幫手 userId'], [text_(text)]);
    if (!res.ok) log_('每日提醒', s['名稱'] + '：' + res.error);
  });
}

function shortMD_(ymd) { const p = ymdParts_(ymd); return p[1] + '/' + p[2]; }

/** 找這筆訂房對應的接機（入住當天或前一天抵達）、送機（退房當天或隔天起飛） */
function carsForRoom_(b, cars) {
  const mine = cars.filter(function (c) {
    return c['狀態'] !== ST.CANCELLED && ((b.memberId && c['會員ID'] === b.memberId) || (b.uid && c['LINE userId'] === b.uid));
  });
  const d = function (c) { return String(c['航班時間']).slice(0, 10); };
  return {
    arrive: mine.filter(function (c) { return c['類型'] === '接機' && (d(c) === b.ci || d(c) === addDays_(b.ci, -1)); })[0] || null,
    depart: mine.filter(function (c) { return c['類型'] === '送機' && (d(c) === b.co || d(c) === addDays_(b.co, 1)); })[0] || null,
  };
}

function roomLine_(b) {
  return (b.memberId || '-') + ' ' + (b.nameEn || b.nameZh || '（未綁定）') + '  ' + shortMD_(b.ci) + '~' + shortMD_(b.co) + ' ' +
    roomCode_(b.tower, b.room) + '（' + (b.code || '代號未填') + '）';
}
function carLabel_(c) {
  if (!c) return '';
  return c['航班'] + ' ' + String(c['航班時間']).slice(11, 16) + (c['狀態'] === ST.CAR_PENDING ? '（待安排）' : '');
}

function liveRooms_() {
  return readRows_(SHEETS.ROOM).filter(function (r) { return r['狀態'] !== ST.CANCELLED; }).map(rowToRoom_);
}

/** 12:00：今天預計入住 */
function checkinReport_(day) {
  const rooms = liveRooms_().filter(function (b) { return b.ci === day; });
  if (!rooms.length) return '';
  const cars = readRows_(SHEETS.CAR);
  return '🏨 今天（' + shortMD_(day) + '）預計有以下客戶入住\n\n' + rooms.map(function (b) {
    const k = carsForRoom_(b, cars);
    let line;
    if (!k.arrive && !k.depart) line = '⚠ 此訂單尚未安排接送機';
    else line = '抵達 ' + (k.arrive ? carLabel_(k.arrive) : '未安排') + ' / 離境 ' + (k.depart ? carLabel_(k.depart) : '未安排') +
      (!k.arrive ? '\n⚠ 此訂單僅安排送機' : !k.depart ? '\n⚠ 此訂單僅安排接機' : '');
    return roomLine_(b) + '\n' + line;
  }).join('\n\n');
}

/** 21:00：明天入住沒訂接機、明天退房沒訂送機（有訂就不提醒） */
function carReminder_(day) {
  const rooms = liveRooms_(), cars = readRows_(SHEETS.CAR);
  const notDone = function (c) { return !c || c['狀態'] === ST.CAR_PENDING; };
  const noArrive = rooms.filter(function (b) { return b.ci === day && notDone(carsForRoom_(b, cars).arrive); });
  const noDepart = rooms.filter(function (b) { return b.co === day && notDone(carsForRoom_(b, cars).depart); });
  const why = function (b, k, label) {
    const c = carsForRoom_(b, cars)[k];
    return c ? '⚠ 客人已申請' + label + '（' + c['編號'] + ' ' + c['航班'] + '），還沒安排好' : '⚠ 此筆預訂還沒訂車（' + label + '）';
  };
  if (!noArrive.length && !noDepart.length) return '';
  const out = ['⏰ 訂車提醒（明天 ' + shortMD_(day) + '）'];
  if (noArrive.length) out.push('🛬 明天入住，還沒訂接機：\n' + noArrive.map(function (b) { return roomLine_(b) + '\n' + why(b, 'arrive', '接機'); }).join('\n\n'));
  if (noDepart.length) out.push('🛫 明天退房，還沒訂送機：\n' + noDepart.map(function (b) { return roomLine_(b) + '\n' + why(b, 'depart', '送機'); }).join('\n\n'));
  return out.join('\n\n');
}

function pendingList_(withHelp) {
  const p = pendingItems_();
  const regs = pendingRegs_();
  const msgs = [];
  if (withHelp) {
    msgs.push(text_('使用方式：\n・會員登記：按「輸入會員卡號綁定」，或長按通知回覆卡號\n・訂房：按通知上的「輸入訂房代號」，或回覆「R0012 訂房代號」\n・訂車：按「已訂好車」，或長按通知回覆「已經訂好了」\n・先建立訂房：傳「80060456 SSNK 11/27~11/30 訂房代號」（代號可省略），客人綁定後自動帶入\n・活動海報：直接傳圖片，傳「活動清單」管理\n・每天 12:00 通知今天入住、21:00 提醒明天還沒訂的車；也可以傳「今日入住」「明日提醒」隨時查\n・會員生日前一個月 12:00 會提醒；傳「生日」看接下來 60 天的壽星\n・傳「未來預訂」列出所有還沒退房的訂房\n・新增會員：傳「80018959 TAI, CHIN MAN」（可多行，一行一位）\n・整段貼上：從 Teams／WhatsApp 複製的行程直接貼，小幫手會整理好給你確認再鍵入\n・傳「待處理」查看所有待處理'));
  }
  if (!p.rooms.length && !p.cars.length && !regs.length) { msgs.push(text_('目前沒有待處理的事項 👍')); return msgs; }
  const bubbles = regs.map(staffRegBubble_)
    .concat(p.rooms.map(function (b) { return staffRoomBubble_(b); }))
    .concat(p.cars.map(function (c) { return staffCarBubble_(c); })).slice(0, 12);
  msgs.push({ type: 'flex', altText: '待處理：會員 ' + regs.length + '、訂房 ' + p.rooms.length + '、訂車 ' + p.cars.length,
    contents: bubbles.length === 1 ? bubbles[0] : { type: 'carousel', contents: bubbles } });
  return msgs;
}

function pendingItems_() {
  return {
    rooms: readRows_(SHEETS.ROOM).filter(function (r) { return r['狀態'] === ST.ROOM_PENDING; }).map(rowToRoom_),
    cars: readRows_(SHEETS.CAR).filter(function (r) { return r['狀態'] === ST.CAR_PENDING; }).map(rowToCar_),
  };
}

function bindHelper_(uid, code) {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty('BIND_' + code);
  if (!raw) return '綁定碼不正確或已使用過，請重新產生一組。';
  const info = JSON.parse(raw);
  props.deleteProperty('BIND_' + code);
  if (Date.now() > info.exp) return '綁定碼已過期，請重新產生一組。';
  const ag = findRow_(SHEETS.AGENT, '金鑰', info.key);
  if (ag) {
    if (!isOn_(ag.data['啟用'])) return '這個 AGENT 已停用。';
    setCells_(SHEETS.AGENT, ag.row, { '小幫手 userId': uid });
    return '✅ 綁定完成！' + ag.data['名稱'] + '，您的客人有新的訂房、訂車或確認時，會在這裡通知您。\n查詢或幫客人送出需求，請用專屬網頁：\n' + agentLink_(info.key);
  }
  const found = findRow_(SHEETS.STAFF, '金鑰', info.key);
  if (!found || !isOn_(found.data['啟用'])) return '這個使用者已停用。';
  setCells_(SHEETS.STAFF, found.row, { '小幫手 userId': uid });
  return '✅ 綁定完成！' + found.data['名稱'] + '，之後有新的訂房、訂車需求都會在這裡通知你。\n傳「待處理」可以隨時查看。';
}

/* ============================================================
 * 處理需求（小幫手與網頁共用）
 * ============================================================ */

function confirmRoom_(id, code, staffName) {
  code = String(code || '').trim();
  if (!code) return { ok: false, msg: '訂房代號不能是空白。' };
  if (code.length > 40 || /\n/.test(code)) return { ok: false, msg: '訂房代號太長了，請確認。' };
  let b, row;
  const err = withLock_(function () {
    const found = findRow_(SHEETS.ROOM, '編號', id);
    if (!found) return '找不到 ' + id + '。';
    if (found.data['狀態'] === ST.CANCELLED) return id + ' 已經取消了。';
    if (found.data['狀態'] === ST.ROOM_OK) return id + ' 已經由 ' + found.data['處理人'] + ' 確認過了（代號 ' + found.data['訂房代號'] + '）。';
    const orig = found.data['改自'];
    const dup = readRows_(SHEETS.ROOM).some(function (r) { return r['訂房代號'] === code && r['狀態'] !== ST.CANCELLED && r['編號'] !== id && r['編號'] !== orig; });
    if (dup) return '訂房代號「' + code + '」已經用在別筆訂房了，請確認。';
    setCells_(SHEETS.ROOM, found.row, { '訂房代號': code, '狀態': ST.ROOM_OK, '處理人': staffName, '確認時間': now_(), '備註': orig ? '改期自 ' + orig : '' });
    if (orig) {   // 改期完成：原本那筆自動取消（不另外通知客人）
      const o = findRow_(SHEETS.ROOM, '編號', orig);
      if (o && o.data['狀態'] !== ST.CANCELLED) setCells_(SHEETS.ROOM, o.row, { '狀態': ST.CANCELLED, '處理人': staffName, '備註': '已改期為 ' + id + '（' + now_() + '）' });
    }
    row = found.row;
    b = rowToRoom_(Object.assign({}, found.data, { '訂房代號': code }));
    return '';
  });
  if (err) return { ok: false, msg: err };
  if (!b.uid) notifyAgent_('', '✅ 訂房已確認 ' + id + '\n' + b.nameZh + ' ' + b.nameEn + '\n' + b.tower + '・' + b.room + '\n' + fmtYmd_(b.ci) + ' → ' + fmtYmd_(b.co) + '\n訂房代號：' + code, b.memberId);
  if (!b.uid) return { ok: true, msg: '✅ 已存下 ' + id + ' 的訂房代號 ' + code + '。' + (b.from ? '原本的 ' + b.from + ' 已自動取消。' : '') + '會員 ' + b.memberId + ' 還沒綁定 LINE，綁定後就會在「我的預約」看到。' };
  const res = push_('c', b.uid, [roomNotice_(b, 'confirmed')]);
  if (!res.ok) {
    setCells_(SHEETS.ROOM, row, { '狀態': ST.FAILED, '備註': res.error });
    return { ok: false, msg: '⚠️ 已存下代號，但傳給客人失敗：' + res.error + '\n可到填單網頁按「重試」。' };
  }
  notifyAgent_(b.uid, '✅ 訂房已確認 ' + id + '\n' + b.nameZh + ' ' + b.nameEn + '\n' + b.tower + '・' + b.room + '\n' + fmtYmd_(b.ci) + ' → ' + fmtYmd_(b.co) + '\n訂房代號：' + code, b.memberId);
  return { ok: true, msg: '✅ 已把訂房代號 ' + code + ' 傳給 ' + b.nameZh + '（' + id + '，' + fmtMD_(b.ci) + ' 入住）。' + (b.from ? '\n原本的 ' + b.from + ' 已自動取消。' : '') };
}

function arrangeCar_(id, staffName, code) {
  code = String(code || '').trim();
  if (code.length > 40 || /\n/.test(code)) return { ok: false, msg: '訂車代號太長了，請確認。' };
  let c, row, mode = 'new';
  const err = withLock_(function () {
    const found = findRow_(SHEETS.CAR, '編號', id);
    if (!found) return '找不到 ' + id + '。';
    if (found.data['狀態'] === ST.CANCELLED) return id + ' 已經取消了。';
    if (found.data['狀態'] === ST.CAR_OK || found.data['狀態'] === ST.FAILED) {
      // 已安排過：有給代號就補上（再通知客人一次），沒給就不重複處理
      if (!code) return id + ' 已經由 ' + found.data['處理人'] + ' 安排好了。要補訂車代號請傳「' + id + ' 代號」。';
      if (code === found.data['訂車代號']) return id + ' 的訂車代號已經是 ' + code + '。';
      setCells_(SHEETS.CAR, found.row, { '訂車代號': code, '狀態': ST.CAR_OK, '備註': '' });
      mode = 'code';
    } else {
      setCells_(SHEETS.CAR, found.row, { '狀態': ST.CAR_OK, '處理人': staffName, '安排時間': now_(), '備註': '', '訂車代號': code });
    }
    row = found.row;
    c = rowToCar_(found.data);
    c.code = code || c.code;
    return '';
  });
  if (err) return { ok: false, msg: err };
  if (!c.uid) {
    notifyAgent_('', '✅ ' + c.type + '已安排 ' + id + '\n' + c.nameZh + ' ' + c.nameEn + '\n航班 ' + c.flight + '・' + fmtDT_(c.ftime) + (c.code ? '\n訂車代號：' + c.code : ''), c.memberId);
    return { ok: true, msg: '✅ 已標記 ' + id + ' 安排好' + (code ? '（代號 ' + code + '）' : '') + '。會員 ' + c.memberId + ' 還沒綁定 LINE，綁定後就會在「我的預約」看到。' };
  }
  const res = push_('c', c.uid, [carNotice_(c, 'arranged')]);
  if (!res.ok) {
    setCells_(SHEETS.CAR, row, { '狀態': ST.FAILED, '備註': res.error });
    return { ok: false, msg: '⚠️ 已標記安排好，但通知客人失敗：' + res.error };
  }
  notifyAgent_(c.uid, '✅ ' + c.type + '已安排 ' + id + '\n' + c.nameZh + ' ' + c.nameEn + '\n航班 ' + c.flight + '・' + fmtDT_(c.ftime) + (c.code ? '\n訂車代號：' + c.code : ''), c.memberId);
  if (mode === 'code') return { ok: true, msg: '✅ 已補上 ' + id + ' 的訂車代號 ' + code + '，並通知 ' + c.nameZh + '。' };
  return { ok: true, msg: '✅ 已通知 ' + c.nameZh + '：' + c.type + '車子安排好了（' + id + '，' + c.flight + (code ? '，代號 ' + code : '') + '）。' };
}

function cancelItem_(kind, id, staffName, notify) {
  const sheetName = kind === 'room' ? SHEETS.ROOM : SHEETS.CAR;
  const found = findRow_(sheetName, '編號', id);
  if (!found) return { ok: false, msg: '找不到 ' + id + '。' };
  if (found.data['狀態'] === ST.CANCELLED) return { ok: false, msg: id + ' 已經取消了。' };
  setCells_(sheetName, found.row, { '狀態': ST.CANCELLED, '處理人': staffName, '備註': '由 ' + staffName + ' 於 ' + now_() + ' 取消' });
  notifyAgent_(found.data['LINE userId'], '❌ 已取消 ' + id + '\n' + found.data['中文姓名'] + ' ' + found.data['英文姓名'] + '\n' + (kind === 'room' ? found.data['樓'] + '・' + found.data['房型'] + '・' + fmtYmd_(found.data['入住日期']) + ' 入住' : found.data['類型'] + ' ' + found.data['航班']), found.data['會員ID']);
  if (!notify || !found.data['LINE userId']) return { ok: true, msg: '已取消 ' + id + (found.data['LINE userId'] ? '（沒有通知客人）。' : '（客人還沒綁定 LINE，不用通知）。') };
  const item = kind === 'room' ? rowToRoom_(found.data) : rowToCar_(found.data);
  const wasPending = found.data['狀態'] === ST.ROOM_PENDING || found.data['狀態'] === ST.CAR_PENDING;
  const mode = wasPending ? 'cancelled' : 'voided';   // 已確認過的 →「此筆訂單已取消，若非您本人申請…」
  const msg = kind === 'room' ? roomNotice_(item, mode) : carNotice_(item, mode);
  const res = push_('c', item.uid, [msg]);
  if (!res.ok) return { ok: false, msg: '已取消 ' + id + '，但通知客人失敗：' + res.error };
  return { ok: true, msg: '已取消 ' + id + '，並通知了 ' + item.nameZh + '。' };
}

function resendItem_(kind, id) {
  const sheetName = kind === 'room' ? SHEETS.ROOM : SHEETS.CAR;
  const found = findRow_(sheetName, '編號', id);
  if (!found) return { ok: false, msg: '找不到 ' + id + '。' };
  const r = found.data;
  let msg, newStatus;
  if (kind === 'room') {
    if (!r['訂房代號']) return { ok: false, msg: '這筆還沒有訂房代號。' };
    msg = roomNotice_(rowToRoom_(r), 'confirmed'); newStatus = ST.ROOM_OK;
  } else {
    if (r['狀態'] === ST.CAR_PENDING) return { ok: false, msg: '這筆還沒安排好車。' };
    msg = carNotice_(rowToCar_(r), 'arranged'); newStatus = ST.CAR_OK;
  }
  if (r['狀態'] === ST.CANCELLED) return { ok: false, msg: '這筆已取消。' };
  if (!r['LINE userId']) return { ok: false, msg: '會員 ' + r['會員ID'] + ' 還沒綁定 LINE，綁定後會自動帶入。' };
  const res = push_('c', r['LINE userId'], [msg]);
  setCells_(sheetName, found.row, res.ok ? { '狀態': newStatus, '備註': '' } : { '狀態': ST.FAILED, '備註': res.error });
  return { ok: res.ok, msg: res.ok ? '已重新發送 ' + id : res.error };
}

/* ============================================================
 * 填單網頁 API（每次都驗證金鑰）
 * ============================================================ */

function apiInit(key) {
  const staff = auth_(key);
  return {
    staff: staff.name,
    role: staff.role,
    team: staff.role === '管理' ? listStaff_() : [],
    customers: listCustomers_(),
    rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80),
    cars: listRows_(SHEETS.CAR, rowToCar_, 80),
    quota: safeQuota_(),
    cfg: Object.assign({}, CFG, { ALL_ROOMS: allRooms_() }),
    agents: listAgents_(),
  };
}
function apiRefresh(key) { return apiInit(key); }

/** 網頁直接建立訂房（已有訂房代號，送出即通知客人） */
function apiSubmitRoom(key, d) {
  const staff = auth_(key);
  const b = validateStaffRoom_(d);
  if (!b.uid || /^M:/.test(b.uid)) {   // 客人還沒加 LINE（或沒選客人）：先存成預先建立的會員，訂房綁定後自動帶入
    const bound = readRows_(SHEETS.CUST).filter(function (x) { return x['會員ID'] === b.memberId && x['登記狀態'] === REG.BOUND && x['LINE userId']; })[0];
    if (bound) b.uid = bound['LINE userId'];
    else {
      withLock_(function () {
        const rows = readRows_(SHEETS.CUST);
        const idx = rows.map(function (r) { return r['會員ID']; }).lastIndexOf(b.memberId);
        if (idx < 0) {
          const o = { '會員ID': b.memberId, '中文姓名': b.nameZh, '英文姓名': b.nameEn, '狀態': '未加入', '加入時間': now_(), '登記狀態': REG.PRE, '綁定人': staff.name };
          appendText_(sheet_(SHEETS.CUST), HEADERS[SHEETS.CUST].map(function (h) { return o[h] || ''; }));
        } else {
          const fill = {};
          if (!rows[idx]['中文姓名'] && b.nameZh) fill['中文姓名'] = b.nameZh;
          if (!rows[idx]['英文姓名'] && b.nameEn) fill['英文姓名'] = b.nameEn;
          if (Object.keys(fill).length) setCells_(SHEETS.CUST, idx + 2, fill);
        }
      });
      const r = staffPreBook_({ memberId: b.memberId, tower: b.tower, room: b.room, roomCode: roomCode_(b.tower, b.room), ci: b.ci, co: b.co,
        nights: b.nights, code: b.code, nameEn: b.nameEn, via: '後台：', note: '', silent: true }, staff.name);
      return { ok: r.ok, msg: r.ok ? '✅ 已建立 ' + r.id + '（' + b.memberId + ' 還沒加 LINE，綁定後自動出現在「我的預約」）' : r.msg,
        id: r.id, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), customers: listCustomers_(), quota: safeQuota_() };
    }
  }
  const found = findRow_(SHEETS.CUST, 'LINE userId', b.uid);
  if (!found) throw new Error('找不到這位客人，請重新整理名單。');
  if (found.data['狀態'] === '已封鎖') throw new Error('這位客人已封鎖官方帳號，訊息無法送達。');

  withLock_(function () {
    const dup = readRows_(SHEETS.ROOM).some(function (r) { return r['訂房代號'] === b.code && r['狀態'] !== ST.CANCELLED; });
    if (dup) throw new Error('訂房代號「' + b.code + '」已經存在。');
    b.id = nextId_('R');
    appendText_(sheet_(SHEETS.ROOM), [b.id, ST.ROOM_PENDING, '', b.memberId, b.nameZh, b.nameEn, b.tower, b.room,
      b.ci, b.co, String(b.nights), String(b.people), '後台：' + staff.name, '', now_(), '', b.uid, '', '']);
    // 客人還沒登記的資料，順便補上
    const fill = {};
    if (!found.data['會員ID']) fill['會員ID'] = b.memberId;
    if (!found.data['中文姓名']) fill['中文姓名'] = b.nameZh;
    if (!found.data['英文姓名']) fill['英文姓名'] = b.nameEn;
    if (Object.keys(fill).length) setCells_(SHEETS.CUST, found.row, fill);
  });
  if (!b.notify) {   // 只存起來，不傳 LINE；客人查「我的預約」就看得到
    const f = findRow_(SHEETS.ROOM, '編號', b.id);
    setCells_(SHEETS.ROOM, f.row, { '狀態': ST.ROOM_OK, '訂房代號': b.code, '處理人': staff.name, '確認時間': now_() });
    log_('訂房', staff.name + ' 建立 ' + b.id + '（未通知客人）');
    return { ok: true, msg: '✅ 已建立 ' + b.id + '（沒有通知客人，客人查「我的預約」就看得到；要通知可按「重新發送」）', id: b.id,
      rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), quota: safeQuota_() };
  }
  const r = confirmRoom_(b.id, b.code, staff.name);
  return { ok: r.ok, msg: r.msg, id: b.id, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), quota: safeQuota_() };
}

function apiConfirmRoom(key, id, code) {
  const staff = auth_(key);
  const r = confirmRoom_(id, code, staff.name);
  return { ok: r.ok, msg: r.msg, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), quota: safeQuota_() };
}

function apiArrangeCar(key, id, code) {
  const staff = auth_(key);
  const r = arrangeCar_(id, staff.name, code);
  return { ok: r.ok, msg: r.msg, cars: listRows_(SHEETS.CAR, rowToCar_, 80), quota: safeQuota_() };
}

function apiCancel(key, kind, id, notify) {
  const staff = auth_(key);
  const r = cancelItem_(kind, id, staff.name, !!notify);
  return { ok: r.ok, msg: r.msg, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), cars: listRows_(SHEETS.CAR, rowToCar_, 80), quota: safeQuota_() };
}

/** 修改訂房紀錄（打錯時更正）：會員ID、姓名、樓／房型、日期、訂房代號、備註。不會自動通知客人，要通知請按「重新發送」 */
function apiEditRoom(key, id, d) {
  const staff = auth_(key);
  d = d || {};
  const msg = withLock_(function () {
    const found = findRow_(SHEETS.ROOM, '編號', id);
    if (!found) throw new Error('找不到 ' + id + '。');
    const r = found.data, upd = {}, changed = [];
    const set = function (k, v, label) { v = String(v == null ? '' : v); if (v !== String(r[k] || '')) { upd[k] = v; changed.push(label); } };
    const mid = String(d.memberId || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,30}$/.test(mid)) throw new Error('會員ID 格式不對。');
    const en = normEn_(d.nameEn || '');
    if (en && !/^[A-Z][A-Z '-]{1,59}$/.test(en)) throw new Error('英文姓名只能用英文字母。');
    if ((allRooms_()[d.tower] || []).indexOf(d.room) < 0) throw new Error('請選擇樓和房型。');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.ci) || !/^\d{4}-\d{2}-\d{2}$/.test(d.co)) throw new Error('請填入住和退房日期。');
    const n = daysBetween_(d.ci, d.co);
    if (n < 1 || n > 60) throw new Error('退房日期要晚於入住日期。');
    const code = String(d.code || '').trim();
    if (code && code !== r['訂房代號'] && readRows_(SHEETS.ROOM).some(function (x) { return x['訂房代號'] === code && x['狀態'] !== ST.CANCELLED && x['編號'] !== id; }))
      throw new Error('訂房代號「' + code + '」已經用在別筆了。');
    set('會員ID', mid, '會員ID');
    set('中文姓名', String(d.nameZh || '').trim().slice(0, 30), '中文姓名');
    set('英文姓名', en, '英文姓名');
    set('樓', d.tower, '樓'); set('房型', d.room, '房型');
    set('入住日期', d.ci, '入住'); set('退房日期', d.co, '退房'); set('晚數', String(n), '晚數');
    set('訂房代號', code, '訂房代號');
    set('備註', String(d.note || '').trim().slice(0, 500), '備註');
    if (upd['會員ID']) {   // 換會員：重新對應這位會員的 LINE
      const bound = readRows_(SHEETS.CUST).filter(function (x) { return x['會員ID'] === mid && x['登記狀態'] === REG.BOUND; })[0];
      upd['LINE userId'] = bound ? bound['LINE userId'] : '';
    }
    if (code && r['狀態'] === ST.ROOM_PENDING) { upd['狀態'] = ST.ROOM_OK; upd['處理人'] = staff.name; upd['確認時間'] = now_(); }
    if (!changed.length) return '沒有變更。';
    setCells_(SHEETS.ROOM, found.row, upd);
    log_('修改訂房', staff.name + ' 修改 ' + id + '：' + changed.join('、'));
    return '✅ 已修改 ' + id + '（' + changed.filter(function (x) { return x !== '晚數'; }).join('、') + '）' +
      (r['LINE userId'] && r['狀態'] !== ST.ROOM_PENDING ? '。要讓客人看到新資料，請按「重新發送」' : '');
  });
  return { ok: true, msg: msg, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80) };
}

function apiResend(key, kind, id) {
  auth_(key);
  const r = resendItem_(kind, id);
  return { ok: r.ok, msg: r.msg, rooms: listRows_(SHEETS.ROOM, rowToRoom_, 80), cars: listRows_(SHEETS.CAR, rowToCar_, 80), quota: safeQuota_() };
}

function validateStaffRoom_(d) {
  d = d || {};
  const s = function (v) { return String(v == null ? '' : v).trim(); };
  const b = {
    uid: s(d.uid), code: s(d.code), memberId: s(d.memberId).toUpperCase(), nameZh: s(d.nameZh),
    nameEn: s(d.nameEn).replace(/\s+/g, ' ').toUpperCase(), tower: s(d.tower), room: s(d.room),
    ci: s(d.ci), co: s(d.co), people: parseInt(d.people, 10), notify: d.notify === true,
  };
  if (!/^[A-Z0-9-]{3,30}$/.test(b.memberId)) throw new Error('請填寫會員ID。');
  if (!/^[A-Z][A-Z ,.'-]{1,59}$/.test(b.nameEn)) throw new Error('請填寫英文姓名（英文字母）。');
  if (CFG.TOWERS.indexOf(b.tower) < 0) throw new Error('請選擇樓。');
  if ((CFG.ROOMS[b.tower] || []).indexOf(b.room) < 0) throw new Error('請選擇房型。');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.ci) || !/^\d{4}-\d{2}-\d{2}$/.test(b.co)) throw new Error('請填寫入住與退房日期。');
  b.nights = daysBetween_(b.ci, b.co);
  if (b.nights < 1) throw new Error('退房日期必須晚於入住日期。');
  if (b.nights > 60) throw new Error('入住超過 60 晚，請確認日期。');
  if (!(b.people >= 1 && b.people <= CFG.MAX_ROOM_PEOPLE)) throw new Error('人數最多 ' + CFG.MAX_ROOM_PEOPLE + ' 位。');
  if (!b.code) throw new Error('請填寫訂房代號。');
  if (b.code.length > 40) throw new Error('訂房代號太長了。');
  return b;
}

/* ============================================================
 * 客人資料
 * ============================================================ */

function upsertCustomer_(uid) {
  return withLock_(function () {
    const found = findRow_(SHEETS.CUST, 'LINE userId', uid);
    if (found) {
      const upd = { '最後訊息': now_() };
      if (found.data['狀態'] === '已封鎖') upd['狀態'] = '好友';
      setCells_(SHEETS.CUST, found.row, upd);
      return found.data;
    }
    // 向 LINE 確認這是真的好友（也擋掉偽造的 Webhook）
    let profile;
    try { profile = lineFetch_('c', 'get', '/v2/bot/profile/' + encodeURIComponent(uid)); }
    catch (err) { log_('客人資料', '無法取得 ' + uid + '：' + err.message); return null; }
    const row = [uid, profile.displayName || '', '', '', '', '好友', now_(), now_(), ''];
    appendText_(sheet_(SHEETS.CUST), row);
    const o = {};
    HEADERS['客人'].forEach(function (h, i) { o[h] = row[i]; });
    return o;
  });
}

function setCustomerStatus_(uid, status) {
  const found = findRow_(SHEETS.CUST, 'LINE userId', uid);
  if (found) setCells_(SHEETS.CUST, found.row, { '狀態': status });
}

function isRegistered_(c) {
  return !!(c && c['登記狀態'] === REG.BOUND && c['會員ID']);
}

function listCustomers_() {
  return readRows_(SHEETS.CUST).map(function (r) {
    return {
      uid: custKey_(r), pre: !r['LINE userId'], lineName: r['LINE名稱'], memberId: r['會員ID'], nameZh: r['中文姓名'], nameEn: r['英文姓名'],
      status: r['狀態'] || '好友', last: r['最後訊息'] || r['加入時間'] || '',
      regStatus: r['登記狀態'] || '', docType: r['證件類型'] || '', docUrl: r['證件檔案'] || '', regAt: r['登記時間'] || '',
      access: ACCESS[r['可訂房型']] ? r['可訂房型'] : DEFAULT_ACCESS, tier: r['Casino Tier'] || '', note: r['後台備註'] || '', agent: r['AGENT'] || '',
      birthday: r['生日'] || '', nationality: r['國籍'] || '',
    };
  }).filter(function (c) { return c.uid && c.uid !== 'M:'; })
    .sort(function (a, b) { return a.last < b.last ? 1 : -1; });
}

function rowToRoom_(r) {
  return {
    id: r['編號'], status: r['狀態'], code: r['訂房代號'], memberId: r['會員ID'], nameZh: r['中文姓名'], nameEn: r['英文姓名'],
    tower: r['樓'], room: r['房型'], ci: r['入住日期'], co: r['退房日期'],
    nights: parseInt(r['晚數'], 10) || daysBetween_(r['入住日期'], r['退房日期']), people: parseInt(r['人數'], 10) || 1,
    source: r['來源'], staff: r['處理人'], created: r['建立時間'], done: r['確認時間'], uid: r['LINE userId'], note: r['備註'],
    from: r['改自'] || '',
  };
}

function rowToCar_(r) {
  return {
    id: r['編號'], status: r['狀態'], type: r['類型'], memberId: r['會員ID'], nameZh: r['中文姓名'], nameEn: r['英文姓名'],
    flight: r['航班'], ftime: r['航班時間'], pickup: r['上車時間'], pax: parseInt(r['人數'], 10) || 1, code: r['訂車代號'] || '',
    source: r['來源'], staff: r['處理人'], created: r['建立時間'], done: r['安排時間'], uid: r['LINE userId'], note: r['備註'],
  };
}

function listRows_(name, mapper, limit) {
  const pendingFirst = { '待處理': 0, '待安排': 0, '通知失敗': 1 };
  return readRows_(name).map(mapper).reverse().slice(0, limit)
    .sort(function (a, b) { return (pendingFirst[a.status] !== undefined ? pendingFirst[a.status] : 2) - (pendingFirst[b.status] !== undefined ? pendingFirst[b.status] : 2); });
}

function findByNoticeId_(msgId) {
  const regs = readRows_(SHEETS.CUST);
  for (let k = regs.length - 1; k >= 0; k--) {
    if (regs[k]['通知訊息ID'] && regs[k]['通知訊息ID'].split(',').indexOf(String(msgId)) >= 0) {
      return { kind: 'reg', id: regs[k]['LINE userId'] };
    }
  }
  const sheets = [[SHEETS.ROOM, 'room'], [SHEETS.CAR, 'car']];
  for (let i = 0; i < sheets.length; i++) {
    const rows = readRows_(sheets[i][0]);
    for (let j = rows.length - 1; j >= 0; j--) {
      if (rows[j]['通知訊息ID'] && rows[j]['通知訊息ID'].split(',').indexOf(String(msgId)) >= 0) {
        return { kind: sheets[i][1], id: rows[j]['編號'] };
      }
    }
  }
  return null;
}

function staffByHelperUid_(uid) {
  const r = readRows_(SHEETS.STAFF).filter(function (s) { return s['小幫手 userId'] === uid && isOn_(s['啟用']); })[0];
  return r ? { name: r['名稱'] } : null;
}

function findStaff_(key) {
  if (!key || String(key).length < 20) return null;
  const r = readRows_(SHEETS.STAFF).filter(function (x) { return x['金鑰'] === key && isOn_(x['啟用']); })[0];
  return r ? { name: r['名稱'], role: r['角色'] === '助理' ? '助理' : '管理' } : null;
}
/** 只有管理者（小魏）能用的功能：會員設定、AGENT、團隊 */
function adminAuth_(key) {
  const s = auth_(key);
  if (s.role !== '管理') throw new Error('這個功能只有小魏可以使用。');
  return s;
}

/** 會收到小幫手推播的成員：啟用、已綁定、「通知」不是「否」（關掉通知的人仍可在小幫手下指令） */
function notifyTargets_() {
  return readRows_(SHEETS.STAFF).filter(function (s) { return isOn_(s['啟用']) && s['小幫手 userId'] && s['通知'] !== '否'; });
}
function apiSetStaffNotify(key, name, on) {
  adminAuth_(key);
  const f = findRow_(SHEETS.STAFF, '名稱', name);
  if (!f) throw new Error('找不到這位成員。');
  setCells_(SHEETS.STAFF, f.row, { '通知': on ? '' : '否' });
  return { ok: true, msg: name + (on ? ' 會收到通知' : ' 不再收到通知（仍可在小幫手下指令）'), team: listStaff_() };
}

/* ----- 團隊成員（助理）：處理訂單，不能改會員設定、AGENT ----- */
function listStaff_() {
  return readRows_(SHEETS.STAFF).map(function (r) {
    return { name: r['名稱'], role: r['角色'] === '助理' ? '助理' : '管理', on: isOn_(r['啟用']), bound: !!r['小幫手 userId'], notify: r['通知'] !== '否', link: staffLink_(r['金鑰']) };
  });
}
function apiAddStaff(key, name) {
  adminAuth_(key);
  name = String(name || '').trim().slice(0, 20);
  if (!name) throw new Error('請輸入名稱。');
  const code = withLock_(function () {
    if (readRows_(SHEETS.STAFF).some(function (r) { return r['名稱'] === name; })) throw new Error('已經有叫「' + name + '」的成員。');
    const k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    const head = HEADERS[SHEETS.STAFF], o = { '名稱': name, '金鑰': k, '啟用': '是', '建立時間': now_(), '角色': '助理' };
    appendText_(sheet_(SHEETS.STAFF), head.map(function (h) { return o[h] || ''; }));
    return makeBindCode_(k);
  });
  return { ok: true, code: code, team: listStaff_() };
}
function apiStaffBindCode(key, name) {
  adminAuth_(key);
  const f = findRow_(SHEETS.STAFF, '名稱', name);
  if (!f) throw new Error('找不到這位成員。');
  return { ok: true, code: makeBindCode_(f.data['金鑰']) };
}
function apiSetStaffOn(key, name, on) {
  const me = adminAuth_(key);
  if (name === me.name) throw new Error('不能停用自己。');
  const f = findRow_(SHEETS.STAFF, '名稱', name);
  if (!f) throw new Error('找不到這位成員。');
  setCells_(SHEETS.STAFF, f.row, { '啟用': on ? '是' : '否' });
  return { ok: true, msg: name + (on ? ' 已啟用' : ' 已停用（連結和通知都會停止）'), team: listStaff_() };
}

function auth_(key) {
  const s = findStaff_(key);
  if (!s) throw new Error('連結已失效或已停用，請向管理者索取新連結。');
  return s;
}

/* ============================================================
 * 小幫手通知卡（Flex Message）
 * ============================================================ */

function row_(label, value, opt) {
  opt = opt || {};
  const val = Array.isArray(value)
    ? { type: 'box', layout: 'vertical', flex: 7, contents: value.filter(String).map(function (v, i) {
        return { type: 'text', text: String(v), size: i ? 'xs' : 'sm', color: i ? C.mute : C.ink, wrap: true, weight: !i && opt.bold ? 'bold' : 'regular' };
      }) }
    : { type: 'text', text: String(value || '-'), size: 'sm', color: C.ink, flex: 7, wrap: true, weight: opt.bold ? 'bold' : 'regular' };
  return { type: 'box', layout: 'horizontal', spacing: 'md', contents: [
    { type: 'text', text: label, size: 'sm', color: C.mute, flex: 3 }, val,
  ] };
}

/* ----- 小幫手通知卡 ----- */

function staffRoomBubble_(b, cust) {
  return {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', paddingAll: '16px', backgroundColor: C.plum, contents: [
      { type: 'text', text: (b.from ? '🔁 改期需求　' : '🏨 新訂房需求　') + b.id, color: '#FFFFFF', weight: 'bold', size: 'md' },
    ] },
    body: { type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'sm', contents: [
      b.from ? row_('原訂房', origLabel_(b.from), { bold: true }) : null,
      row_('客人', [b.nameZh, b.nameEn], { bold: true }),
      row_('會員ID', b.memberId),
      cust && cust['LINE名稱'] ? row_('LINE', cust['LINE名稱']) : null,
      row_('樓／房型', b.tower + '・' + b.room),
      row_(b.from ? '新入住' : '入住', fmtYmd_(b.ci) + ' ' + CFG.CHECKIN_TIME, { bold: true }),
      row_(b.from ? '新退房' : '退房', fmtYmd_(b.co) + ' ' + CFG.CHECKOUT_TIME + '（' + b.nights + ' 晚）', b.from ? { bold: true } : undefined),
      row_('人數', b.people + ' 位'),
    ].filter(Boolean) },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px', contents: b.from ? [
      { type: 'button', style: 'primary', color: C.plum, height: 'sm',
        action: { type: 'postback', label: '已完成改期', data: 'a=chgok&id=' + b.id, displayText: b.id + ' 已完成改期' } },
      { type: 'button', style: 'secondary', height: 'sm',
        action: { type: 'postback', label: '無法改期', data: 'a=chgno&id=' + b.id, displayText: b.id + ' 無法改期' } },
      { type: 'text', text: '訂房代號沿用原訂房，不用重新輸入', size: 'xxs', color: C.mute, align: 'center', margin: 'sm' },
    ] : [
      { type: 'button', style: 'primary', color: C.plum, height: 'sm',
        action: { type: 'postback', label: '輸入訂房代號', data: 'a=code&id=' + b.id, displayText: b.id + ' 輸入訂房代號' } },
      { type: 'button', style: 'secondary', height: 'sm',
        action: { type: 'postback', label: '無法安排', data: 'a=cancel&id=' + b.id } },
      { type: 'text', text: '也可以長按這則訊息「回覆」訂房代號', size: 'xxs', color: C.mute, align: 'center', margin: 'sm' },
    ] },
  };
}

function staffCarBubble_(c, cust) {
  const body = [
    row_('客人', [c.nameZh, c.nameEn], { bold: true }),
    row_('會員ID', c.memberId),
    cust && cust['LINE名稱'] ? row_('LINE', cust['LINE名稱']) : null,
    row_('航班', c.flight, { bold: true }),
    row_(c.type === '接機' ? '抵達' : '起飛', fmtDT_(c.ftime)),
    c.type === '送機' ? row_('上車', fmtDT_(c.pickup) + '・VIP LOBBY', { bold: true }) : null,
    row_('人數', c.pax + ' 位'),
  ].filter(Boolean);
  return {
    type: 'bubble', size: 'mega',
    header: { type: 'box', layout: 'vertical', paddingAll: '16px', backgroundColor: C.plum, contents: [
      { type: 'text', text: '🚗 新訂車・' + c.type + '　' + c.id, color: '#FFFFFF', weight: 'bold', size: 'md' },
    ] },
    body: { type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'sm', contents: body },
    footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px', contents: [
      { type: 'button', style: 'primary', color: C.plum, height: 'sm',
        action: { type: 'postback', label: '已訂好車，通知客人', data: 'a=carok&id=' + c.id, displayText: c.id + ' 已經訂好了' } },
      { type: 'button', style: 'secondary', height: 'sm',
        action: { type: 'postback', label: '無法安排', data: 'a=cancel&id=' + c.id } },
      { type: 'text', text: '也可以長按這則訊息回覆訂車代號（選填）或「已經訂好了」', size: 'xxs', color: C.mute, align: 'center', margin: 'sm', wrap: true },
    ] },
  };
}

/* ----- 給小幫手的 Room Req / Car Req 文字（格式照 Teams 貼文） ----- */
function towerCode_(tower) { return /海洋|OCEAN/i.test(tower) ? 'OCEAN' : /翠林|森林|FOREST/i.test(tower) ? 'FOREST' : 'SUN'; }
function roomCode_(tower, room) {
  const ex = Object.keys(EXTRA_ROOMS).filter(function (k) { return EXTRA_ROOMS[k][0] === tower && EXTRA_ROOMS[k][1] === room; })[0];
  if (ex) return ex;
  const c = CFG.ROOM_CODES[room];
  return c ? (towerCode_(tower) === 'OCEAN' ? 'O' : 'S') + c : room;
}
/** 2026-12-30 → 2026/12/30；2027-01-04 → 2027/1/4 */
function reqDate_(ymd) {
  const p = ymdParts_(ymd);
  return p.length === 3 && p[0] ? p[0] + '/' + Number(p[1]) + '/' + Number(p[2]) : String(ymd || '');
}
function patronOf_(x, cust) {
  return { name: x.nameEn || (cust && cust['英文姓名']) || x.nameZh || '-', mmid: x.memberId || (cust && cust['會員ID']) || '-',
    tier: (cust && cust['Casino Tier']) || CFG.REQ.TIER };
}
function roomReqText_(b, cust) {
  const p = patronOf_(b, cust), R = CFG.REQ;
  const o = b.from ? (findRow_(SHEETS.ROOM, '編號', b.from) || {}).data : null;
  return [b.from ? 'Room Req (DATE CHANGE)' : 'Room Req', R.TEAM,
    o ? 'Original Conf# : ' + (o['訂房代號'] || '-') + '  (' + reqDate_(o['入住日期']) + ' - ' + reqDate_(o['退房日期']) + ')' : null,
    'Patron : ' + p.name,
    'Patron MMID : ' + p.mmid,
    'Check- IN : ' + reqDate_(b.ci),
    'Check- OUT : ' + reqDate_(b.co),
    'Hotel Tower : ' + towerCode_(b.tower),
    'Room Type : ' + roomCode_(b.tower, b.room),
    'Billing : ' + R.BILLING,
    'Casino Tier : ' + p.tier,
    'Room Post : ' + R.ROOM_POST,
    'Waive Deposit : ' + R.WAIVE_DEPOSIT,
    'Contact Host : ' + R.CONTACT,
    'Special Request : ' + R.REMARK].filter(function (x) { return x !== null; }).join('\n');
}

function staffRoomFlex_(b, cust) {
  return { type: 'flex', altText: (b.from ? '🔁 改期需求 ' : '🏨 新訂房需求 ') + b.id + '｜' + b.nameZh + ' ' + fmtMD_(b.ci) + ' 入住', contents: staffRoomBubble_(b, cust) };
}
function staffCarFlex_(c, cust) {
  return { type: 'flex', altText: '🚗 新訂車 ' + c.id + '｜' + c.type + ' ' + c.flight + ' ' + c.nameZh, contents: staffCarBubble_(c, cust) };
}

function text_(t) { return { type: 'text', text: t }; }

function qrText_(t, buttons) {
  return { type: 'text', text: t, quickReply: { items: buttons.map(function (b) {
    return { type: 'action', action: { type: 'postback', label: b[0], data: b[1], displayText: b[0] } };
  }) } };
}

function stripUndef_(o) { return JSON.parse(JSON.stringify(o)); }

/* ============================================================
 * LINE API
 * ============================================================ */

/**
 * LINE 金鑰（兩種設定方式擇一，放在「專案設定 → 指令碼屬性」）：
 *   A. 長期金鑰：LINE_TOKEN（客人帳號）、HELPER_TOKEN（小幫手）
 *   B. Channel ID + Channel secret，系統自動換取短效金鑰（15 分鐘，自動更新）：
 *      LINE_CHANNEL_ID、LINE_CHANNEL_SECRET（客人帳號；在官方帳號後台「設定 → Messaging API」看得到）
 *      HELPER_CHANNEL_ID、HELPER_CHANNEL_SECRET（小幫手）
 */
function token_(who) {
  const props = PropertiesService.getScriptProperties();
  const pre = who === 'h' ? 'HELPER' : 'LINE';
  const fixed = props.getProperty(pre + '_TOKEN');
  if (fixed) return fixed;
  const id = props.getProperty(pre + '_CHANNEL_ID');
  const secret = props.getProperty(pre + '_CHANNEL_SECRET');
  if (!id || !secret) {
    throw new Error('還沒設定' + (who === 'h' ? '小幫手' : '客人') + '帳號的 LINE 金鑰：請在指令碼屬性加上 ' +
      pre + '_CHANNEL_ID 和 ' + pre + '_CHANNEL_SECRET（或 ' + pre + '_TOKEN）。');
  }
  const cache = CacheService.getScriptCache();
  const ck = 'stl_' + who + '_' + id;
  const hit = cache.get(ck);
  if (hit) return hit;
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v3/token', {
    method: 'post', muteHttpExceptions: true,
    payload: { grant_type: 'client_credentials', client_id: id, client_secret: secret },
  });
  if (res.getResponseCode() !== 200) {
    throw new Error((who === 'h' ? '小幫手' : '客人') + '帳號的 Channel ID 或 Channel secret 不正確（' + res.getResponseCode() + '）。');
  }
  const j = JSON.parse(res.getContentText());
  cache.put(ck, j.access_token, Math.max(60, Math.min(840, (j.expires_in || 900) - 60)));
  return j.access_token;
}

function lineFetch_(who, method, path, payload, extraHeaders) {
  const opt = {
    method: method,
    headers: Object.assign({ Authorization: 'Bearer ' + token_(who) }, extraHeaders || {}),
    muteHttpExceptions: true,
  };
  if (payload) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  const res = UrlFetchApp.fetch('https://api.line.me' + path, opt);
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code >= 200 && code < 300) return text ? JSON.parse(text) : {};
  const err = new Error(friendlyLineError_(code, text));
  err.httpCode = code;
  throw err;
}

function replyC_(token, messages) { reply_('c', token, messages); }
function replyH_(token, messages) { reply_('h', token, messages); }

function reply_(who, token, messages) {
  if (!token || !messages || !messages.length) return;
  try {
    lineFetch_(who, 'post', '/v2/bot/message/reply', { replyToken: token, messages: messages.slice(0, 5) });
  } catch (err) {
    log_('回覆失敗', err.message + ' ' + JSON.stringify(messages).slice(0, 300));
  }
}

function push_(who, uid, messages) {
  try {
    const r = lineFetch_(who, 'post', '/v2/bot/message/push', { to: uid, messages: messages },
      { 'X-Line-Retry-Key': Utilities.getUuid() });
    CacheService.getScriptCache().remove('quota_' + who);
    return { ok: true, ids: (r.sentMessages || []).map(function (m) { return String(m.id); }) };
  } catch (err) {
    if (err.httpCode === 409) return { ok: true, ids: [] };
    log_('推播失敗', err.message);
    return { ok: false, error: err.message };
  }
}

function friendlyLineError_(code, text) {
  let detail = '';
  try {
    const j = JSON.parse(text);
    detail = j.message || '';
    if (j.details && j.details.length) detail += '：' + j.details.map(function (d) { return d.property + ' ' + d.message; }).join('；');
  } catch (_) { detail = String(text).slice(0, 200); }
  if (code === 401) return 'LINE 金鑰錯誤或已失效（401），請重新設定 Channel access token。';
  if (code === 403) return 'LINE 拒絕這個操作（403）：' + detail;
  if (code === 429) return '本月訊息額度已用完，或傳送太頻繁（429）。';
  if (code === 404) return '找不到這位客人（404），可能已封鎖或不是好友。';
  if (code === 400 && /not found|Failed to send/i.test(detail)) return '訊息無法送達（400），客人可能已封鎖官方帳號。';
  return 'LINE 回應錯誤 ' + code + '：' + detail;
}

function getQuota_(who, fresh) {
  const cache = CacheService.getScriptCache();
  const ck = 'quota_' + who;
  if (!fresh) { const hit = cache.get(ck); if (hit) return JSON.parse(hit); }
  const q = lineFetch_(who, 'get', '/v2/bot/message/quota');
  const used = lineFetch_(who, 'get', '/v2/bot/message/quota/consumption');
  const out = { limit: q.type === 'limited' ? q.value : null, used: used.totalUsage || 0 };
  cache.put(ck, JSON.stringify(out), 300);
  return out;
}

function safeQuota_() {
  try { return getQuota_('c', false); } catch (err) { return { limit: null, used: null, error: err.message }; }
}

/* ============================================================
 * 對話狀態（暫存 30 分鐘）
 * ============================================================ */

function loadState_(who, uid) {
  const raw = CacheService.getScriptCache().get('st_' + who + '_' + uid);
  return raw ? JSON.parse(raw) : null;
}
function saveState_(who, uid, st) {
  CacheService.getScriptCache().put('st_' + who + '_' + uid, JSON.stringify(st), 1800);
}
function clearState_(who, uid) {
  CacheService.getScriptCache().remove('st_' + who + '_' + uid);
}

/* ============================================================
 * 小工具
 * ============================================================ */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function nextId_(prefix) {
  const props = PropertiesService.getScriptProperties();
  const n = (parseInt(props.getProperty('SEQ_' + prefix), 10) || 0) + 1;
  props.setProperty('SEQ_' + prefix, String(n));
  return prefix + ('000' + n).slice(-Math.max(4, String(n).length));
}

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  if (id || SHEET_ID) return SpreadsheetApp.openById(id || SHEET_ID);
  return SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  const sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('找不到工作表「' + name + '」，請先執行「① 初始化工作表」。');
  return sh;
}

function readRows_(name) {
  const sh = sheet_(name);
  const head = HEADERS[name];
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, head.length).getDisplayValues().map(function (vals) {
    const o = {};
    head.forEach(function (h, i) { o[h] = String(vals[i]).trim(); });
    return o;
  });
}

function findRow_(name, col, value) {
  if (!value) return null;
  const rows = readRows_(name);
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i][col] === String(value)) return { row: i + 2, data: rows[i] };
  }
  return null;
}

function setCells_(name, row, obj) {
  const sh = sheet_(name);
  const head = HEADERS[name];
  Object.keys(obj).forEach(function (k) {
    const c = head.indexOf(k);
    if (c >= 0) sh.getRange(row, c + 1).setNumberFormat('@').setValue(String(obj[k]));
  });
}

function appendText_(sh, values) {
  const row = sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, values.length).setNumberFormat('@').setValues([values]);
  return row;
}

function staffLink_(key) {
  const url = PropertiesService.getScriptProperties().getProperty('WEBAPP_URL');
  return url ? url + '?k=' + key : '';
}

function isOn_(v) {
  const s = String(v).trim().toUpperCase();
  return s !== '否' && s !== 'FALSE' && s !== 'NO' && s !== '0' && s !== '停用';
}

function parseQS_(s) {
  const o = {};
  String(s || '').split('&').forEach(function (p) {
    if (!p) return;
    const i = p.indexOf('=');
    const k = i < 0 ? p : p.slice(0, i);
    o[decodeURIComponent(k)] = i < 0 ? '' : decodeURIComponent(p.slice(i + 1));
  });
  return o;
}

function looksLikeCode_(t) {
  return /^[A-Za-z0-9][A-Za-z0-9\-_/#.]{3,39}$/.test(t);
}

function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function todayYmd_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }

function ymdParts_(ymd) { return String(ymd).slice(0, 10).split('-').map(Number); }

function daysBetween_(a, b) {
  const pa = ymdParts_(a), pb = ymdParts_(b);
  if (pa.length !== 3 || pb.length !== 3 || !pa[0] || !pb[0]) return 0;
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

function addDays_(ymd, n) {
  const p = ymdParts_(ymd);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

function dtToUtcMs_(dt) {
  const p = ymdParts_(dt);
  const t = String(dt).slice(11, 16).split(':').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2], t[0] || 0, t[1] || 0);
}

function addMinutes_(dt, mins) {
  return new Date(dtToUtcMs_(dt) + mins * 60000).toISOString().slice(0, 16).replace('T', ' ');
}

function minutesBetween_(a, b) { return Math.round((dtToUtcMs_(b) - dtToUtcMs_(a)) / 60000); }

function pad2_(n) { return ('0' + n).slice(-2); }

/** 2026/11/20 */
function fmtYmd_(ymd) {
  const p = ymdParts_(ymd);
  if (p.length !== 3 || !p[0]) return String(ymd || '');
  return p[0] + '/' + pad2_(p[1]) + '/' + pad2_(p[2]);
}

/** 11/20 */
function fmtMD_(ymd) {
  const p = ymdParts_(ymd);
  return p.length === 3 && p[0] ? pad2_(p[1]) + '/' + pad2_(p[2]) : String(ymd || '');
}

/** 2026/11/20 15:00 */
function fmtDT_(dt) {
  if (!dt) return '';
  return fmtYmd_(dt) + ' ' + String(dt).slice(11, 16);
}

/** 接受 2026-11-20、2026/11/20、11/20、11月20日 */
function parseDate_(t) {
  if (!t) return '';
  const s = String(t).trim().replace(/[年月.]/g, '/').replace(/[日號号]/g, '').replace(/-/g, '/').replace(/\s+/g, '');
  let y, m, d;
  let mm = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (mm) { y = +mm[1]; m = +mm[2]; d = +mm[3]; }
  else {
    mm = s.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!mm) return '';
    m = +mm[1]; d = +mm[2];
    const today = todayYmd_();
    y = +today.slice(0, 4);
    if (y + '-' + pad2_(m) + '-' + pad2_(d) < today) y += 1;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return y + '-' + pad2_(m) + '-' + pad2_(d);
}

/** 接受 11/20 14:30、2026/11/20 1430、11/20 下午2:30 */
function parseDateTime_(t) {
  if (!t) return '';
  let s = String(t).trim().replace('T', ' ').replace(/：/g, ':');
  const tm = s.match(/(上午|下午|晚上|早上)?\s*(\d{1,2}):?(\d{2})\s*$/);
  if (!tm) return '';
  const datePart = s.slice(0, tm.index).trim();
  const date = parseDate_(datePart);
  if (!date) return '';
  let h = +tm[2];
  const mi = +tm[3];
  if ((tm[1] === '下午' || tm[1] === '晚上') && h < 12) h += 12;
  if (h > 23 || mi > 59) return '';
  return date + ' ' + pad2_(h) + ':' + pad2_(mi);
}

function esc_(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function safeJson_(v) {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
}

function log_(source, msg) {
  try {
    const sh = sheet_(SHEETS.LOG);
    sh.appendRow([now_(), source, String(msg).slice(0, 1000)]);
    if (sh.getLastRow() > 2000) sh.deleteRows(2, 500);
  } catch (_) { /* 紀錄失敗不影響主流程 */ }
}
