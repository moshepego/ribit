/* מנוע חישוב הריבית. ללא תלות בדף: רץ גם בדפדפן וגם בבדיקות.
   פעולה (tx): {d:'YYYY-MM-DD', a:סכום עם סימן, t:'dep'|'wp'|'wi', n:הערה, r:null|מספר|'none', ok:אישור, s:סדר}
     r = null: לפי שיעורי החשבון. מספר: שיעור מיוחד לפעולה. 'none': לא הוגדר שיעור, מחושב כאפס ומסומן לטיפול.
   חשבון: {name, cur, method, basis, rates:[{from:null|'YYYY-MM-DD', rate}], txs:{id:tx|null}, exclude, archived, note} */
(function (root) {
  const DAY = 864e5;
  const days = new Map(), num = d => { let n = days.get(d); if (n === undefined) { const [y, m, x] = d.split('-').map(Number); n = Math.round(Date.UTC(y, m - 1, x) / DAY); if (days.size > 5e4) days.clear(); days.set(d, n); } return n; };
  const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
  const addDays = (d, k) => iso(num(d) + k);
  function addMonths(d, k) {
    const [y, m, x] = d.split('-').map(Number), t = y * 12 + m - 1 + k, Y = Math.floor(t / 12), M = t - Y * 12;
    const last = new Date(Date.UTC(Y, M + 1, 0)).getUTCDate();
    return iso(Math.round(Date.UTC(Y, M, Math.min(x, last)) / DAY));
  }
  const METHODS = { simple: 'ריבית פשוטה', yearly: 'ריבית דריבית, תחשיב שנתי', daily: 'ריבית דריבית, תחשיב יומי', monthly: 'ריבית דריבית, תחשיב חודשי', quarterly: 'ריבית דריבית, תחשיב רבעוני' };
  const BASES = { '365': '365 ימים בשנה', '360': '360 ימים בשנה', act: 'ימי השנה בפועל (365/366)', '30360': 'חודש של 30 יום (30/360)' };
  const STEP = { monthly: 1, quarterly: 3, yearly: 12 };

  function d30(a, b) {
    const [y, m, d] = a.split('-').map(Number), [Y, M, D] = b.split('-').map(Number);
    return (Y - y) * 360 + (M - m) * 30 + (Math.min(D, 30) - Math.min(d, 30));
  }
  const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  /* מקטעי ימים: [[ימים, ימים בשנה], ...] */
  function spans(a, b, basis) {
    if (basis === '30360') return [[d30(a, b), 360]];
    if (basis !== 'act') return [[num(b) - num(a), +basis || 365]];
    const out = []; let c = a;
    while (c < b) {
      const y = +c.slice(0, 4), n = (y + 1) + '-01-01', e = n < b ? n : b;
      out.push([num(e) - num(c), leap(y) ? 366 : 365]); c = e;
    }
    return out;
  }
  const simple = (r, a, b, basis) => spans(a, b, basis).reduce((s, [d, y]) => s + r * d / y, 0);
  /* מקדם צמיחה מ-a עד b בשיעור קבוע */
  function growth(r, a, b, method, basis) {
    if (b <= a) return 1;
    if (method === 'simple') return 1 + simple(r, a, b, basis);
    if (method === 'daily') return spans(a, b, basis).reduce((f, [d, y]) => f * Math.pow(1 + r / y, d), 1);
    const st = STEP[method]; let k = 0;
    k = Math.max(0, Math.floor((num(b) - num(a)) / (31 * st)) - 1);
    while (addMonths(a, (k + 1) * st) <= b) k++;
    return Math.pow(1 + r * st / 12, k) * (1 + simple(r, addMonths(a, k * st), b, basis));
  }
  const sorted = rates => (rates || []).slice().sort((x, y) => (x.from || '') < (y.from || '') ? -1 : 1);
  function rateOn(acct, d) { let r = 0; for (const x of sorted(acct.rates)) if (!x.from || x.from <= d) r = x.rate; return r; }
  function segments(acct, a, b) {
    const cuts = sorted(acct.rates).filter(x => x.from && x.from > a && x.from < b).map(x => x.from), p = [a, ...cuts, b];
    return p.slice(0, -1).map((s, i) => [s, p[i + 1], rateOn(acct, s)]);
  }
  function txFactor(acct, tx, asOf) {
    if (tx.d >= asOf || tx.r === 'none') return 0;
    if (tx.t === 'wi' && acct.method === 'simple') return 0;
    if (typeof tx.r === 'number') return growth(tx.r, tx.d, asOf, acct.method, acct.basis) - 1;
    const seg = segments(acct, tx.d, asOf);
    if (acct.method === 'simple') return seg.reduce((s, [a, b, r]) => s + simple(r, a, b, acct.basis), 0);
    if (acct.method === 'daily' || seg.length === 1) return seg.reduce((f, [a, b, r]) => f * growth(r, a, b, acct.method, acct.basis), 1) - 1;
    /* שיעור שהשתנה באמצע תקופה: הריבית מצטרפת לקרן רק בסוף התקופה, לא ביום השינוי */
    const st = STEP[acct.method]; let f = 1;
    for (let k = 0, a = tx.d; a < asOf; k++) {
      const n = addMonths(tx.d, (k + 1) * st), e = n < asOf ? n : asOf, S = segments(acct, a, e);
      f *= 1 + (n <= asOf ? S.reduce((s, [x, y, r]) => s + r * (num(y) - num(x)), 0) / (num(n) - num(a)) * st / 12 : S.reduce((s, [x, y, r]) => s + simple(r, x, y, acct.basis), 0)); a = n;
    }
    return f - 1;
  }
  /* תחשיב שנתי: משיכת ריבית יורדת קודם מהריבית שעוד לא הצטרפה לקרן, ואחריה מריבית שכבר הצטרפה.
     מה שנמשך מעבר לכל הריבית שנצברה הוא מקדמה על הריבית הבאה, ולא מקטין את הקרן.
     הניכוי מתחלק בין ההפקדות לפי חלקה של כל אחת בריבית.
     משיכת קרן, לפי הגדרת החשבון: מקטינה מיד את ההפקדות עצמן (ברירת המחדל), או עומדת בפני עצמה עם שנה משלה (wpSep).
     היא יורדת קודם מהפקדות באותו שיעור, אחר כך מהשאר לפי חלקן, ומה שמעבר לכל הקרן יורד מהריבית. */
  const cuts = (acct, t) => !acct.wpSep && t.t === 'wp' && t.a < 0, draws = (acct, t) => t.t === 'wi' && t.r !== 'none' || cuts(acct, t);
  function yearlyAccrued(acct, l, asOf) {
    const lots = [], wis = l.filter(t => draws(acct, t) && t.d < asOf).sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0); let over = 0, out = 0, swap = 0, w = 0; /* over: מקדמה על הריבית. out: כל מה שנמשך מהריבית. swap: משיכות קרן שירדו מהריבית */
    const lot = (d, a, r, taken) => ({ d, a, r, taken, c: 0, k: 1, s: d, n: r === 'none' ? '9999' : addMonths(d, 12), at: d, acc: 0, sum: 0 }), rate1 = sorted(acct.rates).length < 2 ? rateOn(acct, asOf) : null;
    for (const t of l) if (t.t !== 'wi' && !cuts(acct, t) && t.d < asOf) lots.push(lot(t.d, t.a, t.r, 0));
    /* הריבית שנצברה מאז ההצטרפות האחרונה, פחות מה שכבר נמשך ממנה */
    const pend = (x, d) => {
      const b = x.a + x.c, r = typeof x.r === 'number' ? x.r : rate1;
      if (d > x.at) { if (b && x.r !== 'none') for (const [f, g, q] of r === null ? segments(acct, x.at, d) : [[x.at, d, r]]) { x.acc += b * simple(q, f, g, acct.basis); x.sum += b * q * (num(g) - num(f)); } x.at = d; }
      return (d === x.n ? x.sum / (num(x.n) - num(x.s)) : x.acc) - x.taken;
    };
    /* מוריד סכום מהריבית השוטפת ואחריה מריבית שכבר הצטרפה, ומחזיר את מה שנשאר */
    const take = (m, d) => {
      if (m < 1e-9) return m; const on = lots.filter(x => x.d <= d), u = on.map(x => pend(x, d)), A = u.reduce((p, v) => p + v, 0);
      if (A > 0) { const v = Math.min(m, A); on.forEach((x, i) => { x.taken += u[i] * v / A; }); m -= v; }
      const C = on.reduce((p, x) => p + x.c, 0), v = Math.min(m, C + Math.min(0, A));
      if (v > 1e-9) { on.forEach(x => { x.c *= 1 - v / C; }); m -= v; }
      return m;
    };
    const trim = (m, d, f) => { const on = lots.filter(x => x.d <= d && x.a && f(x)), A = on.reduce((p, x) => p + x.a, 0), v = Math.min(m, A); if (v < 1e-9) return m; for (const x of on) { pend(x, d); x.a *= 1 - v / A; } return m - v; };
    const cut = (t, d) => {
      let m = trim(-t.a, d, x => x.r === t.r); if (t.r === 'none') return; m = trim(m, d, () => 1);
      const e = take(m, d); out += m - e; swap += m - e; if (e > 1e-9) lots.push(lot(d, -e, t.r, 0));
    };
    /* מה שלא נשאר לו כיסוי בריבית, כי משיכת קרן כבר ירדה ממנה, יורד מהקרן */
    const settle = d => { over = take(over, d); const x = Math.min(over, swap); if (x > 1e-9) { const v = x - trim(x, d, () => 1); over -= v; out -= v; swap -= v; } };
    for (;;) {
      let d = w < wis.length ? wis[w].d : asOf; for (const x of lots) if (x.n < d) d = x.n; if (d >= asOf) break;
      for (; w < wis.length && wis[w].d === d; w++) { if (wis[w].t === 'wp') { settle(d); cut(wis[w], d); continue; } over -= wis[w].a; out -= wis[w].a; if (over < 0) { lots.push(lot(d, 0, 0, over)); over = 0; } }
      settle(d);
      for (const x of lots) if (x.n === d) {
        const u = pend(x, d); if (u * (x.a || 1) < 0) over -= u; else x.c += u;
        x.s = d; x.n = addMonths(x.d, ++x.k * 12); x.taken = x.acc = x.sum = 0;
      }
      settle(d);
    }
    return lots.reduce((p, x) => p + x.c + pend(x, asOf), 0) - over + out;
  }
  /* הריבית של כל פעולה, לפי הסדר. בתחשיב שנתי הריבית של משיכה היא ההשפעה שלה על סך הריבית */
  function interests(acct, asOf, txs) {
    const l = (txs || list(acct)).filter(t => t.d <= asOf); if (acct.method !== 'yearly' || !l.some(t => draws(acct, t))) return new Map(l.map(t => [t.id, t.a * txFactor(acct, t, asOf)]));
    const base = l.filter(t => !draws(acct, t)), on = []; let last = null;
    return new Map(l.map(t => { if (!draws(acct, t)) return [t.id, t.a * txFactor(acct, t, asOf)]; if (t.d >= asOf) return [t.id, 0]; last ??= yearlyAccrued(acct, base, asOf); on.push(t); const v = yearlyAccrued(acct, [...base, ...on], asOf), i = v - last; last = v; return [t.id, i]; }));
  }
  function txInterest(acct, tx, asOf) {
    if (acct.method !== 'yearly' || !draws(acct, tx)) return tx.a * txFactor(acct, tx, asOf);
    const l = list(acct), i = l.findIndex(t => t.id === tx.id), p = l.filter((t, j) => !draws(acct, t) || (i < 0 ? t.d <= tx.d : j < i));
    return tx.d >= asOf ? 0 : yearlyAccrued(acct, [...p, tx], asOf) - yearlyAccrued(acct, p, asOf);
  }
  function list(acct) {
    return Object.entries(acct.txs || {}).filter(([, t]) => t && t.d && typeof t.d === 'string' && typeof t.a === 'number').map(([id, t]) => ({ id, ...t }))
      .sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : (x.s || 0) - (y.s || 0));
  }
  /* סיכום חשבון ליום מסוים. פעולות מאוחרות מהיום אינן נכללות */
  function summary(acct, asOf, txs) {
    const o = { count: 0, dep: 0, wp: 0, wi: 0, accrued: 0 }, l = txs || list(acct), y = acct.method === 'yearly' && l.some(t => draws(acct, t) && t.d < asOf);
    for (const t of l) {
      if (t.d > asOf) continue;
      o.count++; o[t.t] += t.a; if (!y) o.accrued += t.a * txFactor(acct, t, asOf);
    }
    if (y) o.accrued = yearlyAccrued(acct, l, asOf);
    o.principal = o.dep + o.wp; o.interest = o.accrued + o.wi; o.total = o.principal + o.interest;
    return o;
  }
  const missing = (acct, txs) => (txs || list(acct)).filter(t => t.r === 'none');

  /* הלוואה: spitzer | equal | balloon */
  function loan({ amount, rate, months, kind, grace = 0, start }) {
    const i = rate / 12, rows = []; let bal = amount; const n = months - grace;
    const pmt = i === 0 ? amount / n : amount * i / (1 - Math.pow(1 + i, -n));
    for (let k = 1; k <= months; k++) {
      const int = bal * i; let pr = 0;
      if (kind === 'balloon') pr = k === months ? bal : 0;
      else if (k > grace) pr = kind === 'equal' ? amount / n : pmt - int;
      if (k === months) pr = bal;
      bal -= pr; rows.push({ k, d: addMonths(start, k), pay: int + pr, int, pr, bal: Math.abs(bal) < 1e-6 ? 0 : bal });
    }
    return rows;
  }
  /* הפקדה חודשית קבועה, הפקדה בתחילת כל חודש */
  function saving({ initial, monthly, months, rate, method, basis, start }) {
    const end = addMonths(start, months); let paid = initial, val = initial * growth(rate, start, end, method, basis);
    for (let k = 0; k < months; k++) { paid += monthly; val += monthly * growth(rate, addMonths(start, k), end, method, basis); }
    return { end, paid, val, interest: val - paid };
  }
  function solveRate(p, total, a, b, method, basis) {
    let lo = 0, hi = 100; if (total < p || p <= 0 || b <= a) return NaN;
    for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; p * growth(m, a, b, method, basis) < total ? lo = m : hi = m; }
    return (lo + hi) / 2;
  }
  function solveDate(p, total, rate, a, method, basis) {
    if (p <= 0 || rate <= 0 || total < p) return null; let lo = 0, hi = 365 * 200;
    if (p * growth(rate, a, addDays(a, hi), method, basis) < total) return null;
    while (lo < hi) { const m = (lo + hi) >> 1; p * growth(rate, a, addDays(a, m), method, basis) < total ? lo = m + 1 : hi = m; }
    return addDays(a, lo);
  }

  /* חיסכון פנסיוני: הפרשה שנתית, דמי ניהול, תשואה וקצבה */
  function pension({ age, retire, have, salary, pct, yld, feeDep, feeAcc, draw, infl }) {
    let v = have, paid = have; const dep = salary * 12 * pct, rows = [];
    for (let y = age + 1; y <= retire; y++) { const net = dep * (1 - feeDep); paid += dep; v += net; v += (v - net / 2) * yld; v *= 1 - feeAcc; rows.push({ age: y, v }); }
    const month = v * draw / 12; return { v, paid, profit: v - paid, month, real: month / Math.pow(1 + infl, Math.max(0, retire - age)), rows };
  }
  /* השקעה עם דמי ניהול, אינפלציה ומס על הרווח הריאלי */
  function invest({ initial, monthly, yld, fee, infl, years, tax = .25 }) {
    let net = initial, gross = initial, fees = 0, paid = initial, indexed = initial; const rows = [], my = Math.pow(1 + yld, 1 / 12), mi = Math.pow(1 + infl, 1 / 12);
    for (let y = 1; y <= years; y++) {
      for (let m = 0; m < 12; m++) { net = (net + monthly) * my; gross = (gross + monthly) * my; paid += monthly; indexed = (indexed + monthly) * mi; }
      const f = net * fee; net -= f; fees += f; rows.push({ y, net, paid });
    }
    const t = Math.max(0, net - indexed) * tax, end = net - t;
    return { net, gross, fees, lost: gross - net, paid, tax: t, end, real: end / Math.pow(1 + infl, years), rows };
  }
  /* סדרה חודשית. auto: בכל חודש נמשכת כל הריבית שנצברה עד אותו יום */
  function series(acct, tx, n, auto) {
    const c = { ...acct, txs: { ...acct.txs } }, out = [];
    for (let i = 0; i < n; i++) {
      const d = addMonths(tx.d, i); let a = tx.a;
      if (auto) { a = -Math.round(summary(c, d).interest * 100) / 100; if (a >= -.004) continue; }
      const t = { ...tx, d, a, s: tx.s + i }; c.txs['~' + i] = t; out.push(t);
    }
    return out;
  }
  /* פעולות שיש בקובץ ואין בחשבון. שורות זהות נספרות אחת אחת */
  function fresh(acct, incoming) {
    const key = t => [t.d, t.a.toFixed(2), t.t, (t.n || '').trim()].join('|'), have = {};
    for (const t of list(acct)) have[key(t)] = (have[key(t)] || 0) + 1;
    return list(incoming).filter(t => { const k = key(t); if (have[k] > 0) { have[k]--; return false; } return true; });
  }

  /* חישוב חוזר ובלתי תלוי: יום אחר יום, בלי הנוסחאות שלמעלה. null אם ספירת הימים היא 30/360 */
  /* אותו חישוב שנתי, יום אחר יום ובלי הנוסחאות שלמעלה */
  function recomputeYearly(acct, l, day0, end, rates, len) {
    const mk = (d, a, r, got = 0) => ({ s: num(d), d, r, a, c: 0, part: 0, sum: 0, days: 0, got, k: 1, next: r === 'none' ? Infinity : num(addMonths(d, 12)) });
    const L = l.filter(t => t.t !== 'wi' && !cuts(acct, t)).map(t => mk(t.d, t.a, t.r)), W = l.filter(t => draws(acct, t)); let adv = 0, out = 0, owe = 0;
    const u = (x, n) => (n === x.next ? x.sum / x.days : x.part) - x.got, tot = f => L.reduce((p, x) => p + f(x), 0);
    const take = (m, n) => {
      if (m < 1e-9) return m; const on = x => x.s <= n, A = tot(x => on(x) ? u(x, n) : 0), C = tot(x => x.c), v = A > 0 ? Math.min(m, A) : 0, q = Math.min(m - v, C + Math.min(0, A));
      if (v) for (const x of L) if (on(x)) x.got += u(x, n) * v / A; if (q > 1e-9) for (const x of L) x.c *= 1 - q / C; return m - v - Math.max(0, q);
    };
    const less = (m, on) => { const A = on.reduce((p, x) => p + x.a, 0), v = Math.max(0, Math.min(m, A)); if (v > 1e-9) for (const x of on) x.a *= 1 - v / A; return m - v; };
    const pay = n => { adv = take(adv, n); if (adv > 1e-9 && owe > 1e-9) { const m = Math.min(adv, owe), v = m - less(m, L.filter(x => x.s <= n)); adv -= v; owe -= v; out += v; } };
    for (let n = day0; n < end; n++) {
      const w = W.filter(t => num(t.d) === n), due = L.filter(x => x.next === n);
      for (const t of w) {
        if (t.t === 'wp') { pay(n); const on = L.filter(x => x.s <= n); let m = less(-t.a, on.filter(x => x.r === t.r)); if (t.r !== 'none') { m = less(m, on); const e = take(m, n); out -= m - e; owe += m - e; m = e; if (m > 1e-9) L.push(mk(t.d, -m, t.r)); } continue; }
        adv -= t.a; out += t.a; if (adv < 0) { L.push(mk(t.d, 0, 0, adv)); adv = 0; }
      }
      if (w.length || due.length) pay(n);
      for (const x of due) { const v = u(x, n); if (v * (x.a || 1) < 0) adv -= v; else x.c += v; x.part = x.sum = x.days = x.got = 0; x.next = num(addMonths(x.d, ++x.k * 12)); }
      if (due.length) pay(n);
      for (const x of L) if (x.s <= n) { const q = x.r === 'none' ? 0 : typeof x.r === 'number' ? x.r : rates[n - day0], b = x.a + x.c; x.part += b * q / len[n - day0]; x.sum += b * q; x.days++; }
    }
    return tot(x => x.c + u(x, end)) - adv - out;
  }
  function recompute(acct, asOf) {
    if (acct.basis === '30360') return null;
    const end = num(asOf), l = list(acct).filter(t => t.d < asOf), day0 = l.length ? num(l[0].d) : end, rates = [], len = [];
    for (let n = day0; n < end; n++) { const d = iso(n); rates.push(rateOn(acct, d)); len.push(acct.basis === 'act' ? (leap(+d.slice(0, 4)) ? 366 : 365) : +acct.basis || 365); }
    if (acct.method === 'yearly' && l.some(t => draws(acct, t))) return recomputeYearly(acct, l, day0, end, rates, len);
    const st = STEP[acct.method]; let total = 0;
    for (const t of l) {
      if (t.r === 'none' || t.t === 'wi' && acct.method === 'simple') continue;
      let v = 1, part = 0, sum = 0, days = 0, k = 1, next = st ? num(addMonths(t.d, st)) : 0;
      for (let n = num(t.d); n < end; n++) {
        const i = n - day0, x = typeof t.r === 'number' ? t.r : rates[i];
        if (acct.method === 'daily') v += v * x / len[i]; else { part += x / len[i]; sum += x; days++; }
        if (st && n + 1 === next) { v *= 1 + sum / days * st / 12; part = sum = days = 0; next = num(addMonths(t.d, ++k * st)); }
      }
      total += t.a * (v * (1 + part) - 1);
    }
    return total;
  }
  /* בדיקת תקינות של חשבון. bad = טעות ודאית, warn = כדאי לבדוק, info = לידיעה */
  function audit(acct, asOf) {
    const o = [], l = list(acct), add = (sev, k, t, x) => o.push({ sev, k, id: t ? t.id : null, ...x }), seen = {}; let run = [];
    for (const t of l) {
      if (!/^\d{4}-\d\d-\d\d$/.test(t.d) || iso(num(t.d)) !== t.d || t.d < '1990-01-01' || t.d > addMonths(asOf, 600)) { add('bad', 'date', t); continue; }
      if (!isFinite(t.a) || Math.abs(t.a) < .005) add('bad', 'zero', t); else if ((t.t === 'dep') !== (t.a > 0)) add('bad', 'sign', t);
      if (typeof t.r === 'number' && (t.r < 0 || t.r > .4)) add('warn', 'rate', t);
      const key = [t.d, t.a, t.t, (t.n || '').trim()].join('|'); if (seen[key]) add('warn', 'dup', t); seen[key] = 1;
      if (t.d > asOf) continue; run.push(t);
    }
    const days = [...new Set(run.map(t => t.d))]; let p = false, w = false;
    for (const d of days) { const z = summary(acct, d, run), last = run.filter(t => t.d === d); if (!p && z.principal < -1) { p = true; add(z.total < -1 ? 'warn' : 'info', z.total < -1 ? 'over' : 'mix', last.find(t => t.t === 'wp') || last[0], { v: z.total < -1 ? z.total : z.principal }); } if (!w && z.interest < -1) { w = true; add('warn', 'overint', last.find(t => t.t === 'wi') || last[0], { v: z.interest }); } }
    const m = l.filter(t => t.r === 'none'); if (m.length) add('warn', 'norate', m[0], { n: m.length });
    const f = l.filter(t => t.d > asOf); if (f.length) add('info', 'future', f[0], { n: f.length });
    const u = l.filter(t => !t.ok && t.d <= asOf); if (u.length && l.some(t => t.ok)) add('info', 'unok', u[0], { n: u.length });
    return o;
  }
  /* חיפוש: כל המילים צריכות להופיע. "ביטוי מדויק", ומינוס לפני מילה שלא תופיע */
  function matcher(q) {
    const T = [...String(q || '').toLowerCase().matchAll(/(-?)(?:"([^"]+)"|(\S+))/g)].map(m => [m[2] || m[3], !!m[1] && !/^\d/.test(m[2] || m[3])]).map(([w, no], i) => [w, no]);
    return parts => { const s = parts.join(' ').toLowerCase(), z = s.replace(/,/g, ''); return T.every(([w, no]) => { const c = w.replace(/,(?=\d)/g, ''), h = s.includes(w) || z.includes(c); return no ? !h : h; }); };
  }

  /* כל מה שקובע יתרה עד יום מסוים. שני מצבים עם אותה תוצאה נותנים אותן יתרות עד אז */
  function frozen(acct, until) {
    const l = acct ? list(acct).filter(t => t.d <= until) : []; if (!l.length) return '';
    return JSON.stringify([acct.cur, acct.method, acct.method === 'yearly' && !!acct.wpSep, acct.basis, sorted(acct.rates).filter(x => !x.from || x.from <= until).map(x => [x.from || '', x.rate]), l.map(t => [t.d, Math.round(t.a * 100), t.t, t.r ?? null].join('|')).sort()]);
  }

  /* ---------- תדפיס בנק ---------- */
  const clean = v => v == null ? '' : String(v).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  function toNum(v) {
    if (typeof v === 'number') return v; let s = clean(v).replace(/[₪$€£,\s]/g, ''); if (!s) return null;
    let neg = false; if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); } if (/-$/.test(s)) { neg = !neg; s = s.slice(0, -1); }
    return /^[-+]?\d*\.?\d+$/.test(s) ? (neg ? -1 : 1) * +s : null;
  }
  function toDay(v) {
    if (v instanceof Date) return iso(Math.round((v.getTime() - v.getTimezoneOffset() * 6e4) / DAY)); if (typeof v === 'number') return v > 20000 && v < 80000 ? iso(Math.floor(v) - 25569) : null;
    const s = clean(v); let m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:\s|$)/), d = null;
    if (m) d = `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, 0)}-${m[1].padStart(2, 0)}`; else if (m = s.match(/^\d{4}-\d\d-\d\d/)) d = m[0];
    return d && +d.slice(5, 7) >= 1 && +d.slice(5, 7) <= 12 && iso(num(d)) === d ? d : null;
  }
  /* rows: שורות של ערכים. מוצא את שורת הכותרת ומזהה עמודות: d תאריך, a סכום עם סימן, c זכות, b חובה, n תיאור, x פירוט, f אסמכתה */
  function bankTable(rows) {
    let best = null;
    for (let i = 0; i < Math.min(rows.length, 60); i++) {
      const h = (rows[i] || []).map(clean), f = (...re) => { for (const x of re) { const k = h.findIndex(t => x.test(t)); if (k >= 0) return k; } return -1; };
      const both = /זכות.*חובה|חובה.*זכות/, m = { d: f(/^תאריך( ה?(פעולה|עסקה|רישום))?$/, /^תאריך(?!.*ערך)/, /תאריך/, /^date/i) };
      m.a = f(both, /^סכום/, /סכום/, /^amount/i); m.c = h.findIndex(t => /זכות|^credit/i.test(t) && !both.test(t)); m.b = h.findIndex(t => /חובה|^debit/i.test(t) && !both.test(t)); if (m.c >= 0 || m.b >= 0) m.a = -1;
      m.n = f(/^תיאור/, /^(ה?פעולה|סוג ה?פעולה|פרטים|מהות)/, /תיאור|תאור|פרטים/, /^description/i); m.x = h.findIndex((t, k) => k !== m.n && k !== m.d && /מורחב|לטובת|עבור|הערה|שם|פרטים/.test(t)); m.f = f(/אסמכת/, /^ref/i);
      if (m.d < 0 || (m.a < 0 && m.c < 0 && m.b < 0)) continue;
      const t = { head: h, rows: rows.slice(i + 1), map: m }, n = bankLines(t).length; if (n && (!best || n > best.n)) best = { ...t, n };
    }
    return best;
  }
  function bankLines({ rows, map: m }) {
    const out = [], seen = {}, v = (r, k) => k >= 0 ? r[k] : null;
    for (const r of rows) {
      const d = r && toDay(v(r, m.d)); if (!d) continue;
      let a = m.a >= 0 ? toNum(v(r, m.a)) : null; if (m.a < 0) { const c = toNum(v(r, m.c)), b = toNum(v(r, m.b)); a = c || b ? Math.abs(c || 0) - Math.abs(b || 0) : null; } if (!a) continue;
      a = Math.round(a * 100) / 100; const n = [clean(v(r, m.n)), clean(v(r, m.x))].filter(Boolean).join(', '), f = clean(v(r, m.f)), k0 = [d, a, n, f].join('|'), i = seen[k0] = (seen[k0] || 0) + 1;
      let h = 5381; for (const c of k0 + '|' + i) h = (h * 33 ^ c.charCodeAt(0)) >>> 0; out.push({ k: 'b' + d.replace(/-/g, '') + h.toString(36), d, a, n, f });
    }
    return out;
  }
  const words = s => new Set((clean(s).toLowerCase().match(/[א-תa-z0-9]{3,}/g) || []));
  const alike = (x, y) => { let n = 0; const b = words(y); for (const w of words(x)) if (b.has(w) || w.length > 3 && b.has(w.slice(1))) n++; return n; };
  /* התאמה בין שורות הבנק לפעולות. txs: [{id, acc, name, d, a, n}] */
  function reconcile(lines, txs, tol = 5, manual = {}) {
    const L = new Set(lines), T = new Set(txs), c = v => Math.round(v * 100), gap = (l, t) => Math.abs(num(l.d) - num(t.d)), sim = (l, t) => alike(l.n, t.n + ' ' + t.name), pairs = [], diffs = [];
    const take = (l, ts, kind) => { L.delete(l); ts.forEach(t => T.delete(t)); pairs.push({ l, ts, kind }); };
    for (const l of lines) { const t = manual[l.k] && txs.find(t => t.acc + '/' + t.id === manual[l.k]); if (t && T.has(t)) take(l, [t], 'manual'); }
    const by = {}; for (const t of T) (by[c(t.a)] ??= []).push(t);
    const run = (cand, use) => { cand.sort((x, y) => x.s - y.s); for (const x of cand) if (L.has(x.l) && T.has(x.t)) use(x); };
    let q = []; for (const l of L) for (const t of by[c(l.a)] || []) if (gap(l, t) <= tol) q.push({ l, t, s: gap(l, t) - 1.5 * Math.min(3, sim(l, t)) });
    run(q, x => take(x.l, [x.t], 'exact'));
    /* שורה אחת בבנק שנרשמה בכמה פעולות באותו יום */
    for (const l of [...L]) {
      const near = [...T].filter(t => gap(l, t) <= tol && Math.sign(t.a) === Math.sign(l.a)), days = {}; near.forEach(t => (days[t.d] ??= []).push(t)); let hit = null;
      for (const g of Object.values(days).sort((x, y) => gap(l, x[0]) - gap(l, y[0]))) { if (hit || g.length < 2) continue; for (let i = 0; i < g.length && !hit; i++) for (let j = i + 1; j < g.length && !hit; j++) if (c(g[i].a) + c(g[j].a) === c(l.a)) hit = [g[i], g[j]]; if (!hit && g.reduce((s, t) => s + c(t.a), 0) === c(l.a)) hit = g; }
      if (hit) take(l, hit, 'sum');
    }
    q = []; const dig = v => String(Math.abs(c(v))).split('').sort().join('');
    for (const l of L) for (const t of T) {
      const g = gap(l, t), same = c(l.a) === c(t.a), abs = Math.abs(c(l.a)) === Math.abs(c(t.a)), x = Math.abs(l.a / t.a), dl = Math.abs(Math.abs(l.a) - Math.abs(t.a)), w = sim(l, t); let why = null, s = 0;
      if (same && g <= 45) { why = 'date'; s = 10 + g; } else if (g > tol) continue; else if (abs) { why = 'sign'; s = 20; } else if (Math.sign(l.a) !== Math.sign(t.a)) continue;
      else if (dig(l.a) === dig(t.a)) { why = 'digits'; s = 30; } else if ([10, 100, .1, .01].some(k => Math.abs(x - k) < 1e-9)) { why = 'zero'; s = 35; } else if (dl <= Math.max(50, Math.abs(l.a) * .02) && dl < Math.abs(l.a) * .3) { why = 'amount'; s = 40 + dl / Math.abs(l.a) * 100; } else if (w >= 2 && dl <= Math.abs(l.a) * .2) { why = 'amount'; s = 50; }
      if (why) q.push({ l, t, why, s: s + Math.min(g, 9) - 3 * Math.min(3, w) });
    }
    run(q, x => { L.delete(x.l); T.delete(x.t); diffs.push(x); });
    const lo = lines.reduce((m, l) => l.d < m ? l.d : m, '9999'), hi = lines.reduce((m, l) => l.d > m ? l.d : m, ''), used = pairs.flatMap(p => p.ts);
    const extra = [...T].filter(t => t.d >= lo && t.d <= hi).map(t => ({ t, dup: used.some(u => u.acc === t.acc && c(u.a) === c(t.a) && Math.abs(num(u.d) - num(t.d)) <= tol) }));
    const bd = (x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0;
    return { pairs: pairs.sort((x, y) => bd(x.l, y.l)), diffs: diffs.sort((x, y) => bd(x.l, y.l)), missing: [...L].sort(bd), extra: extra.sort((x, y) => y.dup - x.dup || bd(x.t, y.t)), lo, hi };
  }

  /* קריאת חוברת אקסל במבנה הגיליון. X = ספריית SheetJS */
  function parseWorkbook(X, wb, loose) {
    const out = [], ser = v => typeof v === 'number' ? iso(Math.floor(v) - 25569) : null, txt = v => v == null ? '' : String(v).trim();
    const toIso = c => {
      if (!c || c.v == null || c.v === '') return null;
      if (c.v instanceof Date) return iso(Math.round((c.v.getTime() - c.v.getTimezoneOffset() * 6e4) / DAY));
      if (typeof c.v === 'number') return ser(c.v);
      const m = txt(c.v).match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/); if (m) return `${m[3]}-${m[2].padStart(2, 0)}-${m[1].padStart(2, 0)}`;
      return /^\d{4}-\d\d-\d\d/.test(txt(c.v)) ? txt(c.v).slice(0, 10) : null;
    };
    wb.SheetNames.forEach((name, idx) => {
      const ws = wb.Sheets[name]; if (!ws || !ws['!ref']) return;
      const R = X.utils.decode_range(ws['!ref']), at = (r, c) => ws[X.utils.encode_cell({ r, c })];
      let hr = -1, col = {};
      for (let r = 0; r <= Math.min(R.e.r, 12) && hr < 0; r++) {
        const m = {}; for (let c = 0; c <= Math.min(R.e.c, 30); c++) { const t = txt(at(r, c) && at(r, c).v); if (t && !(t in m)) m[t] = c; }
        const f = re => { const k = Object.keys(m).find(k => re.test(k)); return k == null ? -1 : m[k]; };
        if (f(/^תאריך/) >= 0 && f(/^סכום/) >= 0 && (loose || f(/אחוז|ריבית %|שיעור/) >= 0))
          { hr = r; col = { d: f(/^תאריך/), a: f(/^סכום/), n: f(/^(הערות|שם)/), ok: f(/^אישור/), r: f(loose ? /אחוז|ריבית|שיעור/ : /אחוז|ריבית %|שיעור/), b: f(/^בנק/), k: f(/^קטגוריה/), g: f(/^ריבית שנצברה/), t: f(/^סוג/) }; }
      }
      if (hr < 0) return;
      const rows = []; let method = null, sched = null, usd = false, bad = 0;
      for (let r = hr + 1; r <= R.e.r; r++) {
        const A = at(r, col.a), D = at(r, col.d), d = toIso(D), as = A ? txt(A.v).replace(/[,\s₪$]/g, '') : '', a = !A ? null : typeof A.v === 'number' ? A.v : /^-?\d*\.?\d+$/.test(as) ? +as : null;
        const g = col.g >= 0 ? at(r, col.g) : null;
        if (g && g.f && !method) method = g.f.includes('^') ? 'daily' : 'simple';
        if (!d || a == null) { if (d && !a || a && !d) bad++; continue; }
        if (/\$/.test(txt(A.w)) || /\$/.test(txt(A.z)) && !/\[\$₪/.test(txt(A.z))) usd = true;
        const rc = col.r >= 0 ? at(r, col.r) : null, rv = rc ? rc.v : null, str = c => c >= 0 ? txt(at(r, c) && at(r, c).v) : ''; let rate = col.r >= 0 ? 'none' : null;
        if (typeof rv === 'number') rate = rv;
        else if (txt(rv)) {
          const m = txt(rv).match(/([\d.]+)%\s*עד\s*(\d{1,2})\/(\d{1,2})\/(\d{4}).*?([\d.]+)%/);
          if (m) { sched = [{ from: null, rate: +(m[1] / 100).toFixed(6) }, { from: `${m[4]}-${m[3].padStart(2, 0)}-${m[2].padStart(2, 0)}`, rate: +(m[5] / 100).toFixed(6) }]; rate = null; }
          else { const p = txt(rv).match(/^([\d.]+)\s*%$/); if (p) rate = +(p[1] / 100).toFixed(6); else if (/^0?\.\d+$|^0$/.test(txt(rv))) rate = +txt(rv); }
        }
        const T = col.t >= 0 ? txt(at(r, col.t) && at(r, col.t).v) : '';
        rows.push({ d, a, t: T === 'משיכת ריבית' ? 'wi' : a < 0 ? 'wp' : 'dep', n: col.n >= 0 ? txt(at(r, col.n) && at(r, col.n).v) : '', r: rate, ok: !!(col.ok >= 0 && at(r, col.ok) && at(r, col.ok).v === true), s: rows.length + 1, b: str(col.b), g: str(col.k) });
      }
      if (!rows.length) return;
      if (!sched) { const c = {}; rows.forEach(x => { if (typeof x.r === 'number') c[x.r] = (c[x.r] || 0) + 1; }); const top = Object.keys(c).sort((a, b) => c[b] - c[a])[0]; sched = [{ from: null, rate: +(top || 0) }]; }
      const acct = { name: name.trim(), cur: usd || /דולר/.test(name) ? '$' : '₪', method: method || 'simple', basis: '365', rates: sched, exclude: false, archived: false, note: '', txs: {} };
      rows.forEach((x, i) => {
        if (typeof x.r === 'number' && segments(acct, x.d, '2999-01-01').every(s => s[2] === x.r)) x.r = null;
        acct.txs['t' + (i + 1)] = x;
      });
      const st = wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[idx];
      out.push({ acct, hidden: !!(st && st.Hidden), bad });
    });
    return out;
  }
  /* ---------- הלוואה עם לוח תשלומים ----------
     L = {amount, rate, months, kind, grace, start, first, closed, pays: {id: {d, a, n}}}. כל הסכומים מעוגלים לאגורות */
  const cent = v => Math.round(v * 100) / 100;
  function schedule(L) {
    const i = L.rate / 12, n = L.months, g = L.kind === 'balloon' ? 0 : L.grace || 0, m = n - g, first = L.first || addMonths(L.start, 1), rows = []; let bal = cent(L.amount);
    const pmt = cent(i === 0 ? bal / m : bal * i / (1 - Math.pow(1 + i, -m))), eq = cent(bal / m);
    for (let k = 1; k <= n; k++) {
      const int = cent(bal * i); let pr = 0;
      if (k === n) pr = bal; else if (L.kind !== 'balloon' && k > g) pr = Math.min(bal, L.kind === 'equal' ? eq : cent(pmt - int));
      bal = cent(bal - pr); rows.push({ k, d: addMonths(first, k - 1), pay: cent(int + pr), int, pr, bal });
    }
    return rows;
  }
  const payList = L => Object.entries(L.pays || {}).filter(([, p]) => p && typeof p.d === 'string' && typeof p.a === 'number').map(([id, p]) => ({ id, ...p })).sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0);
  /* מצב ההלוואה ליום מסוים. כל תשלום נזקף לתשלום הישן ביותר שעוד פתוח */
  function loanState(L, asOf) {
    const rows = schedule(L), pays = payList(L).filter(p => p.d <= asOf), got = cent(pays.reduce((s, p) => s + p.a, 0)), closed = !!L.closed && L.closed <= asOf;
    const o = { rows, got, closed, total: cent(rows.reduce((s, r) => s + r.pay, 0)), interest: cent(rows.reduce((s, r) => s + r.int, 0)), due: 0, late: 0, lateN: 0, lateDays: 0, prLeft: 0, aging: [0, 0, 0, 0], next: null };
    let left = got, target = 0, cum = 0, pi = 0, base = null;
    for (const r of rows) {
      r.paid = cent(Math.min(left, r.pay)); left = cent(left - r.paid); r.left = cent(r.pay - r.paid); r.days = num(asOf) - num(r.d); target = cent(target + r.pay); r.on = null;
      if (r.left < .005 && r.pay > 0) { while (pi < pays.length && cum < target - .005) cum = cent(cum + pays[pi++].a); r.on = pi ? pays[pi - 1].d : null; }
      if (r.days >= 0) { o.due = cent(o.due + r.pay); base = r; }
      r.st = r.pay < .005 ? 'none' : r.left < .005 ? 'paid' : closed ? 'off' : r.days > 0 ? 'late' : r.days === 0 ? 'today' : r.paid > 0 ? 'part' : 'wait';
      if (r.left >= .005 && !closed) {
        o.prLeft = cent(o.prLeft + r.pr - Math.max(0, r.paid - r.int));
        if (r.days > 0) { o.late = cent(o.late + r.left); o.lateN++; o.lateDays = Math.max(o.lateDays, r.days); const b = r.days <= 30 ? 0 : r.days <= 60 ? 1 : r.days <= 90 ? 2 : 3; o.aging[b] = cent(o.aging[b] + r.left); }
        else if (!o.next) o.next = r;
      }
    }
    o.left = closed ? 0 : cent(Math.max(0, o.total - got)); o.done = closed || o.left < .005; o.over = closed ? 0 : cent(Math.max(0, got - o.total));
    /* סילוק היום: יתרת הקרן לפי הלוח, ריבית מאז התשלום האחרון שחל, ומה שלא שולם */
    const b0 = base ? base.bal : cent(L.amount), nx = rows[base ? base.k : 0], days = Math.max(0, num(asOf) - num(base ? base.d : L.start));
    o.accrued = nx ? cent(Math.min(nx.int, b0 * L.rate * days / 365)) : 0; o.payoff = o.done ? 0 : Math.max(0, cent(b0 + o.accrued + o.due - got));
    return o;
  }

  /* ---------- חשבון הבית ----------
     H = {base: {fixed, bud, goals}, 'YYYY-MM': {items}}. תנועה: {d, a חיובי, k in|out, g קטגוריה, n, goal} */
  const mdiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + +b.slice(5, 7) - +a.slice(5, 7), madd = (m, k) => addMonths(m + '-01', k).slice(0, 7);
  /* קבוע f: {n, k, a, g, day, from, to, ev, tot, i0, last, goal, over: {חודש: {a}|{x}}}. מחזיר את המופע בחודש, אם יש */
  /* הריבית שבתוך כל תשלום: בכל שורה בלוח הריבית קודמת לקרן. בהלוואה שנסגרה, הסכום הכולל הוא מה שהתקבל מעבר לקרן */
  function payInterest(L, asOf) {
    const rows = schedule(L), l = payList(L).filter(p => p.d <= asOf), at = c => { let v = 0; for (const r of rows) { if (c <= 0) break; v += Math.min(c, r.int); c -= r.pay; } return v; };
    let c = 0, v = 0; const o = l.map(p => { c += p.a; const n = at(c), x = cent(n - v); v = n; return { id: p.id, d: p.d, a: x }; });
    if (o.length && L.closed && L.closed <= asOf) { const e = o.at(-1); e.a = cent(Math.max(0, c - L.amount - o.slice(0, -1).reduce((s, x) => s + x.a, 0))); }
    return o;
  }
  /* תשלומים שכבר שולמו לפי מספר או לפי סכום, על תאריכי הלוח ולא אחרי היום */
  function paidRows(L, { n = 0, a = 0 }, day) {
    const o = [], rows = schedule(L); let left = cent(a); const d = r => r.d > day ? day : r.d;
    if (n) for (const r of rows.slice(0, n)) { if (r.pay > 0) o.push({ d: d(r), a: r.pay }); }
    else for (const r of rows) { if (left < .005) break; const x = cent(Math.min(left, r.pay)); if (x > 0) o.push({ d: d(r), a: x }); left = cent(left - x); }
    if (left >= .005 && !n) o.length ? o.at(-1).a = cent(o.at(-1).a + left) : o.push({ d: day, a: left }); return o;
  }
  /* רשימת הלוואות מאקסל: שורה לכל הלוואה. text הוא אותן שורות כמו שהן מוצגות, כדי להבחין בין 12% ל-0.12 */
  const LCOL = [['cl', /לקוח/], ['first', /ראשון/], ['start', /תאריך.*(הלוואה|מתן|התחלה|לקיחה|נתינה)|^(תאריך|מתאריך|התחלה|מתן)$/], ['paidN', /(תשלומים|כמה|מספר|כמות).*שולמו|שולמו.*תשלומים/], ['paid', /שולם|שולמו|הוחזר/], ['months', /(מספר|מס|כמות|כמה).*(תשלומים|חודשים)|^(ה?תשלומים|חודשים|תקופה.*)$/], ['pay', /(תשלום|החזר) ה?חודשי|סכום ה?(תשלום|החזר)|^(ה?תשלום|ה?החזר)$/], ['rateM', /^(?!.*(סך|בכל|נצבר|סכום|מצטבר)).*ריבית.*חודש/], ['rate', /^(?!.*(סך|בכל|נצבר|סכום|מצטבר)).*(ריבית|אחוז|שיעור)/], ['kind', /(סוג|צורת|שיטת|אופן) ?ה?(החזר|חישוב|לוח)/], ['dir', /^(סוג|כיוון)/], ['cur', /מטבע/], ['grace', /דחיי?ה|גרייס/], ['phone', /טלפון|נייד/], ['note', /הער/], ['name', /^שם|^ה?הלוואה$|לווה/], ['amount', /^סכום ה?(הלוואה|קרן)|^ה?קרן$/], ['amount', /^סכום|הלוואה/]];
  function loanTable(rows, text = rows) {
    let head = -1, m = {};
    for (let i = 0; i < Math.min(rows.length, 40) && head < 0; i++) {
      const h = (rows[i] || []).map(clean), used = new Set(), c = {};
      for (const [k, re] of LCOL) { if (k in c) continue; const j = h.findIndex((t, x) => t && t.length < 45 && !used.has(x) && re.test(t)); if (j >= 0) { c[k] = j; used.add(j); } }
      if (('name' in c || 'cl' in c) && 'amount' in c && ('months' in c || 'pay' in c)) { head = i; m = c; }
    }
    if (head < 0) return null; const out = [];
    for (let i = head + 1; i < rows.length; i++) {
      const v = k => k in m ? (rows[i] || [])[m[k]] : null, t = k => k in m ? clean((text[i] || [])[m[k]] ?? v(k)) : '', has = k => t(k) !== '', name = t('name') || t('cl');
      if (!name && !has('amount') || /^(סה|סך)/.test(name)) continue; const err = [], warn = [], int = k => { const x = toNum(v(k)); return x == null ? null : Math.round(x); };
      const o = { row: i + 1, name: name.slice(0, 80), client: t('cl') || t('name'), phone: t('phone').slice(0, 40), note: t('note').slice(0, 300), amount: cent(toNum(v('amount')) || 0), dir: /לקח|קיבלתי|אני מחזיר|חוב שלי/.test(t('dir')) ? 'take' : 'give', kind: /שווה/.test(t('kind')) ? 'equal' : /בסוף|בלון|בוליט/.test(t('kind')) ? 'balloon' : 'spitzer', grace: Math.max(0, int('grace') || 0), err, warn };
      const c = t('cur') + ' ' + t('amount'); o.cur = /\$|דולר|usd/i.test(c) ? '$' : /€|אירו|eur/i.test(c) ? '€' : /£|שטרלינג|ליש|gbp/i.test(c) ? '£' : '₪';
      const rk = 'rate' in m && has('rate') ? 'rate' : 'rateM', rt = t(rk), rv = v(rk), x = !rt || /^(בלי|ללא|אין)/.test(rt) ? 0 : /%/.test(rt) && typeof rv === 'number' ? rv : /%/.test(rt) ? toNum(rt.replace('%', '')) / 100 : (n => n == null ? NaN : n > 0 && n < 1 ? n : n / 100)(toNum(rv)); o.rate = +((rk === 'rateM' ? 12 : 1) * x).toFixed(8);
      if (!o.name) err.push('חסר שם'); if (!(o.amount > 0)) err.push('חסר סכום'); if (!(o.rate >= 0 && o.rate <= 10)) { err.push('הריבית לא ברורה'); o.rate = 0; } else if (o.rate > .4) warn.push('ריבית גבוהה, כדאי לבדוק');
      o.start = toDay(v('start')); o.first = toDay(v('first')); for (const k of ['start', 'first']) if (has(k) && !o[k]) err.push('תאריך לא ברור: ' + t(k).slice(0, 20));
      if (!o.start && o.first) o.start = addMonths(o.first, -1); if (o.start && !o.first) o.first = addMonths(o.start, 1); if (!o.start && !err.length) err.push('חסר תאריך'); if (o.start && o.first < o.start) err.push('התשלום הראשון לפני מתן ההלוואה');
      const pay = Math.abs(toNum(v('pay')) || 0), q = o.rate / 12; o.months = int('months');
      if (!o.months && pay && o.amount > 0) { const n = q ? -Math.log(1 - o.amount * q / pay) / Math.log(1 + q) : o.amount / pay; if (isFinite(n) && n > 0 && o.kind === 'spitzer') { o.months = Math.max(1, Math.abs(n - Math.round(n)) < .02 ? Math.round(n) : Math.ceil(n)); warn.push('מספר התשלומים חושב לפי ההחזר החודשי'); } else err.push('ההחזר החודשי לא מספיק כדי לסיים את ההלוואה'); }
      if (!(o.months >= 1 && o.months <= 600)) { if (!err.length) err.push('חסר מספר תשלומים'); } else if (o.grace >= o.months) err.push('חודשי הדחייה צריכים להיות פחות ממספר התשלומים');
      o.paidN = has('paidN') ? Math.max(0, int('paidN') || 0) : null; o.paid = has('paid') ? Math.abs(cent(toNum(v('paid')) || 0)) : null;
      if (!err.length) { const l = schedule(o); o.pay = l[Math.min(o.kind === 'balloon' ? 0 : o.grace, l.length - 1)].pay; if (pay && Math.abs(pay - o.pay) > Math.max(1, o.pay * .01) && !warn.some(w => /חושב/.test(w))) warn.push(`בקובץ ההחזר החודשי הוא ${pay}, ולפי הנתונים הוא ${o.pay}`); if (o.paidN > o.months) { o.paidN = o.months; warn.push('שולמו יותר תשלומים ממה שיש בלוח'); } }
      out.push(o);
    }
    return out.length ? out : null;
  }
  /* מעשר וחומש. profits: [{key, grp, d, a, cur}], given: [{d, a, cur, t}]. הבחירה: לשורה, אחר כך למקור, ואחר כך ברירת המחדל */
  const PART = { m: .1, h: .2, n: 0 };
  function tithe(T, profits, given) {
    const set = T.set || {}, rows = profits.map(p => { const t = PART[set[p.key]] !== undefined ? set[p.key] : PART[set[p.grp]] !== undefined ? set[p.grp] : T.def || 'm'; return { ...p, t, own: set[p.key] !== undefined && set[p.key] !== null, due: cent(p.a * PART[t]) }; }), by = {}, at = (c, t) => (by[c] ??= {})[t] ??= { t, cur: c, base: 0, due: 0, got: 0, left: 0 };
    for (const r of rows) if (r.t !== 'n') { const o = at(r.cur, r.t); o.base = cent(o.base + r.a); o.due = cent(o.due + r.due); }
    if (T.open) { const o = at('₪', T.def || 'm'); o.due = cent(o.due + T.open); }
    for (const g of given) { const o = at(g.cur || '₪', g.t || T.def || 'm'); o.got = cent(o.got + g.a); }
    const l = Object.values(by).flatMap(o => Object.values(o)); for (const o of l) o.left = cent(o.due - o.got); return { rows, sums: l };
  }
  /* הרווח מריבית לפי חודשים ומטבעות. in: ריבית שהתקבלה, out: ריבית לבעלי החשבונות, took: ריבית על הלוואות שנלקחו, oth: הכנסות והוצאות שנרשמו ידנית.
     side קובע לכל חשבון: out הוצאה, in הכנסה, no לא לכלול. mode: acr כשהריבית נצברת, wd כשהיא נמשכת */
  function pnl({ accounts, loans, side = {}, mode = 'acr', took = true, extra = [] }, from, to) {
    const months = [], src = {}; if (!(from <= to)) return { months, src: [], sums: {} };
    for (let m = from.slice(0, 7), i = 0; m <= to.slice(0, 7) && i < 1200; m = madd(m, 1), i++) { const e = addDays(madd(m, 1) + '-01', -1); months.push({ m, to: e < to ? e : to, cur: {} }); }
    const at = (o, c) => o[c] ??= { in: 0, out: 0, took: 0, oth: 0, plus: 0, minus: 0, net: 0 }, sums = {}, idx = Object.fromEntries(months.map((x, i) => [x.m, i]));
    const put = (i, c, k, a, key, x) => { a = cent(a); if (!a) return; for (const o of [at(months[i].cur, c), at(sums, c)]) { o[k] = cent(o[k] + a); const v = k === 'in' || k === 'oth' ? a : -a, w = v > 0 ? 'plus' : 'minus'; o[w] = cent(o[w] + Math.abs(v)); o.net = cent(o.net + v); } const s = src[key + k] ??= { ...x, k, cur: c, a: 0 }; s.a = cent(s.a + a); };
    for (const a of accounts) {
      const k = side[a.id] || (a.exclude ? 'no' : 'out'), l = list(a), x = { t: 'acc', id: a.id, name: a.name }; if (k !== 'in' && k !== 'out') continue;
      if (mode === 'wd') { for (const t of l) if (t.t === 'wi' && t.d >= from && t.d <= to) put(idx[t.d.slice(0, 7)], a.cur, k, -t.a, a.id, x); continue; }
      if (!l.length || l[0].d > to) continue; let was = cent(summary(a, addDays(from, -1), l).accrued); months.forEach((q, i) => { const v = cent(summary(a, q.to, l).accrued); put(i, a.cur, k, v - was, a.id, x); was = v; });
    }
    for (const L of loans) { const k = L.dir === 'take' ? 'took' : 'in'; if (k === 'took' && !took) continue; for (const p of payInterest(L, to)) if (p.d >= from) put(idx[p.d.slice(0, 7)], L.cur, k, p.a, L.id, { t: 'loan', id: L.id, name: L.name }); }
    for (const x of extra) if (x.d >= from && x.d <= to) put(idx[x.d.slice(0, 7)], x.cur || '₪', 'oth', x.a, 'm_' + x.id, { t: 'man', id: x.id, name: x.n || '', d: x.d });
    return { months, sums, src: Object.values(src).filter(x => Math.abs(x.a) >= .005).sort((x, y) => Math.abs(y.a) - Math.abs(x.a)) };
  }
  /* השוואה בין הנתונים כאן לקובץ מגרסה אחרת. לכל הבדל: new רק בקובץ, diff שונה, gone נמחק בקובץ, del נמחק כאן.
     מחיקה בתוך מסמך נשמרת כ-null, ולכן אפשר להבחין בין "נמחק" ל"עוד לא היה" */
  const MAPS = { accounts: ['txs'], loans: ['pays'], clients: ['gs'], house: ['items', 'fixed', 'cats', 'goals', 'bud'], checks: ['items'], notes: ['items'], stmts: ['items'], tithe: ['paid', 'man', 'set'], bank: ['skip'], pnl: ['man', 'side'] };
  const canon = v => { if (!v || typeof v !== 'object') return v == null || v === '' || v === false ? '' : JSON.stringify(v); if (Array.isArray(v)) return '[' + v.map(canon).join() + ']'; const l = Object.keys(v).sort().map(k => [k, canon(v[k])]).filter(e => e[1] !== ''); return l.length ? '{' + l.map(e => JSON.stringify(e[0]) + ':' + e[1]).join() + '}' : ''; };
  /* טביעת אצבע של הנתונים, בלי תלות בסדר השדות. משמשת לבדוק אם משהו השתנה, ולא לאבטחה */
  const digest = o => { let a = 0xdeadbeef, b = 0x41c6ce57; for (const c of canon(o)) { const n = c.codePointAt(0); a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); };
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  function diffData(here, file) {
    const o = [], doc = (col, id, a, b) => {
      const path = REGS.includes(col) ? 'registers/' + col : col + '/' + id, maps = MAPS[col], old = {}, now = {};
      for (const f of new Set([...Object.keys(a), ...Object.keys(b)].filter(okId))) {
        if (maps.includes(f)) { if (!isObj(b[f])) continue; const h = isObj(a[f]) ? a[f] : {}; for (const k of Object.keys(b[f]).filter(okId)) { const x = h[k], y = b[f][k]; if (canon(x) === canon(y)) continue; o.push({ k: x === undefined ? 'new' : x === null ? 'del' : y === null ? 'gone' : 'diff', col, id, path, f, key: k, a: x ?? null, b: y }); } }
        else if (f in b && canon(a[f]) !== canon(b[f])) { old[f] = a[f] ?? null; now[f] = b[f] ?? null; }
      }
      if (Object.keys(now).length) o.push({ k: 'diff', col, id, path, set: 1, a: old, b: now });
    };
    for (const col of ['accounts', 'loans', 'clients', 'house']) for (const [id, b] of Object.entries(isObj(file[col]) ? file[col] : {})) { if (!isObj(b) || !okId(id)) continue; const a = (here[col] || {})[id]; if (a) doc(col, id, a, b); else if (col === 'house') doc(col, id, {}, b); else o.push({ k: 'new', col, id, path: col + '/' + id, whole: 1, a: null, b }); }
    for (const col of REGS) if (isObj(file[col])) { const a = here[col] || {}, b = file[col]; doc(col, '', a, b); }
    /* אותו דבר שנרשם בשתי הגרסאות בנפרד מקבל מזהה שונה, ולכן נראה חדש. מסמנים אותו כדי שלא ייכנס פעמיים */
    const sig = (x, v) => !isObj(v) ? '' : x.col === 'accounts' && x.f === 'txs' ? [v.d, v.t, cent(+v.a || 0)].join('|') : x.col === 'loans' && x.f === 'pays' || x.col === 'tithe' && x.f === 'paid' ? [v.d, cent(+v.a || 0)].join('|') : x.col === 'house' && x.f === 'items' ? [v.d, v.k, cent(+v.a || 0)].join('|') : x.col === 'house' && x.f === 'fixed' ? [v.n, cent(+v.a || 0)].join('|') : x.col === 'checks' ? [v.d, cent(+v.a || 0)].join('|') : x.col === 'notes' ? String(v.x || '').trim() : x.whole ? String(v.name || '').trim() : '';
    for (const x of o) {
      if (x.set && Object.values(x.a).every(v => canon(v) === '')) x.k = 'new'; if (x.k !== 'new') continue; const s = sig(x, x.b); if (!s) continue;
      const home = x.whole ? here[x.col] || {} : ((REGS.includes(x.col) ? here[x.col] : (here[x.col] || {})[x.id]) || {})[x.f] || {}; if (Object.values(home).some(v => sig(x, v) === s)) x.dup = true;
    }
    return o;
  }
  const REGS = ['checks', 'notes', 'stmts', 'tithe', 'bank', 'pnl'], okId = k => /^[^/]{1,200}$/.test(k) && k !== '__proto__';
  /* עדכון ב-DB ממזג שדות, ולכן כדי להחליף ערך שלם מאפסים את מה שלא קיים בו */
  const swapIn = (a, b) => { if (!isObj(b)) return b ?? null; const n = {}; if (isObj(a)) for (const k of Object.keys(a)) if (!(k in b)) n[k] = null; for (const k of Object.keys(b)) n[k] = swapIn(isObj(a) ? a[k] : null, b[k]); return n; };
  /* השינויים לפי מסמך, קדימה ואחורה */
  function diffPatch(items) {
    const f = {}, b = {}, put = (o, x, v) => { const p = o[x.path] ??= {}; if (x.set) for (const k of Object.keys(v)) p[k] = v[k]; else (p[x.f] ??= {})[x.key] = v; };
    for (const x of items) if (x.whole) { f[x.path] = { whole: x.b }; b[x.path] = { whole: null }; } else if (x.set) { const m = (a, b) => Object.fromEntries(Object.keys(b).map(k => [k, swapIn(a[k], b[k])])); put(f, x, m(x.a, x.b)); put(b, x, m(x.b, x.a)); } else { put(f, x, swapIn(x.a, x.b)); put(b, x, swapIn(x.b, x.a)); }
    return { fwd: f, back: b };
  }
  /* קובץ יומן לפי RFC 5545. אירועים של יום שלם. rem: תזכורת, למשל PT9H או -PT15H */
  function ics(list, { stamp, rem = '', name = '' } = {}) {
    const E = t => String(t).replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n/g, '\\n').replace(/[\u0000-\u001f]/g, ''), day = d => d.replace(/-/g, '');
    const fold = l => { let o = '', n = 0; for (const c of l) { const w = c.codePointAt(0) < 128 ? 1 : c.codePointAt(0) < 2048 ? 2 : c.codePointAt(0) < 65536 ? 3 : 4; if (n + w > 74) { o += '\r\n '; n = 1; } o += c; n += w; } return o; };
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ribit//calendar//HE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...(name ? ['X-WR-CALNAME:' + E(name)] : [])];
    for (const x of list) L.push('BEGIN:VEVENT', `UID:${x.uid}@ribit`, 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + day(x.d), 'DTEND;VALUE=DATE:' + day(addDays(x.d, 1)), 'SUMMARY:' + E(x.x), ...(x.n ? ['DESCRIPTION:' + E(x.n)] : []), 'TRANSP:TRANSPARENT', ...(rem ? ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + E(x.x), 'TRIGGER:' + rem, 'END:VALARM'] : []), 'END:VEVENT');
    return [...L, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
  }
  function occur(id, f, m) {
    if (!f || !f.from || !(f.a > 0) || m < f.from || f.to && m > f.to) return null; const i = mdiff(f.from, m), ev = f.ev || 1; if (i % ev) return null;
    const ov = (f.over || {})[m] || {}, no = f.tot ? (f.i0 || 0) + i / ev + 1 : 0, end = num(addMonths(m + '-01', 1)) - num(m + '-01');
    return { id, fix: id, d: m + '-' + String(Math.min(Math.max(1, f.day || 1), end)).padStart(2, 0), a: ov.a ?? (no && no === f.tot && f.last != null ? f.last : f.a), k: f.k, g: f.g, n: f.n || '', goal: f.goal || '', no, tot: f.tot || 0, skip: !!ov.x, own: ov.a != null };
  }
  /* houseExtra(m): תנועות שמגיעות ממסכים אחרים ולא נשמרות פעמיים, כמו תשלומי הלוואה. הדף קובע אותה */
  const houseItems = (H, m) => [...Object.entries((H[m] || {}).items || {}).filter(([, t]) => t && typeof t.d === 'string' && typeof t.a === 'number').map(([id, t]) => ({ ...t, id })), ...Object.entries((H.base || {}).fixed || {}).map(([id, f]) => occur(id, f, m)).filter(Boolean), ...(root.Ribit.houseExtra ? root.Ribit.houseExtra(m) : [])].sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0);
  /* התקציב שבתוקף בחודש: הגרסה האחרונה שנקבעה עד אליו */
  function budgetAt(H, m) { const b = (H.base || {}).bud || {}, k = Object.keys(b).filter(x => b[x] && x <= m).sort().at(-1); return k ? Object.fromEntries(Object.entries(b[k]).filter(e => e[1] > 0)) : {}; }
  function houseMonth(H, m, today) {
    const all = houseItems(H, m), l = all.filter(t => !t.skip), bud = budgetAt(H, m), o = { all, in: 0, out: 0, waitIn: 0, waitOut: 0, cats: {}, bud, rest: 0 };
    for (const t of l) { const c = o.cats[t.g] ??= { in: 0, out: 0 }; o[t.k] = cent(o[t.k] + t.a); c[t.k] = cent(c[t.k] + t.a); if (t.d > today || t.exp) { const w = t.k === 'in' ? 'waitIn' : 'waitOut'; o[w] = cent(o[w] + t.a); } }
    for (const g in bud) o.rest = cent(o.rest + Math.max(0, bud[g] - (o.cats[g]?.out || 0)));
    o.left = cent(o.in - o.out); o.end = cent(o.left - o.rest); return o;
  }
  /* כמה נצבר ליעד חיסכון עד היום */
  function goalState(H, id, today) {
    const g = H.base.goals[id], cm = today.slice(0, 7), ms = new Set(Object.keys(H).filter(k => /^\d{4}-\d\d$/.test(k) && k <= cm)); let s = g.start || 0;
    for (const f of Object.values(H.base.fixed || {})) if (f && f.goal === id && f.from) for (let m = f.from; m <= cm && (!f.to || m <= f.to); m = madd(m, 1)) ms.add(m);
    for (const m of ms) for (const t of houseItems(H, m)) if (t.goal === id && !t.skip && t.d <= today) s += t.k === 'out' ? t.a : -t.a;
    const n = g.by ? Math.max(0, mdiff(cm, g.by)) : 0; s = cent(s); return { saved: s, left: cent(Math.max(0, g.target - s)), months: n, need: g.by && s < g.target ? cent((g.target - s) / Math.max(1, n)) : 0 };
  }
  root.Ribit = { num, iso, addDays, addMonths, METHODS, BASES, growth, rateOn, segments, txInterest, interests, list, summary, missing, loan, saving, solveRate, solveDate, pension, invest, series, fresh, recompute, audit, matcher, frozen, bankTable, bankLines, reconcile, alike, parseWorkbook, schedule, payList, loanState, payInterest, paidRows, loanTable, tithe, pnl, diffData, diffPatch, digest, ics, mdiff, madd, occur, houseItems, budgetAt, houseMonth, goalState };
})(typeof window === 'undefined' ? globalThis : window);

/* תזכורת יומית: קורא את קובץ הנתונים ומחזיר נושא וגוף למייל, על מה שבאיחור ומה שקרוב ב-7 הימים הבאים.
   node remind.js [קובץ נתונים] [YYYY-MM-DD]. בלי קובץ, מחפש את ההורדה האחרונה מגוגל דרייב בתיעוד השיחה של Claude */
const fs = require('fs'), path = require('path'), R = globalThis.Ribit;
const TYPES = { dep: 'הפקדה', wp: 'משיכת קרן', wi: 'משיכת ריבית' };
const parse = t => { try { const j = JSON.parse(t); return j && j.app === 'ribit' && j.accounts ? j : null; } catch { return null; } };
function find(root) {
  const l = [], walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(jsonl|json|txt)$/.test(e.name)) l.push([fs.statSync(p).mtimeMs, p]); } }; if (!fs.existsSync(root)) return null; walk(root);
  for (const [, p] of l.sort((a, b) => b[0] - a[0])) { const m = [...fs.readFileSync(p, 'utf8').matchAll(/content\\*"\s*:\s*\\*"([A-Za-z0-9+/=]{200,})/g)].reverse(); for (const x of m) { const j = parse(Buffer.from(x[1], 'base64').toString('utf8')); if (j) return j; } }
  return null;
}
function remind(j, day) {
  const end = R.addDays(day, 7), o = [], add = (d, x, a, cur) => { if (d <= end) o.push({ d, x, a: Math.abs(a), cur: cur || '₪' }); };
  for (const L of Object.values(j.loans || {})) if (L && L.name && L.amount > 0 && L.months > 0 && L.start) { const z = R.loanState(L, day); if (!z.done) for (const r of z.rows) if (r.left >= .005) add(r.d, `${L.dir === 'take' ? 'לשלם תשלום הלוואה' : 'תשלום הלוואה שאמור להתקבל'}: ${L.name}, ${r.k} מתוך ${L.months}`, r.left, L.cur); }
  for (const c of Object.values((j.checks || {}).items || {})) if (c && c.d && c.st === 'wait') add(c.d, 'שיק להפקדה' + (c.src ? ': ' + c.src : ''), c.a);
  for (const a of Object.values(j.accounts || {})) if (a && !a.archived) for (const t of R.list(a)) if (t.d >= day) add(t.d, `${TYPES[t.t] || 'פעולה'}: ${a.name}`, t.a, a.cur);
  o.sort((x, y) => x.d < y.d ? -1 : x.d > y.d ? 1 : 0);
  const late = o.filter(x => x.d < day), now = o.filter(x => x.d === day), next = o.filter(x => x.d > day), sunday = new Date(day + 'T12:00Z').getUTCDay() === 0;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), D = d => d.split('-').reverse().join('/'), M = x => x.a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + x.cur;
  const sec = (h, l) => l.length ? `<h3 style="margin:20px 0 6px">${h}</h3><ul style="margin:0;padding:0 20px 0 0">${l.slice(0, 40).map(x => `<li style="margin:4px 0">${D(x.d)}: ${esc(x.x)}, <b>${esc(M(x))}</b></li>`).join('')}${l.length > 40 ? `<li>ועוד ${l.length - 40}</li>` : ''}</ul>` : '';
  const parts = [late.length && `${late.length} באיחור`, now.length && `${now.length} להיום`, next.length && `${next.length} בשבוע הקרוב`].filter(Boolean);
  return { send: !!o.length || sunday, count: { late: late.length, today: now.length, next: next.length }, subject: 'תזכורת מתוכנת הריביות: ' + (parts.join(', ') || 'אין תשלומים השבוע'),
    html: `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;text-align:right">${sec('באיחור', late)}${sec('להיום', now)}${sec('ב-7 הימים הבאים', next)}${o.length ? '' : '<p>אין תשלומים, שיקים או פעולות ב-7 הימים הבאים.</p>'}<p style="color:#666;font-size:13px;margin-top:24px">נשלח לפי מה שרשום בקובץ הנתונים בגוגל דרייב. תשלום שהתקבל נעלם מהרשימה אחרי שרושמים אותו בתוכנה.</p></div>` };
}
if (require.main === module) {
  const f = process.argv[2], j = f && fs.existsSync(f) ? parse(fs.readFileSync(f, 'utf8')) : find(path.join(require('os').homedir(), '.claude', 'projects'));
  if (!j) { console.error('NO_DATA'); process.exit(1); }
  const day = process.argv[3] || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' }); console.log(JSON.stringify(remind(j, day)));
} else module.exports = { remind, find };
