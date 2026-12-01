/* 只给 tools/test-vpet-visit-poke.js 用的假 preload。
   和 preload.js 一样把主进程那套接口换成本地数据，只是多记一笔：
   页面每调一次「在来客身上做点什么」，都存进 window.__pokes，测试去核对。 */
const path = require('path');
const vpet = require(path.join(__dirname, '..', '..', 'vpet.js'));

const own = (process.argv.find((a) => a.startsWith('--own=')) || '--own=cat').slice(6);
const state = vpet.summary(vpet.adopt(own, undefined, '我家的'));
state.on = true;

let current = [];
window.__pokes = [];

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
  vpetVisitPoke: async (id, act) => {
    window.__pokes.push({ id, act });
    return { ok: true, sent: true };
  },
  vpetRecall: async () => ({ ok: true }),
  friendsAllowVisit: async () => ({ ok: true }),
  roomOpen: () => {},
  onVpetChanged: () => {},
  onVpetLook: () => {},
  onVpetSocial: () => {},
};

window.__setVisits = (list) => {
  current = list;
  window.applyVisits(list);
};
