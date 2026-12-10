const phone = document.querySelector('.phone');
const sheet = phone.querySelector('.sheet');
const handle = sheet.querySelector('.sheet-grabber');
const content = sheet.querySelector('.sheet-content');
const sheetActions = sheet.querySelector('.sheet-actions');
const dock = phone.querySelector('.dock');
const decision = phone.querySelector('.decision');
const empty = phone.querySelector('.empty');
const peek = phone.querySelector('.peek');
const query = new URLSearchParams(location.search);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const names = { inbox: '收件匣', chat: '對話', bot: 'Bot' };
const draft = { recipient: '雲石科技招募團隊', channel: '電子郵件 · 回覆原信', subject: 'Re: 平台工程師面談邀請', attachment: '無', body: ['您好，謝謝您安排面談', '下週二 16:30 的線上面談時間沒問題<br>到時見，謝謝您'] };
const outcomes = { approve: '已核准，尚未寄出', skip: '先不寄，草稿保留' };
const records = {
  calendar: { title: '面談已加進行事曆', kicker: '行程 · 09:18', brief: '下週二 16:30 · 線上 · 還沒回信', chips: [['已查證','ok'], ['尚未回覆','partial']], mood: 'happy', sources: [['招募原信','平台工程師線上面談，約 30 分鐘。'], ['個人行事曆','已新增，含會議連結。']] },
  role: { title: '一個平台主管職缺值得看', kicker: '職缺 · 08:52', brief: '帶 4 人；公司與薪資未公開。', chips: [['部分未查','partial'], ['薪資未公開','missing']], mood: 'worried', sources: [['招募網站 · 職缺全文','工作偏平台與內部 IT，確認帶 4 人。'], ['尚未查證','未找到可核對的公司名稱、薪資或直寄地址。']] },
  mail: { title: '改約信已寄出', kicker: '郵件 · 昨天', brief: '晚了近 2 小時；寄件備份只有一封。', chips: [['已核對寄件備份','ok']], mood: 'happy', sources: [['原草稿','請對方改約下週一或二的下午。'], ['寄件備份','10:20 核准 · 12:06 寄件備份確認。']] },
  routine: { title: '求職管家的自動化', kicker: '上次巡視 · 09:10', brief: '只在原本的巡視回合更新回條。', chips: [['已查信箱與待辦','ok']], mood: 'idle', sources: [['信箱與待辦','看新進度，以及有沒有快到期的回覆。'], ['下次','在既有排程檢查，不必開著畫面等。']] },
};
let route = 'inbox';
let inbox = query.get('state') === 'empty' ? { state: 'clear' } : { state: 'waiting' };
let opened;
let pull;

function select(next) {
  if (!Object.hasOwn(names, next)) return;
  route = next;
  phone.dataset.screen = route;
  for (const view of phone.querySelectorAll('.view')) {
    view.hidden = next === 'inbox' ? view.id !== (inbox.state === 'clear' ? 'empty' : 'inbox') : view.id !== next;
  }
  for (const button of dock.querySelectorAll('[data-route]')) {
    if (button.dataset.route === next) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  dock.querySelector('[data-route=inbox]').setAttribute('aria-controls', inbox.state === 'clear' ? 'empty' : 'inbox');
  const title = phone.querySelector('.top-title');
  title.hidden = next === 'inbox';
  title.textContent = names[next];
}

function mood(node, expression) {
  node.querySelector('use').setAttribute('href', `mascot.svg#${expression}`);
}

function info(label, value) {
  return `<dt>${label}</dt><dd>${value}</dd>`;
}

function showSheet(key, animate = true) {
  if (sheet.open || inbox.state === 'flying') return;
  if (key !== 'decision' && !Object.hasOwn(records, key)) return;
  const record = records[key];
  const isDecision = key === 'decision';
  const pending = inbox.state === 'waiting';
  sheet.querySelector('.sheet-kicker').textContent = isDecision ? (pending ? '待你決定 · 回信草稿' : '回信草稿') : record.kicker;
  sheet.querySelector('h2').textContent = isDecision ? '回覆雲石科技面談' : record.title;
  content.innerHTML = isDecision
    ? `<dl class="details-meta">${info('收件人', draft.recipient)}${info('管道', draft.channel)}${info('主旨', draft.subject)}${info('附件', draft.attachment)}</dl><blockquote class="draft-full">${draft.body.map(line => `<p>${line}</p>`).join('')}</blockquote>${pending || !inbox.choice ? '' : `<div class="chips"><span class="chip partial">${outcomes[inbox.choice]}</span></div>`}`
    : `<div class="source-head"><p>${record.brief}</p><svg class="robot" viewBox="0 0 240 220" width="67" height="62" aria-hidden="true"><use href="mascot.svg#${record.mood}"/></svg></div><div class="chips">${record.chips.map(([label,tone]) => `<span class="chip ${tone}">${label}</span>`).join('')}</div>${record.sources.map(([source, text]) => `<div class="source"><b>${source}</b><small>${text}</small></div>`).join('')}`;
  sheetActions.innerHTML = isDecision && pending ? '<button type="button" class="pill pale press" data-choice="skip">先不寄</button><button type="button" class="pill pink press" data-choice="approve">核准寄出</button>' : '';
  opened = key;
  sheet.classList.toggle('rest', !animate || reduced.matches);
  sheet.showModal();
  if (!animate) sheet.querySelector('.sheet-close').blur();
  content.scrollTop = 0;
  if (!animate || reduced.matches) return;
  const motion = sheet.getAnimations()[0];
  if (motion) void motion.finished.then(() => sheet.classList.add('rest'), () => {});
}

function closeSheet() {
  if (!sheet.open) return;
  sheet.close();
  sheet.style.removeProperty('--pull');
  opened = undefined;
}

function clear(choice, animate) {
  inbox = { state: 'clear', ...(choice ? { choice } : {}) };
  phone.dataset.inbox = 'clear';
  empty.toggleAttribute('data-arrived', animate);
  const note = empty.querySelector('.empty-receipt');
  note.hidden = !choice;
  note.textContent = choice ? outcomes[choice] : '';
  select('inbox');
}

function launch(choice, still = false) {
  if (inbox.state !== 'waiting' || opened !== 'decision') return;
  inbox = { state: 'flying', choice };
  phone.dataset.inbox = 'flying';
  closeSheet();
  select('inbox');
  decision.disabled = true;
  peek.dataset.react = '';
  mood(peek, 'celebrating');
  phone.querySelector('.greeting-copy p').textContent = choice === 'approve' ? '這件已核准' : '草稿已保留';
  const note = phone.querySelector('.inbox-receipt');
  note.textContent = outcomes[choice];
  note.hidden = false;
  if (reduced.matches && !still) return clear(choice, false);
  const side = choice === 'skip' ? -1 : 1;
  const motion = decision.animate([
    { transform: 'translate(0,0) rotate(0) scale(1)', opacity: 1, offset: 0 },
    { transform: `translate(${side * 10}px,8px) rotate(${side * 3}deg) scale(.96)`, opacity: 1, offset: .19 },
    { transform: `translate(${side * 323}px,-120px) rotate(${side * 22}deg) scale(.8)`, opacity: 0, offset: 1 },
  ], { duration: 570, easing: 'cubic-bezier(.36,0,.44,1)', fill: 'both' });
  if (still) {
    motion.pause();
    motion.currentTime = 306;
    for (const reaction of peek.getAnimations()) { reaction.pause(); reaction.currentTime = 204; }
    return;
  }
  void motion.finished.then(() => clear(choice, true), () => clear(choice, false));
}

phone.addEventListener('click', event => {
  if (event.target === sheet) return closeSheet();
  const button = event.target.closest('button');
  if (!button) return;
  const { route: next, sheet: key, choice } = button.dataset;
  if (next && inbox.state !== 'flying') return select(next);
  if (key) return showSheet(key);
  if (choice) return launch(choice);
  if (button.hasAttribute('data-close')) closeSheet();
});
sheet.addEventListener('cancel', event => { event.preventDefault(); closeSheet(); });
handle.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  sheet.classList.add('rest');
  pull = { id: event.pointerId, y: event.clientY, offset: 0 };
  handle.setPointerCapture(event.pointerId);
});
handle.addEventListener('pointermove', event => {
  if (pull?.id !== event.pointerId) return;
  pull.offset = Math.max(0, event.clientY - pull.y);
  if (!reduced.matches) sheet.style.setProperty('--pull', `${pull.offset}px`);
});
handle.addEventListener('pointerup', event => {
  if (pull?.id !== event.pointerId) return;
  if (pull.offset > 65) closeSheet();
  else sheet.style.removeProperty('--pull');
  pull = undefined;
});
handle.addEventListener('pointercancel', () => { sheet.style.removeProperty('--pull'); pull = undefined; });

function bubble(thread, side, text) {
  const message = document.createElement('div');
  message.className = `message ${side}-message`;
  message.textContent = text;
  thread.append(message);
  thread.scrollTop = thread.scrollHeight;
}

phone.querySelector('.composer').addEventListener('submit', event => {
  event.preventDefault();
  const input = phone.querySelector('#chat-input');
  const text = input.value.trim();
  if (!text) return;
  const thread = phone.querySelector('.thread');
  const face = phone.querySelector('.chat-face');
  input.value = '';
  bubble(thread, 'my', text);
  mood(face, 'thinking');
  const settle = () => {
    bubble(thread, 'bot', '這是畫面稿，訊息沒有送到 Bot。');
    mood(face, 'idle');
  };
  if (reduced.matches) return settle();
  const press = face.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-5px)' }, { transform: 'translateY(0)' }], { duration: 420 });
  void press.finished.then(settle, settle);
});

const scene = query.get('screen');
if (inbox.state === 'clear') clear(query.get('approved') === '1' ? 'approve' : undefined, false);
select(Object.hasOwn(names, scene) ? scene : 'inbox');
const firstSheet = query.get('sheet');
if (firstSheet) showSheet(firstSheet, false);
if (query.get('frame') === 'approve') {
  showSheet('decision', false);
  launch('approve', true);
}
EOF