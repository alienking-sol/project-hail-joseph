/* Profile page: account linking, ranked, averages, champion pool, match history. */
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pct = (v) => Math.round(v * 100) + '%';
  const DD = 'https://ddragon.leagueoflegends.com/cdn';
  let data = null, loadedOnce = false;

  const TIER = { IRON: 'Iron', BRONZE: 'Bronze', SILVER: 'Silver', GOLD: 'Gold', PLATINUM: 'Platinum', EMERALD: 'Emerald', DIAMOND: 'Diamond', MASTER: 'Master', GRANDMASTER: 'Grandmaster', CHALLENGER: 'Challenger' };
  const APEX = new Set(['MASTER', 'GRANDMASTER', 'CHALLENGER']);

  // images: Data Dragon when we know the patch, otherwise a lettered tile
  const img = (url, alt, cls) => url
    ? `<img class="${cls || ''}" src="${url}" alt="${esc(alt)}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph ${cls || ''}',textContent:${JSON.stringify((alt || '').slice(0, 2))}}))">`
    : `<span class="ph ${cls || ''}">${esc((alt || '').slice(0, 2))}</span>`;
  const champImg = (key, cls) => img(data.ddVersion ? `${DD}/${data.ddVersion}/img/champion/${key}.png` : null, key, cls);
  const itemImg = (id) => (id ? img(data.ddVersion ? `${DD}/${data.ddVersion}/img/item/${id}.png` : null, '', 'item') : '<span class="item empty"></span>');
  const spellImg = (id) => img(data.ddVersion && data.spellImg[id] ? `${DD}/${data.ddVersion}/img/spell/${data.spellImg[id]}` : null, '', 'spell');
  const runeImg = (id) => (id && data.runeImg[id] ? img(`${DD}/img/${data.runeImg[id]}`, '', 'rune') : '<span class="rune empty"></span>');

  function ago(ts) {
    if (!ts) return '';
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 2) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
    const d = Math.round(h / 24);
    return d === 1 ? 'yesterday' : `${d} days ago`;
  }
  const dur = (min) => `${Math.round(min)} min`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const kda = (k, d, a) => (d === 0 ? 'Perfect' : ((k + a) / d).toFixed(2));

  /* ---------- states ---------- */
  function show(which) {
    for (const id of ['profile-empty', 'profile-loading', 'profile']) $(id).hidden = id !== which;
  }
  function error(msg) { const e = $('profile-error'); e.hidden = !msg; e.textContent = msg || ''; }

  async function open() {
    error('');
    if (!data) { show('profile-loading'); $('loading-text').textContent = 'Reading your profile from the League client…'; }
    const r = await hj.invoke('profile:load');
    if (r.error) {
      if (r.code === 'NO_CLIENT' && !data) { show('profile-empty'); return; }
      if (!data) { show('profile-empty'); }
      error(r.error);
      return;
    }
    data = r; loadedOnce = true;
    render(); chip();
    show('profile');
  }

  $('p-retry').onclick = () => open();
  $('p-refresh').onclick = () => open();
  $('p-more').onclick = async () => {
    const b = $('p-more'); b.disabled = true; b.textContent = 'Loading…';
    const r = await hj.invoke('profile:more');
    b.disabled = false; b.textContent = 'Load 10 more';
    if (r.error) { error(r.error); return; }
    data.rows = data.rows.concat(r.rows); data.summary = r.summary;
    b.hidden = !r.more;
    render();
  };

  // Load at start (for the title bar chip), and again after each game so the new match shows up
  open();
  hj.on('profile:changed', () => open());
  document.querySelector('[data-page="profile"]').addEventListener('click', () => { if (!loadedOnce) open(); });
  document.getElementById('acct-chip').addEventListener('click', () => document.querySelector('[data-page="profile"]').click());

  /* ---------- render ---------- */
  function render() {
    const a = data.account, s = data.summary;
    const iconSrc = profileIcon();
    $('p-icon').src = iconSrc || '';
    $('p-icon').hidden = !iconSrc;
    const facts = [];
    if (data.summoner && data.summoner.level) facts.push(`Level ${data.summoner.level}${data.levelProgress != null ? `, ${data.levelProgress}% to ${data.summoner.level + 1}` : ''}`);
    if (data.honor) facts.push(`Honor level ${data.honor.level}`);
    if (data.masteryScore) facts.push(`Mastery score ${Number(data.masteryScore).toLocaleString()}`);
    $('p-facts').innerHTML = facts.map((f) => `<span>${esc(f)}</span>`).join('');
    $('p-level').textContent = data.summoner ? data.summoner.level : '';
    $('p-name').innerHTML = `${esc(a.gameName)}<span>#${esc(a.tagLine)}</span>`;
    $('p-sub').textContent = data.offline ? `League client is closed. Showing your profile from ${ago(data.fetchedAt)}.` : `From your League client. Updated ${ago(data.fetchedAt)}.`;

    $('rank-solo').innerHTML = rankCard('Ranked Solo/Duo', data.ranked.solo);
    $('rank-flex').innerHTML = rankCard('Ranked Flex', data.ranked.flex);

    $('p-form').innerHTML = `<h3>Last ${s.games} games</h3>
      <p class="big"><span class="win">${s.wins}W</span> <span class="loss">${s.losses}L</span> <em>${pct(s.wr)}</em></p>
      <div class="strip">${s.form.map((r) => `<i class="${r === 'W' ? 'w' : 'l'}" title="${r === 'W' ? 'Victory' : 'Defeat'}">${r}</i>`).join('')}</div>
      <p class="dim">${s.avg.k} / ${s.avg.d} / ${s.avg.a} average, ${s.avg.kda} KDA</p>`;

    $('avg-n').textContent = s.games;
    const W = s.inWins, L = s.inLosses;
    const tile = (label, v, w, l, fmt) => `<div class="tile"><span class="label">${label}</span><b>${fmt(v)}</b><small>${W.games && L.games ? `${fmt(w)} in wins, ${fmt(l)} in losses` : '&nbsp;'}</small></div>`;
    const n1 = (v) => v.toFixed(1), n2 = (v) => v.toFixed(2), i0 = (v) => Math.round(v);
    $('p-tiles').innerHTML = [
      tile('KDA', s.avg.kda, W.kda, L.kda, n2), tile('CS per minute', s.avg.csm, W.csm, L.csm, n1), tile('Gold per minute', s.avg.gpm, W.gpm, L.gpm, i0),
      tile('Kill participation', s.avg.kp, W.kp, L.kp, pct), tile('Vision per minute', s.avg.vpm, W.vpm, L.vpm, n2), tile('Damage share', s.avg.dmgShare, W.dmgShare, L.dmgShare, pct),
    ].join('');
    $('p-insights').innerHTML = s.insights.map((x) => `<li class="${x.tone}">${esc(x.text)}</li>`).join('');

    $('p-pool').innerHTML = `<thead><tr><th>Champion</th><th>Games</th><th>Win rate</th><th>KDA</th><th>CS/min</th></tr></thead><tbody>` +
      s.champions.slice(0, 8).map((c) => `<tr><td><div class="c">${champImg(c.champImg, 'sq')}<span>${esc(c.champ)}</span></div></td><td>${c.games}</td>
        <td><span class="wr"><i style="width:${Math.round(c.wr * 100)}%"></i></span>${pct(c.wr)}</td><td>${c.kda}</td><td>${c.csm}</td></tr>`).join('') + '</tbody>';
    $('p-roles').innerHTML = s.roles.map((r) => `<div class="role"><span>${r.label}</span><span class="bar"><i style="width:${Math.round(r.share * 100)}%"></i></span><em>${r.games}</em></div>`).join('');
    $('p-mastery').innerHTML = (data.mastery || []).map((m) => `<li>${champImg(m.key, 'sq sm')}<span>${esc(m.name)}</span><em>Level ${m.level}</em><b>${(m.points / 1000).toFixed(0)}k</b></li>`).join('');

    $('p-matches').innerHTML = data.rows.map(matchHtml).join('');
    for (const el of document.querySelectorAll('.match .summary')) el.onclick = () => el.parentElement.classList.toggle('open');
    $('p-more').hidden = !data.more;
  }

  function profileIcon() {
    if (data.summoner && data.summoner.iconUrl) return data.summoner.iconUrl;           // straight from the League client
    return data.ddVersion && data.summoner ? `${DD}/${data.ddVersion}/img/profileicon/${data.summoner.icon}.png` : null;
  }
  const rankName = (x) => (x ? `${TIER[x.tier] || x.tier}${APEX.has(x.tier) || !x.division ? '' : ' ' + x.division}` : '');

  function rankCard(title, r) {
    if (r && !r.tier) {
      return `<h3>${title}</h3><div class="unranked"><span class="emblem none"></span><div><b>${r.placementsLeft ? 'In placements' : 'Unranked'}</b><small>${r.placementsLeft ? `${r.placementsLeft} placement game${r.placementsLeft === 1 ? '' : 's'} left` : 'No rank yet this season'}</small></div></div>${history(r)}`;
    }
    if (!r) return `<h3>${title}</h3><div class="unranked"><span class="emblem none"></span><div><b>Unranked</b><small>Play placement games to get a rank.</small></div></div>`;
    const t = r.tier.toLowerCase();
    return `<h3>${title}</h3><div class="ranked"><span class="emblem t-${t}">${TIER[r.tier][0]}</span>
      <div><b class="t-${t}">${TIER[r.tier]}${APEX.has(r.tier) ? '' : ' ' + r.division}</b><small>${r.lp} LP${r.hotStreak ? ', on a win streak' : ''}</small></div></div>
      <div class="wl"><span>${r.wins}W ${r.losses}L</span><span class="bar"><i style="width:${Math.round(r.wr * 100)}%"></i></span><em>${pct(r.wr)}</em></div>${history(r)}`;
  }

  function history(r) {
    const bits = [];
    if (r.peak && rankName(r.peak) !== rankName(r)) bits.push(`Peak this season <b class="t-${r.peak.tier.toLowerCase()}">${rankName(r.peak)}</b>`);
    if (r.lastSeason) bits.push(`Last season <b class="t-${r.lastSeason.tier.toLowerCase()}">${rankName(r.lastSeason)}</b>`);
    return bits.length ? `<p class="rank-hist">${bits.join('<br>')}</p>` : '';
  }

  // Account chip in the title bar, on every page
  function chip() {
    if (!data) return;
    const solo = data.ranked && data.ranked.solo;
    $('acct-chip').hidden = false;
    const src = profileIcon();
    $('chip-icon').hidden = !src; if (src) $('chip-icon').src = src;
    $('chip-name').textContent = data.account.gameName;
    $('chip-rank').textContent = solo && solo.tier ? `${rankName(solo)}, ${solo.lp} LP` : 'Unranked';
    $('chip-rank').className = 'chip-rank' + (solo && solo.tier ? ' t-' + solo.tier.toLowerCase() : '');
  }

  function matchHtml(r) {
    const me = r.me;
    const result = r.remake ? 'Remake' : r.win ? 'Victory' : 'Defeat';
    const cls = r.remake ? 'remake' : r.win ? 'win' : 'loss';
    const team = (t) => t.players.map((p) => `<span class="${p.puuid === me.puuid ? 'me' : ''}">${champImg(p.champImg, 'xs')}<em>${esc(p.gameName)}</em></span>`).join('');
    return `<article class="match ${cls}">
      <div class="summary" role="button" tabindex="0">
        <div class="res"><b>${result}</b><span>${esc(r.queue)}</span><span>${ago(r.end || r.start)}</span><span>${dur(r.minutes)}</span></div>
        <div class="pick"><span class="champ">${champImg(me.champImg, 'lg')}<i>${me.level}</i></span><span class="sr"><span>${spellImg(me.spells[0])}${spellImg(me.spells[1])}</span><span>${runeImg(me.keystone)}${runeImg(me.secondaryStyle)}</span></span></div>
        <div class="kda"><b>${me.k} <i>/</i> <span class="d">${me.d}</span> <i>/</i> ${me.a}</b><span>${kda(me.k, me.d, me.a)} KDA</span>${me.multikill ? `<span class="tag">${me.multikill}</span>` : ''}</div>
        <div class="nums"><span>${me.cs} CS <em>(${me.csm})</em></span><span>${pct(me.kp)} kill participation</span><span>${me.vision} vision</span></div>
        <div class="items">${me.items.map(itemImg).join('')}</div>
        <div class="teams"><div>${team(r.teams[0])}</div><div>${team(r.teams[1])}</div></div>
      </div>
      <div class="detail">${r.teams.map((t) => board(t, r)).join('')}</div>
    </article>`;
  }

  function board(t, r) {
    const won = t.players[0] && t.players[0].win;
    const label = r.remake ? 'Remake' : won ? 'Victory' : 'Defeat';
    const maxDmg = Math.max(...r.teams.flatMap((x) => x.players.map((p) => p.dmg)), 1);
    return `<table class="board ${r.remake ? '' : won ? 'win' : 'loss'}">
      <caption><b>${label}</b> ${t.id === 100 ? 'Blue side' : 'Red side'}<span>${plural(t.kills, 'kill')}, ${plural(t.tower, 'tower')}, ${plural(t.dragon, 'dragon')}, ${plural(t.baron, 'baron')}, ${(t.gold / 1000).toFixed(1)}k gold</span></caption>
      <colgroup><col style="width:28%"><col style="width:11%"><col style="width:19%"><col style="width:11%"><col style="width:8%"><col></colgroup>
      <thead><tr><th>Player</th><th>KDA</th><th>Damage</th><th>CS</th><th>Vision</th><th>Items</th></tr></thead>
      <tbody>${t.players.map((p) => `<tr class="${p.puuid === r.me.puuid ? 'me' : ''}">
        <td><div class="c">${champImg(p.champImg, 'sq sm')}<span><b>${esc(p.gameName)}</b><small>${esc(p.champ)}, level ${p.level}</small></span></div></td>
        <td>${p.k}/${p.d}/${p.a}<small>${kda(p.k, p.d, p.a)}</small></td>
        <td><span class="dmg"><i style="width:${Math.round((p.dmg / maxDmg) * 100)}%"></i></span>${(p.dmg / 1000).toFixed(1)}k</td>
        <td>${p.cs}<small>${p.csm}/min</small></td><td>${p.vision}</td>
        <td><div class="its">${p.items.map(itemImg).join('')}</div></td></tr>`).join('')}</tbody></table>`;
  }

  window.HJProfile = { open };
})();
