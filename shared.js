/* Xpense prototype — shared in-browser data store + engines.
   - Config (categories, form fields, GL, cost centers, workflows, rules) is edited by Super Admin
     and read live by the mobile app, manager and finance dashboards.
   - Form engine: renders/validates dynamic forms (conditions, formulas, participant lists).
   - Workflow engine: picks approvers by employee > category > entity > default,
     amount thresholds, and extra approvals triggered by business rules (e.g. over budget).
   - Finance engine: document checklist + GL/cost center verification, then posts to Tigg.
   All data lives in localStorage so pages opened in the same browser share it. */
(function () {
  const KEY = 'xpense_proto_v6';
  let NOW = null; // used while seeding to back-date activity

  const today = () => NOW || new Date().toISOString().slice(0, 10);
  const stamp = () => NOW ? NOW + ' ' + String(9 + Math.floor(Math.random() * 8)).padStart(2, '0') + ':' + String(Math.floor(Math.random() * 60)).padStart(2, '0')
    : new Date().toLocaleString('sv-SE').slice(0, 16);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => Math.random().toString(36).slice(2, 8);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const fmtDate = (d) => { if (!d) return ''; const x = new Date(String(d).slice(0, 10) + 'T00:00:00'); return isNaN(x) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

  /* ------------------------------------------------------------------ field types */
  const TYPES = {
    text: { label: 'Text', icon: 'Aa' },
    textarea: { label: 'Long text', icon: '¶' },
    number: { label: 'Number', icon: '123' },
    amount: { label: 'Amount (Rs.)', icon: 'Rs' },
    date: { label: 'Date', icon: 'Date' },
    dropdown: { label: 'Dropdown', icon: 'List' },
    file: { label: 'File upload', icon: 'File' },
    yesno: { label: 'Yes / No', icon: 'Y/N' },
    participantCount: { label: 'Participant count', icon: 'Ppl' },
    participantAmounts: { label: 'Participant amounts', icon: 'Split' },
    formula: { label: 'Calculated', icon: 'fx' },
    section: { label: 'Section heading', icon: '—' },
    expenseTable: { label: 'Expense details table', icon: 'Tbl' },
    expenseTypes: { label: 'Expense type checklist', icon: 'Chk' },
    approvalSignatures: { label: 'Approval signatures', icon: 'Sign' }
  };
  const EXPENSE_ROW_NUMBERS = [1, 2, 3, 3, 4, 5, 6];
  const approvalGroups = [
    { key: 'requestedBy', label: 'Requested by', fields: [{ key: 'designation', label: 'Designation' }, { key: 'name', label: 'Name' }, { key: 'signature', label: 'Signature' }] },
    { key: 'checkedBy', label: 'Checked by', fields: [{ key: 'designation', label: 'Designation' }, { key: 'name', label: 'Name' }, { key: 'signature', label: 'Signature' }] },
    { key: 'approvedBy', label: 'Approved by', fields: [{ key: 'designation', label: 'Designation' }, { key: 'name', label: 'Name' }, { key: 'signature', label: 'Signature' }] }
  ];
  const approvalGroupsFor = (f) => f && f.groups ? f.groups : approvalGroups;
  const emptyApprovals = (groups) => Object.fromEntries((groups || approvalGroups).map((g) =>
    [g.key, Object.fromEntries(g.fields.map((field) => [field.key, '']))]));
  const teamExpenseColumns = [
    { key: 'particulars', label: 'Particulars' },
    { key: 'invoiceNumber', label: 'Invoice Number' },
    { key: 'amount', label: 'Amount', type: 'amount' },
    { key: 'remarks', label: 'Remarks' }
  ];
  const expenseTableConfig = (f) => ({
    rowNumbers: f.rowNumbers || EXPENSE_ROW_NUMBERS,
    columns: f.columns || teamExpenseColumns,
    amountColumn: f.amountColumn || 'amount',
    rowRequired: f.rowRequired || ['particulars', 'amount'],
    showGrandTotal: f.showGrandTotal !== false
  });
  const emptyExpenseRows = (f) => {
    const config = expenseTableConfig(f);
    return config.rowNumbers.map(() => Object.fromEntries(config.columns.map((col) => [col.key, col.type === 'file' ? [] : ''])));
  };
  const emptyExpenseTypes = () => ({ teamBonding: false, teamBondingQuarter: '', guestVisit: false, fuel: false, officeLunch: false, kitchen: false, other: false, otherDescription: '', additionalType: '' });
  const NUMERIC = ['number', 'amount', 'participantCount'];
  const OPS = { yes: 'is Yes', no: 'is No', filled: 'is filled', '=': 'equals', '!=': 'not equal', '>': '>', '<': '<', '>=': '≥', '<=': '≤' };

  const F = (key, label, type, o = {}) => Object.assign({ id: 'f_' + uid(), key, label, type, required: false }, o);

  const REIMB_ACCOUNTING = 'The physical (original) document must be submitted to finance for every claim. Medical bills also need a doctor’s prescription.';
  const REIMB_CHECKLIST = [{ text: 'Physical (original) document received', subId: '' }, { text: 'Doctor’s prescription (medical bills only)', subId: 's-med' }];
  // checklist items: { text, subId } — subId limits an item to one subcategory, '' means all
  const normChecklist = (cat) => { cat.checklist = cat.checklist.map((x) => (typeof x === 'string' ? { text: x, subId: '' } : x)); };

  /* ------------------------------------------------------------------ seed config */
  function seedConfig() {
    return {
      entities: [
        { id: 'en1', name: 'FSBC', costCenter: 'CC-200', color: '#2563EB' },
        { id: 'en2', name: 'SACA FSI', costCenter: 'CC-300', color: '#0D9488' }
      ],
      costCenters: [
        { code: 'CC-100', name: 'Head Office' },
        { code: 'CC-200', name: 'Sales' },
        { code: 'CC-300', name: 'Operations' },
        { code: 'CC-400', name: 'IT' }
      ],
      glCodes: [
        { code: '6101', name: 'Travel – Air & Bus' },
        { code: '6102', name: 'Local Conveyance' },
        { code: '6103', name: 'Fuel' },
        { code: '6201', name: 'Staff Welfare – Team Events' },
        { code: '6301', name: 'Business Promotion – Client Entertainment' },
        { code: '6401', name: 'Meals & Refreshment' },
        { code: '6501', name: 'Accommodation' },
        { code: '6601', name: 'Communication' },
        { code: '6602', name: 'Medical Reimbursement' },
        { code: '6603', name: 'Office Supplies' },
        { code: '6701', name: 'Training & Development' }
      ],
      payableAccount: '2101 – Employee Payables',
      rules: {
        maxDaysOld: 30,              // expense date must be within N days
        futureDateBlocked: true,
        partialApproval: true,       // managers may approve a lower amount
        commentRequired: true        // comment required for partial / reject / revision
      },
      categories: [
        {
          id: 'c-team', name: 'Team Bonding', formVersion: 4, color: '#7C3AED', active: true, glCode: '6201', costCenter: '',
          entityIds: ['en1', 'en2'],
          financeRules: { receiptAbove: 1000, financeEditGL: true },
          accounting: 'Staff welfare expense. Attach signed attendee list. Not subject to TDS. Over-budget amount needs senior manager sign-off.',
          subcategories: [],
          // tags = budget lines inside the category; each entity sets its own budget per tag
          budgetBasis: 'perPerson',
          tags: [{ id: 't-local', name: 'Local outing' }, { id: 't-out', name: 'Outstation trip' }, { id: 't-din', name: 'Team dinner' }, { id: 't-fes', name: 'Festival celebration' }],
          budgets: {
            en1: { _default: 1500, 't-local': 1500, 't-out': 3000, 't-din': 1200, 't-fes': 1000 },
            en2: { _default: 1800, 't-local': 1800, 't-out': 3500, 't-din': 1500, 't-fes': 1200 }
          },
          checklist: ['Original bill / VAT invoice', 'Signed attendee list', 'Event photos', 'Budget approval (if over budget)'],
          extraApprovals: [{ id: 'x1', whenField: 'overBudget', approverId: 'm4', label: 'Senior manager approval (over budget)' }],
          fields: [
            F('teamBondingDetails', 'Team Bonding Details', 'section', {
              companyHeading: 'Four Symmetrons Business Consulting Private Limited',
              companyAddress: 'Anamnagar, Kathmandu',
              documentTitle: 'Team Bonding expenses Details'
            }),
            F('eventName', 'Event / outing name', 'text', { required: true, placeholder: 'e.g. Nagarkot outing' }),
            F('team', 'Team', 'text', { required: true, default: 'Content Management Team' }),
            F('applicantName', 'Name of Applicant', 'text', { required: true }),
            F('eventDate', 'Date', 'date', { required: true }),
            F('period', 'For the period of', 'text', { required: true, placeholder: 'e.g. 10–12 Kartik 2083' }),
            F('participants', 'No. of Participants', 'formula', { formula: 'attendees_count', format: 'number' }),
            F('attendees', 'Attendee details for budget analysis', 'participantAmounts', { required: true, matchAmount: true, help: 'Add each person who attended and their allocated amount. This supplemental breakdown supports entity-wise participant reporting.' }),
            F('claimDetails', 'Previous and Current Claim Details', 'section'),
            F('amount', 'Claimed Amount', 'amount', { required: true, isClaimAmount: true, min: 1 }),
            F('eligibleAmount', 'Eligible Amount', 'formula', { formula: 'amount', format: 'amount', help: 'Shown as the requested amount until the reviewer records an eligible amount.' }),
            F('claimQuarter', 'Claim For Quarter', 'dropdown', { required: true, options: ['Q1', 'Q2', 'Q3', 'Q4'] }),
            F('lastClaimQuarter', 'Last Claim made for Quarter', 'dropdown', { options: ['Q1', 'Q2', 'Q3', 'Q4', 'No previous claim'] }),
            F('expenseDetails', 'Expense Details Table', 'section'),
            F('expenseItems', 'Expense Details', 'expenseTable', { required: true, matchAmount: true, help: 'Enter the bill line items. The grand total must match the claimed amount.' }),
            F('receipt', 'PAN/VAT invoice or bill', 'file', { required: true, help: 'Attach the invoice or bill for the expenses above.' }),
            F('budgetReview', 'Entity Budget Review', 'section'),
            F('budgetPerPerson', 'Budget per person', 'formula', { formula: 'tagBudget', format: 'amount', help: 'Set by admin for your entity and the selected tag' }),
            F('approvedBudget', 'Approved budget', 'formula', { formula: 'tagBudget * participants', format: 'amount' }),
            F('actualPerPerson', 'Actual per person', 'formula', { formula: 'amount / participants', format: 'amount' }),
            F('overBudget', 'Exceeds budget?', 'formula', { formula: 'amount > approvedBudget', format: 'yesno', highlight: true }),
            F('overBy', 'Over budget by', 'formula', { formula: 'amount - approvedBudget', format: 'amount', showIf: { field: 'overBudget', op: 'yes', value: '' } }),
            F('budgetAvailable', 'Entity budget available?', 'yesno', { required: true }),
            F('justification', 'Justification for exceeding budget', 'textarea', { required: true, minLength: 20, showIf: { field: 'overBudget', op: 'yes', value: '' } }),
            F('supportDocs', 'Supporting documents (over budget)', 'file', { required: true, showIf: { field: 'overBudget', op: 'yes', value: '' } }),
            F('notesInstructions', 'Notes and Instructions', 'section', {
              help: 'PAN/VAT invoice must be submitted wherever applicable.',
              quarterRows: [['Q1', 'Shrawan to Ashwin'], ['Q2', 'Kartik to Poush'], ['Q3', 'Magh to Chaitra'], ['Q4', 'Baishak to Ashad']]
            })
          ]
        },
        {
          id: 'c-outstation', name: 'Outstation Advance Settlement', formVersion: 4, color: '#2563EB', active: true, glCode: '6101', costCenter: '',
          entityIds: ['en1', 'en2'], financeRules: { receiptAbove: 1000, financeEditGL: true }, budgetBasis: 'none', tags: [], budgets: {},
          accounting: 'Settle the employee advance against itemized outstation expenses and attach supporting documents.',
          subcategories: [], checklist: ['Advance approval', 'Supporting documents'], extraApprovals: [],
          fields: [
            F('employeeDetails', 'Employee Details', 'section', { companyHeading: 'Bright Metal Industry Pvt. Ltd.', companyAddress: 'Hetauda', documentTitle: 'Outstation Advance Settlement Form' }),
            F('employeeName', 'Name of Employee', 'text', { required: true }),
            F('settlementDate', 'Date', 'date', { required: true }),
            F('advanceClientDetails', 'Advance / Client Details', 'section'),
            F('advanceAmount', 'Advance Amount', 'amount', { required: true, min: 0, default: 0 }),
            F('clientName', 'Client / Company Name', 'text', { required: true }),
            F('timePeriod', 'Time period', 'text', { required: true, placeholder: 'e.g. 10–12 Nov 2026' }),
            F('outstationExpensesSection', 'Expense Details Table', 'section'),
            F('outstationExpenses', 'Expenses', 'expenseTable', {
              required: true, matchAmount: false, showGrandTotal: false, rowNumbers: [1, 2, 3, 4, 5], amountColumn: 'amount',
              rowRequired: ['date', 'particulars', 'expenseHead', 'location', 'amount', 'supportingDocuments'],
              columns: [
                { key: 'date', label: 'Date', type: 'date' },
                { key: 'billNumber', label: 'Bill / invoice no.' },
                { key: 'particulars', label: 'Particulars' },
                { key: 'expenseHead', label: 'Expense Head' },
                { key: 'location', label: 'Location' },
                { key: 'amount', label: 'Amount', type: 'amount' },
                { key: 'remarks', label: 'Remarks' },
                { key: 'supportingDocuments', label: 'Supporting Documents', type: 'file' }
              ]
            }),
            F('outstationSummary', 'Expense Summary', 'section'),
            F('advanceTaken', 'Advance Taken', 'formula', { formula: 'advanceAmount', format: 'amount' }),
            F('outstationTotal', 'Total', 'formula', { formula: 'outstationExpenses', format: 'amount', isClaimAmount: true }),
            F('refundBalance', 'To be refunded by employee (Receivable/Payable)', 'formula', {
              formula: 'advanceAmount - outstationExpenses', format: 'amount',
              help: 'Positive means the employee refunds the balance; negative means the company owes the employee.'
            }),
          ]
        },
        {
          id: 'c-expense', name: 'Expense Claim', formVersion: 3, color: '#0D9488', active: true, glCode: '6603', costCenter: '',
          entityIds: ['en1', 'en2'], financeRules: { receiptAbove: 1000, financeEditGL: true }, budgetBasis: 'none', tags: [], budgets: {},
          accounting: 'Expense claim with itemized invoices and advance deduction.',
          subcategories: [], checklist: ['Invoices / bills'], extraApprovals: [],
          fields: [
            F('basicInformation', 'Basic Information', 'section', { companyHeading: 'Bright Metal Industry Pvt. Ltd.', companyAddress: 'Hetauda', documentTitle: 'Expense Claim Form' }),
            F('companyName', 'Name of Company', 'text', { required: true, default: 'Bright Metal Industry Pvt. Ltd.' }),
            F('claimDate', 'Date', 'date', { required: true }),
            F('department', 'Department', 'text', { required: true }),
            F('claimerName', 'Name of Claimer', 'text', { required: true }),
            F('expenseTypesSection', 'Types of Expenses', 'section'),
            F('expenseTypes', 'Types of Expenses', 'expenseTypes', { required: true }),
            F('expenseDetailsSection', 'Expense Details', 'section'),
            F('expenseClaims', 'Expense Details', 'expenseTable', {
              required: true, matchAmount: false, showGrandTotal: false, rowNumbers: [1, 2, 3, 4, 5, 6], amountColumn: 'amount',
              rowRequired: ['invoiceDate', 'billNumber', 'supplier', 'amount'],
              columns: [
                { key: 'invoiceDate', label: 'Invoice Date', type: 'date' },
                { key: 'billNumber', label: 'Bill no.' },
                { key: 'supplier', label: 'Name of Suppliers' },
                { key: 'amount', label: 'Amount', type: 'amount' },
                { key: 'remarks', label: 'Remarks' }
              ]
            }),
            F('expenseSummary', 'Expense Summary', 'section'),
            F('remainingAmount', 'Remaining Amount', 'formula', { formula: 'expenseClaims', format: 'amount' }),
            F('lessAdvanceAmount', 'Less Advance Amount', 'formula', { formula: 'advanceAmount', format: 'amount' }),
            F('eligibleAmount', 'Eligible Amount', 'formula', { formula: 'expenseClaims - advanceAmount', format: 'amount', isClaimAmount: true, min: 1,
              minMessage: 'Net claim must be positive. Use Outstation Advance Settlement to settle an unused advance.',
              help: 'Net claim must be positive. Use Outstation Advance Settlement to settle an unused advance.' }),
            F('advanceAmount', 'Advance Amount', 'amount', { required: true, min: 0, default: 0 }),
            F('supportingBills', 'Supporting invoices', 'file', { required: true, help: 'Attach the invoices or bills listed above.' })
          ]
        }
      ],
      workflows: [
        { id: 'w2', name: 'Team Bonding events', active: true, scope: { type: 'category', value: 'c-team' },
          tiers: [{ upTo: 50000, approver: 'line', label: 'Line manager' }, { upTo: null, approver: 'm4', label: 'Senior manager' }] }
      ]
    };
  }

  function seedUsers() {
    return [
      { id: 'u1', name: 'Super Admin', email: 'admin@xpense.np', role: 'superadmin' },
      { id: 'f1', name: 'Sita Sharma', email: 'sita@xpense.np', role: 'finance', title: 'Finance Officer', entityId: 'en1' },
      { id: 'f2', name: 'Bikash Thapa', email: 'bikash@xpense.np', role: 'finance', title: 'Finance Officer', entityId: 'en2' },
      { id: 'm1', name: 'Ram Karki', email: 'ram@xpense.np', role: 'manager', title: 'Sales Manager', entityId: 'en1', financeId: 'f1' },
      { id: 'm2', name: 'Anita Rai', email: 'anita@xpense.np', role: 'manager', title: 'Operations Manager', entityId: 'en2', financeId: 'f2' },
      { id: 'm3', name: 'Hari Gurung', email: 'hari@xpense.np', role: 'manager', title: 'IT Head', entityId: 'en2', financeId: 'f2' },
      { id: 'm4', name: 'Deepak Shrestha', email: 'deepak@xpense.np', role: 'manager', title: 'Senior Manager', entityId: 'en1', financeId: 'f1' },
      { id: 'e1', name: 'Samrat Shrestha', email: 'samrat@xpense.np', role: 'employee', title: 'Sales Executive', entityId: 'en1', managerId: 'm1' },
      { id: 'e2', name: 'Priya Adhikari', email: 'priya@xpense.np', role: 'employee', title: 'Account Manager', entityId: 'en1', managerId: 'm1' },
      { id: 'e3', name: 'Nabin Magar', email: 'nabin@xpense.np', role: 'employee', title: 'Ops Coordinator', entityId: 'en2', managerId: 'm2' },
      { id: 'e4', name: 'Kriti Joshi', email: 'kriti@xpense.np', role: 'employee', title: 'Developer', entityId: 'en2', managerId: 'm3' },
      { id: 'e5', name: 'Suman Lama', email: 'suman@xpense.np', role: 'employee', title: 'Sales Executive', entityId: 'en1', managerId: 'm1' }
    ];
  }

  /* ------------------------------------------------------------------ store */
  let db;
  function load() {
    try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch (e) {}
    return null;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} }

  const user = (id) => db.users.find((u) => u.id === id);
  const category = (id) => db.config.categories.find((c) => c.id === id) || (db.archivedCategories || []).find((c) => c.id === id);
  const getClaim = (id) => db.claims.find((c) => c.id === id);
  const roleLabel = (u) => u ? ({ employee: 'Employee', manager: 'Manager', finance: 'Finance', superadmin: 'Super Admin' }[u.role]) : '';

  function audit(actor, action, target, detail) {
    db.audit.unshift({ at: stamp(), by: actor ? actor.name : 'System', role: roleLabel(actor), action, target: target || '', detail: detail || '' });
    if (db.audit.length > 500) db.audit.length = 500;
  }
  function hist(cl, actor, action, comment) {
    cl.history.push({ at: stamp(), by: actor.name, role: roleLabel(actor), action, comment: comment || '' });
  }

  /* ------------------------------------------------------------------ form engine */
  function evalExpr(expr, ctx) {
    if (!expr || !/^[\w\s.+\-*/()<>=!&|?:%]+$/.test(expr)) return null;
    const js = expr.replace(/[A-Za-z_]\w*/g, (id) => (id === 'true' || id === 'false') ? id : 'c[' + JSON.stringify(id) + ']');
    try {
      const r = Function('c', '"use strict";return (' + js + ')')(ctx);
      if (typeof r === 'number') return isFinite(r) ? Math.round(r * 100) / 100 : null;
      return r;
    } catch (e) { return null; }
  }
  function cond(s, c) {
    if (!s || !s.field) return true;
    const x = c[s.field], n = Number(s.value);
    switch (s.op) {
      case 'yes': return x === true;
      case 'no': return x === false;
      case 'filled': return x != null && x !== '' && x !== 0;
      case '=': return String(x) === String(s.value);
      case '!=': return String(x) !== String(s.value);
      case '>': return x > n; case '<': return x < n; case '>=': return x >= n; case '<=': return x <= n;
    }
    return true;
  }
  // values._ctx holds system values set from entity + tag (e.g. tagBudget); formulas can use them
  const SYS_VARS = { tagBudget: 'Budget for the employee’s entity and the selected tag' };
  function compute(fields, values) {
    const c = {};
    const ctx = values && values._ctx;
    if (ctx) Object.keys(SYS_VARS).forEach((k) => { c[k] = ctx[k] == null ? undefined : Number(ctx[k]); });
    fields.forEach((f) => {
      const v = values[f.key];
      if (NUMERIC.includes(f.type)) c[f.key] = (v === '' || v == null) ? undefined : Number(v);
      else if (f.type === 'yesno') c[f.key] = v === 'yes' ? true : v === 'no' ? false : undefined;
      else if (f.type === 'participantAmounts') { const rows = v || []; c[f.key] = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0); c[f.key + '_count'] = rows.length; }
      else if (f.type === 'expenseTable') {
        const amountColumn = expenseTableConfig(f).amountColumn;
        c[f.key] = (v || []).reduce((s, r) => s + (Number(r[amountColumn]) || 0), 0);
      }
      else if (f.type === 'file') c[f.key] = (v && v.length) || 0;
      else c[f.key] = v;
    });
    for (let pass = 0; pass < 3; pass++) fields.forEach((f) => { if (f.type === 'formula') c[f.key] = evalExpr(f.formula, c); });
    const visible = {};
    fields.forEach((f) => { visible[f.key] = cond(f.showIf, c); });
    return { c, visible };
  }
  function amountKey(fields) { const f = fields.find((x) => x.isClaimAmount) || fields.find((x) => x.type === 'amount'); return f && f.key; }
  function flagsOf(fields, c) {
    const hits = fields.filter((f) => f.type === 'formula' && f.format === 'yesno' && f.highlight && c[f.key] === true);
    return { alerts: hits.map((f) => f.label), overBudget: hits.length > 0 };
  }
  function initialValues(fields) {
    const v = {};
    fields.forEach((f) => {
      if (f.default !== undefined && f.default !== '') v[f.key] = f.default;
      if (f.type === 'expenseTable') v[f.key] = emptyExpenseRows(f);
      if (f.type === 'expenseTypes') v[f.key] = emptyExpenseTypes();
      if (f.type === 'approvalSignatures') v[f.key] = emptyApprovals(approvalGroupsFor(f));
    });
    return v;
  }
  function validate(fields, values, categoryConfig) {
    const rules = db.config.rules;
    const financeRules = categoryConfig && categoryConfig.financeRules || {};
    const { c, visible } = compute(fields, values);
    const err = {};
    fields.forEach((f) => {
      if (!visible[f.key] || f.type === 'formula' || f.type === 'section' || f.type === 'approvalSignatures') return;
      const v = values[f.key];
      const empty = v == null || v === '' || (Array.isArray(v) && v.length === 0);
      if (f.required && empty) { err[f.key] = f.type === 'file' ? 'Please attach a file' : 'This field is required'; return; }
      if (empty) return;
      if (NUMERIC.includes(f.type)) {
        const n = Number(v);
        if (isNaN(n)) err[f.key] = 'Enter a number';
        else if (f.min !== undefined && f.min !== '' && n < Number(f.min)) err[f.key] = 'Minimum is ' + (f.type === 'amount' ? money(f.min) : f.min);
        else if (f.max !== undefined && f.max !== '' && n > Number(f.max)) err[f.key] = 'Maximum is ' + (f.type === 'amount' ? money(f.max) : f.max);
      }
      if ((f.type === 'text' || f.type === 'textarea') && f.minLength && String(v).trim().length < f.minLength) err[f.key] = 'Please write at least ' + f.minLength + ' characters';
      if (f.type === 'date') {
        if (rules.futureDateBlocked && v > today()) err[f.key] = 'Date cannot be in the future';
        else if (rules.maxDaysOld && daysBetween(v, today()) > rules.maxDaysOld) err[f.key] = 'Expenses must be claimed within ' + rules.maxDaysOld + ' days';
      }
      if (f.type === 'participantAmounts' && v.some((r) => !String(r.name || '').trim() || !(Number(r.amount) > 0))) err[f.key] = 'Each row needs a name and an amount';
      if (f.type === 'expenseTable') {
        const config = expenseTableConfig(f);
        if (!Array.isArray(v) || v.length !== config.rowNumbers.length) { err[f.key] = 'The expense table has an invalid number of rows'; return; }
        const hasEntries = v.some((r) => config.columns.some((col) => col.type === 'file'
          ? (r[col.key] || []).length > 0
          : col.type === 'amount' ? (Number(r[col.key]) || 0) > 0 : String(r[col.key] || '').trim()));
        if (f.required && !hasEntries) err[f.key] = 'Enter at least one expense line';
        else if (v.some((r) => {
          const started = config.columns.some((col) => col.type === 'file'
            ? (r[col.key] || []).length > 0
            : col.type === 'amount' ? (Number(r[col.key]) || 0) > 0 : String(r[col.key] || '').trim());
          return started && config.rowRequired.some((key) => {
            const col = config.columns.find((x) => x.key === key), value = r[key];
            return col && (col.type === 'amount' ? !(Number(value) > 0) : col.type === 'file' ? !(value || []).length : !String(value || '').trim());
          });
        })) err[f.key] = 'Each used row is missing required details';
        if (!err[f.key] && rules.futureDateBlocked && v.some((r) => config.columns.some((col) => col.type === 'date' && r[col.key] && r[col.key] > today()))) {
          err[f.key] = 'Expense dates cannot be in the future';
        } else if (!err[f.key] && rules.maxDaysOld && v.some((r) => config.columns.some((col) => col.type === 'date' && r[col.key] && daysBetween(r[col.key], today()) > rules.maxDaysOld))) {
          err[f.key] = 'Expenses must be claimed within ' + rules.maxDaysOld + ' days';
        }
      }
      if (f.type === 'expenseTypes') {
        const selected = ['teamBonding', 'guestVisit', 'fuel', 'officeLunch', 'kitchen', 'other'].some((key) => v && v[key]);
        if (f.required && !selected) err[f.key] = 'Select at least one expense type';
        else if (v && v.teamBonding && !v.teamBondingQuarter) err[f.key] = 'Select the Team Bonding quarter';
        else if (v && v.other && !String(v.otherDescription || '').trim()) err[f.key] = 'Describe the additional expense type';
      }
    });
    const ak = amountKey(fields), amount = Number(c[ak]) || 0;
    const calculatedAmount = fields.find((f) => f.isClaimAmount && f.type === 'formula');
    if (calculatedAmount && Number(c[calculatedAmount.key]) < Number(calculatedAmount.min || 1)) {
      err[calculatedAmount.key] = calculatedAmount.minMessage || 'The calculated claim amount must be greater than zero.';
    }
    fields.forEach((f) => {
      if (f.type !== 'participantAmounts' || !f.matchAmount || !visible[f.key] || err[f.key] || !(values[f.key] || []).length || !amount) return;
      if (Math.abs(c[f.key] - amount) > 0.5) err[f.key] = 'The split adds up to ' + money(c[f.key]) + ' but the expense is ' + money(amount) + '. Use “Split equally” or fix the amounts.';
    });
    fields.forEach((f) => {
      if (f.type !== 'expenseTable' || !f.matchAmount || !visible[f.key] || err[f.key] || !amount) return;
      if (Math.abs(c[f.key] - amount) > 0.5) err[f.key] = 'The grand total is ' + money(c[f.key]) + ' but the claimed amount is ' + money(amount) + '.';
    });
    const files = fields.filter((f) => f.type === 'file' && visible[f.key]);
    if (financeRules.receiptAbove != null && financeRules.receiptAbove !== '' && amount > Number(financeRules.receiptAbove) && files.length && !files.some((f) => (values[f.key] || []).length)) {
      err[files[files.length - 1].key] = 'A bill is required for amounts above ' + money(financeRules.receiptAbove);
    }
    return { err, ok: Object.keys(err).length === 0, c, visible, amount };
  }

  function fmtValue(f, val) {
    if (val == null || val === '' || (typeof val === 'number' && isNaN(val))) return '—';
    if (f.type === 'formula') {
      if (f.format === 'yesno') return val === true ? (f.highlight ? '<span class="chip chip-rejected">Yes</span>' : 'Yes') : '<span class="chip chip-approved">No</span>';
      if (f.format === 'amount') return money(val);
      return String(val);
    }
    if (f.type === 'amount') return money(val);
    if (f.type === 'date') return fmtDate(val);
    if (f.type === 'yesno') return val === 'yes' ? 'Yes' : val === 'no' ? 'No' : '—';
    if (f.type === 'file') return (val || []).map((n) => '<span class="chip chip-gray file-chip">📎 ' + esc(n) + '</span>').join(' ') || '—';
    if (f.type === 'participantAmounts') {
      if (!val.length) return '—';
      return '<div class="plist">' + val.map((r) => '<div><span>' + esc(r.name) + '</span><b class="num">' + money(r.amount) + '</b></div>').join('') + '<div class="ptot"><span>Total</span><b class="num">' + money(val.reduce((s, r) => s + (Number(r.amount) || 0), 0)) + '</b></div></div>';
    }
    if (f.type === 'expenseTable') {
      const config = expenseTableConfig(f), rows = Array.isArray(val) ? val : emptyExpenseRows(f);
      const amountIndex = config.columns.findIndex((col) => col.key === config.amountColumn);
      const totalLabel = '<th colspan="' + (amountIndex + 1) + '">Grand Total</th><th class="num">' + money(rows.reduce((s, r) => s + (Number(r[config.amountColumn]) || 0), 0)) + '</th>' +
        (config.columns.length > amountIndex + 1 ? '<td colspan="' + (config.columns.length - amountIndex - 1) + '"></td>' : '');
      const cell = (col, row) => {
        const value = row[col.key];
        if (col.type === 'amount') return Number(value) > 0 ? money(value) : '';
        if (col.type === 'date') return esc(value ? fmtDate(value) : '');
        if (col.type === 'file') return (value || []).map((name) => '<span class="chip chip-gray file-chip">📎 ' + esc(name) + '</span>').join(' ');
        return esc(value || '');
      };
      return '<div class="expense-table-scroll"><table class="expense-table expense-summary-table' + (config.columns.length >= 7 ? ' expense-table-wide' : '') + '"><thead><tr><th>S.No.</th>' +
        config.columns.map((col) => '<th>' + esc(col.label) + '</th>').join('') + '</tr></thead><tbody>' +
        rows.map((row, i) => '<tr><td>' + config.rowNumbers[i] + '</td>' + config.columns.map((col) => '<td' + (col.type === 'amount' ? ' class="num"' : '') + '>' + cell(col, row) + '</td>').join('') + '</tr>').join('') +
        (config.showGrandTotal ? '<tr class="expense-grand">' + totalLabel + '</tr>' : '') + '</tbody></table></div>';
    }
    if (f.type === 'expenseTypes') {
      const types = val || emptyExpenseTypes();
      const options = [
        ['Team Bonding', 'teamBonding', types.teamBondingQuarter ? 'Quarter: ' + types.teamBondingQuarter : 'Quarter: —'],
        ['Guest Visit Exp', 'guestVisit', '—'], ['Fuel Exp', 'fuel', '—'],
        ['Office lunch exp', 'officeLunch', '—'], ['Kitchen Exp', 'kitchen', '—'],
        ['Other Exp', 'other', types.otherDescription || '—']
      ];
      return '<table class="expense-type-summary"><thead><tr><th>S.N.</th><th>Types of Expenses</th><th>Additional Field</th><th>Mark</th></tr></thead><tbody>' +
        options.map((row, i) => '<tr><td>' + (i + 1) + '</td><td>' + row[0] + '</td><td>' + esc(row[2]) + '</td><td>' + (types[row[1]] ? '✓' : '') + '</td></tr>').join('') +
        '<tr class="dotted-type"><td colspan="4">' + esc(types.additionalType || '') + '</td></tr></tbody></table>';
    }
    if (f.type === 'approvalSignatures') {
      const groups = approvalGroupsFor(f), approvals = val || emptyApprovals(groups);
      return '<div class="approval-summary">' + groups.map((groupDef) => {
        const group = approvals[groupDef.key] || {};
        return '<section><b>' + esc(groupDef.label) + '</b>' + groupDef.fields.map((field) =>
          '<div>' + esc(field.label) + ': ' + esc(group[field.key] || '') + '</div>').join('') + '</section>';
      }).join('') + '</div>';
    }
    return esc(val);
  }

  function fieldHtml(f, values, c, err, visible) {
    const v = values[f.key], k = esc(f.key), id = 'fx-' + k;
    const req = f.required && f.type !== 'formula' ? ' <span class="req">*</span>' : '';
    if (f.type === 'section') {
      const quarters = f.quarterRows ? '<table class="quarter-table"><thead><tr><th>Quarter</th><th>Period</th></tr></thead><tbody>' +
        f.quarterRows.map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>').join('') + '</tbody></table>' : '';
      const letterhead = f.companyHeading ? '<div class="tb-letterhead"><strong>' + esc(f.companyHeading) + '</strong><span>' + esc(f.companyAddress || '') + '</span><h2>' + esc(f.documentTitle || '') + '</h2></div>' : '';
      return '<section class="form-section" data-field="' + k + '"' + (visible[f.key] ? '' : ' hidden') + '>' + letterhead + '<h3>' + esc(f.label) + '</h3>' +
        (f.help ? '<div class="section-note">' + esc(f.help) + '</div>' : '') + quarters + '</section>';
    }
    let inner = '';
    const minmax = (f.min !== undefined && f.min !== '' ? ' min="' + esc(f.min) + '"' : '') + (f.max !== undefined && f.max !== '' ? ' max="' + esc(f.max) + '"' : '');
    switch (f.type) {
      case 'text': inner = '<input class="inp" id="' + id + '" data-k="' + k + '" value="' + esc(v || '') + '" placeholder="' + esc(f.placeholder || '') + '"' + (f.locked ? ' readonly' : '') + '>'; break;
      case 'textarea': inner = '<textarea class="inp" id="' + id + '" data-k="' + k + '" placeholder="' + esc(f.placeholder || '') + '">' + esc(v || '') + '</textarea>'; break;
      case 'number': case 'participantCount':
        inner = '<input class="inp num" type="number" inputmode="numeric" id="' + id + '" data-k="' + k + '" value="' + esc(v == null ? '' : v) + '"' + minmax + ' placeholder="' + esc(f.placeholder || '0') + '"' + (f.locked ? ' readonly' : '') + '>'; break;
      case 'amount':
        inner = '<div class="amt' + (f.locked ? ' amt-lock' : '') + '"><span>Rs.</span><input class="num" type="number" inputmode="decimal" id="' + id + '" data-k="' + k + '" value="' + esc(v == null ? '' : v) + '"' + minmax + ' placeholder="0"' + (f.locked ? ' readonly' : '') + '>' + (f.locked ? '<em>Fixed</em>' : '') + '</div>'; break;
      case 'date': inner = '<input class="inp" type="date" id="' + id + '" data-k="' + k + '" value="' + esc(v || '') + '" max="' + today() + '">'; break;
      case 'dropdown':
        inner = '<select class="inp" id="' + id + '" data-k="' + k + '"><option value="">Select…</option>' + (f.options || []).map((o) => '<option' + (o === v ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select>'; break;
      case 'yesno':
        inner = '<div class="seg" role="group" aria-label="' + esc(f.label) + '">' + ['yes', 'no'].map((o) => '<button type="button" class="' + (v === o ? 'seg-on' : '') + '" aria-pressed="' + (v === o) + '" data-act="yn" data-k="' + k + '" data-v="' + o + '">' + (o === 'yes' ? 'Yes' : 'No') + '</button>').join('') + '</div>'; break;
      case 'file':
        inner = '<label class="upl"><input type="file" multiple accept="image/*,application/pdf" id="' + id + '" data-k="' + k + '"><span>＋ Attach photo or PDF</span></label>' +
          ((v || []).length ? '<div class="files">' + v.map((n, i) => '<span class="chip chip-gray file-chip">📎 ' + esc(n) + ' <button type="button" aria-label="Remove ' + esc(n) + '" data-act="delfile" data-k="' + k + '" data-i="' + i + '">×</button></span>').join('') + '</div>' : ''); break;
      case 'participantAmounts': {
        const rows = v || [];
        const ent = values._ctx && values._ctx.entityId;
        const people = db.users.filter((u) => u.role !== 'superadmin' && u.role !== 'finance' && (!ent || u.entityId === ent));
        inner = '<datalist id="dl-' + k + '">' + people.map((u) => '<option value="' + esc(u.name) + '">').join('') + '</datalist>' +
          '<div class="prows">' + rows.map((r, i) => '<div class="prow"><span class="pno">' + (i + 1) + '</span><input class="inp" list="dl-' + k + '" placeholder="Name" aria-label="Participant ' + (i + 1) + ' name" data-k="' + k + '" data-row="' + i + '" data-col="name" value="' + esc(r.name || '') + '">' +
          '<input class="inp num" type="number" placeholder="Rs." aria-label="Participant ' + (i + 1) + ' amount" data-k="' + k + '" data-row="' + i + '" data-col="amount" value="' + esc(r.amount || '') + '">' +
          '<button type="button" class="xbtn" aria-label="Remove row" data-act="delrow" data-k="' + k + '" data-i="' + i + '">×</button></div>').join('') + '</div>' +
          '<div class="prow-foot"><span style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn btn-ghost btn-sm" data-act="addrow" data-k="' + k + '">＋ Add person</button>' +
          (f.matchAmount && rows.length ? '<button type="button" class="btn btn-ghost btn-sm" data-act="split" data-k="' + k + '">Split equally</button>' : '') + '</span>' +
          '<span class="sub">' + rows.length + (rows.length === 1 ? ' person' : ' people') + ' · <b class="num ptotal">' + money(c[f.key]) + '</b></span></div>';
        break;
      }
      case 'expenseTable': {
        const config = expenseTableConfig(f), rows = Array.isArray(v) ? v : emptyExpenseRows(f);
        const amountIndex = config.columns.findIndex((col) => col.key === config.amountColumn);
        const totalLabel = '<th colspan="' + (amountIndex + 1) + '">Grand Total</th><th class="num expense-total">' + money(c[f.key]) + '</th>' +
          (config.columns.length > amountIndex + 1 ? '<td colspan="' + (config.columns.length - amountIndex - 1) + '"></td>' : '');
        inner = '<div class="expense-table-scroll"><table class="expense-table' + (config.columns.length >= 7 ? ' expense-table-wide' : '') + '"><thead><tr><th>S.No.</th>' +
          config.columns.map((col) => '<th>' + esc(col.label) + '</th>').join('') + '</tr></thead><tbody>' +
          config.rowNumbers.map((number, i) => {
            const row = rows[i] || {};
            return '<tr><td>' + number + '</td>' + config.columns.map((col) => {
              const label = 'Row ' + (i + 1) + ' ' + col.label, value = row[col.key];
              if (col.type === 'file') return '<td><label class="table-upload"><input type="file" multiple accept="image/*,application/pdf" aria-label="' + esc(label) + '" data-k="' + k + '" data-row="' + i + '" data-col="' + esc(col.key) + '">' +
                '<span>＋ Attach</span></label>' + ((value || []).length ? '<div class="table-files">' + value.map((name, j) => '<span class="chip chip-gray file-chip">📎 ' + esc(name) +
                  ' <button type="button" aria-label="Remove ' + esc(name) + '" data-act="deltablefile" data-k="' + k + '" data-row="' + i + '" data-col="' + esc(col.key) + '" data-i="' + j + '">×</button></span>').join('') + '</div>' : '') + '</td>';
              const inputType = col.type === 'date' ? 'date' : col.type === 'amount' ? 'number' : 'text';
              const numeric = col.type === 'amount' ? ' min="0" step="0.01" inputmode="decimal"' : '';
              return '<td><input class="inp' + (col.type === 'amount' ? ' num' : '') + '" type="' + inputType + '" aria-label="' + esc(label) + '" data-k="' + k + '" data-row="' + i + '" data-col="' + esc(col.key) +
                '" value="' + esc(value || '') + '"' + numeric + '></td>';
            }).join('') + '</tr>';
          }).join('') + (config.showGrandTotal ? '<tr class="expense-grand">' + totalLabel + '</tr>' : '') + '</tbody></table></div>';
        break;
      }
      case 'expenseTypes': {
        const types = v || emptyExpenseTypes();
        const options = [['Team Bonding', 'teamBonding'], ['Guest Visit Exp', 'guestVisit'], ['Fuel Exp', 'fuel'],
          ['Office lunch exp', 'officeLunch'], ['Kitchen Exp', 'kitchen'], ['Other Exp', 'other']];
        inner = '<div class="expense-table-scroll"><table class="expense-table expense-type-table"><thead><tr><th>S.N.</th><th>Types of Expenses</th><th>Additional Field</th><th>Mark</th></tr></thead><tbody>' +
          options.map((row, i) => '<tr><td>' + (i + 1) + '</td><td>' + row[0] + '</td><td>' +
            (row[1] === 'teamBonding' ? '<label class="quarter-inline">Quarter: <select class="inp" aria-label="Team Bonding quarter" data-k="' + k + '" data-col="teamBondingQuarter"><option value="">Select</option>' +
              ['Q1', 'Q2', 'Q3', 'Q4'].map((q) => '<option' + (types.teamBondingQuarter === q ? ' selected' : '') + '>' + q + '</option>').join('') + '</select></label>' :
              row[1] === 'other' ? '<input class="inp" placeholder="Specify Other Exp" aria-label="Describe Other Exp" data-k="' + k + '" data-col="otherDescription" value="' + esc(types.otherDescription || '') + '">' : '—') +
            '</td><td><input type="checkbox" aria-label="Mark ' + row[0] + '" data-k="' + k + '" data-col="' + row[1] + '"' + (types[row[1]] ? ' checked' : '') + '></td></tr>').join('') +
          '<tr class="dotted-type"><td colspan="3"><input class="inp dotted-input" placeholder="Additional expense type" aria-label="Additional expense type" data-k="' + k + '" data-col="additionalType" value="' + esc(types.additionalType || '') + '"></td><td></td></tr>' +
          '</tbody></table></div>';
        break;
      }
      case 'approvalSignatures': {
        const groups = approvalGroupsFor(f), approvals = v || emptyApprovals(groups);
        inner = '<div class="approval-grid">' + groups.map((groupDef) => {
          const groupValues = approvals[groupDef.key] || {};
          return '<fieldset><legend>' + esc(groupDef.label) + '</legend>' +
            groupDef.fields.map((field) => '<label class="approval-field">' + esc(field.label) +
              '<input class="inp" type="' + (field.type === 'date' ? 'date' : 'text') + '" data-k="' + k + '" data-group="' + esc(groupDef.key) + '" data-col="' + esc(field.key) +
              '" value="' + esc(groupValues[field.key] || '') + '"' + (field.type === 'date' ? ' max="' + today() + '"' : '') + '></label>').join('') +
            '</fieldset>';
        }).join('') + '</div>';
        break;
      }
      case 'formula': inner = '<div class="calc">' + fmtValue(f, c[f.key]) + '</div>'; break;
    }
    return '<div class="ff" data-field="' + k + '"' + (visible[f.key] ? '' : ' hidden') + '><label class="lbl" for="' + id + '">' + esc(f.label) + req + (f.showIf && f.showIf.field ? ' <span class="cond-tag">conditional</span>' : '') + '</label>' + inner +
      (f.help ? '<div class="hint">' + esc(f.help) + '</div>' : '') + '<div class="ferr" role="alert">' + (err[f.key] ? esc(err[f.key]) : '') + '</div></div>';
  }

  /* mount a live form into root; values object is mutated in place */
  function mountForm(root, fields, values, opts = {}) {
    let errs = {};
    fields.forEach((f) => {
      if (f.type === 'expenseTable') {
        const config = expenseTableConfig(f), rows = Array.isArray(values[f.key]) ? values[f.key] : [];
        values[f.key] = config.rowNumbers.map((_, i) => Object.assign(emptyExpenseRows(f)[i], rows[i] || {}));
      }
      if (f.type === 'expenseTypes') {
        values[f.key] = Object.assign(emptyExpenseTypes(), values[f.key] || {});
      }
      if (f.type === 'approvalSignatures') {
        const groups = approvalGroupsFor(f), approvals = values[f.key] || {};
        values[f.key] = emptyApprovals(groups);
        groups.forEach((group) => { values[f.key][group.key] = Object.assign(values[f.key][group.key], approvals[group.key] || {}); });
      }
    });
    const draw = () => {
      const { c, visible } = compute(fields, values);
      root.innerHTML = fields.map((f) => fieldHtml(f, values, c, errs, visible)).join('') || '<div class="empty">No fields yet.</div>';
      opts.onChange && opts.onChange(c);
    };
    const refresh = () => {
      const { c, visible } = compute(fields, values);
      fields.forEach((f) => {
        const w = root.querySelector('[data-field="' + CSS.escape(f.key) + '"]');
        if (!w) return;
        w.hidden = !visible[f.key];
        if (f.type === 'formula') w.querySelector('.calc').innerHTML = fmtValue(f, c[f.key]);
        if (f.type === 'participantAmounts') w.querySelector('.ptotal').textContent = money(c[f.key]);
        if (f.type === 'expenseTable') { const total = w.querySelector('.expense-total'); if (total) total.textContent = money(c[f.key]); }
      });
      opts.onChange && opts.onChange(c);
    };
    const onEdit = (e) => {
      const t = e.target, k = t.dataset && t.dataset.k;
      if (!k) return;
      const f = fields.find((x) => x.key === k);
      if (!f) return;
      if (f.type === 'file') {
        if (e.type !== 'change') return;
        values[k] = (values[k] || []).concat([...t.files].map((x) => x.name));
        delete errs[k]; draw(); return;
      }
      if (f.type === 'expenseTable' && t.type === 'file') {
        if (e.type !== 'change') return;
        const row = values[k][+t.dataset.row], col = t.dataset.col;
        row[col] = (row[col] || []).concat([...t.files].map((x) => x.name));
        delete errs[k]; draw(); return;
      }
      if (f.type === 'participantAmounts' || f.type === 'expenseTable') { const rows = values[k] = values[k] || []; rows[+t.dataset.row][t.dataset.col] = t.value; }
      else if (f.type === 'expenseTypes') { values[k] = values[k] || emptyExpenseTypes(); values[k][t.dataset.col] = t.type === 'checkbox' ? t.checked : t.value; }
      else if (f.type === 'approvalSignatures') { values[k] = values[k] || emptyApprovals(); values[k][t.dataset.group][t.dataset.col] = t.value; }
      else values[k] = t.value;
      if (errs[k]) { delete errs[k]; const w = root.querySelector('[data-field="' + CSS.escape(k) + '"] .ferr'); if (w) w.textContent = ''; }
      refresh();
    };
    root.oninput = onEdit;
    root.onchange = onEdit;
    root.onclick = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !root.contains(b)) return;
      const k = b.dataset.k, i = +b.dataset.i;
      if (b.dataset.act === 'yn') values[k] = values[k] === b.dataset.v ? '' : b.dataset.v;
      if (b.dataset.act === 'deltablefile') {
        const row = values[k][+b.dataset.row], col = b.dataset.col;
        row[col] = row[col].filter((_, j) => j !== i);
      }
      if (b.dataset.act === 'addrow') values[k] = (values[k] || []).concat([{ name: '', amount: '' }]);
      if (b.dataset.act === 'split') {
        const total = Number(compute(fields, values).c[amountKey(fields)]) || 0, rows = values[k] || [];
        if (!total) { toast('Enter the actual expense first'); return; }
        const each = Math.floor(total / rows.length * 100) / 100;
        rows.forEach((r, j) => { r.amount = j === rows.length - 1 ? Math.round((total - each * (rows.length - 1)) * 100) / 100 : each; });
      }
      if (b.dataset.act === 'delrow' || b.dataset.act === 'delfile') { values[k] = values[k].slice(); values[k].splice(i, 1); }
      delete errs[k]; draw();
    };
    draw();
    return {
      redraw: draw,
      showErrors(e) { errs = e; draw(); const first = root.querySelector('.ferr:not(:empty)'); if (first) first.parentElement.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    };
  }

  /* read-only summary rows for reviewers */
  function summaryHtml(fields, values, claim) {
    const { c, visible } = compute(fields, values);
    return fields.filter((f) => visible[f.key]).map((f) => {
      if (f.type === 'section') return fieldHtml(f, values, c, {}, visible);
      const val = f.key === 'eligibleAmount' && claim ? claim.approvedAmount : f.type === 'formula' ? c[f.key] : values[f.key];
      const block = f.type === 'participantAmounts' || f.type === 'file' || f.type === 'textarea' || f.type === 'expenseTable' || f.type === 'expenseTypes' || f.type === 'approvalSignatures';
      return '<div class="kv' + (block ? ' kv-block' : '') + '"><span>' + esc(f.label) + '</span><span>' + fmtValue(f, val) + '</span></div>';
    }).join('');
  }

  /* ------------------------------------------------------------------ workflow engine */
  const RANK = { employee: 2, category: 1 };
  function scopeMatch(w, cl, emp) {
    const s = w.scope;
    if (s.type === 'category') return cl.categoryId === s.value;
    if (s.type === 'employee') return emp.id === s.value;
    return false;
  }
  function managerApprover(emp, preferredId, excludedIds) {
    const excluded = new Set(excludedIds || []);
    const candidates = [user(preferredId), user(emp.managerId)].concat(db.users.filter((u) => u.role === 'manager' && u.entityId === emp.entityId));
    return candidates.find((u) => u && u.role === 'manager' && u.id !== emp.id && !excluded.has(u.id)) || null;
  }
  function financeApprover(emp, manager) {
    const preferred = manager && user(manager.financeId);
    if (preferred && preferred.role === 'finance' && preferred.entityId === emp.entityId && preferred.id !== emp.id) return preferred;
    return db.users.find((u) => u.role === 'finance' && u.entityId === emp.entityId && u.id !== emp.id) || null;
  }
  function tierRange(w, t) {
    const i = w.tiers.indexOf(t), prev = i > 0 ? w.tiers[i - 1].upTo : null;
    if (t.upTo == null) return prev == null ? 'Any amount' : 'Above ' + money(prev);
    if (prev == null) return 'Up to ' + money(t.upTo);
    return money(prev + 1) + ' – ' + Number(t.upTo).toLocaleString('en-IN');
  }
  function route(cl) {
    const emp = user(cl.employeeId);
    const wf = db.config.workflows.filter((w) => w.active !== false && scopeMatch(w, cl, emp)).sort((a, b) => RANK[b.scope.type] - RANK[a.scope.type])[0];
    if (!wf || !wf.tiers.length) {
      const approver = managerApprover(emp, emp.managerId);
      return { wf: null, tier: null, approverId: approver && approver.id, label: 'Line manager', reason: approver ? 'No workflow matched — line manager' : 'No eligible manager is configured' };
    }
    const tier = wf.tiers.find((t) => t.upTo == null || cl.amount <= t.upTo) || wf.tiers[wf.tiers.length - 1];
    const preferredId = tier.approver === 'line' ? emp.managerId : tier.approver;
    const approver = managerApprover(emp, preferredId);
    return { wf, tier, approverId: approver && approver.id, label: tier.label || 'Approval',
      reason: approver ? wf.name + ' · ' + tierRange(wf, tier) : 'No eligible manager is configured for this workflow' };
  }
  function buildSteps(cl, c) {
    const r = route(cl), emp = user(cl.employeeId);
    const steps = [{ kind: 'approval', approverId: r.approverId, label: r.label, reason: r.reason, status: 'pending' }];
    const cat = category(cl.categoryId);
    ((cat && cat.extraApprovals) || []).forEach((x) => {
      const hit = c[x.whenField] === true || (typeof c[x.whenField] === 'number' && c[x.whenField] > 0);
      if (hit && !steps.some((s) => s.approverId === x.approverId)) {
        const f = cl.fields.find((ff) => ff.key === x.whenField);
        const approver = managerApprover(emp, x.approverId, steps.map((s) => s.approverId).filter(Boolean));
        steps.push({ kind: 'approval', approverId: approver && approver.id, label: x.label,
          reason: approver ? 'Rule: ' + (f ? f.label.replace(/\?$/, '') : x.whenField) + ' = Yes' : 'No eligible manager is available for this required approval', status: 'waiting' });
      }
    });
    const lm = user(emp.managerId);
    const finance = financeApprover(emp, lm);
    steps.push({ kind: 'finance', approverId: finance && finance.id, label: 'Finance verification',
      reason: finance ? 'Finance reviewer linked to ' + (lm ? lm.name : 'entity') : 'No eligible finance reviewer is configured', status: 'waiting' });
    return steps;
  }
  function routeIssue(cl, steps) {
    const invalid = steps.find((step) => {
      const approver = user(step.approverId), expectedRole = step.kind === 'finance' ? 'finance' : 'manager';
      return !approver || approver.id === cl.employeeId || approver.role !== expectedRole;
    });
    if (!invalid) return '';
    return invalid.kind === 'finance' ? 'An eligible finance reviewer must be assigned before submitting this claim.' :
      'An eligible manager who is not the claimant must be assigned before submitting this claim.';
  }
  function previewRoute(draft, c) {
    const cat = category(draft.categoryId);
    const cl = { employeeId: draft.employeeId, categoryId: draft.categoryId, amount: Number(c[amountKey(cat.fields)]) || 0, fields: cat.fields };
    return buildSteps(cl, c).map((s) => ({ label: s.label, who: (user(s.approverId) || {}).name || 'Unassigned', reason: s.reason }));
  }

  /* ------------------------------------------------------------------ entities, tags & budgets */
  const entity = (id) => db.config.entities.find((e) => e.id === id);
  const catEntities = (cat) => (cat && cat.entityIds && cat.entityIds.length ? cat.entityIds : db.config.entities.map((e) => e.id));
  const categoriesFor = (entityId) => db.config.categories.filter((c) => c.active && (!entityId || catEntities(c).includes(entityId)));
  const tagOf = (cat, id) => ((cat && cat.tags) || []).find((t) => t.id === id);
  function budgetFor(cat, entityId, tagId) {
    if (!cat || !cat.budgetBasis || cat.budgetBasis === 'none' || !cat.budgets) return null;
    const b = cat.budgets[entityId] || {};
    const v = tagId && b[tagId] != null && b[tagId] !== '' ? b[tagId] : b._default;
    return v == null || v === '' ? null : Number(v);
  }
  function budgetCtx(cat, entityId, tagId) {
    return { entityId, tagId: tagId || '', basis: (cat && cat.budgetBasis) || 'none', tagBudget: budgetFor(cat, entityId, tagId) };
  }
  const basisLabel = (b) => ({ perPerson: 'per person', perClaim: 'per claim' }[b] || '');

  /* ------------------------------------------------------------------ claim actions */
  function titleOf(fields, values, cat) {
    if (cat.id === 'c-outstation') return [values.clientName || 'Outstation settlement', values.timePeriod].filter(Boolean).join(' · ');
    if (cat.id === 'c-expense') {
      const row = (values.expenseClaims || []).find((x) => x.billNumber || x.supplier);
      return ['Expense Claim', row && row.supplier, row && row.billNumber].filter(Boolean).join(' · ');
    }
    const t = fields.find((f) => f.type === 'text' && values[f.key]);
    return t ? values[t.key] : cat.name;
  }
  function invoiceRefs(fields, values) {
    const refs = [];
    const visit = (value) => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(visit); return; }
      Object.keys(value).forEach((key) => {
        const v = value[key];
        if (/(invoice|bill|receipt).*(number|no|id|ref)|(number|no|id|ref).*(invoice|bill|receipt)/i.test(key) &&
            (typeof v === 'string' || typeof v === 'number') && String(v).trim()) {
          refs.push(String(v).trim());
        } else visit(v);
      });
    };
    visit(values);
    return [...new Set(refs.map((ref) => ref.replace(/[^a-z0-9]/gi, '').toUpperCase()).filter(Boolean))];
  }
  function duplicateInvoice(items, excludeIds) {
    const excluded = new Set(excludeIds || []);
    const known = new Map();
    db.claims.filter((cl) => !excluded.has(cl.id)).forEach((cl) => {
      invoiceRefs(cl.fields || [], cl.values || {}).forEach((ref) => known.set(ref, cl.id));
    });
    for (const item of items) {
      const cat = category(item.categoryId);
      const refs = invoiceRefs(cat ? cat.fields : [], item.values || {});
      for (const ref of refs) {
        if (known.has(ref)) return { ref, claimId: known.get(ref) };
        known.set(ref, item.categoryId || 'another bill');
      }
    }
    return null;
  }
  function submit(d, metadata) {
    const cat = category(d.categoryId), fields = clone(cat.fields), emp = user(d.employeeId);
    const tag = tagOf(cat, d.tagId);
    d.values = Object.assign({}, d.values, { _ctx: budgetCtx(cat, emp.entityId, tag && tag.id) });
    const { c } = compute(fields, d.values);
    const amount = Number(c[amountKey(fields)]) || 0;
    const steps = buildSteps({ employeeId: emp.id, categoryId: cat.id, amount, fields }, c);
    const issue = routeIssue({ employeeId: emp.id }, steps);
    if (issue) throw new Error(issue);
    const cl = {
      id: 'XP-' + (++db.seq), employeeId: emp.id, entityId: emp.entityId, categoryId: cat.id, categoryName: cat.name,
      subcategoryId: d.subcategoryId || '', tagId: tag ? tag.id : '', tagName: tag ? tag.name : '', title: titleOf(fields, d.values, cat),
      fields, values: clone(d.values), amount, approvedAmount: amount, flags: flagsOf(fields, c),
      created: today(), version: 1, history: [], finance: null, tigg: null, revisionNote: '',
      submissionId: metadata && metadata.submissionId || ('SUB-' + (db.seq + 1)), billNumber: metadata && metadata.billNumber || 1,
      billCount: metadata && metadata.billCount || 1
    };
    cl.invoiceRefs = invoiceRefs(fields, d.values);
    cl.steps = steps; cl.current = 0; cl.status = 'in_approval';
    hist(cl, emp, 'Submitted', money(amount) + ' · bill ' + cl.billNumber + ' of ' + cl.billCount + ' · submission ' + cl.submissionId + ' · routed to ' + ((user(cl.steps[0].approverId) || {}).name || '—') + ' (' + cl.steps[0].reason + ')');
    audit(emp, 'Claim submitted', cl.id, cat.name + ' · ' + money(amount) + (cl.flags.overBudget ? ' · ' + cl.flags.alerts.join(', ') : ''));
    db.claims.unshift(cl); save();
    return cl;
  }
  function submitBatch(items, employeeId) {
    if (!Array.isArray(items) || !items.length) throw new Error('Add at least one bill before submitting.');
    const prepared = items.map((item) => {
      const cat = category(item.categoryId), emp = user(employeeId);
      if (!cat || !cat.active) throw new Error('A selected category is no longer active. Remove it and try again.');
      if (!emp || emp.role !== 'employee') throw new Error('Employee session is invalid. Sign in again.');
      if (!categoriesFor(emp.entityId).some((c) => c.id === cat.id)) throw new Error(cat.name + ' is not available for your entity.');
      const fields = clone(cat.fields), values = clone(item.values || {});
      const tag = tagOf(cat, item.tagId);
      values._ctx = budgetCtx(cat, emp.entityId, tag && tag.id);
      const validation = validate(fields, values, cat);
      if (!validation.ok) throw new Error(cat.name + ' has incomplete or invalid required fields.');
      const { c } = compute(fields, values), amount = Number(c[amountKey(fields)]) || 0;
      const steps = buildSteps({ employeeId: emp.id, categoryId: cat.id, amount, fields }, c);
      const issue = routeIssue({ employeeId: emp.id }, steps);
      if (issue) throw new Error(cat.name + ': ' + issue);
      return Object.assign({}, item, { values });
    });
    const bills = [];
    prepared.forEach((item) => {
      const cat = category(item.categoryId), fields = cat.fields;
      const expenseField = item.categoryId === 'c-expense' && fields.find((f) => f.type === 'expenseTable' && f.key === 'expenseClaims');
      const rows = expenseField && item.values.expenseClaims;
      const usedRows = rows && rows.filter((row) => Number(row[expenseField.amountColumn || 'amount']) > 0);
      if (!usedRows || usedRows.length < 2) { bills.push(item); return; }
      const total = usedRows.reduce((sum, row) => sum + Number(row[expenseField.amountColumn || 'amount']), 0);
      const advance = Math.round((Number(item.values.advanceAmount) || 0) * 100);
      let allocated = 0;
      usedRows.forEach((row, index) => {
        const gross = Number(row[expenseField.amountColumn || 'amount']);
        const share = index === usedRows.length - 1
          ? advance - allocated
          : Math.round(advance * gross / total);
        allocated += share;
        const values = clone(item.values);
        values.expenseClaims = rows.map((r) => r === row ? clone(r) : Object.fromEntries(Object.keys(r).map((key) => [key, key === 'supportingDocuments' ? [] : ''])));
        values.advanceAmount = share / 100;
        bills.push(Object.assign({}, item, { values }));
      });
    });
    const duplicate = duplicateInvoice(bills);
    if (duplicate) throw new Error('Duplicate invoice number "' + duplicate.ref + '" is already included in ' + duplicate.claimId + '.');
    const submissionId = 'SUB-' + Date.now().toString(36).toUpperCase() + '-' + uid().toUpperCase();
    const claims = bills.map((item, index) => submit(Object.assign({}, item, { employeeId }), {
      submissionId, billNumber: index + 1, billCount: bills.length
    }));
    audit(user(employeeId), 'Submission created', submissionId, claims.length + ' bills · ' + money(claims.reduce((sum, cl) => sum + cl.amount, 0)));
    save();
    return claims;
  }
  function resubmit(id, values, tagId) {
    const cl = getClaim(id), emp = user(cl.employeeId);
    const cat = category(cl.categoryId) || { name: cl.categoryName, fields: cl.fields };
    const fields = clone(cat.fields);
    if (tagId !== undefined && cat.tags) {
      const tag = tagOf(cat, tagId);
      cl.tagId = tag ? tag.id : ''; cl.tagName = tag ? tag.name : '';
      values = Object.assign({}, values, { _ctx: budgetCtx(cat, cl.entityId, cl.tagId) });
    }
    if (!values._ctx && cl.values._ctx) values = Object.assign({}, values, { _ctx: cl.values._ctx });
    const duplicate = duplicateInvoice([{ categoryId: cl.categoryId, values }], [id]);
    if (duplicate) throw new Error('Duplicate invoice number "' + duplicate.ref + '" is already included in ' + duplicate.claimId + '.');
    const { c } = compute(fields, values);
    const amount = Number(c[amountKey(fields)]) || 0;
    const steps = buildSteps({ employeeId: emp.id, categoryId: cl.categoryId, amount, fields }, c);
    const issue = routeIssue({ employeeId: emp.id }, steps);
    if (issue) throw new Error(issue);
    cl.fields = fields;
    cl.values = clone(values); cl.amount = amount; cl.approvedAmount = amount;
    cl.invoiceRefs = invoiceRefs(fields, values);
    cl.flags = flagsOf(fields, c); cl.title = titleOf(fields, values, cat);
    cl.version++; cl.steps = steps; cl.current = 0; cl.status = 'in_approval'; cl.revisionNote = '';
    hist(cl, emp, 'Resubmitted (v' + cl.version + ')', money(cl.amount));
    audit(emp, 'Claim resubmitted', cl.id, 'Version ' + cl.version + ' · ' + money(cl.amount));
    save();
  }
  function advance(cl) {
    cl.current++;
    const nx = cl.steps[cl.current];
    nx.status = 'pending';
    cl.status = nx.kind === 'finance' ? 'finance' : 'in_approval';
  }
  function assignedActor(claimId, actorId, kind, role, status) {
    const cl = getClaim(claimId), actor = user(actorId), step = cl && cl.steps && cl.steps[cl.current];
    if (!cl) throw new Error('Claim not found.');
    if (!actor) throw new Error('Approver not found.');
    if (actor.id === cl.employeeId) throw new Error('Self-approval is not allowed.');
    if (actor.role !== role) throw new Error('Only the assigned ' + role + ' can perform this action.');
    if (cl.status !== status || !step || step.kind !== kind || step.status !== 'pending' || step.approverId !== actor.id) {
      throw new Error('This claim is not currently assigned to you.');
    }
    return { cl, actor, step };
  }
  function decide(id, actorId, d, o = {}) {
    const { cl, actor, step: st } = assignedActor(id, actorId, 'approval', 'manager', 'in_approval');
    if (!['approve', 'partial', 'reject', 'revision'].includes(d)) throw new Error('Unsupported approval decision.');
    st.by = actorId; st.at = stamp(); st.comment = o.comment || '';
    const label = { approve: 'Approved', partial: 'Partially approved', reject: 'Rejected', revision: 'Revision requested' }[d];
    if (d === 'approve') { st.status = 'approved'; st.amount = cl.approvedAmount; advance(cl); }
    if (d === 'partial') { st.status = 'partial'; st.amount = Number(o.amount); cl.approvedAmount = Number(o.amount); advance(cl); }
    if (d === 'reject') { st.status = 'rejected'; cl.status = 'rejected'; }
    if (d === 'revision') { st.status = 'revision'; cl.status = 'revision'; cl.revisionNote = o.comment || ''; cl.revisionBy = actorId; }
    const extra = d === 'partial' ? money(o.amount) + ' of ' + money(cl.amount) : d === 'approve' ? money(cl.approvedAmount) : '';
    hist(cl, actor, label + ' — ' + st.label, [extra, o.comment].filter(Boolean).join(' · '));
    audit(actor, 'Claim ' + label.toLowerCase(), cl.id, [st.label, extra, o.comment].filter(Boolean).join(' · '));
    save();
  }
  function checklistFor(cl) {
    const cat = category(cl.categoryId);
    return cat ? cat.checklist.filter((x) => !x.subId || x.subId === cl.subcategoryId).map((x) => x.text) : [];
  }
  function defaultGL(cl) {
    const cat = category(cl.categoryId);
    const sub = cat && cat.subcategories.find((s) => s.id === cl.subcategoryId);
    return (sub && sub.glCode) || (cat && cat.glCode) || '';
  }
  function defaultCC(cl) {
    const cat = category(cl.categoryId);
    if (cat && cat.costCenter) return cat.costCenter;
    const dep = db.config.entities.find((x) => x.id === cl.entityId);
    return dep ? dep.costCenter : '';
  }
  function financeDecide(id, actorId, d, o = {}) {
    const { cl, actor, step: st } = assignedActor(id, actorId, 'finance', 'finance', 'finance');
    if (!['post', 'revision', 'reject'].includes(d)) throw new Error('Unsupported finance decision.');
    st.by = actorId; st.at = stamp(); st.comment = o.comment || '';
    if (d === 'post') {
      st.status = 'verified';
      cl.finance = { checklist: o.checklist, glCode: o.glCode, costCenter: o.costCenter, verifiedBy: actorId, at: st.at };
      const gl = db.config.glCodes.find((g) => g.code === o.glCode), emp = user(cl.employeeId);
      cl.tigg = {
        ref: 'TIGG-JV-' + String(++db.tiggSeq).padStart(5, '0'), at: st.at, narration: cl.id + ' · ' + cl.title + ' · ' + emp.name,
        lines: [{ side: 'Dr', account: o.glCode + ' – ' + (gl ? gl.name : ''), costCenter: o.costCenter, amount: cl.approvedAmount },
                { side: 'Cr', account: db.config.payableAccount + ' (' + emp.name + ')', costCenter: '', amount: cl.approvedAmount }]
      };
      cl.status = 'posted';
      hist(cl, actor, 'Verified & posted to Tigg', cl.tigg.ref + ' · ' + money(cl.approvedAmount) + ' · GL ' + o.glCode + ' · ' + o.costCenter);
      audit(actor, 'Posted to Tigg', cl.id, cl.tigg.ref + ' · GL ' + o.glCode + ' · ' + o.costCenter + ' · ' + money(cl.approvedAmount));
    }
    if (d === 'revision') {
      st.status = 'revision'; cl.status = 'revision'; cl.revisionNote = o.comment || ''; cl.revisionBy = actorId;
      hist(cl, actor, 'Revision requested — Finance', o.comment); audit(actor, 'Claim revision requested', cl.id, 'Finance · ' + (o.comment || ''));
    }
    if (d === 'reject') {
      st.status = 'rejected'; cl.status = 'rejected';
      hist(cl, actor, 'Rejected — Finance', o.comment); audit(actor, 'Claim rejected', cl.id, 'Finance · ' + (o.comment || ''));
    }
    save();
  }

  /* ------------------------------------------------------------------ payment (after posting to Tigg) */
  const PAY_METHODS = ['Bank transfer', 'Payroll', 'eSewa', 'Cheque', 'Cash'];
  const isPaid = (cl) => !!(cl.payment && cl.payment.status === 'paid');
  function markPaid(id, actorId, o) {
    const cl = getClaim(id), actor = user(actorId);
    if (!cl) throw new Error('Claim not found.');
    if (!actor) throw new Error('Finance reviewer not found.');
    if (actor.id === cl.employeeId) throw new Error('Self-approval is not allowed.');
    if (actor.role !== 'finance' || !cl.steps.some((step) => step.kind === 'finance' && step.approverId === actor.id)) {
      throw new Error('Only this claim’s assigned finance reviewer can record payment.');
    }
    if (cl.status !== 'posted' || isPaid(cl)) return;
    cl.payment = { status: 'paid', amount: cl.approvedAmount, date: o.date, method: o.method, ref: o.ref || '', note: o.note || '', by: actorId, at: stamp() };
    const det = [money(cl.approvedAmount), o.method, o.ref, 'paid on ' + fmtDate(o.date)].filter(Boolean).join(' · ');
    hist(cl, actor, 'Marked as paid', det + (o.note ? ' · ' + o.note : ''));
    audit(actor, 'Claim paid', cl.id, det);
    save();
  }
  function markUnpaid(id, actorId, reason) {
    const cl = getClaim(id), actor = user(actorId);
    if (!cl) throw new Error('Claim not found.');
    if (!actor) throw new Error('Finance reviewer not found.');
    if (actor.id === cl.employeeId) throw new Error('Self-approval is not allowed.');
    if (actor.role !== 'finance' || !cl.steps.some((step) => step.kind === 'finance' && step.approverId === actor.id)) {
      throw new Error('Only this claim’s assigned finance reviewer can undo payment.');
    }
    if (!isPaid(cl)) return;
    const was = cl.payment;
    cl.payment = null;
    hist(cl, actor, 'Payment undone', [was.method, was.ref, reason].filter(Boolean).join(' · '));
    audit(actor, 'Claim payment undone', cl.id, [money(was.amount), was.ref, reason].filter(Boolean).join(' · '));
    save();
  }

  /* ------------------------------------------------------------------ UI helpers */
  const STATUS = {
    in_approval: ['chip-pending', 'Pending approval'],
    revision: ['chip-correction', 'Revision requested'],
    finance: ['chip-finance', 'Finance verification'],
    posted: ['chip-approved', 'Posted to Tigg'],
    rejected: ['chip-rejected', 'Rejected']
  };
  function statusChip(cl) {
    const m = cl.status === 'posted' ? (isPaid(cl) ? ['chip-approved', 'Paid'] : ['chip-correction', 'Posted · Unpaid']) : STATUS[cl.status];
    return '<span class="chip ' + m[0] + '">' + m[1] + '</span>';
  }
  function flagChips(cl) {
    return (cl.flags.alerts || []).map((a) => '<span class="chip chip-rejected">⚠ ' + esc(a.replace(/\?$/, '')) + '</span>').join(' ') +
      (cl.approvedAmount !== cl.amount ? ' <span class="chip chip-correction">Partial</span>' : '');
  }
  function timeline(cl) {
    const items = [{ cls: 'dot dot-done', n: '✓', label: 'Submitted', sub: fmtDate(cl.created) + (cl.version > 1 ? ' · version ' + cl.version : '') }];
    cl.steps.forEach((s, i) => {
      const who = user(s.approverId), name = who ? esc(who.name) : '—', by = user(s.by), byName = esc(by ? by.name : name);
      let cls = 'dot', sub;
      if (s.status === 'approved' || s.status === 'verified') { cls += ' dot-done'; sub = (s.status === 'verified' ? 'Verified' : 'Approved') + ' by ' + byName + ' · ' + s.at; }
      else if (s.status === 'partial') { cls += ' dot-done'; sub = 'Partially approved ' + money(s.amount) + ' by ' + byName + ' · ' + s.at; }
      else if (s.status === 'rejected') { cls += ' dot-stop'; sub = 'Rejected by ' + byName + ' · ' + s.at; }
      else if (s.status === 'revision') { cls += ' dot-warn'; sub = 'Revision requested by ' + byName + ' · ' + s.at; }
      else if (s.status === 'pending') { cls += ' dot-cur'; sub = 'Waiting for ' + name; }
      else sub = (cl.status === 'rejected' || cl.status === 'revision' ? 'Not reached · ' : 'Up next · ') + name;
      if (s.comment) sub += '<br>“' + esc(s.comment) + '”';
      sub += '<br><span class="reason">' + esc(s.reason || '') + '</span>';
      items.push({ cls, n: i + 2, label: esc(s.label), sub });
    });
    items.push({ cls: 'dot' + (cl.tigg ? ' dot-done' : ''), n: cl.steps.length + 2, label: 'Tigg entry', sub: cl.tigg ? esc(cl.tigg.ref) + ' · ' + cl.tigg.at : 'After finance verification' });
    const p = cl.payment, payer = p && user(p.by);
    items.push({ cls: 'dot' + (isPaid(cl) ? ' dot-done' : cl.tigg ? ' dot-cur' : ''), n: cl.steps.length + 3, label: 'Payment',
      sub: isPaid(cl) ? 'Paid ' + money(p.amount) + ' on ' + fmtDate(p.date) + ' · ' + esc(p.method) + (p.ref ? ' · ' + esc(p.ref) : '') + '<br>Marked by ' + esc(payer ? payer.name : '') + ' · ' + p.at
        : cl.tigg ? 'Waiting for finance to pay' : 'After posting to Tigg' });
    return items.map((s, i) => '<div class="tl"><div class="dotc"><div class="' + s.cls + '">' + s.n + '</div>' + (i < items.length - 1 ? '<div class="line"></div>' : '') + '</div>' +
      '<div class="txt"><div style="font-weight:600;margin-top:3px">' + s.label + '</div><div class="sub">' + s.sub + '</div></div></div>').join('');
  }
  function historyHtml(cl) {
    return cl.history.slice().reverse().map((h) => '<div class="hrow"><div class="sub num">' + esc(h.at) + '</div><div><b>' + esc(h.by) + '</b> <span class="sub">(' + esc(h.role) + ')</span> — ' + esc(h.action) +
      (h.comment ? '<div class="sub">' + esc(h.comment) + '</div>' : '') + '</div></div>').join('');
  }
  function catIcon(cat, size) {
    size = size || 40;
    const col = (cat && cat.color) || '#2563EB';
    return '<span class="cat-ico" aria-hidden="true" style="width:' + size + 'px;height:' + size + 'px;background:' + col + '1A;color:' + col + '">' + esc(((cat && cat.name) || '?').split(' ').map((w) => w[0]).join('').slice(0, 2)) + '</span>';
  }
  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 2400);
  }
  function session(page, id) {
    const k = 'xp_session_' + page;
    try { if (id === undefined) return localStorage.getItem(k); if (id === null) localStorage.removeItem(k); else localStorage.setItem(k, id); } catch (e) {}
    return null;
  }

  /* ------------------------------------------------------------------ seed claims (run through the real engines) */
  function seed() {
    db = { users: seedUsers(), config: seedConfig(), claims: [], audit: [], seq: 1000, tiggSeq: 0 };
    db.config.categories.forEach(normChecklist);
    const admin = user('u1');
    NOW = '2026-09-15'; audit(admin, 'Business rules updated', 'Rules', 'Receipt above Rs. 1,000 · claim within 30 days');
    NOW = '2026-09-16'; audit(admin, 'Workflow created', 'Company default', '≤5,000 line manager · ≤50,000 Manager B · above → Senior manager');
    NOW = '2026-09-18'; audit(admin, 'Category created', 'Team Bonding', 'Budget Rs. 25,000 · over budget → senior manager');
    NOW = '2026-09-18'; audit(admin, 'Form updated', 'Team Bonding', '14 fields · 3 conditional');

    const A = (date, id, who, d, o) => { NOW = date; decide(id, who, d, o || {}); };
    const P = (date, id) => {
      NOW = date; const cl = getClaim(id), ck = {};
      checklistFor(cl).forEach((x) => { ck[x] = true; });
      financeDecide(id, cl.steps[cl.current].approverId, 'post', { checklist: ck, glCode: defaultGL(cl), costCenter: defaultCC(cl) });
    };
    const PEOPLE = {
      en1: ['Samrat Shrestha', 'Priya Adhikari', 'Suman Lama', 'Ram Karki', 'Deepak Shrestha', 'Asha Tamang', 'Bibek Poudel', 'Manisha KC', 'Rojan Maharjan', 'Sabina Thapa', 'Nirajan Bista', 'Pooja Basnet', 'Kiran Ghimire', 'Sujata Rai', 'Anil Khadka'],
      en2: ['Nabin Magar', 'Kriti Joshi', 'Anita Rai', 'Hari Gurung', 'Sunil Karki', 'Rachana Shah', 'Prakash Bhandari', 'Smriti Pandey', 'Ujjwal Dahal', 'Laxmi Sherpa', 'Bishal Rana', 'Sarita Koirala', 'Dipesh Oli', 'Nisha Acharya']
    };
    // people who attended + the amount spent on each (equal split, remainder on the first row)
    const split = (names, amt) => { const each = Math.floor(amt / names.length); return names.map((n, i) => ({ name: n, amount: i === 0 ? amt - each * (names.length - 1) : each })); };
    const TB = (emp, name, date, ppl, amt, extra) => Object.assign({ eventName: name, team: 'Content Management Team', applicantName: user(emp).name,
      eventDate: date, period: date, claimQuarter: 'Q2', lastClaimQuarter: 'Q1', amount: amt, budgetAvailable: 'yes',
      attendees: split(PEOPLE[user(emp).entityId].slice(0, ppl), amt),
      expenseItems: [{ particulars: 'Team bonding expenses', invoiceNumber: 'TB-' + date.replace(/\D/g, ''), amount: amt, remarks: '' },
        { particulars: '', invoiceNumber: '', amount: '', remarks: '' }, { particulars: '', invoiceNumber: '', amount: '', remarks: '' },
        { particulars: '', invoiceNumber: '', amount: '', remarks: '' }, { particulars: '', invoiceNumber: '', amount: '', remarks: '' },
        { particulars: '', invoiceNumber: '', amount: '', remarks: '' }, { particulars: '', invoiceNumber: '', amount: '', remarks: '' }],
      receipt: [name.split(' – ').pop().toLowerCase().replace(/\W+/g, '-') + '-bill.pdf'] }, extra || {});
    const ST = (date, emp, tag, values) => { NOW = date; return submit({ employeeId: emp, categoryId: 'c-team', tagId: tag, values }).id; };

    // FSBC · Outstation trip — over budget and above Rs. 50,000 → senior manager
    ST('2026-11-01', 'e1', 't-out', TB('e1', 'Symmetrons team bonding – Dhulikhel retreat', '2026-11-01', 15, 52500, {
      justification: 'Resort price increased after Tihar; bus hire for the hill road cost more than planned.', supportDocs: ['budget-extension-email.pdf'] }));
    // FSBC · Local outing — within budget
    ST('2026-10-30', 'e2', 't-local', TB('e2', 'Team bonding – Nagarkot outing', '2026-10-30', 12, 17400));
    // SACA FSI · Team dinner — within budget, manager approved → finance
    const b1 = ST('2026-10-29', 'e3', 't-din', TB('e3', 'Symmetrons team bonding – bowling night', '2026-10-29', 8, 11200));
    A('2026-10-30', b1, 'm2', 'approve', { comment: 'Enjoy!' });
    // SACA FSI · Local outing — over budget: line manager + senior manager approved → finance
    const b2 = ST('2026-10-25', 'e4', 't-local', TB('e4', 'Symmetrons team bonding – Kakani hike', '2026-10-25', 10, 21500, {
      justification: 'Jeep hire cost more due to road conditions after rain; quote attached.', supportDocs: ['jeep-quote.pdf'] }));
    A('2026-10-26', b2, 'm3', 'approve', { comment: 'Good for morale' });
    A('2026-10-27', b2, 'm4', 'approve', { comment: 'Approved as one-off' });
    // SACA FSI · Festival celebration — posted to Tigg
    const b3 = ST('2026-10-21', 'e3', 't-fes', TB('e3', 'Tihar team celebration', '2026-10-21', 14, 16100));
    A('2026-10-22', b3, 'm2', 'approve'); P('2026-10-23', b3);
    // FSBC · Team dinner — over budget, line manager approved → waiting on senior manager
    const b4 = ST('2026-10-31', 'e5', 't-din', TB('e5', 'Symmetrons team bonding – cooking class', '2026-10-31', 10, 14500, {
      justification: 'Newari cooking workshop for 10 people; price includes ingredients.', supportDocs: ['workshop-quote.pdf'] }));
    A('2026-11-01', b4, 'm1', 'approve', { comment: 'Fine by me' });

    seedCompleted();
    NOW = null;
    save();
  }

  /* demo claims finance has finished (paid, sent back, rejected) — shows in Finance › Completed */
  function seedCompleted() {
    db.demoCompleted = true;
  }

  db = load();
  if (!db) seed();
  // add the Completed demo claims once to data saved before they existed
  if (!db.demoCompleted) { seedCompleted(); NOW = null; save(); }
  // update older saved data that still has the original reimbursement wording (admin edits are left alone)
  (function migrate() {
    let changed = false;
    const standardCategories = seedConfig().categories;
    const keepCategoryIds = ['c-team', 'c-outstation', 'c-expense'];
    const teamCategory = db.config.categories.find((x) => x.id === 'c-team');
    if (teamCategory && teamCategory.formVersion !== 4) {
      const standard = standardCategories.find((x) => x.id === 'c-team');
      if (standard) { teamCategory.fields = clone(standard.fields); teamCategory.formVersion = 4; changed = true; }
    }
    ['c-outstation', 'c-expense'].forEach((id) => {
      const standard = standardCategories.find((x) => x.id === id);
      const current = db.config.categories.find((x) => x.id === id);
      if (!current && standard) {
        db.config.categories.push(clone(standard)); changed = true;
      } else if (current && standard && current.formVersion !== standard.formVersion) {
        current.fields = clone(standard.fields); current.formVersion = standard.formVersion; changed = true;
      }
    });
    // Projects were removed: clear them from older saved data
    if (db.config.projects) {
      delete db.config.projects;
      db.config.workflows = db.config.workflows.filter((w) => w.scope.type !== 'project');
      db.claims.forEach((x) => { delete x.projectId; });
      changed = true;
    }
    // Entity and Company default workflow scopes were removed: clear them from older saved data
    if (db.config.workflows.some((w) => !['category', 'employee'].includes(w.scope.type))) {
      db.config.workflows = db.config.workflows.filter((w) => ['category', 'employee'].includes(w.scope.type));
      changed = true;
    }
    const financeUsers = db.users.filter((u) => u.role === 'finance');
    financeUsers.forEach((f) => {
      if (f.entityId) return;
      const manager = db.users.find((u) => u.role === 'manager' && u.financeId === f.id && u.entityId);
      f.entityId = manager ? manager.entityId : (db.config.entities[0] || {}).id;
      changed = true;
    });
    db.users.filter((u) => u.role === 'manager').forEach((m) => {
      const current = user(m.financeId);
      if (current && current.entityId === m.entityId) return;
      const matching = financeUsers.find((f) => f.entityId === m.entityId);
      if (matching && m.financeId !== matching.id) { m.financeId = matching.id; changed = true; }
    });
    const c = db.config.categories.find((x) => x.id === 'c-reimb');
    if (c && ['Use the subcategory GL. Medical bills need doctor prescription.', 'Use the subcategory GL. The physical (original) document must be submitted to finance for every claim. Medical bills also need a doctor’s prescription.'].includes(c.accounting)) {
      c.accounting = REIMB_ACCOUNTING; changed = true;
    }
    const oldLists = [['Bill or receipt', 'Prescription (medical only)'], ['Bill or receipt', 'Physical (original) document received', 'Doctor’s prescription (medical bills)'], ['Physical (original) document received', 'Doctor’s prescription (medical bills)']];
    if (c && oldLists.some((l) => JSON.stringify(l) === JSON.stringify(c.checklist))) { c.checklist = clone(REIMB_CHECKLIST); changed = true; }
    if (db.config.categories.some((x) => x.checklist.some((i) => typeof i === 'string'))) { db.config.categories.forEach(normChecklist); changed = true; }
    const archived = db.archivedCategories || [];
    const legacyReceipt = Object.prototype.hasOwnProperty.call(db.config.rules, 'receiptAbove') ? db.config.rules.receiptAbove : 1000;
    const legacyFinanceEdit = Object.prototype.hasOwnProperty.call(db.config.rules, 'financeEditGL') ? db.config.rules.financeEditGL : true;
    const defaultFinanceRules = {
      receiptAbove: legacyReceipt == null || legacyReceipt === '' || Number(legacyReceipt) <= 0 ? null : Number(legacyReceipt),
      financeEditGL: legacyFinanceEdit !== false
    };
    db.config.categories.concat(archived).forEach((cat) => {
      cat.financeRules = cat.financeRules || {};
      if (!Object.prototype.hasOwnProperty.call(cat.financeRules, 'receiptAbove')) { cat.financeRules.receiptAbove = defaultFinanceRules.receiptAbove; changed = true; }
      if (!Object.prototype.hasOwnProperty.call(cat.financeRules, 'financeEditGL')) { cat.financeRules.financeEditGL = defaultFinanceRules.financeEditGL; changed = true; }
    });
    if (Object.prototype.hasOwnProperty.call(db.config.rules, 'receiptAbove')) { delete db.config.rules.receiptAbove; changed = true; }
    if (Object.prototype.hasOwnProperty.call(db.config.rules, 'financeEditGL')) { delete db.config.rules.financeEditGL; changed = true; }
    if (archived.some((x) => x.checklist.some((i) => typeof i === 'string'))) { archived.forEach(normChecklist); changed = true; }
    db.config.categories.filter((x) => !keepCategoryIds.includes(x.id)).forEach((x) => {
      x.active = false;
      if (!archived.some((a) => a.id === x.id)) { archived.push(x); changed = true; }
    });
    if (db.config.categories.some((x) => !keepCategoryIds.includes(x.id))) {
      db.config.categories = db.config.categories.filter((x) => keepCategoryIds.includes(x.id));
      changed = true;
    }
    if (db.archivedCategories !== archived) { db.archivedCategories = archived; changed = true; }
    if (db.config.workflows.some((w) => w.scope.type === 'category' && !keepCategoryIds.includes(w.scope.value))) {
      db.config.workflows = db.config.workflows.filter((w) => w.scope.type !== 'category' || keepCategoryIds.includes(w.scope.value));
      changed = true;
    }
    db.claims.forEach((cl) => {
      if (!['in_approval', 'finance'].includes(cl.status)) return;
      const step = cl.steps && cl.steps[cl.current], emp = user(cl.employeeId);
      if (!step || !emp || step.approverId !== emp.id) return;
      const replacement = step.kind === 'finance'
        ? financeApprover(emp, user(emp.managerId))
        : managerApprover(emp, emp.managerId, cl.steps.slice(0, cl.current).map((s) => s.approverId));
      step.approverId = replacement ? replacement.id : null;
      step.reason = replacement ? step.reason + ' · reassigned to prevent self-approval' : 'No eligible alternate approver is configured';
      changed = true;
    });
    if (changed) save();
  })();

  window.addEventListener('storage', (e) => { if (e.key === KEY) { db = load() || db; if (window.render) window.render(); } });

  window.CF = {
    get db() { return db; },
    get config() { return db.config; },
    save, reset() { try { localStorage.removeItem(KEY); } catch (e) {} seed(); location.reload(); },
    user, category, getClaim, byRole: (r) => db.users.filter((u) => u.role === r),
    money, fmtDate, today, esc, clone, uid, initials: (n) => (n || '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase(),
    TYPES, OPS, NUMERIC, evalExpr,
    form: { compute, validate, mount: mountForm, summary: summaryHtml, initial: initialValues, amountKey, fmtValue },
    route, previewRoute, tierRange, defaultGL, defaultCC, checklistFor,
    submit, submitBatch, duplicateInvoice, resubmit, decide, financeDecide, audit, markPaid, markUnpaid, isPaid, PAY_METHODS,
    statusChip, flagChips, timeline, historyHtml, catIcon, toast, session, STATUS,
    activeCategories: () => db.config.categories.filter((c) => c.active),
    entity, catEntities, categoriesFor, tagOf, budgetFor, budgetCtx, basisLabel, SYS_VARS
  };
})();
