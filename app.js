'use strict';
const signs = window.ASL_DATA.signs;
const storageKey = 'asl-sign-browser.shortlist.v1';
// Named word lists for the "Word list" menu. To add one, add a line with the sign names (entryId in data.js).
const wordLists = {
  // The first 31 recorded words without the 8 in "problematic".
  first23: ['better', 'deaf_1', 'drink', 'everyday', 'hello', 'hold_2', 'me', 'milk',
    'must', 'this/it', 'tomorrow', 'water', 'why', 'woman_2', 'yes', 'you',
    'dog', 'hot', 'like', 'my', 'where', 'who', 'will'],
  // Words the glove models mix up with each other.
  problematic: ['see', 'let_me_see', 'soon_1', 'thank_you', 'friday', 'I_love_you', 'oh_I_see', 'light_2'],
};
// Recording folders whose name is not the sign name. Characters a folder cannot have (this/it -> this_it) are handled below.
const recordingAliases = {hold: 'hold_2'};
const byId = new Map(signs.map(sign => [sign.id, sign]));
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalize = value => String(value ?? '').toLocaleLowerCase('en').replace(/_/g, ' ').trim();
let shortlist = new Set();
let activePlayer = null;
const preferencesKey = 'asl-sign-browser.exclusions.v1';
let hiddenSigns = new Set();
let excludedHandshapes = new Set();
let recordingCounts = null;   // entryId -> number of recordings by the chosen person; null while unknown (see loadRecordings)
let recordings = null;        // {all: counts, people: {person: counts}}, each counts as above
const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

function countsBySign(folders) {
  const byFolder = new Map(signs.map(s => [s.entryId.replace(/[^\w-]/g, '_'), s.entryId]));
  const counts = new Map();
  const unknown = [];
  for (const [folder, count] of Object.entries(folders)) {
    const entryId = byFolder.get(recordingAliases[folder] || folder);
    if (entryId) counts.set(entryId, (counts.get(entryId) || 0) + count); else unknown.push(folder);
  }
  return {counts, unknown};
}

// "" = everyone. Sets the numbers on the cards and for the min-max filter.
function countFor(person) {
  recordingCounts = !recordings ? null : person ? recordings.people[person] || new Map() : recordings.all;
}

function recordingLabel(sign) {
  if (!recordingCounts) return '';
  const count = recordingCounts.get(sign.entryId) || 0, person = $('recorded-by').value;
  const people = Object.entries(recordings.people).map(([name, counts]) => [name, counts.get(sign.entryId) || 0]).filter(([, n]) => n);
  return `${count} recording${count === 1 ? '' : 's'}` + (person ? ` by ${capital(person)}` : people.length ? ` (${people.map(([name, n]) => `${capital(name)} ${n}`).join(', ')})` : '');
}

function fillPeople() {
  const select = $('recorded-by'), people = Object.keys(recordings?.people || {}), chosen = people.includes(select.value) ? select.value : '';
  select.replaceChildren(new Option(people.length === 2 ? people.map(capital).join(' + ') : 'Everyone', ''), ...people.map(name => new Option(`Only ${capital(name)}`, name)));
  select.value = chosen;
  select.disabled = !people.length;
}

function inRecordingRange(sign, min, max) {
  if (!recordingCounts) return true;
  const count = recordingCounts.get(sign.entryId) || 0;
  return (!min || count >= Number(min)) && (!max || count <= Number(max));
}

function readExclusions() {
  try {
    const preferences = JSON.parse(localStorage.getItem(preferencesKey) || '{}');
    const validShapes = new Set(signs.map(s => s.handshape.id));
    if ((preferences.hidden && !Array.isArray(preferences.hidden)) ||
        (preferences.handshapes && !Array.isArray(preferences.handshapes))) throw new Error('Invalid exclusions');
    hiddenSigns = new Set((preferences.hidden || []).filter(id => byId.has(id)));
    excludedHandshapes = new Set((preferences.handshapes || []).filter(id => validShapes.has(id)));
  } catch (_) {
    $('storage-notice').hidden = false;
    $('storage-notice').textContent = 'Could not restore hidden signs and handshapes. Changes will work for this visit.';
  }
}

function saveExclusions() {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify({hidden:[...hiddenSigns], handshapes:[...excludedHandshapes]}));
  } catch (_) {
    $('storage-notice').hidden = false;
    $('storage-notice').textContent = 'Could not save hidden signs and handshapes. Changes will work for this visit.';
  }
}

function repetitionStatus(sign) {
  const units = sign.morphemes || [];
  const values = units.map((unit, i) => unit[`RepeatedMovement${i ? 'M' + (i + 1) : ''}.2.0`]);
  if (values.includes('1')) return 'repeated';
  if (values.length && values.every(value => value === '0')) return 'non-repeated';
  return 'unclear';
}

function readShortlist() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (!Array.isArray(saved)) throw new Error('Invalid stored shortlist');
    shortlist = new Set(saved.filter(id => byId.has(id)));
  } catch (_) {
    $('storage-notice').hidden = false;
    $('storage-notice').textContent = 'Browser storage is unavailable or invalid. Your shortlist works for this visit; export it to keep a copy.';
  }
}

function matchingSigns(items, filters, saved) {
  const query = normalize(filters.query);
  const list = filters.wordList ? new Set(wordLists[filters.wordList]) : null;
  return items.filter(s => (!list || list.has(s.entryId)) && (!query || normalize([s.entryId, s.name, ...s.translations].join(' ')).includes(query)) &&
    (!filters.handshape || s.handshape.id === filters.handshape) &&
    (list || (!hiddenSigns.has(s.id) && !excludedHandshapes.has(s.handshape.id))) &&   // a word list always shows all its signs
    inRecordingRange(s, filters.minRecordings, filters.maxRecordings) &&
    (!filters.repetition || repetitionStatus(s) === filters.repetition) &&
    (!filters.motion || s.motion === filters.motion) && (!filters.shortlistOnly || saved.has(s.id)));
}

function exportCSV(items) {
  const columns = ['Rank', 'EntryID', 'Code', 'SignFrequency(M)', 'MotionStatus', 'HandshapeID', 'HandshapeCode', 'Source', 'Video', 'LocalVideo'];
  const cell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  return '\ufeff' + [columns, ...items.map(s => [s.rank, s.entryId, s.code, s.frequency, s.motion, s.handshape.id, s.handshape.code, s.source, s.video, s.localVideo])].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

let visibilityObserver = null;
const videoPlayers = new Map();

function updateShortlistUI() {
  $('shortlist-count').textContent = shortlist.size;
  $('export').disabled = !shortlist.size;
  document.querySelectorAll('.save').forEach(button => {
    const sign = byId.get(button.dataset.id);
    const saved = shortlist.has(sign.id);
    button.setAttribute('aria-pressed', String(saved));
    button.innerHTML = saved ? '&#9733;' : '&#9734;';
    button.setAttribute('aria-label', `${saved ? 'Remove' : 'Add'} ${sign.entryId} ${saved ? 'from' : 'to'} shortlist`);
  });
}

function ensureVideo(card, sign) {
  if (videoPlayers.has(sign.id)) return videoPlayers.get(sign.id);
  if (!sign.localVideo) return null;
  const video = document.createElement('video');
  video.controls = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.setAttribute('aria-label', `Reference video for ${sign.name}`);
  video.src = sign.localVideo;
  const state = {card, video, sign};
  videoPlayers.set(sign.id, state);
  card.querySelector('.video-wrap').append(video);
  video.addEventListener('error', () => {
    const status = card.querySelector('.media-status');
    status.hidden = false;
    status.textContent = 'Video unavailable. Check the local media folder.';
  });
  video.addEventListener('play', () => {
    if (activePlayer && activePlayer !== state) stopPlayer();
    activePlayer = state;
  });
  video.load();
  return state;
}

function stopPlayer() {
  if (!activePlayer) return;
  const {card, video} = activePlayer;
  video.pause();
  card.querySelector('.card-summary').hidden = false;
  card.querySelector('.video-wrap').hidden = true;
  card.querySelector('.back').hidden = true;
  card.querySelector('.save').hidden = false;
  card.querySelector('.hide-sign').hidden = false;
  card.querySelector('.media-status').hidden = true;
  activePlayer = null;
}

function playCard(card, sign) {
  stopPlayer();
  const state = ensureVideo(card, sign);
  const status = card.querySelector('.media-status');
  if (!state) {
    status.hidden = false;
    status.textContent = 'Local video unavailable.';
    return;
  }
  activePlayer = state;
  card.querySelector('.card-summary').hidden = true;
  card.querySelector('.video-wrap').hidden = false;
  card.querySelector('.back').hidden = false;
  card.querySelector('.save').hidden = true;
  card.querySelector('.hide-sign').hidden = true;
  state.video.currentTime = 0;
  state.video.play().catch(() => {
    if (activePlayer !== state) return;
    status.hidden = false;
    status.textContent = 'Press play on the video to start.';
  });
}

function cardHTML(s) {
  const e = escapeHTML;
  const theme = s.motion === 'Static candidate' ? 'static' : s.motion === 'Unclear' ? 'unclear' : 'dynamic';
  return `<article class="card ${theme}" data-id="${e(s.id)}">
    <div class="card-top"><span class="rank">${s.rank}</span><h2><a href="${e(s.source)}" target="_blank" rel="noopener">${e(s.name)}</a></h2>
    <button class="copy-name" type="button" aria-label="Copy ${e(s.name)}">Copy</button><button class="hide-sign" type="button" aria-label="Hide ${e(s.name)}">Hide</button><button class="save" type="button" data-id="${e(s.id)}" aria-pressed="false">&#9734;</button><button class="back" type="button" aria-label="Close video for ${e(s.name)}" hidden>&times;</button></div>
    <div class="card-body"><div class="card-summary"><div class="overview">${s.handshape.image ? `<img class="handshape" src="${e(s.handshape.image)}" alt="${e(s.handshape.name)} handshape" loading="lazy" width="90" height="90">` : '<span class="image-error">Image unavailable</span>'}</div><button class="play" type="button" aria-label="Play ${e(s.name)}">&#9654; Play</button></div>
    ${recordingCounts ? `<span class="recording-count">${e(recordingLabel(s))}</span>` : ''}${repetitionStatus(s) === 'repeated' ? '<span class="repeat-label">Repeated movement</span>' : ''}<div class="video-wrap" hidden></div><p class="media-status error" role="status" hidden></p></div></article>`;
}

function render() {
  stopPlayer();
  visibilityObserver?.disconnect();
  for (const {video} of videoPlayers.values()) {
    video.pause(); video.removeAttribute('src'); video.load();
  }
  videoPlayers.clear();
  const visible = matchingSigns(signs, {query:$('search').value, handshape:$('handshape').value, motion:$('motion').value, repetition:$('repetition').value, shortlistOnly:$('shortlist-only').checked, wordList:$('word-list').value, minRecordings:$('min-recordings').value, maxRecordings:$('max-recordings').value}, shortlist);
  if ($('sort').value === 'name') visible.sort((a, b) => a.name.localeCompare(b.name, 'en', {numeric:true, sensitivity:'base'}));
  $('cards').classList.toggle('in-list', !!$('word-list').value);
  $('cards').innerHTML = visible.map(cardHTML).join('');
  $('result-count').textContent = visible.length === signs.length ? `${signs.length} signs` : `${visible.length} / ${signs.length} signs`;
  $('empty').hidden = visible.length > 0;
  $('restore-hidden').hidden = hiddenSigns.size === 0;
  $('restore-hidden').textContent = `Restore hidden signs (${hiddenSigns.size})`;
  $('exclusion-summary').textContent = excludedHandshapes.size ? `Exclude handshapes (${excludedHandshapes.size})` : 'Exclude handshapes';
  document.querySelectorAll('.exclude-shape').forEach(input => { input.checked = excludedHandshapes.has(input.value); });
  // Preload only cards intersecting the viewport; never request the entire collection at startup.
  visibilityObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        const card = entry.target;
        ensureVideo(card, byId.get(card.dataset.id));
        visibilityObserver.unobserve(card);
      }
    }
  }, {rootMargin:'0px', threshold:0.01});
  document.querySelectorAll('.card').forEach(card => {
    const sign = byId.get(card.dataset.id);
    visibilityObserver.observe(card);
    card.querySelector('.hide-sign').addEventListener('click', () => {
      hiddenSigns.add(sign.id); saveExclusions(); render();
    });
    card.querySelector('.save').addEventListener('click', () => {
      shortlist.has(sign.id) ? shortlist.delete(sign.id) : shortlist.add(sign.id);
      try { localStorage.setItem(storageKey, JSON.stringify([...shortlist])); }
      catch (_) { $('storage-notice').hidden = false; $('storage-notice').textContent = 'Could not save shortlist. Export it to keep a copy.'; }
      if ($('shortlist-only').checked) render(); else updateShortlistUI();
    });
    card.querySelector('.copy-name').addEventListener('click', event => {
      const button = event.currentTarget;
      navigator.clipboard?.writeText(sign.name).then(() => { button.textContent = 'Copied'; setTimeout(() => { button.textContent = 'Copy'; }, 1200); }).catch(() => {});
    });
    card.querySelector('.play').addEventListener('click', () => playCard(card, sign));
    card.querySelector('.back').addEventListener('click', stopPlayer);
    card.querySelector('img')?.addEventListener('error', event => {
      const note = document.createElement('span'); note.className = 'image-error'; note.textContent = 'Image unavailable';
      event.target.replaceWith(note);
    });
  });
  updateShortlistUI();
}

function resetFilters() {
  $('word-list').value = ''; $('sort').value = ''; $('search').value = ''; $('handshape').value = ''; $('motion').value = ''; $('repetition').value = ''; $('min-recordings').value = ''; $('max-recordings').value = ''; $('recorded-by').value = ''; $('shortlist-only').checked = false;
  countFor('');
  excludedHandshapes.clear(); saveExclusions(); render();
}

async function loadRecordings() {
  let next = null;
  let notice = '';
  try {
    const response = await fetch('api/recordings', {cache:'no-store'});
    if (response.status === 404) throw new Error('Close the server window and open start.bat again.');
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    const {counts, unknown} = countsBySign(answer.counts);
    next = {all: counts, people: Object.fromEntries(Object.entries(answer.people || {}).map(([name, folders]) => [name, countsBySign(folders).counts]))};
    if (!answer.people) notice = 'To choose between people, close the server window and open it again.';
    if (unknown.length) notice += `Recorded, but not one of these ${signs.length} signs: ${unknown.join(', ')}`;
  } catch (error) {
    notice = `Recording counts are unavailable. ${error.message}`;
  }
  $('recordings-notice').textContent = notice;
  $('recordings-notice').hidden = !notice;
  $('min-recordings').disabled = $('max-recordings').disabled = !next;
  const key = value => JSON.stringify(value, (_, v) => v instanceof Map ? [...v] : v);
  if (key(next) === key(recordings)) return;   // nothing new: do not interrupt a playing video
  recordings = next;
  fillPeople(); countFor($('recorded-by').value);
  render();
}

const handshapeCounts = new Map();
for (const sign of signs) handshapeCounts.set(sign.handshape.id, (handshapeCounts.get(sign.handshape.id) || 0) + 1);
const handshapes = [...new Map(signs.map(s => [s.handshape.id, s.handshape])).values()].sort((a,b) =>
  handshapeCounts.get(b.id) - handshapeCounts.get(a.id) || a.id.localeCompare(b.id, 'en', {numeric:true}));
for (const [name, words] of Object.entries(wordLists)) {
  const option = document.createElement('option'); option.value = name; option.textContent = `${name} (${words.length})`; $('word-list').append(option);
}
for (const h of handshapes) {
  const option = document.createElement('option'); option.value = h.id; option.textContent = `${h.name} (${handshapeCounts.get(h.id)})`; $('handshape').append(option);
  const label = document.createElement('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox'; checkbox.className = 'exclude-shape'; checkbox.value = h.id;
  checkbox.addEventListener('change', () => {
    checkbox.checked ? excludedHandshapes.add(h.id) : excludedHandshapes.delete(h.id);
    saveExclusions(); render();
  });
  label.append(checkbox, document.createTextNode(`${h.name} (${handshapeCounts.get(h.id)})`));
  $('handshape-exclusions').append(label);
}
$('restore-hidden').addEventListener('click', () => { hiddenSigns.clear(); saveExclusions(); render(); });
$('clear-exclusions').addEventListener('click', () => { excludedHandshapes.clear(); saveExclusions(); render(); });
for (const id of ['search','min-recordings','max-recordings']) $(id).addEventListener('input', render);
for (const id of ['word-list','sort','handshape','motion','repetition','shortlist-only']) $(id).addEventListener('change', render);
$('recorded-by').addEventListener('change', () => { countFor($('recorded-by').value); render(); });
for (const id of ['reset','empty-reset']) $(id).addEventListener('click', resetFilters);
$('export').addEventListener('click', () => {
  const selected = signs.filter(s => shortlist.has(s.id));
  const blob = new Blob([exportCSV(selected)], {type:'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = 'asl-sign-shortlist.csv';
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener('pagehide', stopPlayer);
readShortlist();
readExclusions();
render();
loadRecordings();
window.addEventListener('focus', loadRecordings);   // pick up new takes when coming back from the recorder
