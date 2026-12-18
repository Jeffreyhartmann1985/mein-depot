/* UI-Logik: Rendering, Formular, localStorage, Import/Export. */
(function () {
  'use strict';
  const C = window.Calc;
  const KEY = 'depot-v1';
  const $ = (id) => document.getElementById(id);

  const eur = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  const num = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 6 });
  const pct = (x) => (x > 0 ? '+' : '') + x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %';
  const signedEur = (x) => (x > 0 ? '+' : '') + eur.format(x);
  const cls = (x) => (x > 0.004 ? 'pos' : x < -0.004 ? 'neg' : 'zero');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('de-DE');
  const fmtDateTime = (iso) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });

  let positions = load();
  let editId = null;

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
      const r = C.parseImport(JSON.stringify(raw));
      return r.ok ? r.value : [];
    } catch (e) { return []; }
  }
  /** Neuen Bestand erst speichern, dann übernehmen. Bei Fehler bleibt der bisherige Bestand vollständig erhalten. */
  function commit(next, failPrefix) {
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch (e) {
      render(); // zeigt wieder den unveränderten Bestand (z. B. ein bereits geändertes Kursfeld)
      alert((failPrefix || 'Änderung nicht gespeichert') + ': Die Daten konnten im Browser nicht gespeichert werden (' + e.message + '). Dein bisheriges Depot ist unverändert.');
      return false;
    }
    positions = next;
    render();
    return true;
  }

  function ageLabel(iso) {
    const d = C.daysSince(iso);
    if (d === Infinity) return { text: 'Kurs: kein Datum', stale: true };
    const when = d === 0 ? 'heute' : d === 1 ? 'gestern' : `vor ${d} Tagen`;
    return { text: `Kurs vom ${fmtDateTime(iso)} (${when})`, stale: d > C.RULES.staleDays };
  }

  function render() {
    const tot = C.portfolioMetrics(positions);
    $('t-value').textContent = eur.format(tot.value);
    $('t-invested').textContent = eur.format(tot.invested);
    $('t-pl').textContent = signedEur(tot.pl);
    $('t-pl').className = 'num big ' + cls(tot.pl);
    $('t-pct').textContent = pct(tot.plPct);
    $('t-pct').className = 'num big ' + cls(tot.pl);
    $('empty').hidden = positions.length > 0;

    const sorted = [...positions].sort((a, b) => C.positionMetrics(b).value - C.positionMetrics(a).value);

    // 1. Investments
    $('positions').innerHTML = sorted.map((p) => {
      const m = C.positionMetrics(p);
      const age = ageLabel(p.priceUpdated);
      return `<article class="card" data-id="${esc(p.id)}">
        <div class="card-head">
          <div><div class="name">${esc(p.name)}</div>
          <div class="meta">${esc(p.ticker)}${p.isin ? ' · ' + esc(p.isin) : ''}</div></div>
          <div class="num value">${eur.format(m.value)}</div>
        </div>
        <dl class="facts">
          <div><dt>Stück</dt><dd class="num">${num.format(p.qty)}</dd></div>
          <div><dt>Kaufkurs</dt><dd class="num">${eur.format(p.buyPrice)}</dd></div>
          <div><dt>Kaufdatum</dt><dd class="num">${fmtDate(p.buyDate)}</dd></div>
          <div><dt>Investiert</dt><dd class="num">${eur.format(m.invested)}</dd></div>
        </dl>
        <div class="price-row">
          <label class="price-edit">Aktueller Kurs (€)
            <input class="num" data-price="${esc(p.id)}" inputmode="decimal" value="${String(p.price).replace('.', ',')}" aria-label="Aktueller Kurs ${esc(p.name)}">
          </label>
          <span class="age ${age.stale ? 'stale' : ''}">${age.stale ? '⚠ ' : ''}${esc(age.text)}</span>
        </div>
        <div class="card-actions">
          <button type="button" class="btn ghost small" data-edit="${esc(p.id)}">Bearbeiten</button>
          <button type="button" class="btn ghost small danger" data-del="${esc(p.id)}">Löschen</button>
        </div>
      </article>`;
    }).join('');

    // 2. G/V pro Position
    $('pl-list').innerHTML = sorted.map((p) => {
      const m = C.positionMetrics(p);
      return `<li><span class="pl-name">${esc(p.name)}</span>
        <span class="num ${cls(m.pl)}">${signedEur(m.pl)}</span>
        <span class="num pct ${cls(m.pl)}">${pct(m.plPct)}</span></li>`;
    }).join('');

    // 3. Vorschläge
    $('act-list').innerHTML = sorted.map((p) => {
      const s = C.suggest(p, tot.value, positions.length);
      const tag = s.action.toLowerCase().replace(/\s+/g, '-');
      return `<li><div class="act-head"><span class="pl-name">${esc(p.name)}</span>
        <span class="badge b-${tag}">${esc(s.action)}</span></div>
        <p>${esc(s.reason)}</p></li>`;
    }).join('');
    $('act').hidden = positions.length === 0;
    $('pl-list').hidden = positions.length === 0;
  }

  function renderRules() {
    const R = C.RULES;
    $('rules-list').innerHTML = [
      `<b>Beobachten</b>: Kurs älter als ${R.staleDays} Tage (diese Regel hat Vorrang)`,
      `<b>Verkauf prüfen</b>: Verlust von ${R.sellLossPct} % oder mehr`,
      `<b>Teilgewinn prüfen</b>: Gewinn von +${R.takeProfitPct} % oder mehr, oder Depotanteil ab ${R.maxWeight * 100} % bei Gewinn`,
      `<b>Beobachten</b>: Verlust zwischen ${R.watchLossPct} % und ${R.sellLossPct} %, oder Depotanteil ab ${R.maxWeight * 100} % bei Verlust`,
      `<b>Kaufen prüfen</b>: Depotanteil unter ${R.smallWeight * 100} % und höchstens ±${R.nearEntryPct} % vom Kaufkurs entfernt`,
      `<b>Halten</b>: keine der Regeln trifft zu`
    ].map((t) => `<li>${t}</li>`).join('');
  }

  // ---- Formular ----
  const dlg = $('dlg'), frm = $('frm');
  function openForm(p) {
    editId = p ? p.id : null;
    $('dlg-title').textContent = p ? 'Position bearbeiten' : 'Position hinzufügen';
    $('frm-error').textContent = '';
    frm.reset();
    const today = new Date().toISOString().slice(0, 10);
    frm.buyDate.max = today;
    if (p) {
      frm.name.value = p.name; frm.ticker.value = p.ticker; frm.isin.value = p.isin;
      frm.qty.value = String(p.qty).replace('.', ','); frm.buyPrice.value = String(p.buyPrice).replace('.', ',');
      frm.buyDate.value = p.buyDate; frm.price.value = String(p.price).replace('.', ',');
    } else {
      frm.buyDate.value = today;
    }
    dlg.showModal();
    frm.name.focus();
  }
  frm.addEventListener('submit', (e) => {
    e.preventDefault();
    const nowIso = new Date().toISOString();
    const old = positions.find((x) => x.id === editId);
    const data = Object.fromEntries(new FormData(frm).entries());
    data.id = editId || undefined;
    // Zeitstempel nur erneuern, wenn sich der Kurs geändert hat (oder neue Position)
    const newPrice = C.parseNum(data.price);
    data.priceUpdated = old && old.price === newPrice ? old.priceUpdated : nowIso;
    const r = C.validatePosition(data, nowIso);
    if (!r.ok) { $('frm-error').textContent = r.error; return; }
    const next = old ? positions.map((x) => (x.id === old.id ? r.value : x)) : [...positions, r.value];
    if (commit(next)) dlg.close(); // bei Fehler bleibt das Formular mit den Eingaben offen
  });
  $('btn-cancel').addEventListener('click', () => dlg.close());
  $('btn-add').addEventListener('click', () => openForm(null));

  // ---- Aktionen in den Karten ----
  $('positions').addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]');
    const del = e.target.closest('[data-del]');
    if (ed) openForm(positions.find((x) => x.id === ed.dataset.edit));
    if (del) {
      const p = positions.find((x) => x.id === del.dataset.del);
      if (p && confirm(`„${p.name}“ wirklich löschen?`)) {
        commit(positions.filter((x) => x.id !== p.id));
      }
    }
  });
  // Schnelle Kursaktualisierung direkt in der Karte
  $('positions').addEventListener('change', (e) => {
    const inp = e.target.closest('[data-price]');
    if (!inp) return;
    const p = positions.find((x) => x.id === inp.dataset.price);
    const v = C.parseNum(inp.value);
    if (!p) return;
    if (!(v > 0)) { alert('Bitte einen gültigen Kurs größer als 0 eingeben.'); render(); return; }
    const updated = { ...p, price: v, priceUpdated: new Date().toISOString() };
    commit(positions.map((x) => (x.id === p.id ? updated : x)));
  });

  // ---- Export / Import ----
  $('btn-export').addEventListener('click', () => {
    const payload = C.buildExport(positions);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `depot-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('file-import').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const r = C.parseImport(await f.text());
    if (!r.ok) { alert('Import fehlgeschlagen: ' + r.error); return; }
    if (positions.length && !confirm(`${r.value.length} Position(en) importieren? Die aktuellen ${positions.length} Position(en) werden ersetzt.`)) return;
    commit(r.value, 'Import abgebrochen');
  });

  renderRules();
  render();
})();
