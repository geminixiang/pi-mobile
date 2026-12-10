const invite = {
  title: '回覆雲石科技的面談邀請',
  recipient: '原信回覆 · 招募團隊 · 無附件',
  text: ['您好，謝謝您安排面談', '下週二 16:30 的線上面談時間沒問題', '到時見，謝謝您'],
};
const results = [
  { title: '面談已加進行事曆', summary: '下週二 16:30 · 線上 · 還沒回信', time: '09:18', mark: 'calendar', proof: ['招募原信 · 平台工程師面談約 30 分鐘', '行事曆 · 已新增，含會議連結'] },
  { title: '一個平台主管職缺值得看', summary: '帶 4 人；公司與薪資未公開', time: '08:52', mark: 'spark', proof: ['職缺全文已比對；工作偏平台與內部 IT。', '招募官網 · 查不到可靠的直寄地址'] },
  { title: '改約信已寄出', summary: '晚了近 2 小時 · 寄件備份只有一封', time: '昨天', mark: 'mail', proof: ['請對方改約下週一或二的下午。', '10:20 核准 · 12:06 寄件備份確認'] },
];
const proofLines = ['已排好面談、找到一個職缺', '已核對改約信的寄件備份'];
const answers = { approve: '已核准，尚未寄出', skip: '先不寄，草稿保留' };
const paths = {
  calendar: '<rect x="4" y="6" width="16" height="15" rx="3"/><path d="M8 3v6m8-6v6M4 11h16m-11 5 2 2 4-4"/>',
  spark: '<path d="M12 2c0 6 4 10 10 10-6 0-10 4-10 10 0-6-4-10-10-10 6 0 10-4 10-10Z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>',
  arrow: '<path d="m9 6 6 6-6 6"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};
const root = document.querySelector('main');
const theme = root.dataset.theme;
const query = new URLSearchParams(location.search);
const state = query.get('state');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function icon(name) {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}

function evidence(card) {
  return card.proof.map(line => `<p>${line}</p>`).join('');
}

function result(card, index) {
  return `<article class="result result-${card.mark}"><button class="receipt" data-proof="${index}" type="button" aria-expanded="false"${theme === 'd4' ? ' aria-haspopup="dialog"' : ` aria-controls="proof-${index}"`}><span class="receipt-icon">${icon(card.mark)}</span><span class="receipt-copy"><strong>${card.title}</strong><small>${card.summary}</small></span><time>${card.time}</time><span class="receipt-arrow">${icon('arrow')}</span></button>${theme === 'd4' ? '' : `<div class="evidence" id="proof-${index}" hidden>${evidence(card)}</div>`}</article>`;
}

const stage = root.querySelector('.stage');
const task = root.querySelector('.task');
const actions = root.querySelector('.actions');
const output = root.querySelector('.feedback');
const receiptList = root.querySelector('.results');
root.querySelector('[data-title]').textContent = invite.title;
root.querySelector('[data-recipient]').textContent = invite.recipient;
root.querySelector('[data-draft]').innerHTML = `<p>${invite.text[0]}</p><p>${invite.text.slice(1).join('<br>')}</p>`;
receiptList.innerHTML = results.map(result).join('');
root.querySelector('[data-empty-summary]').innerHTML = proofLines.map(line => `<p>${line}</p>`).join('');
if (state === 'empty') {
  for (const node of root.querySelectorAll('[data-work]')) node.hidden = true;
  root.querySelector('.empty').hidden = false;
}

function approve(choice, still = false) {
  if (stage.dataset.choice) return;
  stage.dataset.choice = choice;
  output.textContent = answers[choice];
  output.hidden = false;
  if (theme !== 'd2') {
    actions.hidden = true;
    output.tabIndex = -1;
    output.focus({ preventScroll: true });
    return;
  }
  const reveal = root.querySelector('.bounce-receipt');
  reveal.querySelector('strong').textContent = choice === 'approve' ? '核准了！' : '先留著！';
  reveal.querySelector('p').textContent = answers[choice];
  reveal.hidden = false;
  task.inert = true;
  const finish = () => { stage.dataset.phase = 'done'; reveal.focus({ preventScroll: true }); };
  if (reduced.matches && !still) return finish();
  const side = choice === 'skip' ? -1 : 1;
  stage.dataset.phase = 'moving';
  const toss = task.animate([
    { transform: 'translate(0,0) rotate(-1deg) scale(1)', opacity: 1, offset: 0 },
    { transform: `translate(${side * 13}px,9px) rotate(${side * 3}deg) scale(.96)`, opacity: 1, offset: .19 },
    { transform: `translate(${side * 295}px,-142px) rotate(${side * 25}deg) scale(.82)`, opacity: 0, offset: 1 },
  ], { duration: 530, easing: 'cubic-bezier(.3,.02,.4,1)', fill: 'both' });
  if (still) {
    toss.pause();
    toss.currentTime = 317;
    for (const animation of reveal.getAnimations({ subtree: true })) {
      animation.pause();
      animation.currentTime = 317;
    }
    return;
  }
  void toss.finished.then(finish);
}

actions.addEventListener('click', ({ target }) => {
  const choice = target.closest('[data-choice]')?.dataset.choice;
  if (choice) approve(choice);
});
if (theme === 'd2' && query.get('frame') === 'gesture') approve('approve', true);

function toggleProof(control) {
  const open = control.getAttribute('aria-expanded') !== 'true';
  control.setAttribute('aria-expanded', String(open));
  const pane = document.getElementById(control.getAttribute('aria-controls'));
  pane.hidden = !open;
}

function mountInline() {
  receiptList.addEventListener('click', ({ target }) => {
    const control = target.closest('[data-proof]');
    if (control) toggleProof(control);
  });
  let drag;
  receiptList.addEventListener('touchstart', ({ target, touches }) => {
    const control = target.closest('[data-proof]');
    const finger = touches[0];
    drag = control && finger ? { control, x: finger.clientX, y: finger.clientY } : undefined;
  }, { passive: true });
  receiptList.addEventListener('touchend', ({ changedTouches }) => {
    const finger = changedTouches[0];
    if (!drag || !finger) return;
    if (Math.abs(drag.x - finger.clientX) > 55 && Math.abs(drag.y - finger.clientY) < 28) toggleProof(drag.control);
    drag = undefined;
  }, { passive: true });
  receiptList.addEventListener('touchcancel', () => { drag = undefined; }, { passive: true });
  if (state === 'expanded') toggleProof(receiptList.querySelector('[data-proof]'));
}

function mountGlass() {
  const dialog = root.querySelector('dialog');
  const sheet = dialog.querySelector('.glass-sheet');
  const grab = dialog.querySelector('.grab');
  const closeButton = dialog.querySelector('.sheet-close');
  const title = dialog.querySelector('h2');
  const details = dialog.querySelector('.sheet-details');
  let active;
  let shared;
  let drag;
  let pendingFrame = 0;
  const transition = (update, animate, cleanup = () => {}) => {
    if (shared || !animate || reduced.matches || !document.startViewTransition) { update(); cleanup(); return; }
    shared = document.startViewTransition(update);
    void shared.finished.finally(() => { shared = undefined; cleanup(); });
  };
  function open(control, animate) {
    const card = results[Number(control.dataset.proof)];
    active = control;
    const tile = control.closest('.result');
    tile.style.viewTransitionName = 'glass-proof';
    transition(() => {
      title.textContent = card.title;
      details.innerHTML = `<p class="glass-source-meta">${card.summary}</p>${evidence(card)}`;
      tile.style.viewTransitionName = '';
      sheet.style.viewTransitionName = 'glass-proof';
      control.setAttribute('aria-expanded', 'true');
      dialog.showModal();
      if (!animate) closeButton.blur();
    }, animate);
  }
  function close() {
    if (!active) return;
    const tile = active.closest('.result');
    transition(() => {
      dialog.close();
      sheet.style.viewTransitionName = '';
      sheet.style.removeProperty('--pull');
      tile.style.viewTransitionName = 'glass-proof';
      active.setAttribute('aria-expanded', 'false');
      active.focus({ preventScroll: true });
      active = undefined;
    }, true, () => { tile.style.viewTransitionName = ''; });
  }
  receiptList.addEventListener('click', ({ target }) => {
    const control = target.closest('[data-proof]');
    if (control && !dialog.open) open(control, true);
  });
  dialog.addEventListener('click', ({ target }) => { if (target === dialog || target.closest('.sheet-close')) close(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  grab.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = { id: event.pointerId, y: event.clientY, amount: 0 };
    grab.setPointerCapture(event.pointerId);
  });
  grab.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    drag.amount = Math.max(0, event.clientY - drag.y);
    if (!reduced.matches) sheet.style.setProperty('--pull', `${drag.amount}px`);
  });
  grab.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.id) return;
    if (drag.amount > 68) close();
    else sheet.style.removeProperty('--pull');
    drag = undefined;
  });
  grab.addEventListener('pointercancel', () => { sheet.style.removeProperty('--pull'); drag = undefined; });
  window.addEventListener('scroll', () => {
    if (pendingFrame || reduced.matches) return;
    pendingFrame = requestAnimationFrame(() => {
      root.style.setProperty('--drift', `${Math.min(100, scrollY) * .32}px`);
      pendingFrame = 0;
    });
  }, { passive: true });
  if (state === 'expanded') open(receiptList.querySelector('[data-proof]'), false);
}

if (theme === 'd4') mountGlass();
else mountInline();
