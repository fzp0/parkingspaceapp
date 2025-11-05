const statusEl = document.getElementById('status');
const listEl = document.getElementById('parking-list');
const searchInput = document.getElementById('search-input');
const specialFilterBtn = document.getElementById('special-filter');

const SPECIAL_KEYWORDS = ['wilanowska', 'ursynow', 'stoklosy'];

let allItems = [];
let specialFilterActive = false;

function setStatus(msg, type = 'info') {
  statusEl.textContent = msg;
  statusEl.style.color = type === 'error' ? '#ff6b6b' : '';
}

function normalizeText(value) {
  return (value ?? '')
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function createCard(item) {
  const li = document.createElement('li');
  li.className = 'card';

  const title = document.createElement('div');
  title.className = 'card-title';

  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = item.name ?? 'Unknown P+R';

  const pill = document.createElement('div');
  pill.className = 'pill';
  const free = Number(item.overall_free ?? item.free_spaces ?? 0);
  const total = Number(item.overall_total ?? item.total_spaces ?? 0);
  const pct = total > 0 ? free / total : 0;

  const pillValue = document.createElement('span');
  pillValue.className = 'pill-value';
  pillValue.textContent = isFinite(free) ? free : '?';

  const pillLabel = document.createElement('span');
  pillLabel.className = 'pill-label';
  pillLabel.textContent = 'free';

  pill.append(pillValue, pillLabel);
  if (free <= 0) pill.classList.add('full');
  else if (pct <= 0.1) pill.classList.add('low');
  else pill.classList.add('free');

  title.append(name, pill);

  const address = document.createElement('div');
  address.className = 'address';
  address.textContent = item.address ?? '';

  const totals = item.total_breakdown || {};
  const breakdown = item.free_breakdown || {};

  const counts = document.createElement('div');
  counts.className = 'counts';
  const overallTotal = Number(item.overall_total ?? 0);
  counts.textContent = `Overall capacity: ${overallTotal} total`; // overall free highlighted in pill

  const breakdownEl = document.createElement('div');
  breakdownEl.className = 'breakdown';
  const categories = [
    { key: 'public', label: 'Standard' },
    { key: 'disabled', label: 'Disabled' },
    { key: 'electric', label: 'Electric' },
  ];
  for (const category of categories) {
    const totalCat = Number(totals[category.key] ?? 0);
    const freeCat = Number(breakdown[category.key] ?? 0);

    const itemWrap = document.createElement('div');
    itemWrap.className = 'breakdown-item';

    const label = document.createElement('span');
    label.className = 'breakdown-label';
    label.textContent = category.label;

    const values = document.createElement('span');
    values.className = 'breakdown-values';

    const freeSpan = document.createElement('span');
    freeSpan.className = 'breakdown-free';
    freeSpan.textContent = `${freeCat} free`;

    const separator = document.createElement('span');
    separator.className = 'breakdown-sep';
    separator.textContent = '/';

    const totalSpan = document.createElement('span');
    totalSpan.className = 'breakdown-total';
    totalSpan.textContent = `${totalCat} total`;

    values.append(freeSpan, separator, totalSpan);
    itemWrap.append(label, values);
    breakdownEl.appendChild(itemWrap);
  }

  li.append(title, address, counts, breakdownEl);
  return li;
}

// Normalizer for structure: { result: { Parks: [...] } }
function normalizeItemV2(raw) {
  if (!raw || typeof raw !== 'object') return {};

  const name = raw.name ?? 'Unknown P+R';
  const address = raw.adress || raw.address || '';

  const freePublic = Number(raw?.free_places_total?.public ?? 0);
  const freeDisabled = Number(raw?.free_places_total?.disabled ?? 0);
  const freeElectric = Number(raw?.free_places_total?.electric ?? 0);

  let totalPublic = 0;
  let totalDisabled = 0;
  let totalElectric = 0;
  if (Array.isArray(raw.total_places)) {
    for (const lvl of raw.total_places) {
      totalPublic += Number(lvl?.standard ?? 0);
      totalDisabled += Number(lvl?.disabled ?? 0);
      totalElectric += Number(lvl?.electric ?? 0);
    }
  }

  const overallFree = freePublic + freeDisabled + freeElectric;
  const overallTotal = totalPublic + totalDisabled + totalElectric;

  return {
    name,
    address,
    free_spaces: freePublic, // retain public-only counts for reference
    total_spaces: totalPublic,
    free_breakdown: { public: freePublic, disabled: freeDisabled, electric: freeElectric },
    total_breakdown: { public: totalPublic, disabled: totalDisabled, electric: totalElectric },
    overall_free: overallFree,
    overall_total: overallTotal,
  };
}

function extractParksArray(data) {
  if (!data || typeof data !== 'object') return [];
  // Common direct paths
  if (Array.isArray(data?.result?.Parks)) return data.result.Parks;
  if (Array.isArray(data?.result?.parks)) return data.result.parks;
  if (Array.isArray(data?.Parks)) return data.Parks;
  if (Array.isArray(data?.parks)) return data.parks;

  // If result is a JSON string, try to parse
  if (typeof data?.result === 'string') {
    try {
      const inner = JSON.parse(data.result);
      return extractParksArray(inner);
    } catch (_) {}
  }
  // Generic recursive search for a plausible parks array
  const isParkLike = (o) => o && typeof o === 'object' && (
    'free_places_total' in o || 'total_places' in o || 'allowedVehicleType' in o || 'parkingCategory' in o
  );
  const stack = [data];
  const visited = new Set();
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
    visited.add(cur);
    for (const key of Object.keys(cur)) {
      const val = cur[key];
      if (Array.isArray(val) && val.length && isParkLike(val[0])) return val;
      if (val && typeof val === 'object') stack.push(val);
    }
  }
  return [];
}

async function fetchParkingList() {
  const apiKey = window.WARSAW_API_KEY;
  if (!apiKey || apiKey === 'REPLACE_WITH_YOUR_API_KEY') {
    throw new Error('API key missing. Copy config.example.js to config.js and set WARSAW_API_KEY.');
  }
  const url = `https://api.um.warszawa.pl/api/action/parking_get_list/?apikey=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

  const data = await resp.json();
  // Be tolerant to slight shape variations
  const items = extractParksArray(data);
  console.debug('Warsaw API parsed items:', { total: items.length, sample: items[0] });

  // Normalize items
  const normalized = items.map(normalizeItemV2);

  // Sort descending by overall free spaces, then name for stability
  normalized.sort((a, b) => {
    const freeDiff = Number(b.overall_free ?? 0) - Number(a.overall_free ?? 0);
    if (freeDiff !== 0) return freeDiff;
    return String(a.name ?? '').localeCompare(String(b.name ?? ''));
  });
  return normalized;
}

async function render() {
  try {
    setStatus('Loading...');
    const items = await fetchParkingList();
    allItems = items;
    applyFilter();
  } catch (err) {
    console.error(err);
    setStatus(`Failed to load data: ${err.message}`, 'error');
  }
}

window.addEventListener('DOMContentLoaded', render);

function applyFilter() {
  const hasData = Array.isArray(allItems) && allItems.length > 0;
  const queryRaw = (searchInput?.value ?? '').trim();
  const normalizedQuery = normalizeText(queryRaw);

  if (!hasData) {
    listEl.innerHTML = '';
    setStatus('No parking data available.', 'error');
    return;
  }

  const searchFiltered = normalizedQuery
    ? allItems.filter((item) => normalizeText(item.name).includes(normalizedQuery))
    : allItems;

  const finalResults = specialFilterActive
    ? searchFiltered.filter((item) => {
        const normalizedName = normalizeText(item.name);
        return SPECIAL_KEYWORDS.some((keyword) => normalizedName.includes(keyword));
      })
    : searchFiltered;

  listEl.innerHTML = '';

  if (!finalResults.length) {
    const filters = [];
    if (queryRaw) filters.push(`search "${queryRaw}"`);
    if (specialFilterActive) filters.push('focus filter');
    const desc = filters.length ? filters.join(' + ') : 'current filters';
    setStatus(`No parking matches ${desc}.`, 'error');
    return;
  }

  const frag = document.createDocumentFragment();
  for (const item of finalResults) frag.appendChild(createCard(item));
  listEl.appendChild(frag);

  const filters = [];
  if (queryRaw) filters.push(`search "${queryRaw}"`);
  if (specialFilterActive) filters.push('focus filter');

  if (filters.length) {
    setStatus(`Showing ${finalResults.length} of ${allItems.length} parkings for ${filters.join(' + ')}.`);
  } else {
    setStatus(`Showing ${finalResults.length} parkings.`);
  }
}

if (searchInput) {
  searchInput.addEventListener('input', () => applyFilter());
}

if (specialFilterBtn) {
  specialFilterBtn.addEventListener('click', () => {
    specialFilterActive = !specialFilterActive;
    specialFilterBtn.classList.toggle('active', specialFilterActive);
    applyFilter();
  });
}
