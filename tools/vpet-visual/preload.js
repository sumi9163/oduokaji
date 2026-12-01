/* 只给 tools/vpet-visual 用的假 preload：
   把主进程那一套接口换成本地数据，渲染页面照常跑。 */
const path = require('path');
const vpet = require(path.join(__dirname, '..', '..', 'vpet.js'));

const own = (process.argv.find((a) => a.startsWith('--own=')) || '--own=cat').slice(6);
const state = vpet.summary(vpet.adopt(own, undefined, '我家的'));
state.on = true;

let current = [];

window.pet = {
  vpetState: async () => ({
    kinds: vpet.KINDS,
    state,
    look: { on: false },
    friends: { friends: [], allowVisit: true, inRoom: false, roomName: '', user: '我' },
    visits: current,
    trip: null,
  }),
  vpetVisits: async () => current,
  vpetAct: async () => ({ ok: true, state }),
  vpetAdopt: async () => ({ ok: true }),
  vpetRename: async () => ({ ok: true }),
  vpetReset: async () => ({ ok: true }),
  vpetClose: () => {},
  vpetSay: () => {},
  vpetLookSet: async () => ({ ok: true }),
  vpetVisit: async () => ({ ok: true }),
  vpetVisitBye: async () => ({ ok: true }),
  vpetVisitPoke: async () => ({ ok: true, sent: false }),
  vpetRecall: async () => ({ ok: true }),
  friendsAllowVisit: async () => ({ ok: true }),
  roomOpen: () => {},
  onVpetChanged: () => {},
  onVpetLook: () => {},
  onVpetSocial: () => {},
};

window.__setVisits = (list) => {
  current = list;
  // 渲染页里的 applyVisits 是全局函数（普通 script 的顶层函数）
  window.applyVisits(list);
};
