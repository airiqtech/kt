/* Payment ledger widget. Rules mirror lenden origin/staging (56e7951):
   keys          cmd/services/ledger/writer.go SourceKeyForCharge, SourceKeyForRefund, SourceKeyForTransaction, SourceKeyForDepositIncentive
   claim + repeat cmd/services/paymentmode/loan/loan.go Pay (claim key before debit), refuseRepeatedChargeAmount (4102)
   refund repeat cmd/services/payment/service.go creditRefund, sameRefund (4000)
   cash fee      cmd/services/deposit/cash_slabs.go cashCreditedPaisa (fee + 18% GST taken out), incentive on deposit.Amount
   recall        cmd/services/deposit/repository.go RecallDeposit (debits the credited amount) + incentive/TDS reversals
   PNR fill      cmd/db/sql/queries/ledger.sql FillBookingParticulars (only lines without "PNR ")
   read          cmd/services/ledger/service.go Statement, openingEntry, openingBalance, toEntryResponse, applyIncentiveTDS
                 cmd/db/sql/queries/ledger.sql ListLedgerEntries (paired TDS hidden), SumLedgerEntriesByDirection */

KT.registerWidget("ledgerPassbook", function (el, cfg, KT) {
  const { rs, inline } = KT;
  const PAGE = 4;
  const FEE = 10000, GST = Math.round(FEE * 18 / 100); // example slab fee ₹100, GST 18%
  const INC_PCT = 0.5, TDS_PCT = 2; // example rates
  const START = () => ({
    rows: [{ id: 1, type: "OPENING", amount: 0, bal: -4000000, refid: "", key: "single-account-opening:AQAG1", text: "Opening balance after single-account migration" }],
    nextId: 2, nextBooking: 101, nextAmd: 501, nextDep: 305, nextTx: 9001,
    last: null, deposits: [], log: [], filter: "ALL", page: 1,
  });
  let st = START();

  const bal = () => st.rows[st.rows.length - 1].bal;
  const byKey = (k) => st.rows.find((r) => r.key === k);
  const say = (text, why, bad) => st.log.unshift({ text, why, bad });
  const P = (rupees) => Math.round(rupees * 100);
  const R = (paisa) => rs(paisa / 100);
  function write(line) {
    if (line.key && byKey(line.key)) return null; // ON CONFLICT (source_key) DO NOTHING
    const row = { id: st.nextId++, ...line, bal: bal() + line.amount };
    st.rows.push(row);
    return row;
  }

  const A = {
    book(amt) {
      const b = "AIOR" + st.nextBooking++;
      const key = "charge:" + b;
      const row = write({ type: "BOOKING", amount: -P(amt), refid: b, key, text: "A. Mehra, DEL-BOM, 17 Dec 2026, 6E 5038" });
      st.last = { kind: "charge", key, paisa: P(amt), ref: b };
      say(`BOOKING ${b}: −${rs(amt)}, balance ${R(row.bal)}`, "Key claimed first, then the debit, then balance filled in. The sentence has the route but no PNR yet. (loan.go Pay; payment/service.go recordCreditDebit)");
    },
    ticket() {
      const r = [...st.rows].reverse().find((x) => (x.type === "BOOKING" || x.type === "BNPL") && !x.text.includes("PNR "));
      if (!r) return say("No booking line is waiting for a PNR", "Lines that already name a PNR are left alone. (ledger.sql FillBookingParticulars)", true);
      r.text += ", PNR " + ["G96YJZ", "K7Q2PM", "T3XW8N", "B5LRD4"][r.id % 4];
      say(`Ticket issued for ${r.refid}: sentence now names the PNR`, "Only particulars change; amount and balance stay as written. (POST /internal/ledger/booking-particulars)");
    },
    amend(amt) {
      const b = [...st.rows].reverse().find((x) => x.type === "BOOKING");
      if (!b) return say("Book something first", "An amendment needs a booking.", true);
      const a = "AMD" + st.nextAmd++;
      const key = "charge:" + a;
      const row = write({ type: "AMENDMENT", amount: -P(amt), refid: a, key, text: `A. Mehra, DEL-BOM, 17 Dec 2026, booking ${b.refid}` });
      st.last = { kind: "charge", key, paisa: P(amt), ref: a };
      say(`AMENDMENT ${a}: −${rs(amt)}, balance ${R(row.bal)}`, "refid is the amendment id; the booking id stays in the sentence. (ledger/types.go ReferenceIDFor; particulars.go DescribeAmendmentLine)");
    },
    refund(amt) {
      const b = [...st.rows].reverse().find((x) => x.type === "BOOKING");
      if (!b) return say("Book something first", "A refund names a booking.", true);
      const a = "AMD" + st.nextAmd++;
      const key = `refund:${a}:cancellation`;
      const row = write({ type: "REFUND", amount: P(amt), refid: a, key, text: `Cancellation, A. Mehra, DEL-BOM, 17 Dec 2026, booking ${b.refid}` });
      st.last = { kind: "refund", key, paisa: P(amt), ref: a };
      say(`REFUND ${a}: +${rs(amt)}, balance ${R(row.bal)}`, "Key is the document plus the reason. Refunds never pay bills. (writer.go SourceKeyForRefund; statement_apply.go paysBills)");
    },
    retry(amt) {
      const l = st.last;
      if (!l) return say("Nothing to retry yet", "Book, amend or refund first.", true);
      const first = byKey(l.key);
      if (P(amt) === l.paisa) {
        return say(`Retry of ${l.ref} with ${rs(amt)}: success, no new line`, `Key ${l.key} already exists with the same amount, so the first result is returned and no money moves. (${l.kind === "charge" ? "loan.go payResultFromLedger" : "service.go sameRefund"})`);
      }
      const code = l.kind === "charge" ? "4102 InvalidAmount" : "4000 InvalidRequest";
      say(`Retry of ${l.ref} with ${rs(amt)}: refused, ${code}`, `Key ${l.key} already recorded ${R(Math.abs(first.amount))}. Same key, different amount is refused and rolled back. (${l.kind === "charge" ? "loan.go refuseRepeatedChargeAmount" : "service.go sameRefund"})`, true);
    },
    deposit(amt, cash, incentive) {
      const ref = st.nextDep++;
      const tx = st.nextTx++;
      const gross = P(amt);
      let credited = gross, text = "NEFT received, UTR 0705202652, Axis Bank";
      if (cash) {
        if (FEE + GST > gross) return say(`Cash deposit of ${rs(amt)} refused`, "The fee and GST are more than the deposit: 4102. (cash_slabs.go cashCreditedPaisa)", true);
        credited = gross - FEE - GST;
        text = `CASH received. Amount ${R(gross)}, AIRIQ fee ${R(FEE)}, GST ${R(GST)}, credited ${R(credited)}`;
      }
      const row = write({ type: "DEPOSIT", amount: credited, refid: String(ref), key: "txn:" + tx, text });
      const dep = { ref, credited, recalled: false, inc: null };
      let extra = "";
      if (incentive) {
        const inc = Math.round(gross * INC_PCT / 100), tds = Math.round(inc * TDS_PCT / 100);
        write({ type: "DEPOSIT_INCENTIVE", amount: inc, refid: String(ref), key: `deposit-incentive:${ref}:incentive`, text: `Incentive ${INC_PCT}% on deposit of ₹${(gross / 100).toFixed(2)}` });
        write({ type: "TDS", amount: -tds, refid: String(ref), key: `deposit-incentive:${ref}:tds`, text: `TDS ${TDS_PCT}% on the incentive` });
        dep.inc = { inc, tds };
        extra = `; incentive +${R(inc)} and TDS −${R(tds)} (two stored lines, one statement row)`;
      }
      st.deposits.push(dep);
      say(`DEPOSIT AIDP${String(ref).padStart(6, "0")}: +${R(credited)}${extra}`, `${cash ? "Cash: credited = amount − fee − GST. " : ""}The incentive is worked out on the amount handed over. The DEPOSIT line pays open bills in the same transaction. (deposit/repository.go ApproveDeposit; incentive.go)`);
    },
    recall() {
      const d = [...st.deposits].reverse().find((x) => !x.recalled);
      if (!d) return say("Nothing to recall: no deposit yet", "Make a deposit first.", true);
      d.recalled = true;
      write({ type: "RECALL", amount: -d.credited, refid: String(d.ref), key: "txn:" + st.nextTx++, text: "Amount taken back: transfer reversed" });
      let extra = "";
      if (d.inc) {
        write({ type: "DEPOSIT_INCENTIVE", amount: -d.inc.inc, refid: String(d.ref), key: `deposit-incentive:${d.ref}:incentive-reversal`, text: "Incentive taken back" });
        write({ type: "TDS", amount: d.inc.tds, refid: String(d.ref), key: `deposit-incentive:${d.ref}:tds-reversal`, text: "TDS returned" });
        extra = "; incentive taken back, TDS returned";
      }
      say(`RECALL of ${d.ref}: −${R(d.credited)}${extra}`, "Debits what the deposit credited (after any cash fee), even past the limit, and marks the line over-limit. (repository.go RecallDeposit, GetDepositApprovalCredit)");
    },
  };

  /* ---- read side: what POST /ledger returns ---- */
  function statement() {
    const types = st.filter === "ALL" ? null : [st.filter];
    const pass = (r) => !types || types.includes(r.type);
    // A TDS line is hidden when its incentive is in the same filter (ledger.sql ListLedgerEntries).
    const hidden = (r) => {
      if (r.type !== "TDS") return false;
      const k = r.key.endsWith(":tds-reversal") ? r.key.replace(/:tds-reversal$/, ":incentive-reversal") : r.key.replace(/:tds$/, ":incentive");
      const inc = byKey(k);
      return !!inc && pass(inc);
    };
    const listed = st.rows.filter((r) => pass(r) && !hidden(r));
    const pages = Math.max(1, Math.ceil(listed.length / PAGE));
    if (st.page > pages) st.page = pages;
    const rows = listed.slice((st.page - 1) * PAGE, st.page * PAGE);
    const out = [];
    if (rows.length && rows[0].type !== "OPENING") {
      out.push({ id: "", type: "OPENING", ref: "", text: "Opening Balance", debit: 0, credit: 0, bal: rows[0].bal - rows[0].amount, synth: true });
    }
    for (const r of rows) {
      const e = { id: r.id, type: r.type, ref: /^\d+$/.test(r.refid) ? "AIDP" + r.refid.padStart(6, "0") : r.refid, text: r.text, debit: r.amount < 0 ? -r.amount : 0, credit: r.amount > 0 ? r.amount : 0, bal: r.bal };
      if (r.type === "DEPOSIT_INCENTIVE") {
        const tk = r.key.endsWith(":incentive-reversal") ? r.key.replace(/:incentive-reversal$/, ":tds-reversal") : r.key.replace(/:incentive$/, ":tds");
        const t = byKey(tk);
        if (t) {
          if (t.amount < 0) e.debit = -t.amount; else e.credit = t.amount;
          e.text += ", " + t.text;
          e.bal = (t.id > r.id ? t : r).bal;
        }
      }
      out.push(e);
    }
    let credit = 0, debit = 0; // sums use the filter on every stored line, TDS included
    st.rows.filter(pass).forEach((r) => { if (r.amount > 0) credit += r.amount; else debit += -r.amount; });
    return { out, total: listed.length, pages, credit, debit };
  }

  const types = ["ALL", "BOOKING", "AMENDMENT", "REFUND", "DEPOSIT", "DEPOSIT_INCENTIVE", "TDS", "RECALL", "OPENING"];
  el.innerHTML = `<h3 style="margin-top:0">Passbook</h3>
  <div class="kt-hint">Starts with the migration's stored OPENING line at −₹40,000. Amounts in ₹.</div>
  <div class="kt-btns" style="margin-top:8px">
    <div style="width:130px"><label>Amount (₹)</label><input class="amt" type="number" value="12500" step="500" min="1"></div>
    <button class="pri" data-a="book">Book</button>
    <button data-a="ticket">Ticket issued (add PNR)</button>
    <button data-a="amend">Amendment charge</button>
    <button data-a="refund">Refund (cancellation)</button>
    <button data-a="retry">Retry last charge/refund with this amount</button>
  </div>
  <div class="kt-btns">
    <button data-a="deposit">Approve deposit</button>
    <label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="cash"> cash (₹100 fee + GST)</label>
    <label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="inc"> earns incentive (${INC_PCT}%, TDS ${TDS_PCT}%: examples)</label>
    <button data-a="recall">Recall last deposit</button>
    <button data-a="reset">⟲ Reset</button>
  </div>
  <div class="kt-cards"></div>
  <h4>Stored rows <span class="kt-hint">(ledger_entries, paisa)</span></h4>
  <div class="stored" style="overflow:auto"></div>
  <h4>Statement <span class="kt-hint">(POST /ledger, rupees, ${PAGE} rows a page)</span></h4>
  <div class="kt-btns"><div style="width:190px"><label>Type filter</label><select class="flt">${types.map((t) => `<option>${t}</option>`).join("")}</select></div>
    <button data-p="-1">◀ Page</button><span class="pg kt-hint"></span><button data-p="1">Page ▶</button></div>
  <div class="stmt" style="overflow:auto"></div>
  <div class="kt-log"></div>`;

  const amtEl = el.querySelector(".amt");
  el.querySelectorAll("button[data-a]").forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.a, amt = Math.round((Number(amtEl.value) || 0) * 100) / 100;
    if (a === "reset") { st = START(); render(); return; }
    if (["book", "amend", "refund", "retry", "deposit"].includes(a) && amt <= 0) { say("Enter an amount above 0", "A zero amount is refused on every line except OPENING. (writer.go toInsertParams)", true); render(); return; }
    if (a === "deposit") A.deposit(amt, el.querySelector(".cash").checked, el.querySelector(".inc").checked);
    else A[a](amt);
    render();
  }));
  el.querySelector(".flt").addEventListener("change", (e) => { st.filter = e.target.value; st.page = 1; render(); });
  el.querySelectorAll("button[data-p]").forEach((b) => b.addEventListener("click", () => { st.page = Math.max(1, st.page + Number(b.dataset.p)); render(); }));

  function render() {
    const s = statement();
    el.querySelector(".kt-cards").innerHTML = [
      ["Balance now", R(bal()), bal() < 0 ? "bad" : "ok"],
      ["Stored lines", String(st.rows.length), ""],
      ["Window credit", R(s.credit), "ok"],
      ["Window debit", R(s.debit), "bad"],
      ["Net", R(s.credit - s.debit), ""],
    ].map(([k, v, c]) => `<div class="c ${c}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");

    el.querySelector(".stored").innerHTML = `<table><tr><th>id</th><th>entry_type</th><th>amount</th><th>balance_after</th><th>refid</th><th>source_key</th></tr>${
      st.rows.map((r) => `<tr><td>${r.id}</td><td><code>${r.type}</code></td><td style="text-align:right">${r.amount}</td><td style="text-align:right">${r.bal}</td><td>${r.refid || "—"}</td><td><code>${r.key}</code></td></tr>`).join("")}</table>`;

    el.querySelector(".pg").textContent = `page ${st.page} of ${s.pages} · counts.total ${s.total}`;
    el.querySelector(".stmt").innerHTML = `<table><tr><th>id</th><th>Type</th><th>Reference</th><th>Particulars</th><th>Debit</th><th>Credit</th><th>Running balance</th></tr>${
      s.out.map((e) => `<tr${e.synth ? ' style="font-style:italic"' : ""}><td>${e.id || "—"}</td><td>${e.type}</td><td>${e.ref || "—"}</td><td>${KT.esc(e.text)}${e.synth ? ' <span class="kt-hint">(synthesized: no id)</span>' : ""}</td><td style="text-align:right">${e.debit ? R(e.debit) : "—"}</td><td style="text-align:right">${e.credit ? R(e.credit) : "—"}</td><td style="text-align:right">${R(e.bal)}</td></tr>`).join("") || '<tr><td colspan="7" class="kt-hint">No lines for this filter.</td></tr>'}</table>`;

    el.querySelector(".kt-log").innerHTML = st.log.slice(0, 12).map((l) => `<div class="${l.bad ? "bad" : ""}">${inline(l.text)}${l.why ? `<span class="why">${inline(l.why)}</span>` : ""}</div>`).join("") || '<div class="kt-hint">Each action and the rule behind it appears here.</div>';
  }
  render();
});
