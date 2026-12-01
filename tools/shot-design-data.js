/* 设计展示页要拍的每一张图。
   尺寸都照 main.js 里各窗口实际开的大小来，拍出来就是真界面。
   假数据在 shot-design-preload.js 里，按 name 对号入座。

   after 里能直接调页面里的函数 —— 这些页面是普通 <script>，
   顶层的 showResult / redrawSegments / openLevel 这些名字在外面也够得着。
*/

module.exports = [
  /* ---------------- 工作相关 ---------------- */
  {
    name: 'todo', page: 'todo.html', w: 320, h: 500, wait: 1000,
  },
  {
    name: 'claude', page: 'claude.html', w: 430, h: 560, wait: 1000,
  },
  {
    name: 'asr-minutes', page: 'asr.html', w: 460, h: 620, wait: 900, afterWait: 900,
    after: `
      showResult();
      currentName = '产品周会 11-25.m4a';
      currentDur = 1830;
      resultMetaEl.textContent = '产品周会 11-25.m4a · 30:30 的录音 · 84 句 · 3 人说话 · 转了 47 秒';
      redrawSegments([
        { start: 0,    end: 8.4,  speaker: 1, text: '今天主要过一下 2.2.2 的收尾，还有下周评审怎么排。' },
        { start: 9.1,  end: 21.7, speaker: 2, text: '录音转文字这块我把音量归一加上了，同一段话以前字错率 14%，现在 1.9%。' },
        { start: 22.3, end: 34.9, speaker: 3, text: '那手机放桌上录的那种也能用了？之前那种基本没法看。' },
        { start: 35.4, end: 48.2, speaker: 2, text: '能，四档音量我都拿样本验过了，最轻的那档也稳。' },
        { start: 49.0, end: 66.5, speaker: 1, text: '好。纪要这边我想的是，整理完能直接存成一张图，发群里不用再截图。' },
        { start: 67.2, end: 84.8, speaker: 3, text: '这个好，以前截一半就得拼。那待办是从纪要里挑出来的吗？' },
        { start: 85.3, end: 101.9, speaker: 1, text: '对，程序只把待办列清楚，勾哪条由人自己决定，不替人认领。' },
        { start: 102.6, end: 118.4, speaker: 2, text: '那就周五发内部试用吧，我把安装包放共享盘。' },
      ]);
      minutesMd = [
        '## 一句话总结',
        '这次周会把 2.2.2 的收尾和下周评审的排期定了下来，录音转写和纪要整理是重点。',
        '',
        '## 主要讨论',
        '- 录音转写加了音量归一，同一段话字错率从 14% 降到 1.9%',
        '- 纪要整理完能直接存成一张图，发群里不用再拼截图',
        '- 待办从纪要里挑，勾哪条由人自己决定',
        '',
        '## 已定的事',
        '- 2.2.2 本周五发内部试用',
        '- 下周二评审由小周主持',
        '- 安装包放共享盘，房主那份同步更新',
        '',
        '## 待办',
        '- [ ] 小周 —— 把评审材料整理好 —— 下周一前',
        '- [ ] 我 —— 补一份测试报告 —— 周五前',
        '- [ ] 阿May —— 更新部署文档 —— 下周三前',
      ].join('\\n');
      showMinutes(minutesMd);
      minutesEmptyEl.hidden = true;
      document.getElementById('footNote').textContent = '纪要由 AI 整理，这段文字已经发给你配置的 AI 服务了。';
      paintTodoBar();
      switchTab('minutes');
    `,
  },
  {
    name: 'asr-lib', page: 'asr.html', w: 460, h: 620, wait: 1100,
    after: `document.getElementById('libBtn').click();`,
  },
  /* 纪要的另一种看法：文本版。同一份纪要，切过去就是 AI 原样的那份 */
  {
    name: 'asr-minutes-text', page: 'asr.html', w: 460, h: 620, wait: 900, afterWait: 900,
    after: `
      showResult();
      currentName = '产品周会 11-25.m4a';
      currentDur = 1830;
      resultMetaEl.textContent = '产品周会 11-25.m4a · 30:30 的录音 · 84 句 · 3 人说话 · 转了 47 秒';
      redrawSegments([
        { start: 0,    end: 8.4,  speaker: 1, text: '今天主要过一下 2.2.2 的收尾，还有下周评审怎么排。' },
        { start: 9.1,  end: 21.7, speaker: 2, text: '录音转文字这块我把音量归一加上了，同一段话以前字错率 14%，现在 1.9%。' },
        { start: 22.3, end: 34.9, speaker: 3, text: '那手机放桌上录的那种也能用了？之前那种基本没法看。' },
      ]);
      showMinutes([
        '## 一句话总结',
        '这次周会把 2.2.2 的收尾和下周评审的排期定了下来，录音转写和纪要整理是重点。',
        '',
        '## 主要讨论',
        '- 录音转写加了音量归一，同一段话字错率从 14% 降到 1.9%',
        '- 纪要整理完能直接存成一张图，发群里不用再拼截图',
        '- 待办从纪要里挑，勾哪条由人自己决定',
        '',
        '## 已定的事',
        '- 2.2.2 本周五发内部试用',
        '- 下周二评审由小周主持',
        '',
        '## 待办',
        '- [ ] 小周 —— 把评审材料整理好 —— 下周一前',
        '- [ ] 我 —— 补一份测试报告 —— 周五前',
      ].join('\\n'));
      minutesEmptyEl.hidden = true;
      document.getElementById('footNote').textContent = '纪要由 AI 整理，这段文字已经发给你配置的 AI 服务了。';
      paintTodoBar();
      switchTab('minutes');
      paintMinutes('text');
    `,
  },
  {
    name: 'menu', page: 'menu.html', w: 900, h: 690, wait: 1100,
  },
  {
    name: 'remind', page: 'remind.html', w: 320, h: 460, wait: 1000,
  },
  {
    name: 'clip', page: 'clip.html', w: 350, h: 470, wait: 1000,
  },
  {
    name: 'room', page: 'room.html', w: 420, h: 560, wait: 1600,
  },
  {
    name: 'mail', page: 'mail.html', w: 460, h: 600, wait: 1100,
  },
  {
    name: 'chat', page: 'chat.html', w: 420, h: 580, wait: 900, afterWait: 900,
    after: `(async () => {
      await send('今天下午还有会吗？');
      await send('那我先把纪要整理出来');
    })()`,
  },
  {
    name: 'whatsnew', page: 'whatsnew.html', w: 400, h: 700, wait: 1100,
  },
  {
    name: 'whatsnew-wish', page: 'whatsnew.html', w: 400, h: 700, wait: 1100,
    after: `document.getElementById('wish').scrollIntoView({ block: 'start' });`,
  },

  /* ---------------- 情绪价值 ---------------- */
  {
    name: 'fortune', page: 'fortune.html', w: 430, h: 660, wait: 2400,
  },
  {
    name: 'hexagram', page: 'hexagram.html', w: 380, h: 760, wait: 900, afterWait: 1600,
    after: `
      document.getElementById('question').value = '这次改版要不要先上内部试一轮？';
      document.getElementById('castBtn').click();
    `,
  },
  {
    name: 'vpet', page: 'vpet.html', w: 390, h: 620, wait: 1500,
  },
  {
    name: 'game-memory', page: 'game.html', w: 380, h: 470, wait: 700, afterWait: 900,
    after: `window.__shotHooks.gameStart('memory')`,
  },
  {
    name: 'game-mole', page: 'game.html', w: 380, h: 470, wait: 700, afterWait: 1400,
    after: `window.__shotHooks.gameStart('mole')`,
  },

  /* ---------------- 桌宠本体（透明底，可直接摆在网页上） ---------------- */
  {
    name: 'pet-hello', page: 'index.html', w: 260, h: 292, wait: 1200, afterWait: 900,
    transparent: true,
    after: `ACTIONS.hello()`,
  },
  {
    name: 'pet-hip', page: 'index.html', w: 260, h: 292, wait: 1200, afterWait: 400,
    transparent: true,
    after: `setSprite('hip'); say('今天也要加油哦～', 9000);`,
  },
  {
    name: 'pet-fortune', page: 'index.html', w: 260, h: 502, wait: 1400, afterWait: 2600,
    transparent: true,
    after: `ACTIONS.fortune()`,
  },
  {
    name: 'pet-menu', page: 'index.html', w: 260, h: 522, wait: 1400, afterWait: 3200,
    transparent: true,
    after: `ACTIONS.readMenu()`,
  },
  {
    name: 'pet-alert', page: 'index.html', w: 260, h: 492, wait: 1400, afterWait: 2200,
    transparent: true,
    after: `ACTIONS.claudeTask()`,
  },
  {
    name: 'petmenu', page: 'petmenu.html', w: 528, h: 760, wait: 900, afterWait: 700,
    transparent: true,
    // 包一层：页面顶层已经有 let rows，直接声明同名变量会撞车
    after: `(() => {
      const all = [...document.querySelectorAll('#list .row')];
      const r = all.find((x) => x.dataset.key === 'claude');
      if (r) openLevel(1, r, r._items);
    })()`,
  },

  /* ---------------- 会议纪要存成的那张图 ---------------- */
  {
    name: 'card', page: 'card.html', w: 760, h: 1100, wait: 500, afterWait: 500,
    sizeFromContent: true,
    after: `window.__renderCard({
      width: 760,
      title: '产品周会',
      date: '2026-11-25 星期三',
      duration: 1830,
      sentences: 84,
      speakers: [
        { n: 1, count: 26, seconds: 610, ratio: 0.34 },
        { n: 2, count: 34, seconds: 720, ratio: 0.40 },
        { n: 3, count: 24, seconds: 470, ratio: 0.26 },
      ],
      summary: '这次周会把 2.2.2 的收尾和下周评审的排期定了下来，录音转写和纪要整理是重点。',
      points: [
        '录音转写加了音量归一，同一段话字错率从 14% 降到 1.9%',
        '纪要整理完能直接存成一张图，发群里不用再拼截图',
        '待办从纪要里挑，勾哪条由人自己决定',
      ],
      decisions: [
        '2.2.2 本周五发内部试用',
        '下周二评审由小周主持',
      ],
      todos: [
        { who: '小周', what: '把评审材料整理好', when: '下周一前' },
        { who: '我', what: '补一份测试报告', when: '周五前' },
        { who: '阿May', what: '更新部署文档', when: '下周三前' },
      ],
    })`,
  },
];
