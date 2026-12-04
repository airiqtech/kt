/* Credit widgets. Rules mirror lenden origin/staging:
   pay        cmd/services/credit/account.go applyLoanDebit, math.go ApplyLoanDebit
   lock       cmd/services/credit/overdue.go EvaluateStatementLock (> ₹500 unpaid past lock time)
   money in   cmd/services/credit/statement_apply.go paysBills, applyInflow, reverseAppliedParts
   bill close cmd/services/credit/statement_close.go billedAtClose
   calendar   cmd/services/credit/cycle_calendar.go ruleFor, calendar.go (BSP remittance) */

KT.registerWidget("creditPlayground", function (el, cfg, KT) {
  const { h, rs, inline } = KT;
  const START = () => ({
    limit: 200000, temp: 0, balance: -130000, status: "ACTIVE", seq: 1, next: 2,
    bills: [{ id: "S1", billed: 100000, paid: 0, due: 100000, status: "OVERDUE", pastLock: true, parts: [] }],
    deposits: [], log: [],
  });
  let st = START(), prev = null;

  const openDue = () => st.bills.reduce((a, b) => a + Math.max(0, b.due), 0);
  const owed = () => Math.max(0, -st.balance);
  const available = () => Math.max(0, st.balance + st.limit + st.temp);
  const lockingBill = () => st.bills.find((b) => b.pastLock && b.due > 500);
  const say = (text, why, bad) => st.log.unshift({ text, why, bad });

  const A = {
    book(amt) {
      if (st.status === "BLOCKED") return say(`Booking of ${rs(amt)} refused: account is blocked`, "Error 4305 “Credit account is not active”. Block stops even the agent's own money. (account.go validateAccountActive)", true);
      const lb = lockingBill();
      if (lb) return say(`Booking of ${rs(amt)} refused: credit line locked`, `${lb.id} has ${rs(lb.due)} unpaid past its lock time; more than ₹500. Error 4110. (overdue.go EvaluateStatementLock)`, true);
      const av = available();
      if (amt > av) return say(`Booking of ${rs(amt)} refused: more than available`, `Available ${rs(av)} = balance ${rs(st.balance)} + limit ${rs(st.limit)} + temporary ${rs(st.temp)}. The whole amount must fit. (math.go ApplyLoanDebit)`, true);
      const own = Math.max(0, Math.min(amt, st.balance));
      st.balance -= amt;
      say(`Booked ${rs(amt)}: ${rs(own)} from own money, ${rs(amt - own)} borrowed`, "outstanding += amount, one ledger line. Prepaid is used first. (account.go applyLoanDebit)");
    },
    deposit(amt, kind = "Deposit") {
      st.balance += amt;
      let left = amt;
      const id = "L" + st.seq++;
      const used = [];
      for (const b of st.bills) {
        if (left <= 0) break;
        if (b.due <= 0) continue;
        const part = Math.min(left, b.due);
        b.paid += part; b.due -= part; left -= part;
        b.parts.push({ led: id, amt: part });
        if (b.due === 0) b.status = "PAID";
        used.push(`${rs(part)} → ${b.id}`);
      }
      st.deposits.push({ id, amt, recalled: false });
      say(`${kind} ${rs(amt)} in${used.length ? ": " + used.join(", ") : ""}${left > 0 ? `; ${rs(left)} not needed by any bill` : ""}`,
        "Real money pays open bills oldest first; what is left lowers what is owed or becomes advance. (statement_apply.go applyInflow)");
    },
    refund(amt) {
      st.balance += amt;
      say(`Refund ${rs(amt)} in: balance up, no bill touched`, "Only DEPOSIT and TOPUP pay bills since #280 (15 Nov). A refund lowers the running cycle through the balance. (statement_apply.go paysBills)");
    },
    recall() {
      const d = [...st.deposits].reverse().find((x) => !x.recalled);
      if (!d) return say("Nothing to recall: no deposit yet", "Make a deposit first.", true);
      d.recalled = true;
      st.balance -= d.amt;
      const back = [];
      for (const b of st.bills) {
        if (b.due <= 0 || b.status === "PAID") continue;
        const part = b.parts.filter((p) => p.led === d.id).reduce((a, p) => a + p.amt, 0);
        if (!part) continue;
        b.paid -= part; b.due += part; b.parts = b.parts.filter((p) => p.led !== d.id);
        back.push(`${b.id} +${rs(part)}`);
      }
      const kept = st.bills.filter((b) => b.status === "PAID" && b.parts.some((p) => p.led === d.id)).map((b) => b.id);
      say(`Deposit ${d.id} of ${rs(d.amt)} recalled${back.length ? ": " + back.join(", ") : ""}${kept.length ? `; ${kept.join(", ")} stays PAID` : ""}`,
        "Allowed even beyond the limit. Parts are reversed only on bills still open; a fully paid bill stays paid. (statement_apply.go reverseAppliedParts; the 13 Oct plan said otherwise)");
    },
    close() {
      const od = openDue(), ow = owed();
      const billed = Math.max(0, ow - od);
      const id = "S" + st.next++;
      st.bills.push({ id, billed, paid: 0, due: billed, status: billed > 0 ? "UNPAID" : "PAID", pastLock: false, parts: [] });
      say(`Cycle closed: ${id} billed ${rs(billed)}`, `Billed = owed ${rs(ow)} − older bills' due ${rs(od)}, never below 0. Billed never changes afterwards. (statement_close.go billedAtClose)`);
    },
    pass() {
      let n = 0;
      st.bills.forEach((b) => { if (b.due > 0 && !b.pastLock) { b.pastLock = true; b.status = "OVERDUE"; n++; } });
      const lb = lockingBill();
      say(n ? `Time passes: ${n} bill(s) now past 12:00 IST the day after due` : "Time passes: no unpaid bill to age",
        lb ? `${lb.id} has ${rs(lb.due)} unpaid (> ₹500): the account is now locked. (overdue.go LockAt)` : "No bill has more than ₹500 unpaid past its lock time: not locked.", !!lb);
    },
    temp(amt) { st.temp += amt; say(`Temporary credit ${rs(amt)} approved`, "Available rises at once. Nothing is written to the ledger. (limit_in_force.go)"); },
    expire() { const t = st.temp; st.temp = 0; say(`Temporary credit ${rs(t)} ended`, "Nothing is written: it simply stops counting. The expiry cron only sends an email. (SumActiveExtraCredit)"); },
    block() { st.status = st.status === "BLOCKED" ? "ACTIVE" : "BLOCKED"; say(st.status === "BLOCKED" ? "Finance blocked the account" : "Finance unblocked the account", st.status === "BLOCKED" ? "Payments stop, even from advance. Money in still works. (account.go Block)" : "Back to ACTIVE. (account.go Unblock)"); },
    setLimit(amt) { st.limit = Math.max(0, amt); say(`Limit set to ${rs(st.limit)}`, st.limit > 0 ? "pehchan category becomes CREDIT in the same action." : "Category becomes CASH_NON_DI; dues stay. Allowed while owing. (account.go setLimit)"); },
  };

  el.innerHTML = `<h3 style="margin-top:0">Account playground</h3>
  <div class="kt-hint">Starts as: limit ₹2,00,000; bill S1 of ₹1,00,000 is overdue and past its lock time; ₹30,000 borrowed in the running cycle. Try a deposit, then book.</div>
  <div class="kt-cards"></div>
  <div class="bills"></div>
  <div class="kt-btns" style="margin-top:10px">
    <div style="width:150px"><label>Amount (₹)</label><input class="amt" type="number" value="50000" step="1000" min="1"></div>
    <button class="pri" data-a="book">Book</button>
    <button data-a="deposit">Deposit / top-up</button>
    <button data-a="refund">Refund</button>
    <button data-a="recall">Recall last deposit</button>
    <button data-a="close">Close cycle</button>
    <button data-a="pass">Time passes the due date</button>
    <button data-a="temp">Grant temp credit</button>
    <button data-a="expire">Temp credit ends</button>
    <button data-a="block">Block / unblock</button>
    <button data-a="setLimit">Set limit</button>
    <button data-a="reset">⟲ Reset</button>
  </div>
  <div class="kt-log"></div>`;
  const amtEl = el.querySelector(".amt");
  el.querySelectorAll("button[data-a]").forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.a, amt = Math.round(Number(amtEl.value) || 0);
    if (a === "reset") { st = START(); prev = null; render(); return; }
    if (["book", "deposit", "refund", "temp"].includes(a) && amt <= 0) { say("Enter an amount above 0", "", true); render(); return; }
    A[a](amt);
    render();
  }));

  function render() {
    const lb = lockingBill(), av = available();
    const cards = [
      ["Balance", rs(st.balance), st.balance < 0 ? "bad" : "ok"],
      ["Limit", rs(st.limit), ""],
      ["Temporary", rs(st.temp), ""],
      ["Available", rs(av), av > 0 ? "ok" : "bad"],
      ["Status", st.status, st.status === "BLOCKED" ? "bad" : ""],
      ["Lock", lb ? "LOCKED by " + lb.id : "not locked", lb ? "bad" : "ok"],
    ];
    const cEl = el.querySelector(".kt-cards");
    cEl.innerHTML = cards.map(([k, v, c]) => `<div class="c ${c}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");
    if (prev) [...cEl.children].forEach((n, i) => { if (prev[i] !== cards[i][1]) { n.classList.add("kt-flash"); } });
    prev = cards.map((c) => c[1]);
    const unbilled = Math.max(0, owed() - openDue());
    const rows = st.bills.map((b) => {
      const pct = b.billed ? Math.round((b.paid / b.billed) * 100) : 100;
      return `<tr><td><b>${b.id}</b></td><td>${rs(b.billed)}</td><td>${rs(b.paid)}</td><td>${rs(b.due)}</td><td><div class="kt-bar"><i style="width:${pct}%"></i></div></td><td><span class="kt-pill ${b.status}">${b.status}</span>${b.pastLock && b.due > 0 ? ' <span class="kt-pill OVERDUE">past lock time</span>' : ""}</td></tr>`;
    }).join("");
    el.querySelector(".bills").innerHTML = `<table><tr><th>Bill</th><th>Billed</th><th>Paid</th><th>Due</th><th>Paid so far</th><th>Status</th></tr>${rows}
      <tr><td><b>Running cycle</b></td><td colspan="2" class="kt-hint">not billed yet</td><td>${rs(unbilled)}</td><td></td><td><span class="kt-pill ACTIVE">ACTIVE</span></td></tr></table>`;
    el.querySelector(".kt-log").innerHTML = st.log.slice(0, 14).map((l) => `<div class="${l.bad ? "bad" : ""}">${inline(l.text)}${l.why ? `<span class="why">${inline(l.why)}</span>` : ""}</div>`).join("") || '<div class="kt-hint">Actions and the rule behind each appear here.</div>';
  }
  render();
});

KT.registerWidget("cycleCalendar", function (el, cfg, KT) {
  const { h } = KT;
  const DAY = 86400000;
  const U = (y, m, d) => new Date(Date.UTC(y, m, d));
  const add = (d, n) => new Date(d.getTime() + n * DAY);
  const key = (d) => d.toISOString().slice(0, 10);
  const fmt = (d) => d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  function cycleOf(d, t) {
    const y = d.getUTCFullYear(), m = d.getUTCMonth(), dd = d.getUTCDate();
    if (t === "BSP" || t === "BSP/3") {
      const last = U(y, m + 1, 0).getUTCDate();
      const b = [[1, 7], [8, 15], [16, 22], [23, last]].find((r) => dd >= r[0] && dd <= r[1]);
      const s = U(y, m, b[0]), e = U(y, m, b[1]);
      return { s, e, due: add(e, t === "BSP" ? 5 : 3) };
    }
    if (t === "7/3") { const wd = (d.getUTCDay() + 6) % 7; const s = add(d, -wd), e = add(s, 6); return { s, e, due: add(e, 3) }; }
    return { s: d, e: d, due: add(d, t === "1/2" ? 2 : 5) };
  }
  const today = new Date(); let sel = U(today.getFullYear(), today.getMonth(), today.getDate());
  let type = "BSP";
  el.innerHTML = `<h3 style="margin-top:0">Cycle calendar</h3>
    <div class="kt-btns"><div style="width:150px"><label>Cycle type</label><select class="ct"><option>BSP</option><option>BSP/3</option><option>7/3</option><option>1/2</option><option>1/5</option></select></div>
    <button class="prev">◀ Month</button><button class="next">Month ▶</button><span class="kt-hint mon" style="font-weight:600;font-size:15px;margin-left:8px"></span></div>
    <div class="kt-cal"></div><div class="info kt-card" style="margin-top:10px"></div>
    <div class="kt-hint">Click any day. Shaded bands are cycles. BSP due here uses the 5-day fallback; with the IATA remittance calendar loaded, lenden uses 2 days before the remittance day.</div>`;
  const cal = el.querySelector(".kt-cal");
  el.querySelector(".ct").addEventListener("change", (e) => { type = e.target.value; draw(); });
  let view = U(sel.getUTCFullYear(), sel.getUTCMonth(), 1);
  el.querySelector(".prev").addEventListener("click", () => { view = U(view.getUTCFullYear(), view.getUTCMonth() - 1, 1); draw(); });
  el.querySelector(".next").addEventListener("click", () => { view = U(view.getUTCFullYear(), view.getUTCMonth() + 1, 1); draw(); });
  function draw() {
    el.querySelector(".mon").textContent = view.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
    const first = add(view, -((view.getUTCDay() + 6) % 7));
    const c = cycleOf(sel, type), lock = add(c.due, 1);
    const starts = []; let html = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="h">${d}</div>`).join("");
    for (let i = 0; i < 42; i++) {
      const d = add(first, i), cy = cycleOf(d, type), sk = key(cy.s);
      if (!starts.includes(sk)) starts.push(sk);
      const band = "c" + (starts.indexOf(sk) % 2);
      const inC = d >= c.s && d <= c.e;
      let tags = "";
      if (key(d) === key(c.due)) tags += '<span class="t due">DUE 23:59</span>';
      if (key(d) === key(lock)) tags += '<span class="t lock">LOCK 12:00</span>';
      html += `<div class="d ${band} ${d.getUTCMonth() !== view.getUTCMonth() ? "out" : ""} ${key(d) === key(sel) ? "sel" : ""} ${inC ? "inc" : ""}" data-d="${key(d)}">${d.getUTCDate()}${tags}</div>`;
    }
    cal.innerHTML = html;
    cal.querySelectorAll(".d").forEach((n) => n.addEventListener("click", () => { const [y, m, dd] = n.dataset.d.split("-").map(Number); sel = U(y, m - 1, dd); draw(); }));
    el.querySelector(".info").innerHTML = `<b>${fmt(sel)}</b> is in the <b>${type}</b> cycle ${fmt(c.s)} 00:00 → ${fmt(c.e)} 23:59:59 IST.<br>
      Bill written on the first touch after the cycle ends (or the next <code>credit-refresh</code>).<br>
      Due <b>${fmt(c.due)} 23:59:59</b>. Locks at <b>${fmt(lock)} 12:00 IST</b> if more than ₹500 is still unpaid.`;
  }
  draw();
});
