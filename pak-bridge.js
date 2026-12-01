/* ============================================================
   Pak Buddy × Claude Code 状态桥
   ------------------------------------------------------------
   Claude Code 每次开始干活、干完、失败、需要你点确认，
   都会把这个脚本叫起来一次。它只做一件事：
   往桌宠的数据目录里追加一行事件，桌宠每秒读一次。

   几点注意：
   · 不联网、不开端口，两边只靠一个本地文件说话；
   · 不往屏幕打印任何东西 —— 钩子的输出会被塞回对话里，
     多打一个字都可能干扰 Claude；
   · 出什么错都自己咽下去，绝不能让 Claude 的活干不下去。
   ============================================================ */
const fs = require('fs');
const path = require('path');
const os = require('os');

/* 桌宠的数据目录：%APPDATA%\desktop-pet
   （Electron 的 app.getPath('userData') 在 Windows 上就是这里） */
function dataDir() {
  const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(base, 'desktop-pet');
}

/* 哪些钩子算哪种状态。
   Notification 还要再看 notification_type，所以单独处理。 */
const KIND = {
  SessionStart: 'start',
  UserPromptSubmit: 'run',
  Stop: 'done',
  StopFailure: 'fail',
  SessionEnd: 'end',
  PermissionRequest: 'need',   // Codex 把「要你批准」单独发成一个事件
};

// 谁调用的：Claude 默认，Codex 在命令后面加 --agent codex
function agentArg() {
  const i = process.argv.indexOf('--agent');
  const v = i >= 0 ? String(process.argv[i + 1] || '') : '';
  return v === 'codex' ? 'codex' : 'claude';
}

function kindOf(d) {
  if (d.hook_event_name === 'Notification') {
    const t = d.notification_type;
    if (t === 'permission_prompt' || t === 'elicitation_dialog') return 'need';
    if (t === 'idle_prompt') return 'paused';
    return 'info';
  }
  return KIND[d.hook_event_name] || '';
}

// 压成一行、去掉多余空白，太长的截断，免得卡片被撑爆
function clean(s, n = 160) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
}

function pickText(kind, d) {
  if (kind === 'done') return clean(d.last_assistant_message);
  if (kind === 'fail') return clean(d.error || d.message || d.last_assistant_message);
  if (kind === 'need' || kind === 'info') return clean(d.message);
  if (kind === 'run') return clean(d.prompt);   // Codex 会把你说的话带过来
  return '';
}

function append(ev) {
  const dir = dataDir();
  const file = path.join(dir, 'claude-events.jsonl');
  fs.mkdirSync(dir, { recursive: true });

  // 文件别无限长：超过 256KB 就只留最近 150 行
  try {
    if (fs.statSync(file).size > 256 * 1024) {
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      fs.writeFileSync(file, lines.slice(-150).join('\n') + '\n');
    }
  } catch {}

  fs.appendFileSync(file, JSON.stringify(ev) + '\n');
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  try {
    const d = JSON.parse(raw || '{}');

    // Stop 钩子里如果带着这个标记，说明是钩子自己引起的，别再记一遍
    if (d.stop_hook_active) return;

    const kind = kindOf(d);
    if (!kind) return;

    append({
      at: Date.now(),
      kind,
      agent: agentArg(),
      sid: String(d.session_id || ''),
      cwd: String(d.cwd || ''),
      text: pickText(kind, d),
      // 对话记录文件。桌宠会看它有没有被改过：
      // 改过说明 Claude 又动起来了，之前的「等你点确认」就不算数了。
      tp: String(d.transcript_path || ''),
    });
  } catch {
    // 读不懂就算了，不能影响 Claude
  }
});
process.stdin.resume();

// 万一钩子被强杀、没收到 end 事件，也别卡住
setTimeout(() => process.exit(0), 8000).unref();
