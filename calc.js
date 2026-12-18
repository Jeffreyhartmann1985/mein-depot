/* Berechnungen und Regel-Einschätzungen – ohne DOM, damit sie auch mit Node getestet werden können. */
(function (root) {
  'use strict';

  // Schwellenwerte der Regel-Einschätzung (werden in der App angezeigt)
  const RULES = {
    staleDays: 7,        // Kurs älter als X Tage → Beobachten
    sellLossPct: -25,    // Verlust ≤ −25 % → Verkauf prüfen
    watchLossPct: -10,   // Verlust ≤ −10 % → Beobachten
    takeProfitPct: 50,   // Gewinn ≥ +50 % → Teilgewinn prüfen
    maxWeight: 0.30,     // Anteil ≥ 30 % am Depot → Klumpenrisiko
    smallWeight: 0.05,   // Anteil < 5 % und nahe Einstand → Kaufen prüfen
    nearEntryPct: 10
  };

  /** Zahl aus deutscher oder englischer Schreibweise lesen ("1.234,56", "12,5", "12.5"). */
  function parseNum(v) {
    if (typeof v === 'number') return v;
    if (v == null) return NaN;
    let s = String(v).trim().replace(/[\s€]/g, '');
    if (s === '') return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    if (!/^[-+]?\d*\.?\d+$/.test(s)) return NaN;
    return Number(s);
  }

  function positionMetrics(p) {
    const invested = p.qty * p.buyPrice;
    const value = p.qty * p.price;
    const pl = value - invested;
    const plPct = invested > 0 ? (pl / invested) * 100 : 0;
    return { invested, value, pl, plPct };
  }

  function portfolioMetrics(positions) {
    let invested = 0, value = 0;
    for (const p of positions) {
      const m = positionMetrics(p);
      invested += m.invested;
      value += m.value;
    }
    const pl = value - invested;
    const plPct = invested > 0 ? (pl / invested) * 100 : 0;
    return { invested, value, pl, plPct, count: positions.length };
  }

  function daysSince(iso, now) {
    if (!iso) return Infinity;
    const t = Date.parse(iso);
    if (isNaN(t)) return Infinity;
    return Math.floor(((now || Date.now()) - t) / 86400000);
  }

  const fmtPct = (x) => (x > 0 ? '+' : '') + x.toFixed(1).replace('.', ',') + ' %';

  /** Einfache, transparente Regel-Einschätzung – nutzt nur die Depotdaten, keine Marktdaten. */
  function suggest(p, totalValue, count, now) {
    const m = positionMetrics(p);
    const weight = totalValue > 0 ? m.value / totalValue : 0;
    const age = daysSince(p.priceUpdated, now);
    const w = Math.round(weight * 100) + ' %';

    if (age > RULES.staleDays) {
      return { action: 'Beobachten', reason: age === Infinity
        ? 'Kein Aktualisierungsdatum für den Kurs. Erst Kurs aktualisieren, dann ist die Einschätzung aussagekräftig.'
        : `Kurs seit ${age} Tagen nicht aktualisiert. Erst Kurs aktualisieren, dann ist die Einschätzung aussagekräftig.` };
    }
    if (m.plPct <= RULES.sellLossPct) {
      return { action: 'Verkauf prüfen', reason: `Verlust von ${fmtPct(m.plPct)}. Prüfe, ob deine ursprüngliche Kaufbegründung noch gilt, und ob du den Verlust begrenzen willst.` };
    }
    if (m.plPct >= RULES.takeProfitPct) {
      return { action: 'Teilgewinn prüfen', reason: `Gewinn von ${fmtPct(m.plPct)}. Ein Teilverkauf kann den Gewinn sichern und das Risiko senken.` };
    }
    if (count > 1 && weight >= RULES.maxWeight) {
      return m.pl > 0
        ? { action: 'Teilgewinn prüfen', reason: `Die Position macht ${w} deines Depots aus (Klumpenrisiko) und liegt im Gewinn.` }
        : { action: 'Beobachten', reason: `Die Position macht ${w} deines Depots aus (Klumpenrisiko) und liegt im Verlust. Nicht weiter aufstocken, ohne die Risiken neu zu prüfen.` };
    }
    if (m.plPct <= RULES.watchLossPct) {
      return { action: 'Beobachten', reason: `Verlust von ${fmtPct(m.plPct)}. Verfolge Unternehmensmeldungen und Quartalszahlen genau.` };
    }
    if (count > 1 && weight < RULES.smallWeight && Math.abs(m.plPct) < RULES.nearEntryPct) {
      return { action: 'Kaufen prüfen', reason: `Kleine Position (${w} des Depots) nahe am Kaufkurs (${fmtPct(m.plPct)}). Aufstocken nur, wenn deine Kaufbegründung weiterhin gilt.` };
    }
    return { action: 'Halten', reason: `Entwicklung ${fmtPct(m.plPct)}, Anteil ${w}. Keine der Prüfregeln ist ausgelöst.` };
  }

  /** Echtes Kalenderdatum im Format JJJJ-MM-TT (lehnt z. B. 2026-02-31 und 2026-13-01 ab). */
  function isValidDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }

  /** Exportformat der App (wird von parseImport wieder gelesen). */
  function buildExport(positions, nowIso) {
    return { app: 'mein-depot', version: 1, exportedAt: nowIso || new Date().toISOString(), currency: 'EUR', positions };
  }

  /** Eine importierte bzw. eingegebene Position prüfen. Gibt { ok, value | error } zurück. */
  function validatePosition(raw, nowIso) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'Kein gültiger Eintrag.' };
    const name = String(raw.name || '').trim();
    const ticker = String(raw.ticker || '').trim().toUpperCase();
    const isin = String(raw.isin || '').trim().toUpperCase();
    const qty = parseNum(raw.qty);
    const buyPrice = parseNum(raw.buyPrice);
    const price = parseNum(raw.price);
    const buyDate = String(raw.buyDate || '').trim();

    if (!name) return { ok: false, error: 'Aktienname fehlt.' };
    if (!ticker) return { ok: false, error: 'Ticker fehlt.' };
    if (isin && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) return { ok: false, error: 'ISIN hat kein gültiges Format (12 Zeichen, z. B. DE000A1K0235).' };
    if (!(qty > 0)) return { ok: false, error: 'Stückzahl muss größer als 0 sein.' };
    if (!(buyPrice > 0)) return { ok: false, error: 'Kaufkurs muss größer als 0 sein.' };
    if (!(price > 0)) return { ok: false, error: 'Aktueller Kurs muss größer als 0 sein.' };
    if (!isValidDate(buyDate)) return { ok: false, error: 'Kaufdatum fehlt oder ist ungültig.' };
    const today = (nowIso || new Date().toISOString()).slice(0, 10);
    if (buyDate > today) return { ok: false, error: 'Kaufdatum liegt in der Zukunft.' };

    const priceUpdated = raw.priceUpdated && !isNaN(Date.parse(raw.priceUpdated)) ? raw.priceUpdated : (nowIso || new Date().toISOString());
    const id = raw.id ? String(raw.id) : Math.random().toString(36).slice(2) + Date.now().toString(36);
    return { ok: true, value: { id, name, ticker, isin, qty, buyPrice, buyDate, price, priceUpdated } };
  }

  /** JSON-Import: akzeptiert { positions: [...] } oder ein Array. */
  function parseImport(text, nowIso) {
    let data;
    try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'Datei ist kein gültiges JSON.' }; }
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.positions) ? data.positions : null);
    if (!list) return { ok: false, error: 'Keine Positionsliste gefunden.' };
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const r = validatePosition(list[i], nowIso);
      if (!r.ok) return { ok: false, error: `Eintrag ${i + 1}: ${r.error}` };
      out.push(r.value);
    }
    return { ok: true, value: out };
  }

  const api = { RULES, parseNum, positionMetrics, portfolioMetrics, daysSince, suggest, isValidDate, validatePosition, buildExport, parseImport };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Calc = api;
})(typeof window !== 'undefined' ? window : globalThis);
