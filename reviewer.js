/* Shared screen for the Manager and Finance web apps.
   Page sets window.ROLE = 'manager' | 'finance' before loading this file. */
(function () {
  const R = window.ROLE, IS_M = R === 'manager';
  document.documentElement.setAttribute('data-role', R);
  const LABEL = IS_M ? 'Manager' : 'Finance';
  const esc = CF.esc;
  let view = 'pending', openId = null, q = '', doneF = 'all';
  let act = { decision: 'approve', amount: '', comment: '' };       // manager decision draft
  let fin = { checklist: {}, glCode: '', costCenter: '', comment: '' }; // finance verification draft
  let pay = { date: '', method: 'Bank transfer', ref: '', note: '' };   // finance payment draft

  const me = () => CF.user(CF.session(R));
  const curStep = (c) => c.steps[c.current];
  const isPendingForMe = (c, u) => c.employeeId !== u.id && (IS_M ? c.status === 'in_approval' : c.status === 'finance') && curStep(c) && curStep(c).approverId === u.id;
  const touchedByMe = (c, u) => c.steps.some((s) => s.by === u.id) || c.history.some((h) => h.by === u.name && h.role === LABEL && !/^Submitted/.test(h.action));
  const myScope = (c, u) => c.employeeId !== u.id && (IS_M ? c.steps.some((s) => s.kind === 'approval' && s.approverId === u.id) : c.steps.some((s) => s.kind === 'finance' && s.approverId === u.id));

  function paint() {
    const root = document.getElementById('root'), u = me();
    if (!u) { root.innerHTML = login(); return; }
    const pend = CF.db.claims.filter((c) => isPendingForMe(c, u));
    const done = CF.db.claims.filter((c) => touchedByMe(c, u) && !isPendingForMe(c, u));
    const all = CF.db.claims.filter((c) => myScope(c, u));
    const toPay = all.filter((c) => c.status === 'posted' && !CF.isPaid(c));
    // finance "Completed" = Reviewed + Paid in one tab; posted-but-unpaid claims live only in To pay
    const completed = IS_M ? [] : CF.db.claims.filter((c) => !isPendingForMe(c, u) && !(c.status === 'posted' && !CF.isPaid(c)) &&
      (touchedByMe(c, u) || (myScope(c, u) && CF.isPaid(c))));
    const DONE_F = { all: () => true, paid: (c) => CF.isPaid(c), revision: (c) => c.status === 'revision', rejected: (c) => c.status === 'rejected' };
    let main;
    if (view === 'pending') main = list(pend, u, IS_M ? 'Pending approval' : 'Pending verification',
      IS_M ? 'Claims routed to you by the approval workflow.' : 'Manager-approved claims. Verify documents, GL code and cost center, then post to Tigg.', true);
    else if (view === 'done') main = list(done, u, 'Reviewed by me', 'Claims you approved, partially approved, rejected or sent back.');
    else if (view === 'topay') main = list(toPay, u, 'To pay', 'Posted to Tigg but not paid yet. Open a claim and mark it paid once the money has gone out.');
    else if (view === 'completed') main = list(completed.filter(DONE_F[doneF]), u, 'Completed', 'Claims you have finished: paid, sent back or rejected.', false,
      '<div class="seg" role="group" aria-label="Filter completed claims" style="margin-bottom:14px">' +
        [['all', 'All'], ['paid', 'Paid'], ['revision', 'Sent back'], ['rejected', 'Rejected']].map((f) =>
          '<button type="button" class="' + (doneF === f[0] ? 'seg-on' : '') + '" aria-pressed="' + (doneF === f[0]) + '" onclick="XR.doneF(\'' + f[0] + '\')">' + f[1] + ' <span style="opacity:.75">' + completed.filter(DONE_F[f[0]]).length + '</span></button>').join('') +
      '</div>');
    else if (view === 'all') main = list(all, u, 'All claims', IS_M ? 'Every claim where you are an approver.' : 'Every claim that comes to you for finance verification.');
    else main = team(u);
    root.innerHTML =
      '<div class="app"><aside class="side">' +
        '<div class="brand"><i>X</i>Xpense <span class="chip chip-gray" style="font-size:11px">' + LABEL + '</span></div>' +
        nav('pending', IS_M ? 'Pending approval' : 'Pending verification', pend.length) +
        (IS_M ? nav('done', 'Reviewed', done.length) : nav('topay', 'To pay', toPay.length) + nav('completed', 'Completed', completed.length)) +
        nav('all', 'All claims', all.length) +
        nav('team', IS_M ? 'My team' : 'My managers') +
        '<div class="who"><div class="av">' + CF.initials(u.name) + '</div><div style="min-width:0;flex:1"><div style="font-weight:600;font-size:13px">' + esc(u.name) + '</div><div class="sub" style="font-size:12px">' + esc(u.title || LABEL) + '</div>' +
        '<button class="link" onclick="CF.session(\'' + R + '\', null);XR.paint()">Sign out</button></div></div>' +
      '</aside><main class="main">' + main + '</main></div>' +
      (openId ? drawer(u) : '');
    const s = document.getElementById('q'); if (s && document.activeElement !== s && q) { s.focus(); s.setSelectionRange(q.length, q.length); }
  }
  function nav(k, t, n) {
    return '<button class="nav ' + (view === k ? 'nav-on' : '') + '" onclick="XR.view(\'' + k + '\')">' + t + (n != null ? '<span class="cnt">' + n + '</span>' : '') + '</button>';
  }

  function login() {
    const opts = CF.byRole(R).map((x) => '<option value="' + x.id + '">' + esc(x.name) + ' — ' + esc(x.title || '') + '</option>').join('');
    return '<div class="login"><div class="lbox"><div class="brand" style="padding:0 0 6px"><i>X</i>Xpense</div>' +
      '<h1 class="h1" style="font-size:20px">' + LABEL + ' sign in</h1><div class="sub" style="margin-bottom:20px">Prototype — pick a user.</div>' +
      '<div class="field"><label class="lbl" for="who">' + LABEL + '</label><select class="inp" id="who">' + opts + '</select></div>' +
      '<button class="btn btn-primary btn-block" onclick="CF.session(\'' + R + '\', document.getElementById(\'who\').value);XR.paint()">Sign in</button></div></div>';
  }

  function list(rows, u, title, desc, showKpis, filterBar) {
    const ql = q.toLowerCase();
    const shown = rows.filter((c) => !ql || [c.id, c.title, c.categoryName, (CF.user(c.employeeId) || {}).name].join(' ').toLowerCase().includes(ql));
    const total = shown.reduce((s, c) => s + c.approvedAmount, 0);
    const over = rows.filter((c) => c.flags.overBudget).length;
    const posted = CF.db.claims.filter((c) => myScope(c, u) && c.status === 'posted' && !CF.isPaid(c));
    const mStats = '<div class="kpis kpis-list' + (showKpis ? ' kpis-wide' : '') + '">' +
      kpi(view === 'pending' ? 'Waiting for you' : 'Claims', shown.length, ql ? 'matching your search' : (view === 'pending' ? (IS_M ? 'need your decision' : 'ready to verify') : 'in this list')) +
      kpi('Total amount', CF.money(total), ql ? 'of matching claims' : 'across ' + shown.length + (shown.length === 1 ? ' claim' : ' claims')) +
      (showKpis ? kpi('Over budget / policy', over, over ? 'need a closer look' : 'none') +
        (IS_M ? kpi('Reviewed by you', CF.db.claims.filter((c) => touchedByMe(c, u)).length, 'all time')
              : kpi('Posted, not paid', posted.length, CF.money(posted.reduce((s, c) => s + c.approvedAmount, 0)) + ' to pay')) : '') +
      '</div>';
    const kpis = mStats;
    const body = shown.length ? shown.map((c) => {
      const e = CF.user(c.employeeId), st = curStep(c);
      if (IS_M && view === 'pending') {
        const waiting = waitingDays(c.created);
        return '<tr class="click" tabindex="0" onclick="XR.open(\'' + c.id + '\')" onkeydown="if(event.key===\'Enter\')XR.open(\'' + c.id + '\')">' +
          '<td class="num" style="font-weight:600">' + c.id + '</td>' +
          '<td><div style="display:flex;gap:10px;align-items:center">' + CF.catIcon(CF.category(c.categoryId) || { name: c.categoryName }, 34) + '<div style="min-width:0"><div style="font-weight:500">' + esc(c.title) + '</div><div class="sub">' + esc(c.categoryName) + (c.billCount > 1 ? ' · Bill ' + c.billNumber + '/' + c.billCount : '') + (c.tagName ? ' <span class="tag-chip">' + esc(c.tagName) + '</span>' : '') + '</div></div></div></td>' +
          '<td>' + esc(e ? e.name : '') + '<div class="sub">' + esc(((CF.config.entities.find((d) => d.id === c.entityId)) || {}).name || '') + '</div></td>' +
          '<td class="num">' + CF.fmtDate(c.created) + '</td>' +
          '<td class="r num" style="font-weight:600">' + CF.money(c.amount) + (c.approvedAmount !== c.amount ? '<div class="sub" style="color:#065F46">→ ' + CF.money(c.approvedAmount) + '</div>' : '') + '</td>' +
          '<td>' + (c.flags.overBudget ? CF.flagChips(c) : '<span class="chip chip-approved">Within policy</span>') + '</td>' +
          '<td class="r"><span class="chip ' + (waiting > 7 ? 'chip-rejected' : waiting > 3 ? 'chip-pending' : 'chip-gray') + '">' + waiting + 'd waiting</span></td>' +
        '</tr>';
      }
      if (!IS_M && view === 'pending') {
        const reviewed = managerReview(c);
        const vat = taxDocumentStatus(c);
        const waiting = waitingDays(reviewed && reviewed.at ? reviewed.at : c.created);
        return '<tr class="click" tabindex="0" onclick="XR.open(\'' + c.id + '\')" onkeydown="if(event.key===\'Enter\')XR.open(\'' + c.id + '\')">' +
          '<td class="num" style="font-weight:600">' + c.id + '</td>' +
          '<td><div style="display:flex;gap:10px;align-items:center">' + CF.catIcon(CF.category(c.categoryId) || { name: c.categoryName }, 34) + '<div style="min-width:0"><div style="font-weight:500">' + esc(c.title) + '</div><div class="sub">' + esc(c.categoryName) + (c.billCount > 1 ? ' · Bill ' + c.billNumber + '/' + c.billCount : '') + (c.tagName ? ' <span class="tag-chip">' + esc(c.tagName) + '</span>' : '') + '</div></div></div></td>' +
          '<td>' + esc(e ? e.name : '') + '<div class="sub">' + esc(((CF.config.entities.find((d) => d.id === c.entityId)) || {}).name || '') + '</div></td>' +
          '<td>' + esc(reviewed ? reviewed.name : '—') + '<div class="sub num">' + CF.fmtDate(reviewed ? reviewed.at : '') + '</div></td>' +
          '<td class="num">' + CF.fmtDate(c.created) + '</td>' +
          '<td>' + vat.html + '</td>' +
          '<td class="r num" style="font-weight:600">' + CF.money(c.approvedAmount) + (c.approvedAmount !== c.amount ? '<div class="sub">Claimed ' + CF.money(c.amount) + '</div>' : '') + '</td>' +
          '<td class="r"><span class="chip ' + (waiting > 7 ? 'chip-rejected' : waiting > 3 ? 'chip-pending' : 'chip-gray') + '">' + waiting + 'd waiting</span></td>' +
        '</tr>';
      }
      return '<tr class="click" tabindex="0" onclick="XR.open(\'' + c.id + '\')" onkeydown="if(event.key===\'Enter\')XR.open(\'' + c.id + '\')">' +
        '<td class="num" style="font-weight:600">' + c.id + '</td>' +
        '<td><div style="display:flex;gap:10px;align-items:center">' + CF.catIcon(CF.category(c.categoryId) || { name: c.categoryName }, 34) + '<div style="min-width:0"><div style="font-weight:500">' + esc(c.title) + '</div><div class="sub">' + esc(c.categoryName) + (c.billCount > 1 ? ' · Bill ' + c.billNumber + '/' + c.billCount : '') + (c.tagName ? ' <span class="tag-chip">' + esc(c.tagName) + '</span>' : '') + '</div></div></div></td>' +
        '<td>' + esc(e ? e.name : '') + '<div class="sub">' + esc(((CF.config.entities.find((d) => d.id === c.entityId)) || {}).name || '') + '</div></td>' +
        '<td class="r num" style="font-weight:600">' + CF.money(c.amount) + (c.approvedAmount !== c.amount ? '<div class="sub" style="color:#065F46">→ ' + CF.money(c.approvedAmount) + '</div>' : '') + '</td>' +
        '<td><div class="st-cell"><div class="st-top">' + CF.statusChip(c) + (c.flags.overBudget ? CF.flagChips(c) : '') + '</div>' +
          ((c.status === 'in_approval' && st && st.approverId !== u.id) || c.tigg || CF.isPaid(c) ? '<div class="st-meta">' +
            (c.status === 'in_approval' && st && st.approverId !== u.id ? '<span class="st-line"><i class="st-ic st-user"></i>With <b>' + esc((CF.user(st.approverId) || {}).name || '') + '</b></span>' : '') +
            (c.tigg ? '<span class="st-line num"><i class="st-ic st-doc"></i>' + esc(c.tigg.ref) + '</span>' : '') +
            (CF.isPaid(c) ? '<span class="st-line"><i class="st-ic st-cal"></i>Paid ' + CF.fmtDate(c.payment.date) + ' · ' + esc(c.payment.method) + '</span>' : '') +
          '</div>' : '') + '</div></td></tr>';
    }).join('') : '<tr><td colspan="' + (view === 'pending' ? (IS_M ? '7' : '8') : '5') + '" class="empty">' + (view === 'pending' ? 'All caught up — nothing waiting for you.' : 'Nothing here yet.') + '</td></tr>';
    const searchBox = '<div class="search-box"><span class="search-icon" aria-hidden="true">⌕</span><input class="inp" id="q" placeholder="Search claims" aria-label="Search claims" value="' + esc(q) + '" oninput="XR.search(this.value)"></div>';
    const thead = view === 'pending'
      ? (IS_M
        ? '<th>ID</th><th>Claim</th><th>Employee</th><th>Submission date</th><th class="r">Amount</th><th>Policy</th><th class="r">Waiting age</th>'
        : '<th>ID</th><th>Claim</th><th>Employee</th><th>Manager / review date</th><th>Submission date</th><th>VAT / PAN</th><th class="r">Approved amount</th><th class="r">Waiting age</th>')
      : '<th>ID</th><th>Claim</th><th>Employee</th><th class="r">Amount</th><th>Status</th>';
    return '<div class="top"><div><h1 class="h1">' + title + '</h1><div class="sub">' + desc + '</div></div>' + (showKpis ? '' : mStats.replace('kpis-list', 'kpis-list kpis-top')) + '</div>' + (showKpis ? kpis : '') +
      '<div class="search-row" aria-live="polite">' + searchBox.replace('class="search-box"', 'class="search-box search-box-wide"') + '</div>' + (filterBar || '') +
      '<div class="panel tscroll"><table><thead><tr>' + thead + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function managerReview(c) {
    const reviews = c.steps.filter((s) => s.kind === 'approval' && s.by && s.at).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (!reviews.length) return null;
    const latest = reviews[0], u = CF.user(latest.by);
    return { name: u ? u.name : latest.label || 'Manager', at: latest.at };
  }

  function taxDocumentStatus(c) {
    const taxFields = (c.fields || []).filter((f) => /vat|pan|tax|invoice|bill|receipt/i.test(f.label || f.key));
    let attached = false;
    let hasReference = false;
    taxFields.forEach((f) => {
      const value = c.values && c.values[f.key];
      if (Array.isArray(value) && value.length) attached = true;
      if (f.type === 'expenseTable' && Array.isArray(value)) {
        value.forEach((row) => {
          if (Object.values(row || {}).some((v) => Array.isArray(v) ? v.length : v !== '' && v != null)) attached = attached || /bill|invoice|receipt/i.test(f.label || f.key);
        });
        if (value.some((row) => row.invoiceNumber || row.billNumber)) hasReference = true;
      }
      if (typeof value === 'string' && value.trim()) hasReference = true;
    });
    if (attached) return { html: '<span class="chip chip-approved">Document attached</span>' };
    if (hasReference) return { html: '<span class="chip chip-pending">Invoice reference</span>' };
    return taxFields.length
      ? { html: '<span class="chip chip-rejected">Needs review</span>' }
      : { html: '<span class="chip chip-gray">N/A</span>' };
  }

  function waitingDays(from) {
    const start = String(from || '').slice(0, 10);
    const end = String(CF.today() || '').slice(0, 10);
    const ms = Date.parse(end) - Date.parse(start);
    return isNaN(ms) ? 0 : Math.max(0, Math.floor(ms / 86400000));
  }

  const kpi = (k, v, s) => '<div class="kpi"><div class="k">' + k + '</div><div class="v num">' + v + '</div><div class="s">' + s + '</div></div>';

  function team(u) {
    if (IS_M) {
      const f = CF.user(u.financeId);
      const emps = CF.db.users.filter((x) => x.role === 'employee' && x.managerId === u.id);
      return '<div class="top"><div><h1 class="h1">My team</h1><div class="sub">Employees who report to you.</div></div></div>' +
        '<div class="kpis"><div class="kpi"><div class="k">Your finance reviewer</div><div style="font-weight:600;font-size:17px;margin-top:4px">' + esc(f ? f.name : 'Not assigned') + '</div><div class="s">Claims you approve go to them for final verification.</div></div></div>' +
        '<div class="panel tscroll"><table><thead><tr><th>Name</th><th>Title</th><th>Email</th><th class="r">Claims</th><th class="r">Reimbursed</th></tr></thead><tbody>' +
        (emps.length ? emps.map((e) => { const cs = CF.db.claims.filter((c) => c.employeeId === e.id);
          return '<tr><td style="font-weight:600">' + esc(e.name) + '</td><td>' + esc(e.title || '') + '</td><td>' + esc(e.email) + '</td><td class="r num">' + cs.length + '</td><td class="r num">' + CF.money(cs.filter((c) => CF.isPaid(c)).reduce((s, c) => s + c.approvedAmount, 0)) + '</td></tr>'; }).join('')
          : '<tr><td colspan="5" class="empty">No employees report to you.</td></tr>') +
        '</tbody></table></div>';
    }
    const mgrs = CF.db.users.filter((x) => x.role === 'manager' && x.financeId === u.id);
    return '<div class="top"><div><h1 class="h1">My managers</h1><div class="sub">Each manager is linked to one finance reviewer. Claims from these teams come to you.</div></div></div>' +
      '<div class="panel tscroll"><table><thead><tr><th>Manager</th><th>Title</th><th class="r">Team size</th><th class="r">Waiting for you</th></tr></thead><tbody>' +
      (mgrs.length ? mgrs.map((m) => {
        const size = CF.db.users.filter((x) => x.managerId === m.id).length;
        const waiting = CF.db.claims.filter((c) => c.status === 'finance' && curStep(c).approverId === u.id && (CF.user(c.employeeId) || {}).managerId === m.id).length;
        return '<tr><td style="font-weight:600">' + esc(m.name) + '</td><td>' + esc(m.title || '') + '</td><td class="r num">' + size + '</td><td class="r num">' + waiting + '</td></tr>';
      }).join('') : '<tr><td colspan="4" class="empty">No managers linked yet.</td></tr>') +
      '</tbody></table></div>';
  }

  /* ---------------------------------------------------------------- drawer */
  function drawer(u) {
    const c = CF.getClaim(openId);
    if (!c) return '';
    const e = CF.user(c.employeeId), cat = CF.category(c.categoryId);
    const sub = cat && cat.subcategories.find((s) => s.id === c.subcategoryId);
    const dep = CF.config.entities.find((d) => d.id === c.entityId);
    const mine = isPendingForMe(c, u);
    return '<div class="overlay" onclick="if(event.target===this)XR.open(null)"><div class="drawer" role="dialog" aria-modal="true" aria-label="Claim ' + c.id + '">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px"><div style="display:flex;gap:12px;align-items:center;min-width:0">' + CF.catIcon(cat || { name: c.categoryName }, 44) +
        '<div style="min-width:0"><div class="sub">' + c.id + ' · ' + esc(c.categoryName) + (sub ? ' · ' + esc(sub.name) : '') + (c.billCount > 1 ? ' · Bill ' + c.billNumber + ' of ' + c.billCount : '') + (c.submissionId ? ' · ' + esc(c.submissionId) : '') + (c.version > 1 ? ' · v' + c.version : '') + '</div><div style="font-weight:600;font-size:18px">' + esc(c.title) + '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">' + (CF.entity(c.entityId) ? '<span class="ent-chip" style="--ec:' + esc(CF.entity(c.entityId).color || '#2563EB') + '">' + esc(CF.entity(c.entityId).name) + '</span>' : '') + (c.tagName ? '<span class="tag-chip">' + esc(c.tagName) + '</span>' : '') + '</div></div></div>' +
        '<button class="btn btn-ghost btn-sm" onclick="XR.open(null)">Close</button></div>' +
      '<div style="display:flex;align-items:center;gap:10px;margin:14px 0 4px;flex-wrap:wrap"><div class="num" style="font-size:28px;font-weight:700">' + CF.money(c.amount) + '</div>' + CF.statusChip(c) + ' ' + CF.flagChips(c) + '</div>' +
      (c.approvedAmount !== c.amount ? '<div class="sub">Approved amount: <b class="num" style="color:#065F46">' + CF.money(c.approvedAmount) + '</b></div>' : '') +
      '<div class="sub" style="margin-top:4px">' + esc(e ? e.name : '') + ' · ' + esc(dep ? dep.name : '') + ' · submitted ' + CF.fmtDate(c.created) + '</div>' +
      (mine ? (IS_M ? managerPanel(c) : financePanel(c)) : '') +
      (!IS_M && c.status === 'posted' && myScope(c, u) ? paymentPanel(c) : '') +
      (c.tigg ? voucher(c) : '') +
      '<div class="sec">Expense details</div>' + CF.form.summary(c.fields, c.values, c) +
      '<div class="sec">Approval route</div>' + CF.timeline(c) +
      '<div class="sec">Approval history</div>' + CF.historyHtml(c) +
      '</div></div>';
  }

  function managerPanel(c) {
    const rules = CF.config.rules;
    const opts = [['approve', 'Approve', 'Full ' + CF.money(c.approvedAmount)]];
    if (rules.partialApproval) opts.push(['partial', 'Partially approve', 'Approve a lower amount']);
    opts.push(['revision', 'Request revision', 'Send back to employee'], ['reject', 'Reject', 'End this claim']);
    const next = c.steps[c.current + 1];
    const needC = rules.commentRequired && act.decision !== 'approve';
    return '<div class="box" style="margin-top:18px;border-color:#BFDBFE;background:#F8FAFF"><div style="font-weight:600;margin-bottom:4px">Your decision</div>' +
      '<div class="sub" style="margin-bottom:10px">Step: ' + esc(curStep(c).label) + ' · <span class="reason">' + esc(curStep(c).reason) + '</span></div>' +
      (c.flags.overBudget ? '<div class="note note-warn" style="margin-bottom:10px"><b>' + esc(c.flags.alerts.join(', ')) + '.</b> Check the justification and supporting documents below.</div>' : '') +
      '<div class="decide" role="radiogroup" aria-label="Decision">' + opts.map((o) => '<button type="button" role="radio" aria-checked="' + (act.decision === o[0]) + '" class="dopt ' + (act.decision === o[0] ? 'dopt-on' : '') + '" onclick="XR.setAct(\'decision\',\'' + o[0] + '\',true)"><b>' + o[1] + '</b><span>' + o[2] + '</span></button>').join('') + '</div>' +
      (act.decision === 'partial' ? '<div class="field" style="margin-top:12px"><label class="lbl" for="pamt">Approved amount (claimed ' + CF.money(c.amount) + ')</label><div class="amt"><span>Rs.</span><input class="num" id="pamt" type="number" min="1" max="' + (c.approvedAmount - 1) + '" value="' + esc(act.amount) + '" oninput="XR.setAct(\'amount\',this.value)"></div></div>' : '') +
      '<div class="field" style="margin-top:12px"><label class="lbl" for="cm">Comment' + (needC ? ' <span class="req">*</span>' : ' (optional)') + '</label><textarea class="inp" id="cm" placeholder="Note for the employee and finance" oninput="XR.setAct(\'comment\',this.value)">' + esc(act.comment) + '</textarea></div>' +
      '<div id="derr" class="ferr" style="margin-bottom:8px"></div>' +
      '<button class="btn ' + ({ approve: 'btn-green', partial: 'btn-green', revision: 'btn-warn', reject: 'btn-danger' }[act.decision]) + ' btn-block" onclick="XR.decide()">' +
        ({ approve: 'Approve' + (next ? ' → ' + esc((CF.user(next.approverId) || {}).name || next.label) : ''), partial: 'Approve partial amount', revision: 'Send back for revision', reject: 'Reject claim' }[act.decision]) + '</button></div>';
  }

  function financePanel(c) {
    const cat = CF.category(c.categoryId) || { checklist: [], accounting: '', financeRules: { financeEditGL: false } };
    const financeRules = cat.financeRules || { financeEditGL: false };
    const items = CF.checklistFor(c);
    const allChecked = items.every((x) => fin.checklist[x]);
    const ready = allChecked && fin.glCode && fin.costCenter;
    const dis = financeRules.financeEditGL ? '' : ' disabled';
    return '<div class="box" style="margin-top:18px;border-color:#DDD6FE;background:#FBFAFF"><div style="font-weight:600;margin-bottom:8px">Finance verification</div>' +
      (cat.accounting ? '<div class="note note-info" style="margin-bottom:10px"><b>Accounting requirements:</b> ' + esc(cat.accounting) + '</div>' : '') +
      '<div class="lbl" style="margin-top:4px">Document checklist (' + items.filter((x) => fin.checklist[x]).length + '/' + items.length + ')</div>' +
      items.map((x, i) => '<label class="check"><input type="checkbox" ' + (fin.checklist[x] ? 'checked' : '') + ' onchange="XR.check(' + i + ',this.checked)"><span>' + esc(x) + '</span></label>').join('') +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px">' +
        '<div><label class="lbl" for="gl">GL code</label><select class="inp" id="gl" onchange="XR.setFin(\'glCode\',this.value)"' + dis + '><option value="">Select…</option>' + CF.config.glCodes.map((g) => '<option value="' + g.code + '"' + (g.code === fin.glCode ? ' selected' : '') + '>' + g.code + ' – ' + esc(g.name) + '</option>').join('') + '</select></div>' +
        '<div><label class="lbl" for="cc">Cost center</label><select class="inp" id="cc" onchange="XR.setFin(\'costCenter\',this.value)"' + dis + '><option value="">Select…</option>' + CF.config.costCenters.map((x) => '<option value="' + x.code + '"' + (x.code === fin.costCenter ? ' selected' : '') + '>' + x.code + ' – ' + esc(x.name) + '</option>').join('') + '</select></div>' +
      '</div>' +
      (financeRules.financeEditGL ? '' : '<div class="hint">GL and cost center are locked by this category’s settings.</div>') +
      '<div class="field" style="margin-top:12px"><label class="lbl" for="fcm">Comment (required to send back or reject)</label><textarea class="inp" id="fcm" oninput="XR.setFin(\'comment\',this.value)">' + esc(fin.comment) + '</textarea></div>' +
      '<div id="derr" class="ferr" style="margin-bottom:8px"></div>' +
      '<button class="btn btn-primary btn-block" ' + (ready ? '' : 'disabled') + ' onclick="XR.fin(\'post\')">Verify &amp; post to Tigg</button>' +
      (ready ? '' : '<div class="hint" style="text-align:center">Tick every document and choose GL code + cost center to post.</div>') +
      '<div style="display:flex;gap:8px;margin-top:8px"><button class="btn btn-warn" style="flex:1" onclick="XR.fin(\'revision\')">Request revision</button><button class="btn btn-danger" style="flex:1" onclick="XR.fin(\'reject\')">Reject</button></div></div>';
  }

  function paymentPanel(c) {
    const e = CF.user(c.employeeId), name = esc(e ? e.name : 'the employee');
    if (CF.isPaid(c)) {
      const p = c.payment, by = CF.user(p.by);
      const row = (k, v) => '<div style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #E5E7EB"><span class="sub">' + k + '</span><span style="text-align:right">' + v + '</span></div>';
      return '<div class="box" style="margin-top:18px;border-color:#A7F3D0;background:#F0FDF9">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px"><div style="font-weight:600">Payment</div><span class="chip chip-approved">Paid</span></div>' +
        row('Amount', '<b class="num">' + CF.money(p.amount) + '</b>') + row('Paid to', name) + row('Payment date', CF.fmtDate(p.date)) + row('Method', esc(p.method)) +
        row('Reference no.', '<span class="num">' + esc(p.ref || '—') + '</span>') + (p.note ? row('Note', esc(p.note)) : '') +
        row('Marked by', esc(by ? by.name : '') + ' · <span class="num">' + esc(p.at) + '</span>') +
        '<button class="btn btn-ghost btn-sm" style="margin-top:12px" onclick="XR.unpay()">Undo payment</button></div>';
    }
    const refReq = pay.method !== 'Cash';
    return '<div class="box" style="margin-top:18px;border-color:#FDE68A;background:#FFFBEB">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px"><div style="font-weight:600">Payment</div><span class="chip chip-correction">Not paid</span></div>' +
      '<div class="sub" style="margin-bottom:10px">Posted to Tigg as ' + esc(c.tigg.ref) + '. Once you have paid <b class="num" style="color:#111827">' + CF.money(c.approvedAmount) + '</b> to ' + name + ', record it here.</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
        '<div><label class="lbl" for="pdate">Payment date</label><input class="inp" id="pdate" type="date" max="' + CF.today() + '" value="' + esc(pay.date) + '" onchange="XR.setPay(\'date\',this.value)"></div>' +
        '<div><label class="lbl" for="pmeth">Method</label><select class="inp" id="pmeth" onchange="XR.setPay(\'method\',this.value,true)">' + CF.PAY_METHODS.map((m) => '<option' + (m === pay.method ? ' selected' : '') + '>' + m + '</option>').join('') + '</select></div>' +
      '</div>' +
      '<div class="field" style="margin-top:10px"><label class="lbl" for="pref">Reference no.' + (refReq ? ' <span class="req">*</span>' : ' (optional)') + '</label><input class="inp" id="pref" placeholder="Bank / eSewa / cheque / payroll ref" value="' + esc(pay.ref) + '" oninput="XR.setPay(\'ref\',this.value)"></div>' +
      '<div class="field" style="margin-top:10px"><label class="lbl" for="pnote">Note (optional)</label><input class="inp" id="pnote" value="' + esc(pay.note) + '" oninput="XR.setPay(\'note\',this.value)"></div>' +
      '<div id="perr" class="ferr" style="margin-bottom:8px"></div>' +
      '<button class="btn btn-green btn-block" onclick="XR.pay()">Mark as paid · ' + CF.money(c.approvedAmount) + '</button></div>';
  }

  function voucher(c) {
    const t = c.tigg;
    return '<div class="sec">Tigg entry</div><div class="voucher"><div class="vh"><span>Journal voucher ' + esc(t.ref) + '</span><span class="num" style="font-weight:500">' + esc(t.at) + '</span></div>' +
      '<table><thead><tr><th></th><th>Account</th><th>Cost center</th><th class="r">Amount</th></tr></thead><tbody>' +
      t.lines.map((l) => '<tr><td>' + l.side + '</td><td>' + esc(l.account) + '</td><td>' + esc(l.costCenter || '') + '</td><td class="r num">' + CF.money(l.amount) + '</td></tr>').join('') +
      '</tbody></table><div class="sub" style="padding:8px 14px">' + esc(t.narration) + '</div></div>';
  }

  /* ---------------------------------------------------------------- actions */
  function openClaim(id) {
    openId = id;
    act = { decision: 'approve', amount: '', comment: '' };
    const c = id && CF.getClaim(id);
    if (c && !IS_M) fin = { checklist: {}, glCode: CF.defaultGL(c), costCenter: CF.defaultCC(c), comment: '' };
    pay = { date: CF.today(), method: 'Bank transfer', ref: '', note: '' };
    paint();
  }
  window.XR = {
    paint,
    view(k) { view = k; openId = null; q = ''; doneF = 'all'; paint(); },
    doneF(k) { doneF = k; paint(); },
    open: openClaim,
    search(v) { q = v; paint(); },
    setAct(k, v, redraw) { act[k] = v; if (redraw) paint(); },
    setFin(k, v) { fin[k] = v; if (k !== 'comment') paint(); },
    setPay(k, v, redraw) { pay[k] = v; if (redraw) paint(); },
    pay() {
      const err = document.getElementById('perr');
      if (!pay.date || pay.date > CF.today()) { err.textContent = 'Choose a payment date (today or earlier).'; return; }
      if (pay.method !== 'Cash' && !pay.ref.trim()) { err.textContent = 'Enter the reference no. for this ' + pay.method.toLowerCase() + ' payment.'; return; }
      try { CF.markPaid(openId, me().id, { date: pay.date, method: pay.method, ref: pay.ref.trim(), note: pay.note.trim() }); }
      catch (e) { err.textContent = e.message; return; }
      CF.toast('Marked as paid · ' + CF.money(CF.getClaim(openId).payment.amount));
      paint();
    },
    unpay() {
      const reason = prompt('Why are you undoing this payment? (e.g. bank transfer bounced)');
      if (reason === null) return;
      try { CF.markUnpaid(openId, me().id, reason.trim()); }
      catch (e) { CF.toast(e.message); return; }
      CF.toast('Payment undone — claim is back in To pay');
      paint();
    },
    check(i, on) { fin.checklist[CF.checklistFor(CF.getClaim(openId))[i]] = on; paint(); },
    decide() {
      const c = CF.getClaim(openId), rules = CF.config.rules, err = document.getElementById('derr');
      if (act.decision === 'partial') {
        const a = Number(act.amount);
        if (!(a > 0) || a >= c.approvedAmount) { err.textContent = 'Enter an amount between Rs. 1 and ' + CF.money(c.approvedAmount - 1) + '.'; return; }
      }
      if (rules.commentRequired && act.decision !== 'approve' && !act.comment.trim()) { err.textContent = 'Please add a comment.'; return; }
      try { CF.decide(openId, me().id, act.decision, { amount: act.amount, comment: act.comment.trim() }); }
      catch (e) { err.textContent = e.message; return; }
      const cl = CF.getClaim(openId), nx = cl.steps[cl.current];
      CF.toast({ approve: 'Approved', partial: 'Partially approved', revision: 'Sent back to employee', reject: 'Claim rejected' }[act.decision] +
        ((act.decision === 'approve' || act.decision === 'partial') && nx ? ' — now with ' + ((CF.user(nx.approverId) || {}).name || nx.label) : ''));
      openId = null; paint();
    },
    fin(d) {
      const err = document.getElementById('derr');
      if (d !== 'post' && !fin.comment.trim()) { err.textContent = 'Please add a comment for the employee.'; return; }
      try { CF.financeDecide(openId, me().id, d, { checklist: fin.checklist, glCode: fin.glCode, costCenter: fin.costCenter, comment: fin.comment.trim() }); }
      catch (e) { err.textContent = e.message; return; }
      const cl = CF.getClaim(openId);
      CF.toast(d === 'post' ? 'Posted to Tigg · ' + cl.tigg.ref : d === 'revision' ? 'Sent back to employee' : 'Claim rejected');
      if (d === 'post') { openId = cl.id; } else openId = null;
      paint();
    }
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openId) openClaim(null); });
  window.render = paint;
  paint();
})();
