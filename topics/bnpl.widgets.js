/* BNPL widgets. Rules mirror origin/staging:
   due date     udaan cmd/services/rules/bnpl/bnplutils.go CalculatePaymentDueDate, applicableBucket,
                ApplicableCancellationCharge
   job days     aarakshan cmd/services/bnplcron/runner.go RunOnce (UTC calendar days), parseDueDayUTC
   due-today    aarakshan cmd/services/order/bnpl_due_today.go (IST calendar day, aag clock.DayWindow)
   first pay    lenden cmd/services/payment/service.go PayForBooking (isBnplOpted), refuseBnplWithLimit
   part pay     lenden PayForBooking (isBnplRemaining), confirmBnplPartPayment; aarakshan applyBnplPayment
   due charge   aarakshan bnplcron handleDueToday → CollectBnplDue → lenden /internal/charge (BNPL, no over-limit)
   overdue      aarakshan bnplcron handleOverdue → cancel, BNPL_CANCEL over limit, SettleBnplRemaining(0)
   temp credit  lenden cmd/services/credit/extra_bnpl.go refuseBnplTempCredit */

KT.registerWidget("bnplDueDate", function (el, cfg, KT) {
  const { inline } = KT;
  const H = 3600 * 1000, D = 24 * H, IST = 5.5 * H;
  // Fare-rule cancellation slabs: window before departure and the charge inside it.
  const PRESETS = {
    two: { label: "Two slabs: more than 72 h ₹3,000 · 72 h to 4 h ₹3,500", slabs: [
      { fromValue: 365, fromUnit: "D", toValue: 72, toUnit: "H", amount: 3000 },
      { fromValue: 72, fromUnit: "H", toValue: 4, toUnit: "H", amount: 3500 }] },
    one: { label: "One slab: 30 days to 0 h ₹2,500", slabs: [
      { fromValue: 30, fromUnit: "D", toValue: 0, toUnit: "H", amount: 2500 }] },
    far: { label: "One slab that opens later: 7 days to 2 days ₹1,800", slabs: [
      { fromValue: 7, fromUnit: "D", toValue: 2, toUnit: "D", amount: 1800 }] },
    none: { label: "No fare rule matched (no slabs)", slabs: [] },
  };
  const unitMs = (v, u) => {
    u = String(u).toUpperCase();
    if (["H", "HR", "HRS", "HOUR", "HOURS"].includes(u)) return v * H;
    if (["D", "DAY", "DAYS"].includes(u)) return v * D;
    if (["M", "MIN", "MINUTE", "MINUTES"].includes(u)) return v * 60000;
    return null;
  };
  // applicableBucket: least-restrictive slab not fully passed; boundary = its far edge if not yet open, else its near edge.
  function bucket(dep, book, slabs) {
    if (!dep || !slabs.length) return null;
    const hrs = (dep - book) / H;
    if (hrs < 0) return null;
    let best = null;
    for (const s of slabs) {
      const f = unitMs(s.fromValue, s.fromUnit), t = unitMs(s.toValue, s.toUnit);
      if (f == null || t == null) continue;
      let fromH = f / H, toH = t / H;
      if (fromH < toH) [fromH, toH] = [toH, fromH];
      if (hrs < toH) continue; // slab fully passed
      if (!best || fromH > best.fromH) best = { fromH, toH, amount: s.amount };
    }
    if (!best) return null;
    const opened = hrs <= best.fromH;
    const bh = opened ? best.toH : best.fromH;
    return { boundary: dep - bh * H, amount: best.amount, opened, ...best };
  }
  const istStr = (ms) => {
    const d = new Date(ms + IST);
    return d.toISOString().slice(0, 16).replace("T", " ") + " IST";
  };
  const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
  const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
  const addDays = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * D).toISOString().slice(0, 10);
  const fromLocal = (v) => Date.parse(v + ":00Z") - IST; // input is IST wall time

  const now = new Date(Date.now() + IST);
  const pad = (n) => String(n).padStart(2, "0");
  const fmtIn = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  const bookDef = fmtIn(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 11, 0)));
  const depDef = fmtIn(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 20, 9, 30)));

  el.innerHTML = `<h3 style="margin-top:0">When is the rest due?</h3>
  <div class="kt-hint">Times are IST. udaan works out the due date at search and review; aarakshan stores it on the booking as an RFC3339 UTC time.</div>
  <div class="kt-btns" style="margin-top:8px">
    <div style="width:190px"><label>Booked at</label><input class="bk" type="datetime-local" value="${bookDef}"></div>
    <div style="width:190px"><label>Departs at</label><input class="dp" type="datetime-local" value="${depDef}"></div>
    <div style="width:110px"><label>Buffer (h)</label><input class="bf" type="number" value="24" min="0" step="1"></div>
    <div style="width:130px"><label>Max credit days</label><input class="mc" type="number" value="15" min="0" step="1"></div>
    <div style="width:330px"><label>Fare-rule cancellation slabs</label><select class="sl">${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join("")}</select></div>
  </div>
  <div class="kt-cards" style="margin-top:12px"></div>
  <div class="out"></div>`;

  function render() {
    const book = fromLocal(el.querySelector(".bk").value);
    const dep = fromLocal(el.querySelector(".dp").value);
    const buf = Math.max(0, Number(el.querySelector(".bf").value) || 0);
    const mcd = Math.max(0, Math.round(Number(el.querySelector(".mc").value) || 0));
    const slabs = PRESETS[el.querySelector(".sl").value].slabs;
    const lines = [];
    const cands = [];
    if (mcd > 0) { cands.push({ t: book + mcd * D, why: `booking + ${mcd} max credit days` }); }
    const b = bucket(dep, book, slabs);
    if (b) {
      cands.push({ t: b.boundary - buf * H, why: `${b.opened ? "inside" : "before"} the slab ${b.fromH}h–${b.toH}h: its ${b.opened ? "near" : "far"} edge (${b.opened ? b.toH : b.fromH}h before departure) − ${buf}h buffer` });
    } else {
      lines.push(["No applicable slab", slabs.length ? "Every slab has fully passed at booking time, so only max credit days counts. (bnplutils.go applicableBucket)" : "No fare rule, so only max credit days counts."]);
    }
    let due = null;
    if (cands.length) {
      due = cands.reduce((a, c) => (c.t < a.t ? c : a));
      cands.forEach((c) => lines.push([`Candidate: ${istStr(c.t)}`, c.why + (c === due ? " ← the earlier one wins" : "")]));
    }
    const ok = due && due.t > book;
    const cards = [
      ["Due (IST)", ok ? istStr(due.t).replace(" IST", "") : "none", ok ? "ok" : "bad"],
      ["Stored (UTC)", ok ? new Date(due.t).toISOString().slice(0, 19) + "Z" : "—", ""],
      ["Cancel charge", b ? "₹" + b.amount.toLocaleString("en-IN") : "₹0", ""],
      ["IST due day", ok ? istDay(due.t) : "—", ""],
      ["Job's due day (UTC)", ok ? utcDay(due.t) : "—", ok && istDay(due.t) !== utcDay(due.t) ? "bad" : ""],
      ["Hours to departure", ((dep - book) / H).toFixed(1), ""],
    ];
    el.querySelector(".kt-cards").innerHTML = cards.map(([k, v, c]) => `<div class="c ${c}"><div class="k">${k}</div><div class="v" style="font-size:15px">${v}</div></div>`).join("");
    let html = "";
    if (!ok) {
      html += `<div class="kt-log"><div class="bad">No BNPL due date: ${due ? "it would not be after the booking time" : "no candidate"}.<span class="why">CalculatePaymentDueDate returns false, so the fare carries no paymentduedate. (bnplutils.go:57)</span></div></div>`;
    } else {
      const jd = utcDay(due.t);
      const rows = [
        [addDays(jd, -3), "T-3 reminder (SMS)", "runner.go: dueDay == today+3"],
        [addDays(jd, -1), "T-1 reminder (email + SMS)", "dueDay == today+1"],
        [jd, "Collect what remains (BNPL line, cannot go over the limit)", "dueDay == today → handleDueToday"],
        [addDays(jd, 1), "If still unpaid: cancel the booking, charge the cancellation charge over the limit (BNPL_CANCEL), close the remainder", "dueDay < today → handleOverdue"],
      ];
      html += `<table style="margin-top:6px"><tr><th>UTC day the job sees</th><th>What the job would do</th><th>Rule</th></tr>${rows.map((r) => `<tr><td><b>${r[0]}</b></td><td>${inline(r[1])}</td><td><code>${r[2]}</code></td></tr>`).join("")}</table>`;
      if (istDay(due.t) !== jd) html += `<div class="kt-callout docs" style="margin-top:8px"><span class="lbl">IST ≠ UTC</span>This due time is before 05:30 IST, so it falls on the <b>previous</b> UTC day. The job (UTC days) collects a day earlier than the header's “due today” (IST days) shows it.</div>`;
      html += `<div class="kt-callout" style="margin-top:8px"><b>On staging the job is not registered</b> (aarakshan <code>e222d68d</code>, 26 Oct 2026). Nothing in this table happens until it is switched back on.</div>`;
    }
    html += `<div class="kt-log">${lines.map((l) => `<div>${inline(l[0])}<span class="why">${inline(l[1])}</span></div>`).join("")}</div>`;
    el.querySelector(".out").innerHTML = html;
  }
  el.querySelectorAll("input,select").forEach((i) => i.addEventListener("input", render));
  render();
});

KT.registerWidget("bnplPlayground", function (el, cfg, KT) {
  const { rs, inline } = KT;
  const START = () => ({
    balance: 8000, limit: 0, temp: 0, flagged: true, jobOn: false,
    fare: 20000, first: 5000, cancelCharge: 3000,
    bk: null, // { status, remaining, paidParts, dueFailed, final }
    log: [],
  });
  let st = START(), prev = null;
  const available = () => Math.max(0, st.balance + st.limit + st.temp);
  const say = (text, why, bad) => st.log.unshift({ text, why, bad });

  const A = {
    book() {
      if (st.bk && st.bk.status !== "CANCELLED") return say("One booking at a time here", "Reset to start again.", true);
      if (st.limit + st.temp > 0) return say("BNPL not offered", `Limit in force is ${rs(st.limit + st.temp)}. aarakshan leaves BNPL off the order (bnplOfferable); lenden would refuse with 4345 “BNPL is not available while a credit limit or temporary credit is in force”. (refuseBnplWithLimit)`, true);
      if (st.first > available()) return say(`First payment ${rs(st.first)} refused: balance short`, `Available is ${rs(available())}; the first payment must fit. Error 20021 BalanceShort. (PayForBooking → Pay)`, true);
      st.balance -= st.first;
      st.bk = { status: "SUCCESS", remaining: st.fare - st.first, paid: [st.first], dueFailed: false, final: false };
      say(`Booked with BNPL: ${rs(st.first)} paid now, ${rs(st.fare - st.first)} remaining`, "lenden charges order.bnpl.firstpayment from the account (one ACCOUNT mode only, no gateway). Ledger line type BNPL. aarakshan sets isbnplopted and firstpaymentdate. (PayForBooking isBnplOpted; recordBnplOpted)");
    },
    part(amt) {
      if (!st.bk || st.bk.status !== "SUCCESS" || st.bk.remaining <= 0) return say("Nothing to pay towards", "Book with BNPL first.", true);
      if (amt > st.bk.remaining) return say(`Payment of ${rs(amt)} refused`, `More than the ${rs(st.bk.remaining)} that remains. Error 4346. (confirmBnplPartPayment)`, true);
      if (amt > available()) return say(`Payment of ${rs(amt)} refused: balance short`, `Available ${rs(available())}. Error 20021.`, true);
      st.balance -= amt; st.bk.remaining -= amt; st.bk.paid.push(amt);
      if (st.bk.remaining === 0) st.bk.final = true;
      say(`Paid ${rs(amt)} towards the booking; ${rs(st.bk.remaining)} remains`, "isbnplremaining=true. lenden locks, re-reads the remainder, and has aarakshan take it off before the charge commits; any number of parts, any size. (applyBnplPayment)");
    },
    topup(amt) { st.balance += amt; say(`Top-up ${rs(amt)}`, "Money in is never refused. It does not pay BNPL by itself: only the job or a payment towards the booking does."); },
    temp() {
      if (st.flagged) return say("Temporary credit refused", "The agent is BNPL-applicable. Error 4342 “Temporary extra credit is not available to BNPL-applicable agents”. (extra_bnpl.go refuseBnplTempCredit)", true);
      st.temp = st.temp ? 0 : 20000;
      say(st.temp ? "Temporary credit ₹20,000 granted" : "Temporary credit ended", st.temp ? "Limit in force is now above 0: no new BNPL bookings." : "");
    },
    flag() { st.flagged = !st.flagged; say(`Staff ${st.flagged ? "set" : "cleared"} “BNPL Applicable” in karyalay`, st.flagged ? "pehchan users.metadata.isbnplapplicable. gaganyan shows BNPL only with this flag; lenden refuses temporary credit." : "gaganyan hides BNPL. The backend does not read this flag when offering or taking a BNPL payment (see Gotchas)."); },
    job() { st.jobOn = !st.jobOn; say(`Collection job ${st.jobOn ? "ON (as written)" : "OFF (staging today)"}`, st.jobOn ? "bnplcron Runner.RunOnce, as it was before e222d68d." : "Not registered since e222d68d (26 Oct 2026). bolt: “exist in code but are off”."); },
    due() {
      if (!st.bk || st.bk.status !== "SUCCESS" || st.bk.remaining <= 0) return say("Due date: nothing to collect", "No open BNPL booking.");
      if (!st.jobOn) return say("Due date passes: nothing happens", "The bnpl-collection job is not registered on staging, so no charge, no reminder, no cancel. The booking stays owing.", true);
      const amt = st.bk.remaining;
      if (amt > available()) { st.bk.dueFailed = true; return say(`Due-date charge of ${rs(amt)} failed`, `Available ${rs(available())}. The charge may not go over the limit. Booking not marked paid; bnpl_final_failed sent. (handleDueToday → CollectBnplDue)`, true); }
      st.balance -= amt; st.bk.paid.push(amt); st.bk.remaining = 0; st.bk.final = true;
      say(`Job collected ${rs(amt)}; booking fully paid`, "Charged under the key order + “:due” (a second run takes nothing), then remainingamount 0, finalpaymentdate stamped. Note: bnpl_final_paid is never sent (no caller).");
    },
    next() {
      if (!st.bk || st.bk.status !== "SUCCESS" || st.bk.remaining <= 0) return say("Next day: nothing overdue", "");
      if (!st.jobOn) return say("Next day: nothing happens", "Job off on staging. The booking stays SUCCESS with money owing, indefinitely.", true);
      st.bk.status = "CANCELLED";
      st.balance -= st.cancelCharge;
      const left = st.bk.remaining; st.bk.remaining = 0; st.bk.final = true;
      say(`Booking auto-cancelled; ${rs(st.cancelCharge)} cancellation charge taken (balance may go negative)`, `BNPL_CANCEL may go beyond the limit. Then settle-remaining with amount 0 writes off the ${rs(left)} remainder and stamps finalpaymentdate. The airline-cancellation refund is left out here (see Open questions). (handleOverdue)`);
    },
  };

  el.innerHTML = `<h3 style="margin-top:0">BNPL playground</h3>
  <div class="kt-hint">A cash agent (limit 0), flagged BNPL-applicable, ₹8,000 in the account. The fare is ₹20,000 with a ₹5,000 first payment and a ₹3,000 cancellation charge. Try paying in parts, then let the due date pass with the job on and off.</div>
  <div class="kt-cards"></div>
  <div class="bk"></div>
  <div class="kt-btns" style="margin-top:10px">
    <div style="width:140px"><label>Amount (₹)</label><input class="amt" type="number" value="2000" step="500" min="1"></div>
    <button class="pri" data-a="book">Book with BNPL</button>
    <button data-a="part">Pay towards booking</button>
    <button data-a="topup">Top up</button>
    <button data-a="due">Due date arrives</button>
    <button data-a="next">Next day</button>
    <button data-a="job">Job on / off</button>
    <button data-a="temp">Temp credit ₹20,000</button>
    <button data-a="flag">BNPL flag on / off</button>
    <button data-a="reset">⟲ Reset</button>
  </div>
  <div class="kt-log"></div>`;
  const amtEl = el.querySelector(".amt");
  el.querySelectorAll("button[data-a]").forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.a, amt = Math.round(Number(amtEl.value) || 0);
    if (a === "reset") { st = START(); prev = null; render(); return; }
    if (["part", "topup"].includes(a) && amt <= 0) { say("Enter an amount above 0", "", true); render(); return; }
    A[a](amt);
    render();
  }));

  function render() {
    const bk = st.bk;
    const cards = [
      ["Balance", rs(st.balance), st.balance < 0 ? "bad" : "ok"],
      ["Limit in force", rs(st.limit + st.temp), st.limit + st.temp > 0 ? "bad" : ""],
      ["Available", rs(available()), available() > 0 ? "ok" : "bad"],
      ["Remaining", bk ? rs(bk.remaining) : "—", bk && bk.remaining > 0 ? "bad" : "ok"],
      ["BNPL flag", st.flagged ? "ON" : "OFF", ""],
      ["Job", st.jobOn ? "ON" : "OFF", st.jobOn ? "ok" : "bad"],
    ];
    const cEl = el.querySelector(".kt-cards");
    cEl.innerHTML = cards.map(([k, v, c]) => `<div class="c ${c}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");
    if (prev) [...cEl.children].forEach((n, i) => { if (prev[i] !== cards[i][1]) n.classList.add("kt-flash"); });
    prev = cards.map((c) => c[1]);
    if (bk) {
      const paid = bk.paid.reduce((a, b) => a + b, 0);
      const pct = Math.round((Math.min(paid, st.fare) / st.fare) * 100);
      const pill = bk.status === "CANCELLED" ? '<span class="kt-pill OVERDUE">CANCELLED</span>' : bk.final ? '<span class="kt-pill PAID">FULLY SETTLED</span>' : bk.dueFailed ? '<span class="kt-pill OVERDUE">DUE · charge failed</span>' : '<span class="kt-pill UNPAID">DUE</span>';
      el.querySelector(".bk").innerHTML = `<table><tr><th>Booking</th><th>Fare</th><th>Paid (${bk.paid.length} payments)</th><th>Remaining</th><th>Progress</th><th>Status</th></tr>
        <tr><td><b>AIR…BNPL</b></td><td>${rs(st.fare)}</td><td>${rs(paid)}</td><td>${rs(bk.remaining)}</td><td><div class="kt-bar"><i style="width:${pct}%"></i></div></td><td>${pill}</td></tr></table>`;
    } else el.querySelector(".bk").innerHTML = "";
    el.querySelector(".kt-log").innerHTML = st.log.slice(0, 14).map((l) => `<div class="${l.bad ? "bad" : ""}">${inline(l.text)}${l.why ? `<span class="why">${inline(l.why)}</span>` : ""}</div>`).join("") || '<div class="kt-hint">Actions and the rule behind each appear here.</div>';
  }
  render();
});
