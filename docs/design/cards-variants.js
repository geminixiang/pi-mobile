const decision = {
  kind: 'decision', bot: '求職管家', avatar: 'researcher', stamp: '雲',
  status: '待你決定', title: '回覆雲石科技的面談邀請',
  recipient: '原信回覆 · 招募團隊 · 無附件',
  body: ['您好，謝謝您安排面談', '下週二 16:30 的線上面談時間沒問題', '到時見，謝謝您'],
};
const receipts = [
  { kind: 'calendar', bot: '行程管家', avatar: 'secretary', icon: 'calendar', status: '已排程', time: '09:18', title: '面談已加進行事曆', summary: '下週二 16:30 · 線上 · 還沒回信', proof: ['招募原信 · 平台工程師面談約 30 分鐘', '行事曆 · 已新增，含會議連結'] },
  { kind: 'role', bot: decision.bot, avatar: decision.avatar, icon: 'file', status: '新機會', time: '08:52', title: '一個平台主管職缺值得看', summary: '帶 4 人；公司與薪資未公開', proof: ['職缺全文已比對；工作偏平台與內部 IT。', '招募官網 · 查不到可靠的直寄地址'] },
  { kind: 'mail', bot: '信件管家', avatar: 'mail', icon: 'mail', status: '有收據', time: '昨天', title: '改約信已寄出', summary: '晚了近 2 小時 · 寄件備份只有一封', proof: ['請對方改約下週一或二的下午。', '10:20 核准 · 12:06 寄件備份確認'] },
];
const cards = [decision, ...receipts];
const icons = {
  prev: '<path d="m6 15 6-6 6 6"/>',
  next: '<path d="m6 9 6 6 6-6"/>',
  calendar: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-11 5 2 2 4-4"/>',
  file: '<path d="M13 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9Zm0 0v6h6M9 13h6m-6 4h6"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
};
const screen = document.querySelector('[data-variant]');
const query = new URLSearchParams(location.search);
const state = query.get('state');
const frame = query.get('frame');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const outcome = { approve: '已核准，尚未寄出', skip: '先不寄，草稿保留' };

function icon(name, size = 20, className = '') {
  return `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}

function avatar(name, size) {
  return `<img class="pixel-avatar" src="../../public/avatars/${name}.webp" width="${size}" height="${size}" alt="" draggable="false">`;
}

function chrome() {
  return `<header class="mast"><h1><svg width="22" height="22" viewBox="0 0 4 4" shape-rendering="crispEdges" aria-hidden="true"><path fill="#6A9FCC" d="M0 0h3v2h-1v-1h-2z"/><path fill="#A3A473" d="M0 1h1v1h1v1h-1v1h-1z"/><path fill="#E1B06E" d="M3 2h1v2h-1z"/></svg>收件匣</h1><time class="mast-time">09:41</time></header><div class="home-indicator" aria-hidden="true"></div>`;
}

function draft() {
  return `<p class="recipient">${decision.recipient}</p><blockquote class="draft"><p>${decision.body[0]}</p><p>${decision.body.slice(1).join('<br>')}</p></blockquote>`;
}

function actions() {
  return '<div class="approval-actions"><button type="button" class="control quiet-control" data-choice="skip">先不寄</button><button type="button" class="control main-control" data-choice="approve">核准寄出</button></div>';
}

function evidence(card, open) {
  return `<details class="proof"${open ? ' open' : ''}><summary>查看來源 ${icon('next', 16, 'disclose')}</summary><div class="detail">${card.proof.map(line => `<p>${line}</p>`).join('')}</div></details>`;
}

function rest(className, arrived = false) {
  return `<section class="${className}"${arrived ? ' data-arrived' : ''}><div class="empty-mark">${icon('check', 40)}</div><h2>今天沒事</h2><p class="empty-note">09:10 已查信箱與待辦</p><div class="empty-summary"><p>pi 已排好面談、找到一個職缺</p><p>也核對了改約信的寄件備份</p></div></section>`;
}

function feedCard(card, index) {
  const mark = card.stamp ?? icon(card.icon, 48);
  return `<article class="feed-card" data-slide data-kind="${card.kind}" data-bot="${card.avatar}" style="--index:${index}">
    <div class="feed-hero">
      <svg class="hero-art" viewBox="0 0 220 220" preserveAspectRatio="xMaxYMid slice" aria-hidden="true"><path d="M120 9 228 66v116l-108 57L11 182V66z" fill="#fff" opacity=".09"/><path d="m120 9 108 57-108 58L11 66Zm0 115v115M47 46l108 58v115m37-19V85L83 28M11 104l109 58 108-58M11 142l109 58 108-58" fill="none" stroke="#fff" opacity=".26"/><path d="m156 105 37-20v39l-37 20z" fill="#fff" opacity=".6"/><circle cx="120" cy="124" r="4" fill="#fff" opacity=".8"/></svg>
      <div class="feed-hero-top"><span class="mono">${card.bot}</span>${card.time ? `<time class="mono">${card.time}</time>` : ''}</div>
      <div class="feed-stamp" aria-hidden="true">${mark}</div>
      <p class="feed-status">${card.status}</p>
    </div>
    <div class="feed-body"><h2 class="feed-title">${card.title}</h2>
      ${card === decision ? `${draft()}<div class="feed-actions">${actions()}<p class="mono feed-choice" role="status" hidden></p></div>` : `<p class="feed-result-copy">${card.summary}</p>${evidence(card, state === 'expanded' && index === 1)}`}
    </div></article>`;
}

function mountFeed() {
  const last = cards.length;
  screen.innerHTML = `${chrome()}<div class="feed-lane" aria-label="卡片">${cards.map(feedCard).join('')}<article class="feed-card" data-slide style="--index:${last}"></article></div><footer class="feed-foot"><button type="button" class="feed-nav" data-prev aria-label="上一張">${icon('prev')}</button><div class="feed-position" aria-live="polite"></div><button type="button" class="feed-nav" data-next aria-label="下一張">${icon('next')}</button></footer>`;
  const lane = screen.querySelector('.feed-lane');
  const slides = [...lane.querySelectorAll('[data-slide]')];
  const pager = screen.querySelector('.feed-position');
  const prev = screen.querySelector('[data-prev]');
  const next = screen.querySelector('[data-next]');
  let choice = state === 'empty' ? 'complete' : '';
  let current = state === 'empty' ? last : state === 'expanded' || frame === '2' ? 1 : 0;
  let position = current;
  let settling = 0;
  let drag;

  const paint = value => { position = value; lane.style.setProperty('--position', value); };
  const refresh = () => {
    slides.forEach((slide, index) => { slide.inert = index !== current; });
    slides[last].innerHTML = choice ? rest('feed-rest') : '<section class="feed-rest"><div class="empty-mark">1</div><h2>還有一件待決定</h2><button type="button" class="control quiet-control" data-back>回到回信</button></section>';
    prev.disabled = current === 0 || state === 'empty';
    next.disabled = current === last;
    const pips = cards.map((_, index) => `<span class="feed-pip"${current === index ? ' data-current' : ''}></span>`).join('');
    pager.innerHTML = current === last ? (choice ? '已看完' : '還有待決定') : `<span class="feed-meter" aria-hidden="true">${pips}</span><span>${current + 1} / ${last} · ${current + 1 === last ? '滑到底' : '往上滑'}</span>`;
    if (state === 'empty') screen.querySelector('.feed-foot').hidden = true;
  };
  const go = value => {
    current = Math.min(last, Math.max(0, value));
    refresh();
    cancelAnimationFrame(settling);
    if (reduceMotion.matches) return paint(current);
    const start = performance.now();
    const from = position;
    const settle = now => {
      const t = Math.min(1, (now - start) / 270);
      paint(from + (current - from) * (1 - (1 - t) ** 4));
      if (t < 1) settling = requestAnimationFrame(settle);
    };
    settling = requestAnimationFrame(settle);
  };
  refresh();
  paint(frame === '1' ? .50 : current);
  screen.addEventListener('click', ({ target }) => {
    const control = target.closest('button');
    if (!control) return;
    if (control.matches('[data-next]')) return go(current + 1);
    if (control.matches('[data-prev]')) return go(current - 1);
    if (control.matches('[data-back]')) return go(0);
    if (!control.dataset.choice || choice) return;
    choice = control.dataset.choice;
    control.closest('.approval-actions').hidden = true;
    const status = screen.querySelector('.feed-choice');
    status.textContent = outcome[choice];
    status.hidden = false;
    refresh();
    if (choice === 'skip') go(1);
  });
  if (state === 'empty') return;
  lane.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || event.target.closest('button, summary')) return;
    cancelAnimationFrame(settling);
    drag = { id: event.pointerId, y: event.clientY, from: position, distance: 0 };
    lane.setPointerCapture(event.pointerId);
  });
  lane.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    drag.distance = drag.y - event.clientY;
    if (reduceMotion.matches) return;
    const value = drag.from + drag.distance / lane.clientHeight;
    paint(Math.min(last, Math.max(0, value)));
  });
  lane.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const { distance } = drag;
    drag = undefined;
    go(current + (Math.abs(distance) > 54 ? Math.sign(distance) : 0));
  });
  lane.addEventListener('pointercancel', event => {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    go(current);
  });
}

function deckCard(card, offset, open) {
  return `<article class="deck-card layer-${offset}"${offset ? ' inert' : ''}><div class="deck-meta"><div class="deck-badge mono">${card.status}</div><span class="mono">${card.bot}</span></div>
    <div class="deck-top"><span class="deck-tile" data-kind="${card.kind}" aria-hidden="true">${card.stamp ?? icon(card.icon, 23)}</span><h2 class="deck-title">${card.title}</h2></div>
    ${card === decision ? draft() : `<p class="deck-result-copy">${card.summary}</p><time class="recipient">${card.time}</time>${evidence(card, open)}`}</article>`;
}

function mountStack() {
  screen.innerHTML = `${chrome()}<div class="stack-content"></div>`;
  const content = screen.querySelector('.stack-content');
  let cursor = state === 'empty' ? cards.length : state === 'expanded' || frame === '2' ? 1 : 0;
  let choice = frame === '2' ? 'approve' : '';
  let moving = false;
  const render = (arrived = false) => {
    const left = cards.length - cursor;
    const marks = cards.map((_, index) => `<span class="count-mark"${index < left ? ' data-active' : ''}></span>`).join('');
    content.innerHTML = `<div class="stack-count"><span class="count-number" aria-hidden="true">${String(left).padStart(2, '0')}</span><div class="count-copy"><p class="count-head">${left ? `${left} 張卡在等你` : '這疊看完了'}</p><span class="count-marks" aria-hidden="true">${marks}</span></div></div>`;
    if (!left) {
      content.insertAdjacentHTML('beforeend', rest('deck-rest', arrived));
      if (choice) content.querySelector('.empty-summary').insertAdjacentHTML('afterend', `<p class="stack-local" role="status">${outcome[choice]}</p>`);
      return;
    }
    const shown = cards.slice(cursor, cursor + 3).map((card, offset) => deckCard(card, offset, state === 'expanded' && cursor === 1 && offset === 0));
    content.insertAdjacentHTML('beforeend', `<div class="deck-stage">${shown.join('')}</div><div class="stack-controls">${cursor === 0 ? actions() : '<button type="button" class="control quiet-control stack-next" data-advance>下一張</button>'}${choice ? `<p class="stack-local" role="status">${outcome[choice]}</p>` : ''}</div>`);
  };
  const advance = async (action, still = false) => {
    if (moving) return;
    moving = true;
    if (action) choice = action;
    const finish = () => { cursor += 1; render(true); moving = false; content.querySelector('.stack-next')?.focus({ preventScroll: true }); };
    if (reduceMotion.matches && !still) return finish();
    const front = content.querySelector('.layer-0');
    const next = content.querySelector('.layer-1');
    const far = content.querySelector('.layer-2');
    const direction = action === 'skip' ? -1 : 1;
    const settings = { duration: 340, easing: 'cubic-bezier(.2,.65,.27,1)', fill: 'both' };
    const animations = [front.animate([{ transform: 'translate(0,0) rotate(0)', opacity: 1 }, { transform: `translate(${direction * 356}px,-78px) rotate(${direction * 18}deg)`, opacity: .08 }], settings)];
    if (next) animations.push(next.animate([{ transform: 'translateY(18px) scale(.95)' }, { transform: 'translateY(0) scale(1)' }], settings));
    if (far) animations.push(far.animate([{ transform: 'translateY(34px) scale(.90)' }, { transform: 'translateY(18px) scale(.95)' }], settings));
    if (still) {
      for (const animation of animations) { animation.pause(); animation.currentTime = 56; }
      return;
    }
    await Promise.all(animations.map(animation => animation.finished));
    finish();
  };
  render();
  if (frame === '1') void advance('approve', true);
  content.addEventListener('click', ({ target }) => {
    const button = target.closest('button');
    if (button?.matches('[data-choice], [data-advance]')) void advance(button.dataset.choice);
  });
}

function richRow(card, index) {
  return `<details class="rich-result"${state === 'expanded' && index === 0 ? ' open data-still' : ''}><summary class="rich-row">
    <span class="rich-row-avatar" data-kind="${card.kind}">${avatar(card.avatar, 32)}</span>
    <span><span class="rich-row-title">${card.title}</span><span class="rich-row-sub">${card.summary}</span></span>
    <span class="rich-meta"><span class="rich-chip" data-kind="${card.kind}">${card.status}</span>${icon('next', 12, 'disclose')}</span>
    </summary><div class="detail rich-detail"><time class="detail-time mono">${card.time} · ${card.bot}</time>${card.proof.map(line => `<p>${line}</p>`).join('')}</div></details>`;
}

function mountRich() {
  const greeting = `<section class="rich-greeting"><div><h2 class="rich-hello">早安。</h2><p class="rich-lede">${state === 'empty' ? '收件匣沒有待決定的事' : '一封回信等你，pi 已處理三件事。'}</p></div><div class="rich-avatar">${avatar(decision.avatar, 60)}</div></section>`;
  screen.innerHTML = `${chrome()}${greeting}${state === 'empty' ? rest('rich-rest') : `<div class="rich-content"><section><h2 class="rich-kicker">待你決定</h2><article class="rich-decision"><h3>${decision.title}</h3>${draft()}${actions()}<p class="rich-outcome mono" role="status" hidden></p></article></section><section class="rich-receipts"><h2 class="rich-kicker">pi 已處理</h2><div class="rich-list">${receipts.map(richRow).join('')}</div></section></div>`}`;
  screen.querySelector('[data-still]')?.addEventListener('click', ({ currentTarget }) => { delete currentTarget.dataset.still; }, { once: true });
  screen.addEventListener('click', ({ target }) => {
    const button = target.closest('[data-choice]');
    if (!button) return;
    button.closest('.approval-actions').hidden = true;
    const status = screen.querySelector('.rich-outcome');
    status.textContent = outcome[button.dataset.choice];
    status.hidden = false;
    screen.querySelector('.rich-lede').textContent = '回信已決定，pi 有三則回條。';
  });
}

({ feed: mountFeed, stack: mountStack, rich: mountRich })[screen.dataset.variant]();
