// Finance OS 1.9.c · Interfaccia degli strumenti a rendimento programmato (sezione Portafoglio).
import * as d from './domain.js';
import * as fi from './fixed-income.js';

const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => n == null ? 'N/D' : `<span class="invest-sensitive">${d.money(n)}</span>`;
const raw = n => n == null ? '' : String(n / 10000).replace('.', ',');
const pct = (n, digits = 2) => n == null || !Number.isFinite(n) ? 'N/D' : n.toLocaleString('it-IT', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + '%';
const day = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const list = s => s.extras?.fixedIncome || [];
const own = r => r.__scope !== 'public';
const opt = (obj, sel) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
const field = (name, label, val = '', extra = '') => `<label>${label}<input name="${name}" value="${esc(val)}" ${extra}></label>`;
const help = t => `<small class="fi-help">${t}</small>`;
const KIND_LABEL = { interest: 'Liquidazione interessi', capital: 'Rimborso del capitale', renewal: 'Rinnovo automatico', capitalized: 'Interessi capitalizzati' };

export function credited(s, inst) { return fi.creditedMap(s.transactions, inst.id); }
export function statusOf(s, inst, today = d.today()) { return fi.status(inst, today, credited(s, inst)); }

/* ---------- riepilogo per la panoramica del portafoglio ---------- */
export function overviewCard(s) {
  const rows = list(s); if (!rows.length) return '';
  const t = fi.totals(s, d.today());
  return `<article class="panel fi-overview"><div class="inv-section-title"><div><h3>Rendimento programmato</h3><p class="muted">${rows.length} strumenti · calcolo automatico alla data di oggi</p></div><button class="secondary" data-inv-tab="fixed">Apri →</button></div>
  <div class="fi-mini-grid"><div><small>Nel patrimonio netto</small><b>${eur(t.worth)}</b></div><div><small>Interessi netti maturati (teorici)</small><b>${eur(t.accrued)}</b></div><div><small>Disponibili da accreditare</small><b>${eur(t.pending)}</b></div></div></article>`;
}

/* ---------- scheda di uno strumento ---------- */
function chart(inst, today) {
  const pts = fi.projection(inst, today);
  if (pts.length < 2) return '';
  const W = 640, H = 170, P = { l: 0, r: 0, t: 10, b: 0 };
  const t0 = Date.parse(pts[0].date), t1 = Date.parse(pts.at(-1).date) || t0 + 1;
  const total = p => p.capital + p.interest;
  const vals = pts.flatMap(p => [p.capital, total(p)]);
  const lo = Math.min(...vals) * 0.995, hi = Math.max(...vals) * 1.002 || 1;
  const x = p => P.l + (Date.parse(p.date) - t0) / Math.max(1, t1 - t0) * (W - P.l - P.r);
  const y = v => P.t + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - P.t - P.b);
  const cut = pts.findIndex(p => p.estimate);
  const past = cut === -1 ? pts : pts.slice(0, Math.max(1, cut));
  const fut = cut === -1 ? [] : pts.slice(Math.max(0, cut - 1));
  const line = (arr, f) => arr.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(f(p)).toFixed(1)}`).join('');
  const area = arr => arr.length ? `${line(arr, p => p.capital)}L${x(arr.at(-1)).toFixed(1)},${H - P.b}L${x(arr[0]).toFixed(1)},${H - P.b}Z` : '';
  const todayPt = pts.find(p => p.today);
  return `<figure class="fi-chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Andamento del valore e degli interessi nel tempo">
   <path class="fi-area" d="${area(pts)}"/>
   <path class="fi-line-capital" vector-effect="non-scaling-stroke" d="${line(pts, p => p.capital)}"/>
   <path class="fi-line" vector-effect="non-scaling-stroke" d="${line(past, total)}"/>
   ${fut.length ? `<path class="fi-line fi-estimate" vector-effect="non-scaling-stroke" d="${line(fut, total)}"/>` : ''}
   ${todayPt ? `<line class="fi-today" vector-effect="non-scaling-stroke" x1="${x(todayPt).toFixed(1)}" x2="${x(todayPt).toFixed(1)}" y1="0" y2="${H - P.b}"/>` : ''}
  </svg><div class="fi-chart-axis"><span>${esc(day(pts[0].date))}</span>${todayPt ? `<span class="fi-axis-today" style="left:${Math.min(92, Math.max(8, x(todayPt) / W * 100)).toFixed(1)}%">Oggi</span>` : ''}<span>${esc(day(pts.at(-1).date))}</span></div>
  <div class="fi-chart-range"><span>Min ${eur(Math.round(lo))}</span><span>Max ${eur(Math.round(Math.max(...pts.map(total))))}</span></div>
  <figcaption><span><i class="fi-key"></i>Capitale più interessi netti</span><span><i class="fi-key fi-key-cap"></i>Capitale nello strumento</span>${fut.length ? '<span><i class="fi-key fi-key-est"></i>Stima futura</span>' : ''}</figcaption></figure>`;
}

function upcoming(inst, st, today) {
  const ev = st.schedule.events.filter(e => e.date > today && e.kind !== 'capitalized').slice(0, 6);
  if (!ev.length) return '<p class="muted">Nessuna scadenza futura.</p>';
  return `<ul class="fi-events">${ev.map(e => `<li><span class="fi-date">${day(e.date)}</span><span>${KIND_LABEL[e.kind]}${e.term > 0 ? ` · rinnovo ${e.term}` : ''}</span><b>${eur(e.amount)}</b><em class="${e.official ? 'fi-official' : 'fi-est'}">${e.official ? 'ufficiale' : 'stima'}</em></li>`).join('')}</ul>${st.schedule.events.filter(e => e.date > today && e.kind !== 'capitalized').length > 6 ? `<p class="muted">Altre scadenze fino al ${day(st.finalDate)}.</p>` : ''}`;
}

function creditsBlock(s, inst, st) {
  const acc = s.accounts.find(a => a.id === inst.account);
  const linked = s.transactions.filter(t => t.fi?.inst === inst.id && t.fi.kind !== 'funding').sort((a, b) => b.date.localeCompare(a.date));
  const candidates = s.transactions.filter(t => !t.fi && t.account === inst.account && t.amount > 0 && own(t));
  const pend = st.pending.map(e => {
    const near = candidates.filter(t => Math.abs(fi.daysBetween(e.date, t.date)) <= 45);
    return `<form class="fi-credit" data-fi-credit="${esc(inst.id)}" data-key="${esc(e.key)}">
      <div><b>${KIND_LABEL[e.kind]}</b><small>${day(e.date)} · previsto ${eur(e.amount)}</small></div>
      <label>Importo realmente ricevuto (€)<input name="actual" inputmode="decimal" value="${raw(e.amount)}" required></label>
      ${near.length ? `<label>Oppure collega un movimento già registrato<select name="link"><option value="">— Registra un nuovo movimento —</option>${near.map(t => `<option value="${esc(t.id)}">${esc(t.date)} · ${esc(t.description)} · ${d.money(t.amount)}</option>`).join('')}</select></label>` : ''}
      <button ${acc ? '' : 'disabled title="Associa prima un conto allo strumento"'}>${acc ? 'Registra sul conto ' + esc(acc.name) : 'Nessun conto associato'}</button>
      <p class="notice" role="alert"></p></form>`;
  }).join('');
  const done = linked.map(t => {
    const diff = t.amount - (t.fi.expected ?? t.amount);
    return `<li><span class="fi-date">${day(t.date)}</span><span>${t.fi.kind === 'capital' ? 'Rimborso capitale' : 'Interessi'} · previsto ${eur(t.fi.expected)}</span><b>${eur(t.amount)}</b><em class="${t.fi.reconciled ? 'fi-official' : 'fi-est'}">${t.fi.reconciled ? (diff ? 'riconciliato ' + (diff > 0 ? '+' : '') + d.money(diff) : 'riconciliato') : 'da verificare'}</em>${own(t) ? `<button type="button" class="secondary fi-small" data-fi-reconcile="${esc(t.id)}">Riconcilia</button>` : ''}</li>`;
  }).join('');
  return `<div class="fi-block"><h4>Interessi disponibili e accrediti</h4>
    ${st.pending.length ? `<p class="muted">Maturati e liquidati secondo il piano, non ancora registrati su un conto.</p>${pend}` : '<p class="muted">Nessun accredito in attesa.</p>'}
    ${done ? `<h4>Già incassati</h4><ul class="fi-events">${done}</ul>` : ''}</div>`;
}

function card(s, inst, today) {
  const st = statusOf(s, inst, today);
  const acc = s.accounts.find(a => a.id === inst.account);
  const state = !st.started ? ['Da iniziare', 'fi-wait'] : st.closed ? ['Concluso', 'fi-done'] : ['In corso', 'fi-live'];
  const official = st.officialMaturity;
  const termInfo = st.termEnd ? `<div class="fi-progress" style="--p:${(st.termProgress * 100).toFixed(1)}%"><div class="fi-progress-bar"><i></i></div><div class="fi-progress-labels"><span>${day(st.termStart)}</span><b>${st.closed ? 'Scaduto' : st.daysToMaturity + ' giorni alla scadenza'}</b><span>${day(st.termEnd)}</span></div></div>` : `<p class="muted">Senza scadenza · liquidazione ${esc(fi.FREQUENCIES[inst.frequency].toLowerCase())}</p>`;
  const rateNow = fi.rateAt(inst, today);
  return `<article class="panel fi-card" data-fi-card="${esc(inst.id)}">
  <header class="fi-card-head"><div><span class="inv-kicker">${esc(fi.KINDS[inst.kind])}${inst.issuer ? ' · ' + esc(inst.issuer) : ''}</span><h3>${esc(inst.name)}</h3><p class="muted">Tasso lordo ${pct(rateNow)} · tassazione ${pct(inst.taxRate, 1)} · ${inst.interest === 'compound' ? 'interesse composto' : 'interesse semplice'}${acc ? ' · conto ' + esc(acc.name) : ''}</p></div><span class="fi-state ${state[1]}">${state[0]}</span></header>
  ${termInfo}
  <div class="fi-grid">
    <div class="fi-hero-num"><small>Valore teorico oggi</small><strong>${eur(st.theoretical)}</strong><span>Capitale ${eur(st.capitalNow || (st.closed ? 0 : inst.capital))} + interessi netti maturati</span></div>
    <div class="fi-hero-num"><small>Riscattabile oggi</small><strong>${st.redeemable == null ? 'Vincolato' : eur(st.redeemable)}</strong><span>${esc(fi.EARLY[inst.early])}</span></div>
    <div class="fi-hero-num"><small>Valore netto a scadenza</small><strong>${st.maturityValue == null ? '—' : eur(st.maturityValue)}</strong><span class="${official ? 'fi-official' : 'fi-est'}">${official ? 'Valore ufficiale dell’intermediario' : st.maturityValue == null ? 'Strumento senza scadenza' : 'Calcolato, da verificare'}</span></div>
  </div>
  <dl class="fi-facts">
    <div><dt>Interessi lordi maturati</dt><dd>${eur(st.accruedGross)}</dd></div>
    <div><dt>Interessi netti maturati (teorici)</dt><dd>${eur(st.accruedNet)}</dd></div>
    ${st.accruedStamp ? `<div><dt>Bollo maturato</dt><dd>${eur(st.accruedStamp)}</dd></div>` : ''}
    <div><dt>Disponibili, da accreditare</dt><dd>${eur(st.pendingInterest)}</dd></div>
    <div><dt>Già incassati</dt><dd>${eur(st.receivedInterest)}</dd></div>
    ${st.capitalizedTotal ? `<div><dt>Capitalizzati nello strumento</dt><dd>${eur(st.capitalizedTotal)}</dd></div>` : ''}
    <div><dt>Rendimento netto maturato</dt><dd>${pct(st.yieldPct, 3)}</dd></div>
    <div><dt>Rendimento netto annuo del termine</dt><dd>${pct(st.netAnnual)}</dd></div>
    ${st.finalDate ? `<div><dt>Scadenza finale${st.renewalsLeft ? ` (${st.renewalsLeft} rinnovi residui)` : ''}</dt><dd>${day(st.finalDate)} · ${st.daysToFinal} giorni</dd></div>` : ''}
    ${st.finalCapital != null ? `<div><dt>Incasso alla scadenza finale <em class="fi-est">stima</em></dt><dd>${eur(st.finalCapital)}</dd></div>` : ''}
    <div><dt>Interessi netti futuri <em class="fi-est">stima</em></dt><dd>${eur(st.futureNet)}</dd></div>
  </dl>
  ${chart(inst, today)}
  <details class="fi-more"><summary>Scadenze, accrediti e parametri</summary>
    <div class="fi-block"><h4>Prossime scadenze</h4>${upcoming(inst, st, today)}</div>
    ${creditsBlock(s, inst, st)}
    <div class="fi-block"><h4>Parametri</h4><dl class="fi-facts fi-params">
      <div><dt>Capitale iniziale</dt><dd>${eur(inst.capital)}</dd></div><div><dt>Sottoscrizione</dt><dd>${day(inst.start)}</dd></div>
      <div><dt>Prima scadenza</dt><dd>${inst.maturity ? day(inst.maturity) : 'Nessuna'}</dd></div><div><dt>Liquidazione</dt><dd>${esc(fi.FREQUENCIES[inst.frequency])}</dd></div>
      <div><dt>Base di calcolo</dt><dd>${esc(fi.BASES[inst.basis])}</dd></div><div><dt>A scadenza</dt><dd>${esc(fi.RENEWAL[inst.renewal])}</dd></div>
      <div><dt>Bollo</dt><dd>${inst.stampMode === 'pct' ? pct(inst.stampValue) + ' annuo' : inst.stampMode === 'fixed' ? d.money(Math.round(inst.stampValue * 10000)) + ' annui' : 'Nessuno'}</dd></div>
      <div><dt>Accredito automatico</dt><dd>${inst.autoCredit ? 'Attivo' : 'Manuale'}</dd></div>
      ${(inst.rates || []).map(r => `<div><dt>Tasso dal ${day(r.from)}${r.note ? ' · ' + esc(r.note) : ''}</dt><dd>${pct(r.rate)}</dd></div>`).join('')}
    </dl>${inst.note ? `<p class="muted">${esc(inst.note)}</p>` : ''}</div>
  </details>
  ${own(inst) ? `<div class="inv-actions fi-actions"><button class="secondary" data-fi-edit="${esc(inst.id)}">Modifica</button><button class="secondary" data-fi-rate="${esc(inst.id)}">Aggiorna tasso</button><button class="secondary" data-fi-delete="${esc(inst.id)}">Elimina</button></div>` : '<p class="muted">Voce del profilo principale, in sola lettura.</p>'}
  </article>`;
}

function calendarList(s, today) {
  const end = fi.addMonths(today, 12);
  const ev = fi.eventsBetween(s, today, end).filter(e => e.kind !== 'renewal' || true);
  if (!ev.length) return '<p class="muted">Nessuna scadenza nei prossimi 12 mesi.</p>';
  const months = new Map();
  for (const e of ev) { const k = e.date.slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(e); }
  return `<div class="fi-calendar">${[...months].map(([m, rows]) => `<div class="fi-cal-month"><h4>${new Date(m + '-15T12:00:00').toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })}</h4><ul class="fi-events">${rows.map(e => `<li><span class="fi-date">${day(e.date)}</span><span>${esc(e.name)} · ${esc(e.label)}</span><b>${e.kind === 'renewal' ? '' : eur(e.amount)}</b><em class="${e.official ? 'fi-official' : 'fi-est'}">${e.official ? 'ufficiale' : 'stima'}</em></li>`).join('')}</ul></div>`).join('')}</div>`;
}

export function fixedTab(s) {
  const rows = list(s), today = d.today(), t = fi.totals(s, today);
  const received = rows.reduce((n, inst) => n + statusOf(s, inst, today).receivedInterest, 0);
  return `<section class="panel fi-head"><div class="inv-section-title"><div><h3>Strumenti a rendimento programmato</h3><p class="muted">Buoni fruttiferi, conti deposito, vincolati, obbligazioni a tasso fisso e libretti. Valori calcolati alla data di oggi (${day(today)}).</p></div><button data-fi-add>＋ Nuovo strumento</button></div>
  ${rows.length ? `<div class="inv-overview inv-mini">
    <div class="inv-kpi"><small>Nel patrimonio netto</small><strong>${eur(t.worth)}</strong><span>Valore riscattabile oggi; capitale per gli strumenti vincolati</span></div>
    <div class="inv-kpi"><small>Interessi netti maturati</small><strong>${eur(t.accrued)}</strong><span>Teorici: si incassano solo alla liquidazione</span></div>
    <div class="inv-kpi"><small>Disponibili da accreditare</small><strong>${eur(t.pending)}</strong><span>Liquidati e non ancora registrati su un conto</span></div>
    <div class="inv-kpi"><small>Interessi già incassati</small><strong>${eur(received)}</strong><span>Movimenti collegati agli strumenti</span></div>
  </div>` : '<div class="inv-empty"><h3>Nessuno strumento a rendimento programmato</h3><p>Inserisci un buono, un conto deposito o un’obbligazione: interessi, scadenze e valore si aggiornano da soli ogni giorno.</p><button data-fi-add>Aggiungi il primo strumento</button></div>'}
  </section>
  ${rows.map(inst => card(s, inst, today)).join('')}
  ${rows.length ? `<section class="panel"><div class="inv-section-title"><div><h3>Calendario delle scadenze</h3><p class="muted">Prossimi 12 mesi · le cifre future sono stime finché l’intermediario non le conferma</p></div></div>${calendarList(s, today)}</section>` : ''}
  <p class="inv-disclaimer muted">Le proiezioni dei rinnovi usano il tasso in vigore oggi o l’ultimo aggiornamento inserito: sono stime, non condizioni garantite. Gli strumenti a rendimento programmato entrano nel patrimonio netto; gli accrediti sui conti sono collegati allo strumento, così nessun importo viene contato due volte.</p>`;
}

/* ---------- modulo di inserimento ---------- */
export function instrumentForm(s, inst, prefill = {}) {
  const v = inst ? { ...inst, capital: raw(inst.capital), officialNet: raw(inst.officialNet), stampValue: String(inst.stampValue ?? '').replace('.', ','), rate: String(inst.rate).replace('.', ','), taxRate: String(inst.taxRate).replace('.', ','), earlyRate: inst.earlyRate == null ? '' : String(inst.earlyRate).replace('.', ',') } : { kind: 'bfp', start: d.today(), ...fi.PRESETS.bfp, rate: '', renewals: '0', autoCredit: true, ...prefill };
  const accounts = s.accounts.filter(a => !a.archived);
  const replaceable = [...(s.assets || []).filter(own).map(a => [`asset:${a.id}`, `Attività · ${a.name} · ${d.money(a.amount)}`]), ...(s.portfolio || []).filter(own).map(r => [`position:${r.id}`, `Posizione manuale · ${r.name} · ${d.money(r.amount)}`])];
  const num = x => String(x ?? '').replace('.', ',');
  return `<form class="inv-form fi-form" data-fi-form="${inst ? esc(inst.id) : ''}">
  <label class="inv-wide">Tipo di strumento<select name="kind">${opt(fi.KINDS, v.kind)}</select></label>
  ${field('name', 'Nome', v.name || '', 'maxlength="120" placeholder="Es. Buono 6 mesi"')}
  ${field('issuer', 'Intermediario', v.issuer || '', 'maxlength="80" placeholder="Es. Poste Italiane"')}
  ${field('capital', 'Capitale iniziale (€)', v.capital || '', 'required inputmode="decimal"')}
  ${field('rate', 'Tasso di interesse lordo annuo (%)', num(v.rate), 'required inputmode="decimal" placeholder="Es. 1,75"')}
  ${field('start', 'Data di sottoscrizione', v.start || '', 'type="date" required')}
  ${field('maturity', 'Data di scadenza', v.maturity || '', 'type="date"')}
  <label>Frequenza di liquidazione<select name="frequency">${opt(fi.FREQUENCIES, v.frequency)}</select></label>
  <label>Interesse<select name="interest"><option value="simple" ${v.interest === 'simple' ? 'selected' : ''}>Semplice (interessi pagati a ogni liquidazione)</option><option value="compound" ${v.interest === 'compound' ? 'selected' : ''}>Composto (interessi capitalizzati)</option></select></label>
  <label>Base di calcolo<select name="basis">${opt(fi.BASES, v.basis)}</select></label>
  ${field('taxRate', 'Aliquota fiscale sugli interessi (%)', num(v.taxRate), 'required inputmode="decimal"')}
  <label>Imposta di bollo<select name="stampMode"><option value="none" ${v.stampMode === 'none' ? 'selected' : ''}>Nessuna / esente</option><option value="pct" ${v.stampMode === 'pct' ? 'selected' : ''}>Percentuale annua sul capitale</option><option value="fixed" ${v.stampMode === 'fixed' ? 'selected' : ''}>Importo fisso annuo</option></select></label>
  ${field('stampValue', 'Bollo (% annuo o € annui)', num(v.stampValue), 'inputmode="decimal"')}
  <label>A scadenza<select name="renewal">${opt(fi.RENEWAL, v.renewal)}</select></label>
  ${field('renewals', 'Rinnovi residui dopo questa scadenza', v.renewals ?? '0', 'inputmode="numeric"')}
  <label>Rimborso anticipato<select name="early">${opt(fi.EARLY, v.early)}</select></label>
  ${field('earlyRate', 'Tasso lordo in caso di rimborso anticipato (%)', v.earlyRate || '', 'inputmode="decimal"')}
  <label class="inv-wide">Valore netto ufficiale a scadenza (€, facoltativo)<input name="officialNet" inputmode="decimal" value="${esc(v.officialNet || '')}" placeholder="Es. 13.905,20">${help('Se l’intermediario indica il valore netto a scadenza, Finance OS usa quel valore per il primo termine e ricalibra gli interessi maturati.')}</label>
  <label>Conto associato<select name="account"><option value="">Nessun conto</option>${accounts.map(a => `<option value="${esc(a.id)}" ${a.id === v.account ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
  <label class="fi-check"><input type="checkbox" name="autoCredit" ${v.autoCredit ? 'checked' : ''}> Registra in automatico gli interessi liquidati sul conto associato</label>
  ${inst ? '' : `<fieldset class="inv-wide fi-funding"><legend>Il capitale versato</legend>
    <label class="fi-check"><input type="radio" name="funding" value="already" checked> È già uscito dal conto nei movimenti registrati</label>
    <label class="fi-check"><input type="radio" name="funding" value="record"> Registra ora l’uscita dal conto associato, alla data di sottoscrizione</label>
    <label class="fi-check"><input type="radio" name="funding" value="external"> Non proviene da un conto gestito in Finance OS</label></fieldset>
  ${replaceable.length ? `<label class="inv-wide">Questo strumento era già registrato come<select name="replace"><option value="">Non era registrato</option>${replaceable.map(([k, n]) => `<option value="${esc(k)}" ${prefill.replace === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>${help('La voce scelta viene sostituita da questo strumento, così non è contata due volte nel patrimonio.')}</label>` : ''}`}
  <label class="inv-wide">Note<input name="note" maxlength="400" value="${esc(v.note || '')}" placeholder="Condizioni di rimborso anticipato, codice del buono…"></label>
  <p class="muted inv-wide">La data di scadenza può restare vuota solo per libretti e conti deposito liberi. I rinnovi successivi sono calcolati al tasso attuale: sono stime, aggiornabili con “Aggiorna tasso”.</p>
  <button>${inst ? 'Salva modifiche' : 'Aggiungi strumento'}</button><p class="notice inv-wide" role="alert"></p></form>`;
}

// Aggiorna i valori proposti quando cambia il tipo di strumento (solo in inserimento).
function wireForm(form, isNew) {
  const q = n => form.elements[n];
  const sync = () => {
    q('earlyRate').closest('label').hidden = q('early').value !== 'reduced';
    q('stampValue').closest('label').hidden = q('stampMode').value === 'none';
    q('renewals').closest('label').hidden = q('renewal').value === 'none';
  };
  if (isNew) q('kind').addEventListener('change', () => {
    const p = fi.PRESETS[q('kind').value];
    for (const [k, val] of Object.entries(p)) if (q(k)) q(k).value = String(val).replace('.', ',');
    if (!q('name').value.trim()) q('name').placeholder = fi.KINDS[q('kind').value];
    sync();
  });
  for (const n of ['early', 'stampMode', 'renewal']) q(n).addEventListener('change', sync);
  sync();
}

/* ---------- azioni ---------- */
export function wireFixed(area, s, change, dialog) {
  const find = id => list(s).find(x => x.id === id && own(x));
  const open = (inst, prefill) => {
    const el = dialog(inst ? 'Modifica strumento' : 'Nuovo investimento', (inst ? '' : modeSwitch('auto')) + instrumentForm(s, inst, prefill), v => change(inst ? 'Modifica strumento a rendimento' : 'Nuovo strumento a rendimento', data => {
      data.extras ??= {}; data.extras.fixedIncome ??= [];
      if (inst) {
        const i = data.extras.fixedIncome.findIndex(x => x.id === inst.id); if (i < 0) throw Error('Strumento non modificabile.');
        data.extras.fixedIncome[i] = fi.createInstrument(v, inst.id, data.extras.fixedIncome[i]);
        return;
      }
      const id = d.uid(), row = fi.createInstrument(v, id);
      row.created = d.today();
      if ((row.autoCredit || v.funding === 'record') && !row.account) throw Error('Scegli il conto associato.');
      if (v.funding === 'record') {
        const tx = { id: d.uid(), account: row.account, amount: -row.capital, date: row.start, description: 'Sottoscrizione · ' + row.name, kind: 'Investment', category: 'Investimenti', status: 'Confirmed', fi: { inst: id, key: `${id}|${row.start}|funding`, kind: 'funding', expected: -row.capital, reconciled: true } };
        data.transactions.push(tx); row.fundingTx = tx.id;
      }
      if (v.replace) {
        const [type, rid] = String(v.replace).split(':');
        const key = type === 'asset' ? 'assets' : type === 'position' ? 'portfolio' : null;
        if (!key || !data[key].some(x => x.id === rid)) throw Error('Voce da sostituire non trovata.');
        data[key] = data[key].filter(x => x.id !== rid);
      }
      data.extras.fixedIncome.push(row);
    }));
    wireForm(el.querySelector('form'), !inst);
    el.querySelector('[data-mode="manual"]')?.addEventListener('click', () => { el.close(); area.querySelector('[data-inv-add-manual]')?.click(); });
    return el;
  };
  const rateDialog = inst => {
    const el = dialog('Aggiorna tasso', `<form class="inv-form">${field('from', 'In vigore dal', inst.maturity && inst.maturity > d.today() ? inst.maturity : d.today(), 'type="date" required')}${field('rate', 'Nuovo tasso lordo annuo (%)', String(fi.rateAt(inst, d.today())).replace('.', ','), 'required inputmode="decimal"')}<label class="inv-wide">Nota<input name="note" maxlength="120" placeholder="Es. condizioni del rinnovo di febbraio"></label><p class="muted inv-wide">Il tasso vale per i periodi e i rinnovi che iniziano da questa data. I periodi già iniziati non cambiano.</p>${(inst.rates || []).length ? `<div class="inv-wide"><h4>Variazioni registrate</h4><ul class="fi-events">${inst.rates.map(r => `<li><span class="fi-date">${day(r.from)}</span><span>${esc(r.note || 'Variazione')}</span><b>${pct(r.rate)}</b><button type="button" class="secondary fi-small" data-fi-rate-remove="${esc(r.from)}">Rimuovi</button></li>`).join('')}</ul></div>` : ''}<button>Salva tasso</button><p class="notice inv-wide" role="alert"></p></form>`, v => change('Aggiornamento tasso', data => { const row = data.extras.fixedIncome.find(x => x.id === inst.id); if (!row) throw Error('Strumento non trovato.'); fi.addRateChange(row, v.from, v.rate, v.note) }));
    el.querySelectorAll('[data-fi-rate-remove]').forEach(b => b.onclick = async () => { try { await change('Rimozione variazione di tasso', data => { const row = data.extras.fixedIncome.find(x => x.id === inst.id); row.rates = (row.rates || []).filter(r => r.from !== b.dataset.fiRateRemove) }); el.close() } catch (err) { el.querySelector('.notice').textContent = err.message } });
  };
  const reconcile = tx => {
    dialog('Riconcilia accredito', `<form class="inv-form"><p class="inv-wide">${esc(tx.description)} · ${esc(tx.date)}<br><span class="muted">Previsto ${d.money(tx.fi.expected)}</span></p>${field('actual', 'Importo realmente ricevuto (€)', raw(tx.amount), 'required inputmode="decimal"')}${field('date', 'Data valuta', tx.date, 'type="date" required')}<button>Conferma importo</button><p class="notice inv-wide" role="alert"></p></form>`, v => change('Riconciliazione accredito', data => { const t = data.transactions.find(x => x.id === tx.id); if (!t) throw Error('Movimento non trovato.'); const n = d.minor(v.actual); if (n <= 0) throw Error('Importo non valido.'); t.amount = n; t.date = v.date; t.fi = { ...t.fi, reconciled: true } }));
  };
  area.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-fi-add')) open(null);
    else if (b.dataset.fiEdit) { const inst = find(b.dataset.fiEdit); if (inst) open(inst); }
    else if (b.dataset.fiRate) { const inst = find(b.dataset.fiRate); if (inst) rateDialog(inst); }
    else if (b.dataset.fiReconcile) { const tx = s.transactions.find(t => t.id === b.dataset.fiReconcile && own(t)); if (tx) reconcile(tx); }
    else if (b.dataset.fiDelete) {
      const inst = find(b.dataset.fiDelete); if (!inst) return;
      if (!confirm(`Eliminare “${inst.name}”? I movimenti già registrati sui conti restano.`)) return;
      change('Eliminazione strumento a rendimento', data => { data.extras.fixedIncome = data.extras.fixedIncome.filter(x => x.id !== inst.id) }).catch(err => alert(err.message));
    }
  });
  area.querySelectorAll('[data-fi-credit]').forEach(f => f.onsubmit = async e => {
    e.preventDefault(); const btn = f.querySelector('button'); btn.disabled = true;
    try {
      const inst = find(f.dataset.fiCredit); if (!inst) throw Error('Strumento non modificabile.');
      const v = Object.fromEntries(new FormData(f)), actual = d.minor(v.actual);
      if (actual <= 0) throw Error('Importo non valido.');
      await change('Accredito strumento a rendimento', data => {
        const row = data.extras.fixedIncome.find(x => x.id === inst.id);
        const st = fi.status(row, d.today(), fi.creditedMap(data.transactions, row.id));
        const ev = st.pending.find(x => x.key === f.dataset.key);
        if (!ev) throw Error('Accredito già registrato.');
        if (v.link) {
          const t = data.transactions.find(x => x.id === v.link);
          if (!t || t.fi) throw Error('Movimento non collegabile.');
          t.fi = { inst: row.id, key: ev.key, expected: ev.amount, kind: ev.kind, reconciled: true };
          return;
        }
        if (!data.accounts.some(a => a.id === row.account)) throw Error('Associa un conto allo strumento.');
        const tx = fi.creditTransaction(row, ev, d.uid());
        tx.amount = actual; tx.fi.reconciled = true;
        data.transactions.push(tx);
      });
    } catch (err) { f.querySelector('.notice').textContent = err.message; btn.disabled = false; }
  });
  return { open };
}

export const modeSwitch = active => `<div class="fi-mode" role="group" aria-label="Tipo di valutazione"><button type="button" class="${active === 'manual' ? '' : 'secondary'}" data-mode="manual" aria-pressed="${active === 'manual'}">Valutazione manuale</button><button type="button" class="${active === 'auto' ? '' : 'secondary'}" data-mode="auto" aria-pressed="${active === 'auto'}">Rendimento automatico</button></div>`;

// Accrediti automatici: eseguiti all'apertura dell'app, una volta al giorno per profilo.
export function autoCreditPlan(state, today = d.today()) {
  return fi.dueCredits(state, today).filter(x => x.inst.autoCredit && own(x.inst));
}
export function applyAutoCredits(data, today = d.today()) {
  let n = 0;
  for (const { inst, e } of fi.dueCredits(data, today)) {
    if (!inst.autoCredit) continue;
    if (data.transactions.some(t => t.fi?.key === e.key)) continue;
    data.transactions.push(fi.creditTransaction(inst, e, d.uid())); n++;
  }
  return n;
}
