/* Lazy-Loaded Page Chunk: Promissory Note & Agreement Studio (v29) */
(function (global) {
  'use strict';
  global.__GF_CREATE_PN_STUDIO = function (ctx) {
    const {
      getS, getU, esc, tr, inr, nm, mem, vil, active, ist, save, draw, toast,
      openM, closeM, printIsolatedDoc, loanOf, due, syncAndNotifyAdmin,
      emptyStateHtml, go, uid, isStaff, day
    } = ctx;
    const S = new Proxy({}, {
      get: function (_, k) { const s = getS(); return s ? s[k] : undefined; },
      set: function (_, k, v) { const s = getS(); if (s) s[k] = v; return true; },
      has: function (_, k) { const s = getS(); return Boolean(s && k in s); }
    });
    const U = new Proxy({}, {
      get: function (_, k) { const u = getU(); return u ? u[k] : undefined; },
      set: function (_, k, v) { const u = getU(); if (u) u[k] = v; return true; }
    });

/* ---------- Neutral Promissory Note Preparation (Admin Only) ---------- */
function numberToIndianWords(num) {
  const n = Math.floor(Math.abs(Number(num) || 0));
  if (!n) return 'Zero Rupees Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const twoDigits = x => x < 20 ? ones[x] : (tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : ''));
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const hundred = Math.floor((n % 1000) / 100);
  const rem = n % 100;
  if (crore) parts.push((crore >= 100 ? numberToIndianWords(crore).replace(/ Rupees Only$/, '') : twoDigits(crore)) + ' Crore');
  if (lakh) parts.push(twoDigits(lakh) + ' Lakh');
  if (thousand) parts.push(twoDigits(thousand) + ' Thousand');
  if (hundred) parts.push(ones[hundred] + ' Hundred');
  if (rem) parts.push((parts.length ? 'and ' : '') + twoDigits(rem));
  return parts.join(' ').trim() + ' Rupees Only';
}

function numberToTeluguWords(num) {
  const n = Math.floor(Math.abs(Number(num) || 0));
  if (!n) return 'సున్నా రూపాయలు మాత్రమే';
  const ones = ['', 'ఒక', 'రెండు', 'మూడు', 'నాలుగు', 'ఐదు', 'ఆరు', 'ఏడు', 'ఎనిమిది', 'తొమ్మిది', 'పది', 'పదకొండు', 'పన్నెండు', 'పదమూడు', 'పద్నాలుగు', 'పదిహేను', 'పదహారు', 'పదిహేడు', 'పద్దెనిమిది', 'పందొమ్మిది'];
  const tens = ['', '', 'ఇరవై', 'ముప్పై', 'నలభై', 'యాభై', 'అరవై', 'డెబ్బై', 'ఎనభై', 'తొంభై'];
  const two = x => x < 20 ? ones[x] : (tens[Math.floor(x / 10)] + (x % 10 ? ' ' + ones[x % 10] : ''));
  const parts = [];
  const cr = Math.floor(n / 10000000);
  const lk = Math.floor((n % 10000000) / 100000);
  const th = Math.floor((n % 100000) / 1000);
  const hd = Math.floor((n % 1000) / 100);
  const rm = n % 100;
  if (cr) parts.push(cr === 1 ? (lk || th || hd || rm ? 'ఒక కోటి' : 'కోటి') : two(cr) + ' కోట్ల');
  if (lk) parts.push(lk === 1 ? 'ఒక లక్ష' : two(lk) + ' లక్షల');
  if (th) parts.push(th === 1 ? (hd || rm ? 'వెయ్యి' : 'ఒక వెయ్యి') : two(th) + (hd || rm ? ' వేల' : ' వేల'));
  if (hd) parts.push(hd === 1 ? (rm ? 'నూట' : 'వంద') : ones[hd] + ' వందల');
  if (rm) parts.push(two(rm));
  return parts.join(' ').trim() + ' రూపాయలు మాత్రమే';
}

function buildEmptyPNoteDraft() {
  const lnd = (S && S.settings && S.settings.lender) ? S.settings.lender : {};
  const dStr = ist();
  return {
    id: '',
    mid: '',
    docType: 'pnote',
    paperColor: 'green',
    duplexSheet: true,
    agrBrand: 'neutral',
    syncToMember: true,
    noteNo: '',
    date: dStr,
    startDate: dStr,
    repayMode: 'Cash / Collector / Official UPI',
    customClauses: '',
    customTitle: '',
    customMatter: '',
    place: '',
    docLang: 'bi',
    bName: '',
    bRelType: 'S/o',
    bRelName: '',
    bAge: '',
    bPhone: '',
    bAddr: '',
    bIdType: 'Aadhaar',
    bIdNo: '',
    lName: lnd.name || '',
    lRelType: lnd.relType || 'S/o',
    lRelName: lnd.relName || '',
    lPhone: lnd.phone || '',
    lAddr: lnd.address || '',
    saveLender: true,
    amt: '',
    mode: 'Cash',
    refNo: '',
    purpose: 'Personal / Family Necessity',
    termType: 'demand',
    rate: '2',
    rateUnit: 'per100',
    repay: '',
    inst: '',
    weeks: '20',
    day: 'Sunday',
    dueDate: '',
    penaltyType: 'none',
    penaltyVal: '',
    penaltyGrace: '',
    penaltyTillDate: '',
    penaltyActionType: 'handover',
    penaltyAction: 'Surety / pledged security handed over to & taken over by Lender without objection',
    penaltyNote: '',
    suretyMode: 'both',
    suretyLiableAfterDate: true,
    sName: '',
    sRel: '',
    sPhone: '',
    sAddr: '',
    sAsset: '',
    jurisdiction: '',
    includeStamp: true,
    includeLti: true,
    signPerPage: true,
    includeW1: true,
    includeW2: true,
    w1Name: '', w1Rel: '', w1Addr: '', w1Phone: '',
    w2Name: '', w2Rel: '', w2Addr: '', w2Phone: ''
  };
}

function getPNoteDraft() {
  if (!window.pnDraft) window.pnDraft = buildEmptyPNoteDraft();
  return window.pnDraft;
}

function openPNoteForMember(mid) {
  const prevDraft = (typeof window !== 'undefined' && window.pnDraft) ? window.pnDraft : null;
  const preserveNotice = Boolean(prevDraft && prevDraft.docType === 'notice');
  const m = mem(mid);
  const d = buildEmptyPNoteDraft();
  if (preserveNotice) {
    d.docType = 'notice';
    d.customTitle = prevDraft.customTitle || '';
    d.customMatter = prevDraft.customMatter || '';
  }
  if (m) {
    const v = vil(m.vid);
    const k = (S.kyc && S.kyc[m.id]) ? S.kyc[m.id] : null;
    const cyc = loanCycle(m);
    const actLoan = loanOf(m);
    d.mid = m.id;
    d.suretyMode = 'none';
    d.noteNo = 'PN-' + ist().replace(/-/g, '') + '-' + Math.floor(100 + Math.random() * 900);
    d.bName = m.name || '';
    d.bPhone = m.phone || '';
    d.bAddr = (k && (k.addr || k.address)) ? (k.addr || k.address) : (v ? v.name : '');
    d.place = v ? v.name : '';
    d.jurisdiction = v ? v.name : '';
    const kAad = (k && (k.aadhaar || k.aadhar)) ? (k.aadhaar || k.aadhar) : '';
    if (kAad) {
      d.bIdType = 'Aadhaar';
      d.bIdNo = /^\d{4}$/.test(kAad) ? ('XXXX-XXXX-' + kAad) : kAad;
    }
    if (k && typeof queueKycMediaLoad === 'function' && ((k.hasPhoto && !k.photo) || (k.hasSign && !k.digSign))) {
      queueKycMediaLoad(m.id);
    }
    const baseAmt = cyc.amt || actLoan.amt || 0;
    if (baseAmt > 0) {
      d.amt = String(baseAmt);
      d.repay = String(cyc.repay || actLoan.repay || Math.round(baseAmt * 1.2));
      d.inst = String(cyc.inst || actLoan.inst || '');
      d.weeks = String(cyc.totalInst || 20);
      if (v && v.day) d.day = v.day;
      d.termType = 'weekly';
    }
  }
  window.pnDraft = d;
  if (!isStaff()) return toast(tr('Staff login required', 'సిబ్బంది లాగిన్ అవసరం'));
  go('pn');
}

function readPNoteFromDom() {
  const d = getPNoteDraft();
  const val = id => { const el = document.getElementById(id); return el ? el.value : undefined; };
  const chk = id => { const el = document.getElementById(id); return el ? Boolean(el.checked) : undefined; };
  const map = {
    noteNo: 'pn_no', date: 'pn_date', place: 'pn_place', docLang: 'pn_lang',
    bName: 'pn_bname', bRelType: 'pn_brel_type', bRelName: 'pn_brel_name', bAge: 'pn_bage',
    bPhone: 'pn_bphone', bAddr: 'pn_baddr', bIdType: 'pn_bid_type', bIdNo: 'pn_bid_no',
    lName: 'pn_lname', lRelType: 'pn_lrel_type', lRelName: 'pn_lrel_name', lPhone: 'pn_lphone', lAddr: 'pn_laddr',
    amt: 'pn_amt', mode: 'pn_mode', refNo: 'pn_refno', purpose: 'pn_purpose',
    termType: 'pn_term_type', rate: 'pn_rate', rateUnit: 'pn_rate_unit',
    repay: 'pn_repay', inst: 'pn_inst', weeks: 'pn_weeks', day: 'pn_day', dueDate: 'pn_due_date',
    penaltyType: 'pn_pen_type', penaltyVal: 'pn_pen_val', penaltyGrace: 'pn_pen_grace',
    penaltyTillDate: 'pn_pen_till', penaltyActionType: 'pn_pen_act_type', penaltyAction: 'pn_pen_action', penaltyNote: 'pn_pen_note',
    docType: 'pn_doc_type', paperColor: 'pn_paper_color', agrBrand: 'pn_agr_brand', startDate: 'pn_start_date', repayMode: 'pn_repay_mode', customClauses: 'pn_custom_clauses',
    customTitle: 'pn_custom_title', customMatter: 'pn_custom_matter',
    suretyMode: 'pn_sur_mode', sName: 'pn_sname', sRel: 'pn_srel', sPhone: 'pn_sphone', sAddr: 'pn_saddr', sAsset: 'pn_sasset',
    jurisdiction: 'pn_jurisdiction',
    w1Name: 'pn_w1_name', w1Rel: 'pn_w1_rel', w1Addr: 'pn_w1_addr', w1Phone: 'pn_w1_phone',
    w2Name: 'pn_w2_name', w2Rel: 'pn_w2_rel', w2Addr: 'pn_w2_addr', w2Phone: 'pn_w2_phone'
  };
  Object.keys(map).forEach(k => {
    const v = val(map[k]);
    if (v !== undefined) d[k] = v;
  });
  const sl = chk('pn_save_lender'); if (sl !== undefined) d.saveLender = sl;
  const is = chk('pn_stamp'); if (is !== undefined) d.includeStamp = is;
  const il = chk('pn_lti'); if (il !== undefined) d.includeLti = il;
  const idup = chk('pn_duplex'); if (idup !== undefined) d.duplexSheet = idup;
  const ispp = chk('pn_sign_per_page'); if (ispp !== undefined) d.signPerPage = ispp;
  const iw1 = chk('pn_inc_w1'); if (iw1 !== undefined) d.includeW1 = iw1;
  const iw2 = chk('pn_inc_w2'); if (iw2 !== undefined) d.includeW2 = iw2;
  const isa = chk('pn_sur_after_date'); if (isa !== undefined) d.suretyLiableAfterDate = isa;
  const ism = chk('pn_sync_mem'); if (ism !== undefined) d.syncToMember = ism;
  return d;
}

function markPNoteDirtyIfCollector(d) {
  if (U.role !== 'a' && d && d.id && isPNoteApproved(d)) d._dirty = true;
}

function updatePNoteLive() {
  const d = readPNoteFromDom();
  const wasDirty = Boolean(d._dirty);
  markPNoteDirtyIfCollector(d);
  if (U.role !== 'a' && !wasDirty && d._dirty) {
    const ab = document.getElementById('pn_action_bar');
    if (ab) ab.innerHTML = renderPNoteActionBar(d);
    const sb = document.getElementById('pn_status_banner');
    if (sb) sb.innerHTML = renderPNoteStatusBanner(d);
  }
  const wEl = document.getElementById('pn_words');
  if (wEl) {
    if (Number(d.amt) > 0) {
      wEl.textContent = (d.docLang === 'te') ? numberToTeluguWords(d.amt) : numberToIndianWords(d.amt);
    } else {
      wEl.textContent = tr('Enter amount to convert into words', 'మొత్తం నమోదు చేస్తే అక్షరాలలో కనిపిస్తుంది');
    }
  }
  const prevEl = document.getElementById('pn_preview_box');
  if (prevEl) prevEl.innerHTML = buildPromissoryNoteBodyHtml(d, false);
}

function autoCalcPNoteWeekly() {
  const d = readPNoteFromDom();
  markPNoteDirtyIfCollector(d);
  const a = Number(d.amt) || 0;
  const w = Math.max(1, Number(d.weeks) || 20);
  if (!(a > 0)) return toast(tr('Enter Principal amount first', 'ముందుగా అసలు మొత్తం నమోదు చేయండి'));
  const c = calcLoanMetrics(a, w);
  d.repay = String(c.repay);
  d.inst = String(c.weekly);
  d.weeks = String(c.weeks);
  draw();
}

function duplicateSavedPNote(id) {
  const f = (S.pnotes || []).find(x => x.id === id);
  if (!f) return;
  if (U.role !== 'a' && !isPNoteApproved(f)) {
    return toast(tr('Duplicate & print unlock after Admin approves this form', 'అడ్మిన్ ఆమోదించిన తర్వాత మాత్రమే ఈ ఆప్షన్ అన్‌లాక్ అవుతుంది'));
  }
  const copy = Object.assign(buildEmptyPNoteDraft(), f, {
    id: '',
    date: ist(),
    noteNo: f.mid ? ('PN-' + ist().replace(/-/g, '') + '-' + Math.floor(100 + Math.random() * 900)) : '',
    createdBy: U.role === 'a' ? 'Admin' : 'Collector',
    status: U.role === 'a' ? 'approved' : 'draft',
    approvedBy: U.role === 'a' ? 'Admin' : '',
    approvedAt: U.role === 'a' ? Date.now() : 0,
    submittedAt: 0,
    rejectReason: '',
    _dirty: false
  });
  window.pnDraft = copy;
  draw();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  toast(tr('Loaded as a new copy — update Borrower/Amount and save', 'కొత్త కాపీగా లోడ్ చేయబడింది — వివరాలు మార్చి సేవ్ చేయండి'));
}

function switchPNoteTermMode(val) {
  const d = readPNoteFromDom();
  markPNoteDirtyIfCollector(d);
  d.termType = val;
  if (d.termType === 'weekly' && Number(d.amt) > 0 && !Number(d.repay)) {
    const c = calcLoanMetrics(Number(d.amt), Number(d.weeks) || 20);
    d.repay = String(c.repay);
    d.inst = String(c.weekly);
  } else if (d.termType === 'fixed' && Number(d.amt) > 0 && !Number(d.repay)) {
    d.repay = String(Number(d.amt));
  }
  draw();
}

function togglePNoteSelectAndRedraw(field, val) {
  const d = readPNoteFromDom();
  markPNoteDirtyIfCollector(d);
  d[field] = val;
  if (field === 'docType') {
    if (val === 'pnote') {
      d.paperColor = 'green';
      d.duplexSheet = true;
    } else if (val === 'notice') {
      d.signPerPage = false;
      if (!d.paperColor) d.paperColor = 'white';
    } else if (!d.paperColor) {
      d.paperColor = 'white';
    }
  }
  draw();
}

function getPaperPalette(n) {
  const docType = (n && n.docType) || 'pnote';
  const rawColor = n && n.paperColor;
  const paperColor = (rawColor === 'white' || rawColor === 'green') ? rawColor : (docType === 'pnote' ? 'green' : 'white');
  const isGreen = paperColor === 'green';
  return {
    paperColor,
    isGreen,
    sheetBg: isGreen ? '#d7eedb' : '#ffffff',
    cardBg: isGreen ? '#e4f5e7' : '#fafafa',
    stripBg: isGreen ? '#cbe7d0' : '#f5f5f5',
    borderCol: isGreen ? '#1b5e20' : '#141414',
    subBorderCol: isGreen ? '#558b5b' : '#d4d4d4',
    inkCol: isGreen ? '#0f2b14' : '#141414',
    muteCol: isGreen ? '#2d5733' : '#525252'
  };
}

function setPNoteActionPreset(val) {
  const d = readPNoteFromDom();
  markPNoteDirtyIfCollector(d);
  d.penaltyActionType = val;
  const presets = {
    handover: 'Surety / pledged security handed over to & taken over by Lender without objection',
    auction_adjust: 'Lender may sell / realize handed-over surety asset and adjust proceeds against full balance',
    surety_recover: 'Guarantor / Surety becomes directly liable for full principal, interest & penalty recovery',
    legal_notice: 'Legal notice, civil court recovery & Negotiable Instruments Act action initiated',
    custom: ''
  };
  if (Object.prototype.hasOwnProperty.call(presets, val)) {
    d.penaltyAction = presets[val];
  }
  draw();
}

function extractPNoteContext(n, forPrint) {
  const pal = getPaperPalette(n);
  const amtNum = Number(n.amt) || 0;
  const amtDisp = amtNum > 0 ? inr(amtNum) + '/-' : '₹ ______________/-';
  const amtWords = amtNum > 0 ? numberToIndianWords(amtNum) : '____________________________________ Rupees Only';
  const amtWordsTe = amtNum > 0 ? numberToTeluguWords(amtNum) : '____________________________________ రూపాయలు మాత్రమే';
  const bName = (n.bName || '').trim() || '__________________________';
  const bRel = (n.bRelName || '').trim() ? `${esc(n.bRelType || 'S/o')} ${esc(n.bRelName.trim())}` : `${esc(n.bRelType || 'S/o')} ______________________`;
  const bAddr = (n.bAddr || '').trim() || '________________________________';
  const bPhone = (n.bPhone || '').trim() || '________________';
  const bAge = (n.bAge || '').trim() ? `, Age: ${esc(n.bAge.trim())} yrs` : '';
  const bId = (n.bIdNo || '').trim() ? `${esc(n.bIdType || 'ID')}: ${esc(n.bIdNo.trim())}` : '';
  const lName = (n.lName || '').trim() || '__________________________';
  const lRel = (n.lRelName || '').trim() ? `${esc(n.lRelType || 'S/o')} ${esc(n.lRelName.trim())}` : `${esc(n.lRelType || 'S/o')} ______________________`;
  const lAddr = (n.lAddr || '').trim() || '________________________________';
  const lPhone = (n.lPhone || '').trim() || '________________';
  const placeDisp = (n.place || '').trim() || '________________';
  const jurDisp = (n.jurisdiction || n.place || '').trim() || 'Local Civil Jurisdiction';
  const dateDisp = (n.date || ist()).trim();
  const startDisp = (n.startDate || dateDisp).trim();
  const modeDisp = esc(n.mode || 'Cash') + ((n.refNo || '').trim() ? ` (Ref: ${esc(n.refNo.trim())})` : '');
  const purposeDisp = esc((n.purpose || '').trim() || 'Personal / Family Necessity');
  const dl = n.docLang || 'bi';
  const showEn = dl === 'en' || dl === 'bi';
  const showTe = dl === 'te' || dl === 'bi';
  const lbl = (enTxt, teTxt) => dl === 'te' ? teTxt : (dl === 'en' ? enTxt : `${enTxt} / ${teTxt}`);

  let enRepayClause = '';
  let teRepayClause = '';
  if (n.termType === 'weekly') {
    const rep = Number(n.repay) || amtNum;
    const wInst = Number(n.inst) || (rep && Number(n.weeks) ? Math.round(rep / Number(n.weeks)) : 0);
    const wks = Number(n.weeks) || 20;
    const colDay = n.day || 'Sunday';
    enRepayClause = `in agreed total repayable sum of <b>${rep ? inr(rep) + '/-' : '₹_______/-'}</b> payable via weekly installments of <b>${wInst ? inr(wInst) + '/-' : '₹______'}</b> every <b>${esc(colDay)}</b> over <b>${wks} weeks</b> (or earlier on demand without prepayment penalty)`;
    teRepayClause = `మొత్తం చెల్లించాల్సిన <b>${rep ? inr(rep) + '/-' : '₹_______/-'}</b> మొత్తాన్ని వారానికి <b>${wInst ? inr(wInst) + '/-' : '₹______'}</b> చొప్పున ప్రతి <b>${esc(DAYS[colDay] || colDay)}</b>, <b>${wks} వారాలలో</b> (లేదా కోరినప్పుడు ముందుగానైనా) చెల్లించుటకు`;
  } else if (n.termType === 'fixed') {
    const rep = Number(n.repay) || amtNum;
    const ddTxt = (n.dueDate || '').trim() ? ` on or before <b>${esc(n.dueDate.trim())}</b>` : ' on demand';
    const ddTe = (n.dueDate || '').trim() ? ` <b>${esc(n.dueDate.trim())}</b> తేదీ లోపు లేదా అడిగిన వెంటనే` : ' అడిగిన వెంటనే';
    enRepayClause = `as a fixed sum of <b>${rep ? inr(rep) + '/-' : '₹_______/-'}</b> without extra compounding charges${ddTxt}`;
    teRepayClause = `ఎలాంటి అదనపు వడ్డీ ఛార్జీలు లేకుండా నికరంగా <b>${rep ? inr(rep) + '/-' : '₹_______/-'}</b> మొత్తాన్ని${ddTe} తిరిగి చెల్లించుటకు`;
  } else {
    const rateVal = String(n.rate ?? '').trim() || '___';
    const isPer100 = (n.rateUnit || 'per100') === 'per100';
    enRepayClause = isPer100
      ? `<b>ON DEMAND</b>, with simple interest at the rate of <b>₹${esc(rateVal)} per ₹100 per month</b> from this date until the date of full realization`
      : `<b>ON DEMAND</b>, with simple interest at the rate of <b>${esc(rateVal)}% per annum</b> from this date until the date of full realization`;
    teRepayClause = isPer100
      ? `<b>కోరిన వెంటనే (ON DEMAND)</b>, ఈ తేదీ నుండి అసలు పూర్తిగా చెల్లించే వరకు నూటికి నెలకు <b>₹${esc(rateVal)}</b> వడ్డీతో సహా చెల్లించుటకు`
      : `<b>కోరిన వెంటనే (ON DEMAND)</b>, ఈ తేదీ నుండి అసలు పూర్తిగా చెల్లించే వరకు సంవత్సరానికి <b>${esc(rateVal)}%</b> వడ్డీతో సహా చెల్లించుటకు`;
  }

  let enPenClause = '';
  let tePenClause = '';
  const pType = n.penaltyType || 'none';
  const pVal = (n.penaltyVal || '').trim();
  const pGrace = (n.penaltyGrace || '').trim();
  const pTill = (n.penaltyTillDate || '').trim();
  const pAct = (n.penaltyAction || '').trim();
  const pNote = (n.penaltyNote || '').trim();
  const sMode = n.suretyMode || ((n.sName || n.sAsset) ? 'both' : 'none');
  const hasSuretyData = Boolean(
    sMode !== 'none' &&
    ((n.sName || '').trim() || (n.sRel || '').trim() || (n.sPhone || '').trim() || (n.sAddr || '').trim() || (n.sAsset || '').trim())
  );
  if ((pType !== 'none' && (pVal || pNote || pAct)) || pTill || (hasSuretyData && pAct && n.suretyLiableAfterDate !== false)) {
    const graceEn = pGrace ? ` after a grace period of ${esc(pGrace)} days` : '';
    const graceTe = pGrace ? ` (${esc(pGrace)} రోజుల గ్రేస్ పిరియడ్ తర్వాత)` : '';
    const tillEn = pTill ? ` up to <b>${esc(pTill)}</b>` : '';
    const tillTe = pTill ? ` <b>${esc(pTill)}</b> తేదీ వరకు మాత్రమే` : '';
    if (pType === 'fixed_week' && pVal) {
      enPenClause = `In case of delay or default in payment${graceEn}, a fixed penalty / late fee of <b>₹${esc(pVal)}</b> per delayed installment/week shall apply${tillEn}`;
      tePenClause = `చెల్లింపులో ఆలస్యం జరిగినట్లయితే${graceTe}, ప్రతి ఆలస్య వాయిదా/వారానికి <b>₹${esc(pVal)}</b> జరిమానా${tillTe} వర్తిస్తుంది`;
    } else if (pType === 'daily' && pVal) {
      enPenClause = `In case of overdue default${graceEn}, a daily late fee of <b>₹${esc(pVal)} per day</b> shall be payable${tillEn}`;
      tePenClause = `గడువు దాటిన తర్వాత${graceTe}, రోజుకు <b>₹${esc(pVal)}</b> చొప్పున ఆలస్య రుసుము${tillTe} చెల్లించవలెను`;
    } else if (pType === 'extra_pct' && pVal) {
      enPenClause = `Any overdue amount remaining unpaid${graceEn} shall carry an additional default interest of <b>${esc(pVal)}% per month</b>${tillEn}`;
      tePenClause = `గడువు దాటి బకాయి ఉన్న మొత్తంపై${graceTe} నెలవారీ అదనంగా <b>${esc(pVal)}%</b> ఆలస్య వడ్డీ${tillTe} చెల్లించవలెను`;
    }
    if (pNote) {
      enPenClause += (enPenClause ? '. ' : '') + esc(pNote);
      tePenClause += (tePenClause ? '. ' : '') + esc(pNote);
    }
    if (pTill || pAct) {
      const actEnTxt = pAct ? esc(pAct) : 'Surety / pledged security handed over & recovery action initiated';
      const actTeTxt = pAct ? esc(pAct) : 'హామీ/పూచీకత్తు ఆస్తి స్వాధీనం & పూర్తి రికవరీ చర్యలు';
      const afterHdrEn = pTill ? `<b>Manual Action After ${esc(pTill)}:</b> If full settlement is not completed on or before <b>${esc(pTill)}</b>, agreed action will be taken — <b>${actEnTxt}</b>.` : `<b>Manual Action on Default:</b> <b>${actEnTxt}</b>.`;
      const afterHdrTe = pTill ? `<b>${esc(pTill)} తేదీ తర్వాత మాన్యువల్ చర్యలు:</b> ఈ తేదీ లోపు పూర్తి చెల్లింపు జరగకపోతే తీసుకునే చర్యలు — <b>${actTeTxt}</b>.` : `<b>బకాయి చెల్లించని పక్షంలో చర్యలు:</b> <b>${actTeTxt}</b>.`;
      enPenClause += (enPenClause ? '<br>' : '') + afterHdrEn;
      tePenClause += (tePenClause ? '<br>' : '') + afterHdrTe;
    }
  }

  const showSuretyPerson = hasSuretyData && (sMode === 'person' || sMode === 'both' || Boolean((n.sName || '').trim()));
  const showSuretyAsset = hasSuretyData && (sMode === 'property' || sMode === 'both' || Boolean((n.sAsset || '').trim()));

  const penSectionHtml = (enPenClause || tePenClause) ? `
    <div style="border:1px solid ${pal.subBorderCol};border-left:3px solid ${pal.borderCol};background:${pal.cardBg};border-radius:4px;padding:10px 12px;margin-bottom:16px;font-size:12px;line-height:1.6;color:${pal.inkCol};break-inside:avoid;page-break-inside:avoid">
      <div style="font-size:10.5px;font-weight:800;text-transform:uppercase;color:${pal.inkCol};margin-bottom:4px">${lbl('Default, Penalty & Post-Date Action', 'ఆలస్య జరిమానా & గడువు తర్వాత చర్యలు')}</div>
      ${showEn && enPenClause ? `<div>${enPenClause}</div>` : ''}
      ${showTe && tePenClause ? `<div style="${showEn && enPenClause ? 'margin-top:4px' : ''}">${tePenClause}</div>` : ''}
    </div>` : '';

  const suretySectionHtml = hasSuretyData ? `
    <div style="border:1.5px solid ${pal.borderCol};border-radius:4px;padding:12px 14px;background:${pal.cardBg};margin-bottom:18px;font-size:12px;line-height:1.65;color:${pal.inkCol};break-inside:avoid;page-break-inside:avoid">
      <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:${pal.inkCol};border-bottom:1px solid ${pal.subBorderCol};padding-bottom:4px;margin-bottom:8px">${lbl('Surety & Collateral Security Given', 'హామీ & పూచీకత్తు వివరాలు')}</div>
      ${showSuretyAsset && (n.sAsset || '').trim() ? `
        <div style="margin-bottom:8px">
          <div><b>${lbl('Security / Asset / Document Pledged', 'పూచీకత్తు వివరాలు')}:</b> ${esc(n.sAsset.trim())}</div>
          ${(n.suretyLiableAfterDate !== false && (pTill || pAct)) ? `
            ${showEn ? `<div style="font-size:11px;color:${pal.muteCol};margin-top:4px"><b>Agreed Handover Clause:</b> If unpaid on or before ${pTill ? `<b>${esc(pTill)}</b>` : 'the agreed due date'}, the above surety / pledged security stands unconditionally handed over to and enforceable by the Payee/Lender (${esc(pAct || 'to recover full due balance')}).</div>` : ''}
            ${showTe ? `<div style="font-size:11px;color:${pal.muteCol};margin-top:3px"><b>హామీ స్వాధీన నిబంధన:</b> ${pTill ? `<b>${esc(pTill)}</b>` : 'గడువు తేదీ'} లోపు పూర్తి చెల్లింపు జరగని యెడల, పైన పేర్కొన్న పూచీకత్తు ఆస్తి/వస్తువును అప్పు ఇచ్చినవారు పూర్తిగా స్వాధీనపరుచుకొని (Handover) వసూలు చేసుకొనుటకు పూర్తి హక్కు కలిగియుందురు.</div>` : ''}
          ` : ''}
        </div>` : ''}
      ${showSuretyPerson ? `
        <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:14px">
          <div style="flex:1;min-width:220px">
            <div><b>${lbl('Surety / Guarantor Name', 'హామీదారుని పేరు')}:</b> ${(n.sName || '').trim() ? esc(n.sName.trim()) : '____________________'}${(n.sRel || '').trim() ? ` (${esc(n.sRel.trim())})` : ''}</div>
            <div><b>${lbl('Address & Phone', 'చిరునామా & ఫోన్')}:</b> ${(n.sAddr || '').trim() ? esc(n.sAddr.trim()) : '________________'}${(n.sPhone || '').trim() ? ` · ${esc(n.sPhone.trim())}` : ''}</div>
            ${showEn ? `<div style="font-size:11px;color:${pal.muteCol};margin-top:4px">I hereby stand as personal surety and undertake joint & direct responsibility for full repayment of the above debt on demand${(n.suretyLiableAfterDate !== false && pTill) ? `, and acknowledge that if unpaid after <b>${esc(pTill)}</b>, full recovery and legal action shall enforce directly against me as Surety` : ''}.</div>` : ''}
            ${showTe ? `<div style="font-size:11px;color:${pal.muteCol};margin-top:3px">పైన పేర్కొన్న అప్పు తిరిగి చెల్లించడంలో నేను వ్యక్తిగత హామీదారుడిగా పూర్తి బాధ్యత వహిస్తున్నాను${(n.suretyLiableAfterDate !== false && pTill) ? ` మరియు <b>${esc(pTill)}</b> తర్వాత చెల్లించని పక్షంలో నాపై పూర్తి రికవరీ చర్యలకు కట్టుబడి ఉంటాను` : ''}.</div>` : ''}
          </div>
          <div style="text-align:center;min-width:170px">
            <div style="height:34px;border-bottom:1px solid ${pal.borderCol};margin-bottom:4px"></div>
            <div style="font-size:11px;font-weight:700">${lbl('Surety Signature', 'హామీదారుని సంతకం')}</div>
          </div>
        </div>` : ''}
    </div>` : '';

  const wBlocks = [];
  const wRow = (idx, wName, wRel, wAddr, wPhone) => `
    <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 12px;background:${pal.cardBg};break-inside:avoid;page-break-inside:avoid">
      <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:${pal.inkCol};margin-bottom:6px">${idx}. ${lbl('Witness', 'సాక్షి')}</div>
      <div style="font-size:12px;line-height:1.65;color:${pal.inkCol}">
        <div><b>${lbl('Name','పేరు')}:</b> ${(wName || '').trim() ? esc(wName.trim()) : '____________________'}</div>
        <div><b>${lbl('S/o, W/o','తండ్రి / భర్త')}:</b> ${(wRel || '').trim() ? esc(wRel.trim()) : '____________________'}</div>
        <div><b>${lbl('Address','చిరునామా')}:</b> ${(wAddr || '').trim() ? esc(wAddr.trim()) : '____________________'}</div>
        <div><b>${lbl('Phone','మొబైల్')}:</b> ${(wPhone || '').trim() ? esc(wPhone.trim()) : '______________'}</div>
      </div>
      <div style="margin-top:26px;border-top:1px solid ${pal.borderCol};padding-top:4px;font-size:11px;font-weight:700;color:${pal.inkCol};text-align:center">${lbl('Signature', 'సంతకం')}</div>
    </div>`;
  if (n.includeW1 !== false) wBlocks.push(wRow(1, n.w1Name, n.w1Rel, n.w1Addr, n.w1Phone));
  if (n.includeW2 !== false) wBlocks.push(wRow(2, n.w2Name, n.w2Rel, n.w2Addr, n.w2Phone));
  const witnessesHtml = wBlocks.length > 0 ? `
    <div style="display:grid;grid-template-columns:${wBlocks.length === 1 ? '1fr' : (forPrint ? '1fr 1fr' : 'repeat(auto-fit,minmax(min(100%,250px),1fr))')};gap:12px;margin-bottom:22px;break-inside:avoid;page-break-inside:avoid">
      ${wBlocks.join('')}
    </div>` : '';

  return {
    pal,
    amtNum, amtDisp, amtWords, amtWordsTe, bName, bRel, bAddr, bPhone, bAge, bId,
    lName, lRel, lAddr, lPhone, placeDisp, jurDisp, dateDisp, startDisp, modeDisp, purposeDisp,
    dl, showEn, showTe, lbl, enRepayClause, teRepayClause, enPenClause, tePenClause, pTill, pAct,
    hasSuretyData, showSuretyPerson, showSuretyAsset, penSectionHtml, suretySectionHtml, witnessesHtml
  };
}

function buildManualAgreementBodyHtml(n, forPrint) {
  const c = extractPNoteContext(n, forPrint);
  const pal = c.pal;
  const isFirm = n.agrBrand === 'firm';
  const repayModeTxt = esc((n.repayMode || 'Cash / Collector / Official UPI').trim());
  const custLines = String(n.customClauses || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const partyTitleLender = isFirm ? c.lbl('Second Party / Creditor', 'రెండవ పక్షం / రుణదాత') : c.lbl('Second Party / Lender', 'రెండవ పక్షం / అప్పు ఇచ్చినవారు');
  const lenderHeadingName = isFirm ? ((n.lName || '').trim() ? `Gangaya Finance (${esc(n.lName.trim())})` : 'Gangaya Finance') : esc(c.lName);

  const headerHtml = isFirm ? `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;background:#141414;color:#ffffff;padding:16px 20px;border-radius:6px;border-bottom:3px solid #E50914;margin-bottom:16px">
      <div>
        <div style="font-family:'Bebas Neue',sans-serif;font-size:28px;letter-spacing:2px;color:#E50914;line-height:1">GANGAYA FINANCE</div>
        <div style="font-size:11px;color:#B3B3B3;letter-spacing:0.8px;text-transform:uppercase;margin-top:2px">Private Community Credit · Est. 1992 · Andhra Pradesh</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:13px;font-weight:800;color:#ffffff;text-transform:uppercase">${c.lbl('DETAILED LOAN AGREEMENT', 'పూర్తి రుణ ఒప్పంద పత్రం')}</div>
        <div style="font-size:11px;color:#B3B3B3;margin-top:2px">${esc(c.dateDisp)}${(n.mid && (n.noteNo||'').trim()) ? ' · Ref #' + esc(n.noteNo.trim()) : ''}</div>
      </div>
    </div>` : `
    <div style="text-align:center;border-bottom:2px solid ${pal.borderCol};padding-bottom:10px;margin-bottom:14px">
      ${c.showEn ? `<div style="font-size:20px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${pal.inkCol}">DETAILED LOAN &amp; SURETY AGREEMENT</div>` : ''}
      ${c.showTe ? `<div style="font-size:16.5px;font-weight:800;color:${pal.inkCol};margin-top:2px">పూర్తి వివరాలతో కూడిన రుణ &amp; హామీ ఒప్పంద పత్రం</div>` : ''}
      <div style="font-size:11px;color:${pal.muteCol};margin-top:4px">${c.dl === 'te' ? 'సంపూర్ణ నిబంధనలు, గడువు & హామీ షరతులతో వ్రాయించి ఇచ్చిన రుణ ఒప్పందం' : 'Comprehensive Personal Loan, Repayment Schedule, Penalty & Surety Handover Agreement'}</div>
    </div>`;

  return `
    <div class="nf-pn-sheet ${pal.isGreen ? 'nf-pn-green-sheet' : 'nf-pn-white-sheet'}" data-paper-color="${pal.paperColor}" style="color:${pal.inkCol};background:${pal.sheetBg};${forPrint ? '' : `border:1.5px solid ${pal.borderCol};border-radius:6px;padding:24px;`}font-family:'Plus Jakarta Sans','Noto Sans Telugu',Georgia,serif">
      ${headerHtml}

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;background:${pal.stripBg};border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 14px;margin-bottom:14px;font-size:12.5px">
        ${(!isFirm && n.mid && (n.noteNo || '').trim()) ? `<div><b>${c.lbl('Ref No','నంబర్')}:</b> ${esc(n.noteNo.trim())}</div>` : ''}
        <div><b>${c.lbl('Executed At','స్థలం')}:</b> ${esc(c.placeDisp)}</div>
        <div><b>${c.lbl('Agreement Date','ఒప్పంద తేదీ')}:</b> ${esc(c.dateDisp)}</div>
        <div><b>${c.lbl('Schedule Start','వాయిదా ప్రారంభం')}:</b> ${esc(c.startDisp)}</div>
        <div style="border:1.5px solid ${pal.borderCol};background:${pal.cardBg};padding:4px 12px;font-size:15.5px;font-weight:800">${c.amtDisp}</div>
      </div>

      <div style="display:grid;grid-template-columns:${forPrint ? '1fr 1fr' : 'repeat(auto-fit,minmax(min(100%,250px),1fr))'};gap:10px;margin-bottom:16px;font-size:12px;break-inside:avoid;page-break-inside:avoid">
        <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 12px;background:${pal.cardBg}">
          <div style="font-size:10.5px;font-weight:800;text-transform:uppercase;color:${pal.muteCol};border-bottom:1px solid ${pal.subBorderCol};padding-bottom:4px;margin-bottom:6px">${c.lbl('First Party / Borrower','మొదటి పక్షం / రుణగ్రహీత')}</div>
          <div><b>${c.lbl('Name','పేరు')}:</b> ${esc(c.bName)} ${c.bAge}</div>
          <div><b>${c.lbl('Relation','సంబంధం')}:</b> ${c.bRel}</div>
          <div><b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.bAddr)}</div>
          <div><b>${c.lbl('Mobile','మొబైల్')}:</b> ${esc(c.bPhone)} ${c.bId ? '· ' + c.bId : ''}</div>
        </div>
        <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 12px;background:${pal.cardBg}">
          <div style="font-size:10.5px;font-weight:800;text-transform:uppercase;color:${pal.muteCol};border-bottom:1px solid ${pal.subBorderCol};padding-bottom:4px;margin-bottom:6px">${partyTitleLender}</div>
          <div><b>${c.lbl('Name / Creditor','పేరు / దాత')}:</b> ${lenderHeadingName}</div>
          <div><b>${c.lbl('Relation','సంబంధం')}:</b> ${c.lRel}</div>
          <div><b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.lAddr)}</div>
          <div><b>${c.lbl('Mobile','మొబైల్')}:</b> ${esc(c.lPhone)}</div>
        </div>
      </div>

      <div style="font-size:12.5px;line-height:1.7;margin-bottom:14px;color:${pal.inkCol}">
        <h4 style="margin:0 0 8px;font-size:13px;text-transform:uppercase;border-bottom:1px solid ${pal.subBorderCol};padding-bottom:4px">${c.lbl('Specified Articles & Legal Covenants','నిర్దిష్ట ఒప్పంద నిబంధనలు & షరతులు')}</h4>
        <ol style="margin:0 0 0 18px;padding:0">
          ${c.showEn ? `<li style="margin-bottom:6px"><b>Principal &amp; Consideration Received:</b> The First Party/Borrower acknowledges having received the principal sum of <b>${c.amtDisp}</b> (<i>${esc(c.amtWords)}</i>) on <b>${esc(c.dateDisp)}</b> at <b>${esc(c.placeDisp)}</b> via <b>${c.modeDisp}</b> for <b>${c.purposeDisp}</b>.</li>` : ''}
          ${c.showTe ? `<li style="margin-bottom:6px"><b>అసలు మొత్తం స్వీకరణ:</b> మొదటి పక్షం (${esc(c.bName)}) ఈ తేదీన (${esc(c.dateDisp)}, ${esc(c.placeDisp)}) <b>${c.modeDisp}</b> ద్వారా <b>${c.amtDisp}</b> (<i>${esc(c.amtWordsTe)}</i>) సొమ్మును తమ <b>${c.purposeDisp}</b> నిమిత్తం అందుకున్నట్లు ధృవీకరిస్తున్నారు.</li>` : ''}
          ${c.showEn ? `<li style="margin-bottom:6px"><b>Repayment &amp; Interest Schedule:</b> The Borrower promises to repay ${c.enRepayClause}, commencing from <b>${esc(c.startDisp)}</b> through <b>${repayModeTxt}</b>, with zero pre-closure penalty on early full settlement.</li>` : ''}
          ${c.showTe ? `<li style="margin-bottom:6px"><b>తిరిగి చెల్లింపు &amp; వడ్డీ షెడ్యూల్:</b> ఈ రుణమును <b>${esc(c.startDisp)}</b> నుండి ప్రారంభమై ${c.teRepayClause}, <b>${repayModeTxt}</b> ద్వారా చెల్లించుటకు అంగీకరిస్తున్నారు (ముందస్తు పూర్తి చెల్లింపుపై అదనపు ఛార్జీ లేదు).</li>` : ''}
          ${c.showEn ? `<li style="margin-bottom:6px"><b>Identity, Signatures &amp; Xerox Proof:</b> The Borrower affirms that identity details (${c.bId || 'ID Verified'}), Aadhaar copy, physical signed/thumb-stamped copy, and signatures under this agreement are genuine and binding.</li>` : ''}
          ${c.showTe ? `<li style="margin-bottom:6px"><b>గుర్తింపు &amp; జిరాక్స్ ధృవీకరణ:</b> ఇచ్చిన ఆధార్, చిరునామా, జిరాక్స్ కాపీ పై సంతకం మరియు బొటనవేలి ముద్రలు పూర్తిగా నిజమైనవని రుణగ్రహీత నిర్ధారిస్తున్నారు.</li>` : ''}
          ${custLines.map((cl, idx) => `<li style="margin-bottom:6px"><b>${c.lbl('Special Term ' + (idx + 1), 'ప్రత్యేక నిబంధన ' + (idx + 1))}:</b> ${esc(cl)}</li>`).join('')}
        </ol>
      </div>

      ${c.penSectionHtml}
      ${c.suretySectionHtml}

      <div style="font-size:11.5px;color:#404040;margin-bottom:16px;border-left:3px solid #141414;padding-left:10px">
        ${c.showEn ? `<b>Voluntary Execution &amp; Jurisdiction:</b> Both parties execute this agreement willingly after reading and understanding all specified terms. Jurisdiction: ${esc(c.jurDisp)}.` : ''}
        ${c.showTe ? `<div style="${c.showEn ? 'margin-top:2px' : ''}"><b>స్వచ్ఛంద ఆమోదం &amp; పరిధి:</b> పై నిబంధనలన్నింటినీ పూర్తిగా చదివి అర్థం చేసుకుని ఇరుపక్షాలు సమ్మతించి సంతకం చేస్తున్నాము. న్యాయ పరిధి: ${esc(c.jurDisp)}.</div>` : ''}
      </div>

      ${c.witnessesHtml}

      ${(n.mid && typeof renderAgreementKycSectionHtml === 'function' && mem(n.mid))
        ? renderAgreementKycSectionHtml(mem(n.mid), { forPrint, borderCol: pal.subBorderCol, cardBg: pal.cardBg, inkCol: pal.inkCol, muteCol: pal.muteCol })
        : (c.bId ? `<div style="border:1px solid ${pal.subBorderCol};border-left:3px solid ${pal.borderCol};border-radius:4px;padding:8px 12px;background:${pal.cardBg};margin-bottom:14px;font-size:11.5px;color:${pal.inkCol}"><b>${c.lbl('Verified KYC Identity On File','ధృవీకరించబడిన KYC గుర్తింపు')}:</b> ${c.bId} · <b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.bAddr)}</div>` : '')}

      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:8px;padding-top:14px;border-top:1.5px dashed #888888;break-inside:avoid;page-break-inside:avoid">
        <div style="display:flex;gap:8px;align-items:flex-end;flex-shrink:0">
          ${n.includeStamp !== false ? `
            <div style="width:82px;height:72px;border:1.5px dashed #141414;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-size:9px;color:#333333;padding:3px">
              <b>${c.dl === 'te' ? '₹1 రెవెన్యూ' : '₹1 REVENUE'}</b>
              <b>${c.dl === 'te' ? 'స్టాంప్' : 'STAMP'}</b>
              <span style="font-size:8px;margin-top:2px">${c.lbl('Sign Across', 'క్రాస్ సంతకం')}</span>
            </div>` : ''}
          ${n.includeLti !== false ? `
            <div style="width:82px;height:72px;border:1px solid #404040;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;text-align:center;font-size:9px;color:#333333;padding:3px">
              ${c.showEn ? `<span style="font-size:8px">Left Thumb (LTI)</span>` : ''}
              ${c.showTe ? `<span style="font-size:8px">ఎడమ బొటనవేలు</span>` : ''}
            </div>` : ''}
        </div>
        ${isFirm ? `
          <div class="seal-box" style="flex-shrink:0">
            <div style="font-size:10px;font-weight:800;letter-spacing:1px;color:#E50914">GANGAYA FINANCE</div>
            <div style="font-size:12px;font-weight:800;color:#141414;margin:4px 0">EXECUTED &amp; SEALED</div>
            <div style="font-size:9px;color:#525252">${esc(c.dateDisp)}</div>
          </div>` : `
          <div style="flex:1;min-width:0;text-align:center">
            <div style="height:40px;border-bottom:1.5px solid #141414;margin-bottom:5px"></div>
            <div style="font-size:10px;line-height:1.25;font-weight:800;color:#141414">${c.lbl('Second Party / Lender Sign', 'అప్పు ఇచ్చినవారి సంతకం')}</div>
            <div style="font-size:9.5px;color:#404040">${lenderHeadingName}</div>
          </div>`}
        <div style="flex:1;min-width:0;text-align:center">
          <div style="height:40px;border-bottom:1.5px solid #141414;margin-bottom:5px"></div>
          <div style="font-size:10px;line-height:1.25;font-weight:800;color:#141414">${c.lbl('First Party / Borrower Sign', 'అప్పు తీసుకున్నవారి సంతకం')}</div>
          <div style="font-size:9.5px;color:#404040">${esc(c.bName)} · ${esc(c.dateDisp)}</div>
        </div>
      </div>
      ${typeof buildDocQrFooterHtml === 'function' ? `<div style="margin-top:12px;padding-top:10px;border-top:1px dashed ${pal.subBorderCol}">${buildDocQrFooterHtml((n.mid ? 'vd-agr-' + encodeURIComponent(n.mid) : 'vd-pnote-' + encodeURIComponent(n.id || n.noteNo || 'DRAFT')), c.lbl('Scan QR for Latest Live Loan Agreement & KYC Status', 'తాజా రుణ ఒప్పందం & KYC వివరాలకు స్కాన్ చేయండి'), '', (n.noteNo || (n.mid ? 'AGR-' + n.mid.toUpperCase() : '')), { size: 74, borderCol: pal.borderCol, inkCol: pal.inkCol, muteCol: pal.muteCol })}</div>` : ''}
    </div>`;
}

function buildManualNoticeryNoteBodyHtml(n, forPrint) {
  const c = extractPNoteContext(n, forPrint);
  const pal = c.pal;
  const titleTxt = (n.customTitle || '').trim() || (c.dl === 'te' ? 'మాన్యువల్ నోటీసు / నోటరీ నోట్' : c.dl === 'bi' ? 'MANUAL NOTICERY NOTE / LEGAL NOTICE' : 'NOTICERY NOTE / LEGAL DEMAND NOTICE');
  const rawMatter = String(n.customMatter || '').trim();
  const matterParagraphs = rawMatter
    ? rawMatter.split(/\r?\n/).map(line => line.trim() ? `<p style="margin:0 0 5px">${esc(line)}</p>` : '<div style="height:5px"></div>').join('')
    : `<p style="margin:0;color:${pal.muteCol};font-style:italic">[Enter your custom Noticery Note matter above — all Borrower, Lender, Surety &amp; Witness fields below remain synced]</p>`;

  const showWitnessesCompact = (n.includeW1 !== false && ((n.w1Name || '').trim() || (n.w1Addr || '').trim() || (n.w1Phone || '').trim()))
    || (n.includeW2 !== false && ((n.w2Name || '').trim() || (n.w2Addr || '').trim() || (n.w2Phone || '').trim()));

  return `
    <div class="nf-noticery-singlepage ${pal.isGreen ? 'nf-pn-green-sheet' : 'nf-pn-white-sheet'}" data-paper-color="${pal.paperColor}" style="color:${pal.inkCol};background:${pal.sheetBg};${forPrint ? 'padding:0;' : `border:1.5px solid ${pal.borderCol};border-radius:6px;padding:14px 16px;`}font-family:'Plus Jakarta Sans','Noto Sans Telugu',Georgia,serif;font-size:11px;line-height:1.4;break-inside:avoid;page-break-inside:avoid">
      <div style="text-align:center;border-bottom:2px solid ${pal.borderCol};padding-bottom:6px;margin-bottom:8px">
        <div style="font-size:16px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${pal.inkCol}">${esc(titleTxt)}</div>
        ${c.showTe ? `<div style="font-size:12px;font-weight:700;color:${pal.muteCol};margin-top:1px">${c.dl === 'te' ? 'స్వయంగా వ్రాయబడిన అధికారిక నోటరీ / నోటీసు పత్రం' : 'మాన్యువల్ నోటీసు / నోటరీ పత్రం'}</div>` : ''}
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;background:${pal.stripBg};border:1px solid ${pal.subBorderCol};border-radius:4px;padding:6px 10px;margin-bottom:8px;font-size:11px">
        ${(n.mid && (n.noteNo || '').trim()) ? `<div><b>${c.lbl('Ref No','నం.')}:</b> ${esc(n.noteNo.trim())}</div>` : ''}
        <div><b>${c.lbl('Place','స్థలం')}:</b> ${esc(c.placeDisp)}</div>
        <div><b>${c.lbl('Date','తేదీ')}:</b> ${esc(c.dateDisp)}</div>
        <div><b>${c.lbl('Jurisdiction','పరిధి')}:</b> ${esc(c.jurDisp)}</div>
        ${c.amtNum > 0 ? `<div style="border:1.5px solid ${pal.borderCol};background:${pal.cardBg};padding:2px 9px;font-size:12.5px;font-weight:800">${c.amtDisp}</div>` : ''}
      </div>

      <div style="display:grid;grid-template-columns:${forPrint ? '1fr 1fr' : 'repeat(auto-fit,minmax(min(100%,230px),1fr))'};gap:8px;margin-bottom:8px;font-size:10.8px">
        <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:6px 9px;background:${pal.cardBg}">
          <div style="font-size:9.5px;font-weight:800;text-transform:uppercase;color:${pal.muteCol};border-bottom:1px solid ${pal.subBorderCol};padding-bottom:2px;margin-bottom:4px">${c.lbl('Executant / Borrower / Noticee','అప్పు తీసుకున్నవారు')}</div>
          <div><b>${c.lbl('Name','పేరు')}:</b> ${esc(c.bName)} ${c.bAge}</div>
          <div><b>${c.lbl('Relation','సంబంధం')}:</b> ${c.bRel}</div>
          <div><b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.bAddr)}</div>
          <div><b>${c.lbl('Mobile','మొబైల్')}:</b> ${esc(c.bPhone)}${c.bId ? ' · ' + c.bId : ''}</div>
        </div>
        <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:6px 9px;background:${pal.cardBg}">
          <div style="font-size:9.5px;font-weight:800;text-transform:uppercase;color:${pal.muteCol};border-bottom:1px solid ${pal.subBorderCol};padding-bottom:2px;margin-bottom:4px">${c.lbl('Payee / Lender / Sender','అప్పు ఇచ్చినవారు')}</div>
          <div><b>${c.lbl('Name','పేరు')}:</b> ${esc(c.lName)}</div>
          <div><b>${c.lbl('Relation','సంబంధం')}:</b> ${c.lRel}</div>
          <div><b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.lAddr)}</div>
          <div><b>${c.lbl('Mobile','మొబైల్')}:</b> ${esc(c.lPhone)}</div>
        </div>
      </div>

      <div style="border:1px solid ${pal.borderCol};border-radius:4px;padding:8px 11px;margin-bottom:8px;background:${pal.sheetBg};font-size:11.5px;line-height:1.48;text-align:justify">
        ${matterParagraphs}
      </div>

      ${(c.amtNum > 0 || n.penaltyTillDate || (n.penaltyType && n.penaltyType !== 'none') || c.hasSuretyData) ? `
        <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:6px 9px;margin-bottom:8px;background:${pal.cardBg};font-size:10.5px;line-height:1.45">
          ${c.amtNum > 0 ? `<div><b>${c.lbl('Schedule / Value','వివరాలు')}:</b> ${c.amtDisp} (<i>${esc(c.amtWords)}</i>) · ${c.modeDisp}${n.termType === 'weekly' && n.repay ? ` · Total ${inr(Number(n.repay))} (${inr(Number(n.inst || 0))}/wk × ${esc(n.weeks || '20')} wks)` : ''}</div>` : ''}
          ${(n.penaltyTillDate || (n.penaltyType && n.penaltyType !== 'none')) ? `<div style="margin-top:2px"><b>${c.lbl('Deadline / Penalty','గడువు / జరిమానా')}:</b> ${c.pTill ? c.pTill + ' · ' : ''}${c.pAct ? esc(c.pAct) : ''}${c.enPenClause ? ' · ' + c.enPenClause : ''}</div>` : ''}
          ${c.hasSuretyData ? `<div style="margin-top:2px"><b>${c.lbl('Surety / Security','హామీ / పూచీకత్తు')}:</b> ${c.showSuretyPerson ? esc((n.sName || '').trim() || '-') + ((n.sPhone || '').trim() ? ' (' + esc(n.sPhone.trim()) + ')' : '') : ''}${c.showSuretyAsset && (n.sAsset || '').trim() ? ' · Asset: ' + esc(n.sAsset.trim()) : ''}</div>` : ''}
        </div>
      ` : ''}

      ${showWitnessesCompact ? `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;font-size:10px">
          ${(n.includeW1 !== false) ? `<div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:5px 8px;background:${pal.cardBg}"><b>1. ${c.lbl('Witness','సాక్షి')}:</b> ${esc((n.w1Name||'').trim()||'____________')} ${(n.w1Addr||'').trim()?'· '+esc(n.w1Addr.trim()):''} ${(n.w1Phone||'').trim()?'· '+esc(n.w1Phone.trim()):''}<div style="margin-top:14px;border-top:1px solid ${pal.borderCol};padding-top:2px;font-size:9px;text-align:right">${c.lbl('Sign','సంతకం')}</div></div>` : ''}
          ${(n.includeW2 !== false) ? `<div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:5px 8px;background:${pal.cardBg}"><b>2. ${c.lbl('Witness','సాక్షి')}:</b> ${esc((n.w2Name||'').trim()||'____________')} ${(n.w2Addr||'').trim()?'· '+esc(n.w2Addr.trim()):''} ${(n.w2Phone||'').trim()?'· '+esc(n.w2Phone.trim()):''}<div style="margin-top:14px;border-top:1px solid ${pal.borderCol};padding-top:2px;font-size:9px;text-align:right">${c.lbl('Sign','సంతకం')}</div></div>` : ''}
        </div>
      ` : ''}

      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:10px;padding-top:8px;border-top:1.5px dashed ${pal.subBorderCol};break-inside:avoid;page-break-inside:avoid">
        <div style="display:flex;gap:8px;align-items:flex-end;flex-shrink:0">
          ${n.includeStamp !== false ? `
            <div style="width:76px;height:58px;border:1.5px dashed ${pal.borderCol};display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-size:8.5px;color:${pal.muteCol};padding:2px">
              <b>${c.dl === 'te' ? '₹1 రెవెన్యూ' : '₹1 STAMP'}</b>
              <span style="font-size:7.5px;margin-top:2px">${c.lbl('Sign Across', 'క్రాస్ సంతకం')}</span>
            </div>` : ''}
          ${n.includeLti !== false ? `
            <div style="width:76px;height:58px;border:1px solid ${pal.borderCol};display:flex;flex-direction:column;align-items:center;justify-content:flex-end;text-align:center;font-size:8px;color:${pal.muteCol};padding:3px">
              <span>${c.lbl('Left Thumb (LTI)', 'ఎడమ బొటనవేలు')}</span>
            </div>` : ''}
        </div>
        <div style="flex:1;min-width:0;text-align:center">
          <div style="height:28px;border-bottom:1.5px solid ${pal.borderCol};margin-bottom:3px"></div>
          <div style="font-size:10px;font-weight:800;color:${pal.inkCol}">${c.lbl('Payee / Lender Sign', 'అప్పు ఇచ్చినవారి సంతకం')}</div>
          <div style="font-size:9px;color:${pal.muteCol}">${esc(c.lName)}</div>
        </div>
        <div style="flex:1;min-width:0;text-align:center">
          <div style="height:28px;border-bottom:1.5px solid ${pal.borderCol};margin-bottom:3px"></div>
          <div style="font-size:10px;font-weight:800;color:${pal.inkCol}">${c.lbl('Executant / Borrower Sign', 'అప్పు తీసుకున్నవారి సంతకం')}</div>
          <div style="font-size:9px;color:${pal.muteCol}">${esc(c.bName)} · ${esc(c.dateDisp)}</div>
        </div>
      </div>
      ${typeof buildDocQrFooterHtml === 'function' ? `<div style="margin-top:8px;padding-top:6px;border-top:1px dashed ${pal.subBorderCol}">${buildDocQrFooterHtml('vd-pnote-' + encodeURIComponent(n.id || n.noteNo || (n.mid ? 'MID-' + n.mid : 'NOTICE')), c.lbl('Scan QR to Verify Notice & Latest Account Status', 'నోటీసు & తాజా ఖాతా వివరాలకు స్కాన్ చేయండి'), '', (n.noteNo || n.id || ''), { size: 58, borderCol: pal.borderCol, inkCol: pal.inkCol, muteCol: pal.muteCol })}</div>` : ''}
    </div>`;
}

function buildPNoteReverseSideHtml(n, c, pal, forPrint) {
  const blankRows = Array.from({ length: 8 }, (_, idx) => `
    <tr>
      <td style="padding:10px 6px;border:1px solid ${pal.subBorderCol};text-align:center;color:${pal.muteCol}">${idx + 1}</td>
      <td style="padding:10px 6px;border:1px solid ${pal.subBorderCol}"></td>
      <td style="padding:10px 6px;border:1px solid ${pal.subBorderCol}"></td>
      <td style="padding:10px 6px;border:1px solid ${pal.subBorderCol}"></td>
      <td style="padding:10px 6px;border:1px solid ${pal.subBorderCol}"></td>
      <td style="padding:10px 6px;border:1px solid ${pal.subBorderCol}"></td>
      <td style="padding:10px 6px;border:1px solid ${pal.subBorderCol}"></td>
    </tr>
  `).join('');

  return `
    <div class="nf-pn-sheet-break"></div>
    <div class="nf-pn-sheet nf-pn-back-sheet ${pal.isGreen ? 'nf-pn-green-sheet' : 'nf-pn-white-sheet'}" data-paper-color="${pal.paperColor}" style="color:${pal.inkCol};background:${pal.sheetBg};${forPrint ? '' : `border:1.5px solid ${pal.borderCol};border-radius:6px;padding:24px;`}font-family:'Plus Jakarta Sans','Noto Sans Telugu',Georgia,serif">
      <div style="text-align:center;border-bottom:2px solid ${pal.borderCol};padding-bottom:10px;margin-bottom:14px">
        ${c.showEn ? `<div style="font-size:18px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${pal.inkCol}">REVERSE SIDE — PART PAYMENTS &amp; ENDORSEMENT RECORD</div>` : ''}
        ${c.showTe ? `<div style="font-size:15.5px;font-weight:800;color:${pal.inkCol};margin-top:2px">వెనక వైపు — పాక్షిక చెల్లింపులు &amp; వసూలు ఎండార్స్‌మెంట్ పత్రం</div>` : ''}
        <div style="font-size:11px;color:${pal.muteCol};margin-top:4px">${c.lbl('Continuation Sheet (Both Sides Printed on Authorized Paper)', 'రెండవ వైపు కొనసాగింపు పత్రం · వసూలు మరియు చెల్లింపుల నమోదు')}</div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;background:${pal.stripBg};border:1px solid ${pal.subBorderCol};border-radius:4px;padding:9px 12px;margin-bottom:14px;font-size:12px">
        ${(n.mid && (n.noteNo || '').trim()) ? `<div><b>${c.lbl('Note No','నోట్ నం.')}:</b> ${esc(n.noteNo.trim())}</div>` : ''}
        <div><b>${c.lbl('Executant','అప్పు తీసుకున్నవారు')}:</b> ${esc(c.bName)}</div>
        <div><b>${c.lbl('Payee','అప్పు ఇచ్చినవారు')}:</b> ${esc(c.lName)}</div>
        <div><b>${c.lbl('Date','తేదీ')}:</b> ${esc(c.dateDisp)}</div>
        <div><b>${c.lbl('Principal','అసలు')}:</b> ${c.amtDisp}</div>
      </div>

      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;font-size:11px;background:${pal.cardBg}">
        <thead>
          <tr style="background:${pal.stripBg};color:${pal.inkCol}">
            <th style="padding:7px 6px;border:1px solid ${pal.borderCol};width:36px;text-align:center">#</th>
            <th style="padding:7px 6px;border:1px solid ${pal.borderCol}">${c.lbl('Date','తేదీ')}</th>
            <th style="padding:7px 6px;border:1px solid ${pal.borderCol}">${c.lbl('Amount Paid','చెల్లించిన మొత్తం')}</th>
            <th style="padding:7px 6px;border:1px solid ${pal.borderCol}">${c.lbl('Mode / Note','విధానం / వివరం')}</th>
            <th style="padding:7px 6px;border:1px solid ${pal.borderCol}">${c.lbl('Balance Due','నిల్వ బకాయి')}</th>
            <th style="padding:7px 6px;border:1px solid ${pal.borderCol}">${c.lbl('Payer Sign','చెల్లింపుదారు సంతకం')}</th>
            <th style="padding:7px 6px;border:1px solid ${pal.borderCol}">${c.lbl('Payee Sign','స్వీకర్త సంతకం')}</th>
          </tr>
        </thead>
        <tbody>${blankRows}</tbody>
      </table>

      <div style="border:1.5px solid ${pal.borderCol};border-radius:4px;padding:12px 14px;background:${pal.cardBg};font-size:12px;line-height:1.65;margin-bottom:18px;break-inside:avoid;page-break-inside:avoid">
        <div style="font-size:11px;font-weight:800;text-transform:uppercase;color:${pal.inkCol};margin-bottom:4px">${c.lbl('Final Settlement & Cancellation Endorsement','పూర్తి చెల్లింపు & నోట్ రద్దు ధృవీకరణ')}</div>
        ${c.showEn ? `<div>Received full principal and agreed interest on ________________ (Date), leaving zero further claim under this Promissory Note. Original note stands discharged / cancelled.</div>` : ''}
        ${c.showTe ? `<div style="${c.showEn ? 'margin-top:4px' : ''}">________________ తేదీన అసలు మరియు అంగీకరించిన వడ్డీ పూర్తిగా ముట్టజెప్పబడినందున, ఈ ప్రామిసరీ నోట్ పూర్తిగా రద్దు (Discharged) చేయబడినది.</div>` : ''}
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;padding-top:16px;border-top:1.5px dashed ${pal.subBorderCol};break-inside:avoid;page-break-inside:avoid">
        <div style="text-align:center">
          <div style="height:38px;border-bottom:1.5px solid ${pal.borderCol};margin-bottom:5px"></div>
          <div style="font-size:11.5px;font-weight:800;color:${pal.inkCol}">${c.lbl('Payee / Lender Discharge Signature','అప్పు ఇచ్చినవారి పూర్తి రద్దు సంతకం')}</div>
          <div style="font-size:10.5px;color:${pal.muteCol}">${esc(c.lName)}</div>
        </div>
        <div style="text-align:center">
          <div style="height:38px;border-bottom:1.5px solid ${pal.borderCol};margin-bottom:5px"></div>
          <div style="font-size:11.5px;font-weight:800;color:${pal.inkCol}">${c.lbl('Borrower / Witness Confirmation','రుణగ్రహీత / సాక్షి ధృవీకరణ సంతకం')}</div>
          <div style="font-size:10.5px;color:${pal.muteCol}">${esc(c.bName)}</div>
        </div>
      </div>
    </div>`;
}

function buildPromissoryNoteBodyHtml(n, forPrint) {
  if (n && n.docType === 'notice') return buildManualNoticeryNoteBodyHtml(n, forPrint);
  if (n && n.docType === 'agreement') return buildManualAgreementBodyHtml(n, forPrint);
  const c = extractPNoteContext(n, forPrint);
  const pal = c.pal;
  const frontHtml = `
    <div class="nf-pn-sheet nf-pn-front-sheet ${pal.isGreen ? 'nf-pn-green-sheet' : 'nf-pn-white-sheet'}" data-paper-color="${pal.paperColor}" style="color:${pal.inkCol};background:${pal.sheetBg};${forPrint ? '' : `border:1.5px solid ${pal.borderCol};border-radius:6px;padding:24px;`}font-family:'Plus Jakarta Sans','Noto Sans Telugu',Georgia,serif">
      <div style="text-align:center;border-bottom:2px solid ${pal.borderCol};padding-bottom:10px;margin-bottom:14px">
        ${c.showEn ? `<div style="font-size:21px;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;color:${pal.inkCol}">DEMAND PROMISSORY NOTE</div>` : ''}
        ${c.showTe ? `<div style="font-size:17px;font-weight:800;color:${pal.inkCol};margin-top:2px">ప్రామిసరీ నోట్ (అప్పు వ్రాయించి ఇచ్చిన పత్రం)</div>` : ''}
        <div style="font-size:11px;color:${pal.muteCol};margin-top:4px">${c.dl === 'te' ? 'అప్పు తీసుకున్న మొత్తమునకు వ్రాయించి ఇచ్చిన న్యూట్రల్ ప్రామిసరీ నోట్ · నిగోషియబుల్ ఇన్‌స్ట్రుమెంట్స్ యాక్ట్ సెక్షన్ 4' : 'Executed for Money Borrowed / Value Received · Sec. 4 Negotiable Instruments Act Reference'}</div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;background:${pal.stripBg};border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 14px;margin-bottom:14px;font-size:12.5px">
        ${(n.mid && (n.noteNo || '').trim()) ? `<div><b>${c.lbl('Note No','నోట్ నం.')}:</b> ${esc(n.noteNo.trim())}</div>` : ''}
        <div><b>${c.lbl('Place','స్థలం')}:</b> ${esc(c.placeDisp)}</div>
        <div><b>${c.lbl('Date','తేదీ')}:</b> ${esc(c.dateDisp)}</div>
        <div style="border:1.5px solid ${pal.borderCol};background:${pal.cardBg};padding:4px 12px;font-size:16px;font-weight:800">${c.amtDisp}</div>
      </div>

      <div style="display:grid;grid-template-columns:${forPrint ? '1fr 1fr' : 'repeat(auto-fit,minmax(min(100%,250px),1fr))'};gap:10px;margin-bottom:16px;font-size:12px;break-inside:avoid;page-break-inside:avoid">
        <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 12px;background:${pal.cardBg}">
          <div style="font-size:10.5px;font-weight:800;text-transform:uppercase;color:${pal.muteCol};border-bottom:1px solid ${pal.subBorderCol};padding-bottom:4px;margin-bottom:6px">${c.lbl('Executant / Borrower','అప్పు తీసుకున్నవారు')}</div>
          <div><b>${c.lbl('Name','పేరు')}:</b> ${esc(c.bName)} ${c.bAge}</div>
          <div><b>${c.lbl('Relation','సంబంధం')}:</b> ${c.bRel}</div>
          <div><b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.bAddr)}</div>
          <div><b>${c.lbl('Mobile','మొబైల్')}:</b> ${esc(c.bPhone)} ${c.bId ? '· ' + c.bId : ''}</div>
        </div>
        <div style="border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 12px;background:${pal.cardBg}">
          <div style="font-size:10.5px;font-weight:800;text-transform:uppercase;color:${pal.muteCol};border-bottom:1px solid ${pal.subBorderCol};padding-bottom:4px;margin-bottom:6px">${c.lbl('Payee / Lender','అప్పు ఇచ్చినవారు')}</div>
          <div><b>${c.lbl('Name','పేరు')}:</b> ${esc(c.lName)}</div>
          <div><b>${c.lbl('Relation','సంబంధం')}:</b> ${c.lRel}</div>
          <div><b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.lAddr)}</div>
          <div><b>${c.lbl('Mobile','మొబైల్')}:</b> ${esc(c.lPhone)}</div>
        </div>
      </div>

      ${c.showEn ? `
        <div style="font-size:13px;line-height:1.75;text-align:justify;margin-bottom:12px;color:${pal.inkCol}">
          On this day of <b>${esc(c.dateDisp)}</b> at <b>${esc(c.placeDisp)}</b>, I, <b>${esc(c.bName)}</b> (${c.bRel}${c.bAge}), residing at <b>${esc(c.bAddr)}</b>${(n.bPhone||'').trim() ? ` (Mobile: ${esc(n.bPhone.trim())})` : ''}${c.bId ? ` [${c.bId}]` : ''}, do hereby unconditionally acknowledge having received today a principal sum of <b>${c.amtDisp}</b> (<i>${esc(c.amtWords)}</i>) by way of <b>${c.modeDisp}</b> towards <b>${c.purposeDisp}</b>, and unconditionally promise to pay <b>${esc(c.lName)}</b> (${c.lRel}), residing at <b>${esc(c.lAddr)}</b>, or order, the said principal sum ${c.enRepayClause}, for value received in cash/transfer today.
        </div>
      ` : ''}

      ${c.showTe ? `
        <div style="font-size:13px;line-height:1.8;text-align:justify;margin-bottom:14px;color:${pal.inkCol};background:${pal.cardBg};border:1px solid ${pal.subBorderCol};border-radius:4px;padding:10px 14px">
          <b>${esc(c.dateDisp)}</b>వ తేదీన <b>${esc(c.placeDisp)}</b> గ్రామములో వ్రాయించి ఇచ్చిన ప్రామిసరీ నోట్: <b>${esc(c.bAddr)}</b> నివాసి <b>${esc(c.bName)}</b> (${c.bRel}${c.bId ? ', ' + c.bId : ''}) అయిన నేను, నా <b>${c.purposeDisp}</b> నిమిత్తం <b>${esc(c.lAddr)}</b> నివాసి <b>${esc(c.lName)}</b> (${c.lRel}) గారి వద్ద నుండి ఈ రోజు <b>${c.modeDisp}</b> ద్వారా అక్షరాలా <b>${c.amtDisp}</b> (<i>${esc(c.amtWordsTe)}</i>) నగదు/మొత్తమును ముట్టజెప్పబడినట్లు అంగీకరిస్తూ, ఈ సొమ్మును ${c.teRepayClause} ఈ ప్రామిసరీ నోటును స్వచ్ఛందంగా వ్రాయించి ఇచ్చినాడను.
        </div>
      ` : ''}

      <div style="font-size:11.5px;color:${pal.muteCol};margin-bottom:16px;border-left:3px solid ${pal.borderCol};padding-left:10px">
        ${c.showEn ? `<b>Confirmation &amp; Jurisdiction:</b> Executed voluntarily in full senses without coercion. Subject to ${esc(c.jurDisp)} court jurisdiction.` : ''}
        ${c.showTe ? `<div style="${c.showEn ? 'margin-top:2px' : ''}"><b>ధృవీకరణ:</b> ఎటువంటి బలవంతం లేకుండా పూర్తి స్పృహతో వ్రాయించి ఇవ్వబడినది. (${esc(c.jurDisp)} పరిధికి లోబడి ఉండును.)</div>` : ''}
      </div>

      ${c.penSectionHtml}
      ${c.suretySectionHtml}
      ${c.witnessesHtml}

      ${(n.mid && typeof renderAgreementKycSectionHtml === 'function' && mem(n.mid))
        ? renderAgreementKycSectionHtml(mem(n.mid), { forPrint, borderCol: pal.subBorderCol, cardBg: pal.cardBg, inkCol: pal.inkCol, muteCol: pal.muteCol })
        : (c.bId ? `<div style="border:1px solid ${pal.subBorderCol};border-left:3px solid ${pal.borderCol};border-radius:4px;padding:8px 12px;background:${pal.cardBg};margin-bottom:14px;font-size:11.5px;color:${pal.inkCol}"><b>${c.lbl('Verified KYC Identity On File','ధృవీకరించబడిన KYC గుర్తింపు')}:</b> ${c.bId} · <b>${c.lbl('Address','చిరునామా')}:</b> ${esc(c.bAddr)}</div>` : '')}

      <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:16px;padding-top:14px;border-top:1.5px dashed ${pal.subBorderCol};break-inside:avoid;page-break-inside:avoid">
        <div style="display:flex;gap:14px;align-items:flex-end;flex-wrap:wrap">
          ${n.includeStamp !== false ? `
            <div style="width:112px;height:86px;border:1.5px dashed ${pal.borderCol};display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-size:10px;color:${pal.muteCol};padding:6px">
              <b>${c.dl === 'te' ? '₹1 రెవెన్యూ' : '₹1 REVENUE'}</b>
              <b>${c.dl === 'te' ? 'స్టాంప్' : 'STAMP'}</b>
              <span style="font-size:9px;margin-top:4px">${c.lbl('Sign Across', 'క్రాస్ సంతకం')}</span>
            </div>
          ` : ''}
          ${n.includeLti !== false ? `
            <div style="width:112px;height:86px;border:1px solid ${pal.borderCol};display:flex;flex-direction:column;align-items:center;justify-content:flex-end;text-align:center;font-size:10px;color:${pal.muteCol};padding:6px">
              ${c.showEn ? `<span style="font-size:9px">Left Thumb (LTI)</span>` : ''}
              ${c.showTe ? `<span style="font-size:9px">ఎడమ బొటనవేలు</span>` : ''}
            </div>
          ` : ''}
        </div>
        <div style="text-align:center;min-width:220px">
          <div style="height:44px;border-bottom:1.5px solid ${pal.borderCol};margin-bottom:6px"></div>
          <div style="font-size:12px;font-weight:800;color:${pal.inkCol}">${c.lbl('Executant / Borrower Signature', 'అప్పు తీసుకున్నవారి సంతకం')}</div>
          <div style="font-size:11px;color:${pal.muteCol}">${esc(c.bName)} · ${esc(c.dateDisp)}</div>
        </div>
      </div>
      ${typeof buildDocQrFooterHtml === 'function' ? `<div style="margin-top:12px;padding-top:10px;border-top:1px dashed ${pal.subBorderCol}">${buildDocQrFooterHtml('vd-pnote-' + encodeURIComponent(n.id || n.noteNo || (n.mid ? 'MID-' + n.mid : 'PNOTE')), c.lbl('Scan QR for Latest Promissory Note & Balance Status', 'తాజా ప్రామిసరీ నోట్ & నిల్వ వివరాలకు స్కాన్ చేయండి'), '', (n.noteNo || n.id || ''), { size: 74, borderCol: pal.borderCol, inkCol: pal.inkCol, muteCol: pal.muteCol })}</div>` : ''}
    </div>
  `;
  const includeBackSide = !n || (n.docType || 'pnote') === 'pnote' ? (n && n.duplexSheet !== false) : false;
  return includeBackSide ? (frontHtml + buildPNoteReverseSideHtml(n, c, pal, forPrint)) : frontHtml;
}

function pNoteStatus(n) {
  if (!n) return 'draft';
  if (n.status === 'pending_review' || n.status === 'rejected' || n.status === 'approved' || n.status === 'draft') return n.status;
  return n.id ? 'approved' : 'draft';
}
function isPNoteApproved(n) {
  return Boolean(n && n.id && pNoteStatus(n) === 'approved');
}
function canPrintPNote(note) {
  return U.role === 'a' || Boolean(note && note.id && isPNoteApproved(note) && !note._dirty);
}
function pNoteStatusChip(n) {
  const st = pNoteStatus(n);
  if (st === 'approved') return `<span class="chip ok" style="font-size:10px">${tr('Approved ✓','ఆమోదించబడింది ✓')}</span>`;
  if (st === 'pending_review') return `<span class="chip warn" style="font-size:10px">${tr('Pending Admin Review','అడ్మిన్ పరిశీలనలో')}</span>`;
  if (st === 'rejected') return `<span class="chip bad-t" style="font-size:10px">${tr('Needs Revision','మార్పులు అవసరం')}</span>`;
  return `<span class="chip" style="font-size:10px">${tr('Draft','డ్రాఫ్ట్')}</span>`;
}
function renderPNoteStatusBanner(d) {
  const st = pNoteStatus(d);
  const adm = U.role === 'a';
  if (adm) {
    if (d.id && st === 'pending_review') {
      return `<div style="background:rgba(245,158,11,0.1);border:1px solid var(--brass);border-left:4px solid var(--brass);border-radius:6px;padding:10px 14px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div style="font-size:13px"><b>${tr('Submitted by Collector for Review','కలెక్టర్ సమర్పించిన ఫారం పరిశీలనలో ఉంది')}</b> · <span class="mute">${tr('Review terms below, edit if needed, or approve now to unlock Collector print & all options.','వివరాలు చూసి ఆమోదించిన తర్వాత కలెక్టర్‌కు ప్రింట్ & అన్ని ఆప్షన్లు అన్‌లాక్ అవుతాయి.')}</span></div>
        <div class="row"><button class="gold" onclick="approvePNote('${d.id}',false)">${tr('Approve & Enable All ✓','ఆమోదించి అన్‌లాక్ చేయి ✓')}</button><button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="rejectPNotePrompt('${d.id}')">${tr('Reject / Return','వెనక్కి పంపు')}</button></div>
      </div>`;
    }
    return '';
  }
  if (isPNoteApproved(d) && !d._dirty) {
    return `<div style="background:rgba(70,211,105,0.09);border:1px solid var(--ok-border);border-left:4px solid var(--ok);border-radius:6px;padding:10px 14px;margin-bottom:14px;font-size:13px">
      <b style="color:var(--ok)">${tr('Approved by Admin — Print & Every Option Enabled ✓','అడ్మిన్ ఆమోదించారు — ప్రింట్ & అన్ని ఆప్షన్లు అన్‌లాక్ అయ్యాయి ✓')}</b>
      <div class="mute" style="margin-top:2px">${tr('You can Print PDF, Preview, or Duplicate below. If you edit any fields and save, the updated form goes to Admin for re-review.','మీరు PDF ప్రింట్ లేదా డూప్లికేట్ చేయవచ్చు. మార్పులు చేసి సేవ్ చేస్తే మళ్లీ అడ్మిన్ పరిశీలనకు వెళ్తుంది.')}</div>
    </div>`;
  }
  if (isPNoteApproved(d) && d._dirty) {
    return `<div style="background:rgba(245,158,11,0.1);border:1px solid var(--brass);border-left:4px solid var(--brass);border-radius:6px;padding:10px 14px;margin-bottom:14px;font-size:13px">
      <b style="color:var(--brass)">${tr('Form Modified — Submit Changes for Admin Re-Review','మార్పులు చేయబడ్డాయి — అడ్మిన్ పరిశీలనకు మళ్లీ పంపండి')}</b>
      <div class="mute" style="margin-top:2px">${tr('Print is locked while edits are unsaved. Click Save & Submit to Admin below.','మార్పులు ఆమోదించబడే వరకు ప్రింట్ లాక్ చేయబడింది. సేవ్ చేసి అడ్మిన్‌కు పంపండి.')}</div>
    </div>`;
  }
  if (st === 'rejected') {
    return `<div style="background:rgba(229,9,20,0.08);border:1px solid var(--bad);border-left:4px solid var(--bad);border-radius:6px;padding:10px 14px;margin-bottom:14px;font-size:13px">
      <b style="color:var(--bad)">${tr('Returned by Admin for Changes','అడ్మిన్ మార్పుల కోసం వెనక్కి పంపారు')}</b>${d.rejectReason ? `: ${esc(d.rejectReason)}` : ''}
      <div class="mute" style="margin-top:2px">${tr('Update the form below and click Save & Submit to Admin for Review.','వివరాలు సరిచేసి మళ్లీ అడ్మిన్ పరిశీలనకు పంపండి.')}</div>
    </div>`;
  }
  if (st === 'pending_review') {
    return `<div style="background:rgba(245,158,11,0.09);border:1px solid var(--brass);border-left:4px solid var(--brass);border-radius:6px;padding:10px 14px;margin-bottom:14px;font-size:13px">
      <b style="color:var(--brass)">${tr('Sent to Admin · Pending Review','అడ్మిన్‌కు పంపబడింది · పరిశీలనలో ఉంది')}</b>
      <div class="mute" style="margin-top:2px">${tr('Print PDF and all post-approval options will automatically unlock for Collector once Admin approves.','అడ్మిన్ ఆమోదించిన వెంటనే ప్రింట్ & అన్ని ఆప్షన్లు కలెక్టర్‌కు అన్‌లాక్ అవుతాయి.')}</div>
    </div>`;
  }
  return `<div style="background:var(--well);border:1px solid var(--line);border-left:4px solid var(--brass);border-radius:6px;padding:10px 14px;margin-bottom:14px;font-size:13px">
    <b>${tr('Collector Review Workflow','కలెక్టర్ సమర్పణ విధానం')}</b> · <span class="mute">${tr('Saving or submitting sends this form to Admin for review. Print & all options unlock after Admin approval.','సేవ్ చేసిన లేదా సమర్పించిన ఫారాలు అడ్మిన్ పరిశీలనకు వెళ్తాయి. ఆమోదం తర్వాత ప్రింట్ & అన్ని ఆప్షన్లు వస్తాయి.')}</span>
  </div>`;
}
function renderPNoteActionBar(d) {
  const adm = U.role === 'a';
  if (adm) {
    return `
      <button class="gold grow" onclick="savePNoteRecord(true)">${d.docType==='notice' ? tr('Save & Print Single-Page PDF','సేవ్ చేసి సింగిల్-పేజీ PDF ప్రింట్') : d.docType==='agreement' ? tr('Save & Print / Download Agreement PDF','సేవ్ చేసి అగ్రిమెంట్ PDF ప్రింట్ చేయండి') : tr('Save & Print / Download Neutral PDF','సేవ్ చేసి ప్రామిసరీ నోట్ PDF ప్రింట్ చేయండి')}</button>
      <button class="ghost" onclick="savePNoteRecord(false)">${tr('Save Only','సేవ్ మాత్రమే')}</button>
      <button class="ghost" onclick="printPromissoryNoteDoc(readPNoteFromDom())">${tr('Print Preview Only','ప్రింట్ ప్రివ్యూ')}</button>
      ${(d.id && pNoteStatus(d) === 'pending_review') ? `<button class="gold" onclick="approvePNote('${d.id}', true)">${tr('Approve & Print ✓','ఆమోదించి ప్రింట్ ✓')}</button>` : ''}
    `;
  }
  const unlocked = isPNoteApproved(d) && !d._dirty;
  if (unlocked) {
    return `
      <button class="gold grow" onclick="printPromissoryNoteById('${d.id}')">${d.docType==='notice' ? tr('Print Approved Single-Page Note','ఆమోదించిన సింగిల్-పేజీ PDF') : d.docType==='agreement' ? tr('Print / Download Approved Agreement PDF','ఆమోదించబడిన అగ్రిమెంట్ PDF ప్రింట్') : tr('Print / Download Approved Note PDF','ఆమోదించబడిన ప్రామిసరీ నోట్ PDF ప్రింట్')}</button>
      <button class="ghost" onclick="duplicateSavedPNote('${d.id}')">${tr('Duplicate','కాపీ చేయి')}</button>
      <button class="ghost" onclick="savePNoteRecord(false)">${tr('Edit & Resubmit to Admin','మార్చి అడ్మిన్‌కు మళ్లీ పంపు')}</button>
    `;
  }
  return `
    <button class="gold grow" onclick="savePNoteRecord(false)">${tr('Save & Submit to Admin for Review','సేవ్ చేసి అడ్మిన్ పరిశీలనకు పంపు')}</button>
    <button class="ghost" disabled style="opacity:0.45;cursor:not-allowed" title="${tr('Unlocks after Admin approves','అడ్మిన్ ఆమోదించిన తర్వాత అన్‌లాక్ అవుతుంది')}">${tr('Print PDF (Locked)','ప్రింట్ PDF (లాక్)')}</button>
    <button class="ghost" disabled style="opacity:0.45;cursor:not-allowed" title="${tr('Unlocks after Admin approves','అడ్మిన్ ఆమోదించిన తర్వాత అన్‌లాక్ అవుతుంది')}">${tr('Duplicate (Locked)','కాపీ (లాక్)')}</button>
  `;
}
function approvePNote(id, alsoPrint) {
  if (U.role !== 'a') return;
  S.pnotes = S.pnotes || [];
  const n = S.pnotes.find(x => x.id === id);
  if (!n) return;
  n.status = 'approved';
  n.approvedBy = 'Admin';
  n.approvedAt = Date.now();
  n.rejectReason = '';
  delete n._dirty;
  if (n.docType === 'agreement' && n.mid && n.syncToMember) {
    note(n.mid, 'Your detailed Loan Agreement has been approved by Admin. Open Agreement tab to review or print.', 'మీ పూర్తి రుణ ఒప్పంద పత్రం అడ్మిన్ ఆమోదించారు. అగ్రిమెంట్ ట్యాబ్‌లో చూడండి.');
  }
  if (window.pnDraft && window.pnDraft.id === n.id) {
    window.pnDraft = Object.assign({}, n);
  }
  save();
  toast(tr('Approved! Collector Print & all options are now enabled.', 'ఆమోదించబడింది! కలెక్టర్‌కు ప్రింట్ & అన్ని ఆప్షన్లు అన్‌లాక్ అయ్యాయి.'));
  draw();
  if (alsoPrint) printPromissoryNoteDoc(n);
}
function rejectPNotePrompt(id) {
  if (U.role !== 'a') return;
  const n = (S.pnotes || []).find(x => x.id === id);
  if (!n) return;
  openM(`<h3>${tr('Return / Reject Form to Collector','ఫారం వెనక్కి పంపండి')}</h3>
    <p class="mute">${esc(n.bName || '')} · ${inr(n.amt || 0)}</p>
    <label for="pn_rej_r">${tr('Reason / Required Corrections','కారణం / అవసరమైన మార్పులు')}</label>
    <input id="pn_rej_r" data-live="1" placeholder="${tr('e.g. Verify witness details or surety amount','ఉదా: సాక్షి వివరాలు లేదా హామీ మొత్తం సరిచేయండి')}" value="${esc(n.rejectReason || '')}">
    <div class="err" id="pn_rej_e"></div>
    <div class="row" style="margin-top:12px">
      <button class="ghost" onclick="closeM()">${tr('Cancel','రద్దు')}</button>
      <button class="bad" onclick="rejectPNoteConfirm('${id}')">${tr('Send Back to Collector','వెనక్కి పంపు')}</button>
    </div>`);
}
function rejectPNoteConfirm(id) {
  if (U.role !== 'a') return;
  const reason = (document.getElementById('pn_rej_r')?.value || '').trim();
  if (!reason) {
    const e = document.getElementById('pn_rej_e');
    if (e) e.textContent = tr('Enter correction notes for the Collector', 'కలెక్టర్ కోసం కారణం నమోదు చేయండి');
    return;
  }
  const n = (S.pnotes || []).find(x => x.id === id);
  if (!n) return;
  n.status = 'rejected';
  n.rejectReason = reason;
  n.reviewedAt = Date.now();
  if (window.pnDraft && window.pnDraft.id === n.id) {
    window.pnDraft = Object.assign({}, n);
  }
  save();
  closeM();
  toast(tr('Returned to Collector for revision', 'మార్పుల కోసం కలెక్టర్‌కు తిరిగి పంపబడింది'));
  draw();
}

function printPromissoryNoteDoc(note) {
  if (!note) return;
  if (!canPrintPNote(note)) {
    return toast(tr('Print is locked until Admin approves this form.', 'అడ్మిన్ ఆమోదించే వరకు ప్రింట్ లాక్ చేయబడింది.'));
  }
  const cleanTag = String(note.bName || note.noteNo || 'Document').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const isNotice = note.docType === 'notice';
  const isAgr = note.docType === 'agreement';
  const isFirmAgr = Boolean(isAgr && note.agrBrand === 'firm');
  const paperColor = (note.paperColor === 'white' || note.paperColor === 'green') ? note.paperColor : ((note.docType || 'pnote') === 'pnote' ? 'green' : 'white');
  const docTitle = (isNotice ? 'Noticery_Note_' : isAgr ? 'Loan_Agreement_' : 'Promissory_Note_') + cleanTag;
  const signOpt = (!isNotice && note.signPerPage !== false) ? {
    signerName: (note.bName || '').trim() || '________________________',
    dateStr: note.date || ist(),
    lang: note.docLang || 'bi',
    includeLti: note.includeLti !== false,
    refText: (note.mid && (note.noteNo || '').trim()) ? ('Ref: ' + note.noteNo.trim()) : ''
  } : null;
  printIsolatedDoc(docTitle, buildPromissoryNoteBodyHtml(note, true), { neutral: !isFirmAgr, singlePage: isNotice, paperColor, signPerPage: signOpt });
}

function savePNoteRecord(alsoPrint) {
  const d = readPNoteFromDom();
  const errEl = document.getElementById('pne');
  if (errEl) errEl.textContent = '';
  if (!(d.bName || '').trim()) {
    if (errEl) errEl.textContent = tr('Enter Borrower / Executant full name', 'అప్పు తీసుకున్నవారి పూర్తి పేరు నమోదు చేయండి');
    return;
  }
  if (d.docType === 'notice') {
    if (!(d.customMatter || '').trim()) {
      if (errEl) errEl.textContent = tr('Enter customized notice / noticery matter in the Matter box', 'దయచేసి కస్టమ్ నోటీసు / నోటరీ మ్యాటర్ వ్రాయండి');
      return;
    }
  } else if (!(Number(d.amt) > 0)) {
    if (errEl) errEl.textContent = tr('Enter a valid Principal amount above 0', '0 కంటే ఎక్కువ అసలు మొత్తం నమోదు చేయండి');
    return;
  }
  if (d.penaltyTillDate && d.date && d.penaltyTillDate < d.date) {
    if (errEl) errEl.textContent = tr('Penalty Till Date cannot be earlier than Execution Date', 'జరిమానా తేదీ వ్రాయించు తేదీ కంటే ముందుగా ఉండకూడదు');
    return;
  }
  const chkPhone = (p, lbl) => {
    const t = (p || '').trim();
    if (t && !/^\d{10}$/.test(t)) {
      if (errEl) errEl.textContent = tr(`${lbl} must be 10 digits or left blank`, `${lbl} 10 అంకెలు ఉండాలి లేదా ఖాళీగా ఉంచండి`);
      return false;
    }
    return true;
  };
  if (!chkPhone(d.bPhone, 'Borrower mobile') || !chkPhone(d.lPhone, 'Lender mobile') || !chkPhone(d.sPhone, 'Surety mobile')) return;
  S.pnotes = S.pnotes || [];
  if (d.saveLender) {
    S.settings = S.settings || {};
    S.settings.lender = {
      name: (d.lName || '').trim(),
      relType: d.lRelType || 'S/o',
      relName: (d.lRelName || '').trim(),
      phone: (d.lPhone || '').trim(),
      address: (d.lAddr || '').trim()
    };
  }
  const adm = U.role === 'a';
  const savedItem = Object.assign({}, d, {
    id: d.id || uid(),
    ts: d.ts || Date.now(),
    updatedAt: Date.now(),
    createdBy: d.createdBy || (adm ? 'Admin' : 'Collector'),
    status: adm ? 'approved' : 'pending_review',
    approvedBy: adm ? 'Admin' : '',
    approvedAt: adm ? Date.now() : 0,
    submittedAt: adm ? (d.submittedAt || Date.now()) : Date.now(),
    rejectReason: ''
  });
  delete savedItem._dirty;
  const idx = S.pnotes.findIndex(x => x.id === savedItem.id);
  if (idx >= 0) S.pnotes[idx] = savedItem;
  else S.pnotes.push(savedItem);
  if (adm && savedItem.docType === 'agreement' && savedItem.mid && savedItem.syncToMember) {
    note(savedItem.mid, 'Your detailed Loan Agreement terms have been updated. Open Agreement tab to review or print.', 'మీ పూర్తి రుణ ఒప్పంద పత్రం వివరాలు అప్‌డేట్ చేయబడ్డాయి. అగ్రిమెంట్ ట్యాబ్‌లో చూడండి.');
  }
  window.pnDraft = Object.assign({}, savedItem);
  if (!adm) {
    syncAndNotifyAdmin('pnote_submit', savedItem);
    toast(tr('Saved & sent to Admin for review! Print unlocks once approved.', 'సేవ్ అయి అడ్మిన్ పరిశీలనకు పంపబడింది! ఆమోదం తర్వాత ప్రింట్ అన్‌లాక్ అవుతుంది.'));
  } else {
    save();
    toast(savedItem.docType === 'notice' ? tr('Manual Noticery Note saved', 'మాన్యువల్ నోటరీ నోట్ భద్రపరచబడింది') : savedItem.docType === 'agreement' ? tr('Manual Agreement saved', 'మాన్యువల్ ఒప్పందం భద్రపరచబడింది') : tr('Promissory Note saved', 'ప్రామిసరీ నోట్ భద్రపరచబడింది'));
  }
  draw();
  if (adm && alsoPrint) printPromissoryNoteDoc(savedItem);
}

function loadSavedPNote(id) {
  const f = (S.pnotes || []).find(x => x.id === id);
  if (!f) return;
  const fallbackColor = (f.docType || 'pnote') === 'pnote' ? 'green' : 'white';
  window.pnDraft = Object.assign(buildEmptyPNoteDraft(), f, { paperColor: f.paperColor || fallbackColor, _dirty: false });
  draw();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function deleteSavedPNote(id) {
  const target = (S.pnotes || []).find(x => x.id === id);
  if (U.role !== 'a' && (!target || target.createdBy !== 'Collector')) {
    return toast(tr('Only Admin can delete Admin-created records', 'అడ్మిన్ తయారు చేసిన రికార్డులను అడ్మిన్ మాత్రమే తొలగించగలరు'));
  }
  if (!confirm(tr('Delete this saved Promissory Note record?', 'ఈ ప్రామిసరీ నోట్ రికార్డును తొలగించాలా?'))) return;
  S.pnotes = (S.pnotes || []).filter(x => x.id !== id);
  if (window.pnDraft && window.pnDraft.id === id) window.pnDraft.id = '';
  save();
  toast(tr('Promissory Note deleted', 'తొలగించబడింది'));
  draw();
}

function resetPNoteForm() {
  window.pnDraft = buildEmptyPNoteDraft();
  draw();
}

function openCustomNoticeryForm() {
  const d = buildEmptyPNoteDraft();
  d.docType = 'notice';
  d.paperColor = 'white';
  d.signPerPage = false;
  window.pnDraft = d;
  draw();
}

function fillNoticerySample(kind) {
  const d = readPNoteFromDom();
  markPNoteDirtyIfCollector(d);
  d.docType = 'notice';
  const bName = (d.bName || '').trim() || 'Borrower';
  const lName = (d.lName || '').trim() || 'Lender';
  const amtTxt = Number(d.amt) > 0 ? inr(Number(d.amt)) : 'the outstanding principal and agreed interest';
  if (kind === 'clear') {
    d.customTitle = '';
    d.customMatter = '';
  } else if (kind === 'surety') {
    d.customTitle = 'FINAL NOTICE & SURETY RECOVERY MEMORANDUM';
    d.customMatter = `Notice is hereby given to ${bName} and Surety/Guarantor that despite repeated reminders, ${amtTxt} remains unpaid.\nYou are hereby called upon to settle the full due amount to ${lName} within 7 days from receipt of this notice, failing which the pledged surety/security and legal recovery remedies shall be enforced at your cost and consequences.`;
  } else {
    d.customTitle = 'NOTICERY DEMAND NOTICE';
    d.customMatter = `To ${bName},\nTake formal notice that you borrowed ${amtTxt} from ${lName} at ${d.place || 'the village'} on ${d.date || ist()}.\nYou are requested to clear the pending amount immediately on demand or within 7 days of this notice, failing which appropriate civil and legal recovery action will be initiated without further reference.`;
  }
  window.pnDraft = d;
  draw();
}

function vPn() {
  const d = getPNoteDraft();
  const adm = U.role === 'a';
  const hq = (window.pnHistQ || '').trim().toLowerCase();
  const hs = window.pnHistStatus || 'all';
  const allSaved = (S.pnotes || []).slice().reverse();
  const pendingReviewList = allSaved.filter(n => pNoteStatus(n) === 'pending_review');
  const statusFiltered = hs === 'all' ? allSaved : allSaved.filter(n => pNoteStatus(n) === hs);
  const saved = hq ? statusFiltered.filter(n => ((n.bName||'')+(n.lName||'')+(n.place||'')+(n.amt||'')+(n.penaltyAction||'')+(n.customTitle||'')+(n.customMatter||'')).toLowerCase().includes(hq)) : statusFiltered;
  const ms = active();
  const amtWords = Number(d.amt) > 0 ? (d.docLang === 'te' ? numberToTeluguWords(d.amt) : numberToIndianWords(d.amt)) : tr('Enter amount to convert into words', 'మొత్తం నమోదు చేస్తే అక్షరాలలో కనిపిస్తుంది');

  const reviewQueueCard = (adm && pendingReviewList.length) ? `
    <div class="card" style="border:1.5px solid var(--brass);border-left:5px solid var(--brass);background:rgba(245,158,11,0.05)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <div>
          <span class="chip warn">${pendingReviewList.length} ${tr('Pending Admin Review','అడ్మిన్ పరిశీలన కోసం')}</span>
          <h3 style="margin:6px 0 0">${tr('Collector Submitted Notes & Agreements for Review','కలెక్టర్ సమర్పించిన నోట్లు & ఒప్పందాల పరిశీలన')}</h3>
        </div>
        <span class="mute" style="font-size:12px">${tr('Approve to unlock Collector Print & all options','ఆమోదిస్తే కలెక్టర్‌కు ప్రింట్ & అన్ని ఆప్షన్లు వస్తాయి')}</span>
      </div>
      ${pendingReviewList.map(n => `
        <div class="item" style="background:var(--card);border:1px solid var(--line);border-radius:6px;padding:12px;margin-bottom:8px;flex-wrap:wrap;gap:10px">
          <div>
            <b>${esc(n.bName)}</b> <span class="mute">· ${inr(n.amt)} · ${esc(n.date || '')}</span>
            <span class="chip ${n.docType==='agreement'?'ok':n.docType==='notice'?'warn':''}" style="font-size:10px;margin-left:4px">${n.docType==='notice'?tr('Noticery Note (1-Page)','నోటరీ నోట్ (1-పేజీ)'):n.docType==='agreement'?tr('Agreement','ఒప్పందం'):tr('Promissory Note','ప్రామిసరీ నోట్')}</span>
            <div class="mute" style="font-size:12px;margin-top:2px">${esc(n.place || '-')} · ${tr('Submitted','సమర్పణ')}: ${n.submittedAt ? timeAgo(n.submittedAt) : (n.ts ? timeAgo(n.ts) : '-')}</div>
          </div>
          <div class="row">
            <button class="ghost" onclick="printPromissoryNoteById('${n.id}')">${tr('Inspect PDF','PDF చూడు')}</button>
            <button class="ghost" onclick="loadSavedPNote('${n.id}')">${tr('Load & Edit','లోడ్ / సవరించు')}</button>
            <button class="gold" onclick="approvePNote('${n.id}',false)">${tr('Approve ✓','ఆమోదించు ✓')}</button>
            <button class="gold" onclick="approvePNote('${n.id}',true)">${tr('Approve & Print','ఆమోదించి ప్రింట్')}</button>
            <button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="rejectPNotePrompt('${n.id}')">${tr('Reject','వెనక్కి పంపు')}</button>
          </div>
        </div>
      `).join('')}
    </div>
  ` : '';

  return `
    ${reviewQueueCard}
    <div class="card" style="border-top:4px solid var(--brass)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px">
        <div>
          <h3 style="margin:0">${d.docType==='notice' ? tr('Manual Noticery Note Preparation (Custom Matter · Single Page)','మాన్యువల్ నోటీసు / నోటరీ నోట్ తయారీ (కస్టమ్ మ్యాటర్ · సింగిల్ పేజీ)') : d.docType==='agreement' ? tr('Manual Loan Agreement Preparation (Full Specified Terms)','పూర్తి వివరాలతో మాన్యువల్ రుణ ఒప్పంద పత్రం తయారీ') : tr('Promissory Note Preparation (Neutral Legal Form)','ప్రామిసరీ నోట్ తయారీ (న్యూట్రల్ లీగల్ ఫారం)')}</h3>
          <p class="mute" style="margin:4px 0 0;font-size:13px">${d.docType==='notice' ? tr('Customize the heading and notice matter yourself while keeping all Borrower, Lender, Surety & Witness fields intact. Prints strictly on 1 single A4 page.','మిగిలిన రుణగ్రహీత, దాత, హామీ & సాక్షి వివరాలు అలాగే ఉంచి మీకు కావలసిన మ్యాటర్‌ను మీరే స్వయంగా వ్రాయండి. కేవలం 1 పేజీలో PDF ప్రింట్ అవుతుంది.') : d.docType==='agreement' ? tr('Create a comprehensive Loan & Surety Agreement with all specified terms, neutral or Gangaya-branded, optionally synced to the borrower app.','అన్ని షరతులతో పూర్తి రుణ ఒప్పందాన్ని (సంస్థ పేరు లేకుండా లేదా గంగయ్య హెడర్‌తో) తయారు చేయండి.') : tr('Prepares a clean standalone Promissory Note for borrowed money with zero firm/business name on the PDF.','ఎలాంటి సంస్థ పేరు లేకుండా నేరుగా అప్పు పత్రం / ప్రామిసరీ నోట్ PDF తయారు చేయండి.')}</p>
        </div>
        <div class="row" style="gap:6px">
          <button class="gold" style="padding:7px 12px;font-size:12px" onclick="openCustomNoticeryForm()">+ ${tr('Manual Noticery Note (1-Page)','+ కస్టమ్ నోటరీ నోట్ (1-పేజీ)')}</button>
          <button class="ghost" onclick="resetPNoteForm()">${tr('+ New Blank Form','+ కొత్త ఫారం')}</button>
        </div>
      </div>
      <div id="pn_status_banner">${renderPNoteStatusBanner(d)}</div>

      <div class="nf-pn-meta">
        <div class="nf-pn-field">
          <label for="pn_doc_type">${tr('Document Type','పత్రం రకం')}</label>
          <select id="pn_doc_type" onchange="togglePNoteSelectAndRedraw('docType', this.value)">
            <option value="pnote" ${(d.docType||'pnote')==='pnote'?'selected':''}>${tr('Demand Promissory Note','ప్రామిసరీ నోట్')}</option>
            <option value="notice" ${d.docType==='notice'?'selected':''}>${tr('Manual Noticery Note (Custom Matter · 1-Page)','మాన్యువల్ నోటరీ నోట్ (కస్టమ్ మ్యాటర్ · 1-పేజీ)')}</option>
            <option value="agreement" ${d.docType==='agreement'?'selected':''}>${tr('Full Manual Loan Agreement','పూర్తి మాన్యువల్ రుణ ఒప్పందం')}</option>
          </select>
        </div>
        ${d.docType === 'agreement' ? `
          <div class="nf-pn-field">
            <label for="pn_agr_brand">${tr('Agreement Branding','హెడర్ శైలి')}</label>
            <select id="pn_agr_brand" onchange="togglePNoteSelectAndRedraw('agrBrand', this.value)">
              <option value="neutral" ${(d.agrBrand||'neutral')==='neutral'?'selected':''}>${tr('Neutral (No Company Name)','సంస్థ పేరు లేకుండా (న్యూట్రల్)')}</option>
              <option value="firm" ${d.agrBrand==='firm'?'selected':''}>${tr('With Gangaya Finance Header','గంగయ్య ఫైనాన్స్ హెడర్‌తో')}</option>
            </select>
          </div>
        ` : ''}
        <div class="nf-pn-field">
          <label for="pn_pick_mem">${tr('Auto-Fill Borrower','సభ్యుని నుండి నింపండి')}</label>
          <select id="pn_pick_mem" onchange="openPNoteForMember(this.value)">
            <option value="">${tr('-- Manual / Custom Entry --','-- స్వయంగా నమోదు చేయండి --')}</option>
            ${ms.map(m => `<option value="${m.id}" ${d.mid===m.id?'selected':''}>${esc(nm(m))} (${esc(m.phone)})</option>`).join('')}
          </select>
        </div>
        <div class="nf-pn-field">
          <label for="pn_paper_color">${tr('Paper Color (Both Sides)','కాగితం రంగు (రెండు వైపులా)')}</label>
          <select id="pn_paper_color" onchange="togglePNoteSelectAndRedraw('paperColor', this.value)">
            ${(() => { const pc = (d.paperColor === 'white' || d.paperColor === 'green') ? d.paperColor : ((d.docType || 'pnote') === 'pnote' ? 'green' : 'white'); return `
            <option value="green" ${pc==='green'?'selected':''}>${tr('Green Bond Paper (Both Sides Green)','గ్రీన్ బాండ్ పేపర్ (రెండు వైపులా గ్రీన్)')}</option>
            <option value="white" ${pc==='white'?'selected':''}>${tr('White Paper (Standard)','వైట్ పేపర్ (సాధారణ తెలుపు)')}</option>`; })()}
          </select>
        </div>
        <div class="nf-pn-field">
          <label for="pn_lang">${tr('Document Language','పత్రం భాష')}</label>
          <select id="pn_lang" onchange="updatePNoteLive()">
            <option value="bi" ${d.docLang==='bi'?'selected':''}>${tr('Bilingual (English + Telugu)','ద్విభాషా (English + తెలుగు)')}</option>
            <option value="en" ${d.docLang==='en'?'selected':''}>${tr('English Only','ఇంగ్లీష్ మాత్రమే')}</option>
            <option value="te" ${d.docLang==='te'?'selected':''}>${tr('Telugu Only','తెలుగు మాత్రమే')}</option>
          </select>
        </div>
        ${d.mid ? `<div class="nf-pn-field">
          <label for="pn_no">${tr('Ref / Serial No.','నంబర్')}</label>
          <input id="pn_no" data-live="1" value="${esc(d.noteNo)}" placeholder="${tr('Optional','ఐచ్ఛికం')}" oninput="updatePNoteLive()">
        </div>` : ''}
        <div class="nf-pn-field">
          <label for="pn_date">${tr('Date of Execution','వ్రాయించు తేదీ')}</label>
          <input id="pn_date" type="date" value="${esc(d.date)}" oninput="updatePNoteLive()">
        </div>
        <div class="nf-pn-field">
          <label for="pn_place">${tr('Place / Village','స్థలం / గ్రామం')}</label>
          <input id="pn_place" data-live="1" value="${esc(d.place)}" placeholder="e.g. Guntur" oninput="updatePNoteLive()">
        </div>
      </div>

      ${d.docType === 'notice' ? `
        <div class="nf-pn-card" style="margin-bottom:16px;border-left:4px solid var(--brass);background:rgba(229,9,20,0.05)">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            <div>
              <h4 style="margin:0">${tr('Manual Noticery Note Matter Preparation (100% Custom Matter · Single A4 Page)','మాన్యువల్ నోటరీ నోట్ / నోటీసు మ్యాటర్ తయారీ (100% కస్టమ్ మ్యాటర్ · ఒకే పేజీ PDF)')}</h4>
              <div class="mute" style="font-size:12px;margin-top:2px">${tr('Write your exact notice heading & body paragraphs below. All Borrower, Lender, Principal, Surety, Witness, Revenue Stamp & LTI fields stay intact and auto-fit cleanly onto 1 single A4 page.','క్రింద మీ నోటీసు శీర్షిక & పూర్తి మ్యాటర్ మీరే వ్రాయండి. మిగిలిన అన్ని ఫీల్డ్స్ అలాగే ఉండి 1 సింగిల్ A4 పేజీలో ప్రింట్ అవుతుంది.')}</div>
            </div>
            <div class="row" style="gap:6px">
              <button type="button" class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="fillNoticerySample('demand')">${tr('Demand Sample','డిమాండ్ నమూనా')}</button>
              <button type="button" class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="fillNoticerySample('surety')">${tr('Surety Notice Sample','హామీ నోటీసు నమూనా')}</button>
              <button type="button" class="ghost" style="padding:5px 9px;font-size:11.5px" onclick="fillNoticerySample('clear')">${tr('Clear Matter','క్లియర్')}</button>
            </div>
          </div>
          <div class="nf-pn-stack">
            <div class="nf-pn-field">
              <label for="pn_custom_title">${tr('Note / Notice Heading (Optional)','నోటీసు / పత్రం శీర్షిక (ఐచ్ఛికం)')}</label>
              <input id="pn_custom_title" data-live="1" value="${esc(d.customTitle || '')}" placeholder="${tr('e.g. LEGAL DEMAND NOTICE / NOTICERY NOTE','ఉదా: డిమాండ్ నోటీసు / నోటరీ నోట్')}" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-field">
              <label for="pn_custom_matter">${tr('Customized Matter / Main Text * (English or Telugu)','కస్టమైజ్డ్ మ్యాటర్ / ప్రధాన విషయం * (English లేదా తెలుగు)')}</label>
              <textarea id="pn_custom_matter" data-live="1" rows="6" style="width:100%;line-height:1.5" placeholder="${tr('Type or paste your complete customized legal / noticery matter here...\nLine breaks and paragraphs appear directly inside the single-page PDF.','మీరు వ్రాయాలనుకున్న పూర్తి నోటరీ / నోటీసు మ్యాటర్ ఇక్కడ వ్రాయండి... అన్ని పేరాలు ఒకే A4 పేజీలో ప్రింట్ అవుతాయి.')}" oninput="updatePNoteLive()">${esc(d.customMatter || '')}</textarea>
            </div>
          </div>
        </div>
      ` : ''}

      <div class="nf-pn-2col">
        <!-- Borrower / Executant -->
        <div class="nf-pn-card" style="border-left:4px solid var(--brass)">
          <h4>${tr('1. Borrower / Executant (Money Taken By)','1. అప్పు తీసుకున్నవారు (Borrower)')}</h4>
          <div class="nf-pn-stack">
            <div class="nf-pn-field">
              <label for="pn_bname">${tr('Full Legal Name *','పూర్తి పేరు *')}</label>
              <input id="pn_bname" data-live="1" value="${esc(d.bName)}" placeholder="Full Legal Name" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-split3">
              <div class="nf-pn-field">
                <label for="pn_brel_type">${tr('Relation','సంబంధం')}</label>
                <select id="pn_brel_type" onchange="updatePNoteLive()">
                  ${['S/o','W/o','D/o','C/o'].map(r => `<option value="${r}" ${d.bRelType===r?'selected':''}>${r}</option>`).join('')}
                </select>
              </div>
              <div class="nf-pn-field">
                <label for="pn_brel_name">${tr('Father / Husband Name','తండ్రి / భర్త పేరు')}</label>
                <input id="pn_brel_name" data-live="1" value="${esc(d.bRelName)}" placeholder="Father / Husband Name" oninput="updatePNoteLive()">
              </div>
              <div class="nf-pn-field">
                <label for="pn_bage">${tr('Age','వయసు')}</label>
                <input id="pn_bage" type="number" min="18" max="100" value="${esc(d.bAge)}" placeholder="35" oninput="updatePNoteLive()">
              </div>
            </div>
            <div class="nf-pn-split3id">
              <div class="nf-pn-field">
                <label for="pn_bphone">${tr('Mobile Number','మొబైల్ నంబర్')}</label>
                <input id="pn_bphone" maxlength="10" inputmode="numeric" data-live="1" value="${esc(d.bPhone)}" placeholder="10-digit mobile" oninput="updatePNoteLive()">
              </div>
              <div class="nf-pn-field">
                <label for="pn_bid_type">${tr('ID Type','గుర్తింపు')}</label>
                <select id="pn_bid_type" onchange="updatePNoteLive()">
                  ${['Aadhaar','Voter ID','PAN','Ration Card'].map(x => `<option value="${x}" ${d.bIdType===x?'selected':''}>${x}</option>`).join('')}
                </select>
              </div>
              <div class="nf-pn-field">
                <label for="pn_bid_no">${tr('ID Number','కార్డు నంబర్')}</label>
                <input id="pn_bid_no" data-live="1" value="${esc(d.bIdNo)}" placeholder="Optional ID / Last 4" oninput="updatePNoteLive()">
              </div>
            </div>
            <div class="nf-pn-field">
              <label for="pn_baddr">${tr('Full Residential Address / Village','పూర్తి చిరునామా / గ్రామం')}</label>
              <input id="pn_baddr" data-live="1" value="${esc(d.bAddr)}" placeholder="House No, Street, Village, District" oninput="updatePNoteLive()">
            </div>
          </div>
        </div>

        <!-- Lender / Payee -->
        <div class="nf-pn-card" style="border-left:4px solid var(--ok)">
          <h4>${tr('2. Lender / Payee (No Finance Brand Name)','2. అప్పు ఇచ్చినవారు (సంస్థ పేరు లేకుండా)')}</h4>
          <div class="nf-pn-stack">
            <div class="nf-pn-field">
              <label for="pn_lname">${tr('Lender Full Name','అప్పు ఇచ్చినవారి పేరు')}</label>
              <input id="pn_lname" data-live="1" value="${esc(d.lName)}" placeholder="Personal Name (leave blank for underline)" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-split2rel">
              <div class="nf-pn-field">
                <label for="pn_lrel_type">${tr('Relation','సంబంధం')}</label>
                <select id="pn_lrel_type" onchange="updatePNoteLive()">
                  ${['S/o','W/o','D/o','C/o'].map(r => `<option value="${r}" ${d.lRelType===r?'selected':''}>${r}</option>`).join('')}
                </select>
              </div>
              <div class="nf-pn-field">
                <label for="pn_lrel_name">${tr('Father / Husband Name','తండ్రి / భర్త పేరు')}</label>
                <input id="pn_lrel_name" data-live="1" value="${esc(d.lRelName)}" placeholder="Father / Husband Name" oninput="updatePNoteLive()">
              </div>
            </div>
            <div class="nf-pn-field">
              <label for="pn_lphone">${tr('Lender Phone Number','ఫోన్ నంబర్')}</label>
              <input id="pn_lphone" maxlength="10" inputmode="numeric" data-live="1" value="${esc(d.lPhone)}" placeholder="10-digit mobile (optional)" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-field">
              <label for="pn_laddr">${tr('Lender Residential Address / Village','నివాస చిరునామా / గ్రామం')}</label>
              <input id="pn_laddr" data-live="1" value="${esc(d.lAddr)}" placeholder="Village, Mandal, District" oninput="updatePNoteLive()">
            </div>
            <label style="display:flex;align-items:center;gap:8px;margin:2px 0 0;text-transform:none;font-size:12.5px;color:var(--ink)">
              <input type="checkbox" id="pn_save_lender" ${d.saveLender?'checked':''} style="width:auto !important;display:inline-block !important;margin:0" onchange="updatePNoteLive()">
              ${tr('Remember Lender details for future notes','భవిష్యత్తు నోట్ల కోసం ఈ వివరాలు గుర్తుంచుకోండి')}
            </label>
          </div>
        </div>
      </div>

      <!-- Loan Principal & Terms -->
      <div class="nf-pn-card" style="margin-bottom:16px">
        <h4>${tr('3. Principal Amount, Interest & Repayment Promise','3. అసలు మొత్తం, వడ్డీ & చెల్లింపు షరతులు')}</h4>
        <div class="nf-pn-grid4">
          <div class="nf-pn-field">
            <label for="pn_amt">${tr('Principal Taken (₹) *','తీసుకున్న అసలు మొత్తం (₹) *')}</label>
            <input id="pn_amt" type="number" min="1" data-live="1" value="${esc(d.amt)}" placeholder="e.g. 10000" oninput="updatePNoteLive()">
            <small id="pn_words" class="mute" style="display:block;margin-top:4px;color:var(--ok) !important;font-weight:700">${esc(amtWords)}</small>
          </div>
          <div class="nf-pn-field">
            <label for="pn_mode">${tr('Receipt Mode','అందుకున్న విధానం')}</label>
            <select id="pn_mode" onchange="updatePNoteLive()">
              ${['Cash','UPI','Bank Transfer / NEFT','Cheque'].map(m => `<option value="${m}" ${d.mode===m?'selected':''}>${m}</option>`).join('')}
            </select>
          </div>
          <div class="nf-pn-field">
            <label for="pn_refno">${tr('UTR / Cheque No. (Optional)','UTR / చెక్ నంబర్ (ఐచ్ఛికం)')}</label>
            <input id="pn_refno" data-live="1" value="${esc(d.refNo)}" placeholder="Optional transaction ref" oninput="updatePNoteLive()">
          </div>
          <div class="nf-pn-field">
            <label for="pn_purpose">${tr('Purpose of Borrowing','అప్పు కారణం / అవసరము')}</label>
            <input id="pn_purpose" data-live="1" value="${esc(d.purpose)}" placeholder="Family / Agriculture / Business" oninput="updatePNoteLive()">
          </div>
        </div>

        <div class="nf-pn-grid4" style="margin-top:12px">
          <div class="nf-pn-field">
            <label for="pn_term_type">${tr('Interest / Repayment Format','వడ్డీ / చెల్లింపు విధానం')}</label>
            <select id="pn_term_type" onchange="switchPNoteTermMode(this.value)">
              <option value="demand" ${d.termType==='demand'?'selected':''}>${tr('Demand Note + Interest Rate','ఆన్ డిమాండ్ + నెలవారీ/వార్షిక వడ్డీ')}</option>
              <option value="weekly" ${d.termType==='weekly'?'selected':''}>${tr('Weekly Installment Schedule','వారపు వాయిదాల చెల్లింపు')}</option>
              <option value="fixed" ${d.termType==='fixed'?'selected':''}>${tr('Fixed Sum / Interest-Free','వడ్డీ లేకుండా స్థిర మొత్తం')}</option>
            </select>
          </div>
          ${d.termType === 'demand' ? `
            <div class="nf-pn-field">
              <label for="pn_rate">${tr('Interest Rate','వడ్డీ రేటు')}</label>
              <input id="pn_rate" data-live="1" value="${esc(d.rate)}" placeholder="e.g. 2" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-field">
              <label for="pn_rate_unit">${tr('Rate Unit','వడ్డీ లెక్క')}</label>
              <select id="pn_rate_unit" onchange="updatePNoteLive()">
                <option value="per100" ${d.rateUnit==='per100'?'selected':''}>${tr('₹ per ₹100 / month','నూటికి నెలకు ₹')}</option>
                <option value="pa" ${d.rateUnit==='pa'?'selected':''}>${tr('% per annum (Yearly)','సంవత్సరానికి %')}</option>
              </select>
            </div>
          ` : d.termType === 'weekly' ? `
            <div class="nf-pn-field">
              <label for="pn_repay">${tr('Total Repayable (₹)','మొత్తం చెల్లించాల్సినది (₹)')}</label>
              <input id="pn_repay" type="number" data-live="1" value="${esc(d.repay)}" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-field">
              <label for="pn_inst">${tr('Weekly Installment (₹)','వారపు వాయిదా (₹)')}</label>
              <input id="pn_inst" type="number" data-live="1" value="${esc(d.inst)}" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-field">
              <label for="pn_weeks">${tr('Weeks, Day & Auto-Calc','వారాలు, రోజు & లెక్క')}</label>
              <div class="nf-pn-split2rel" style="margin-top:0">
                <input id="pn_weeks" type="number" value="${esc(d.weeks)}" oninput="updatePNoteLive()">
                <select id="pn_day" onchange="updatePNoteLive()">
                  ${Object.keys(DAYS).map(dy => `<option value="${dy}" ${d.day===dy?'selected':''}>${day(dy)}</option>`).join('')}
                </select>
              </div>
              <button type="button" class="ghost" style="margin-top:6px;padding:4px 8px;font-size:11px" onclick="autoCalcPNoteWeekly()">${tr('Auto-Calc 20% Weekly','20% వారపు లెక్క')}</button>
            </div>
          ` : `
            <div class="nf-pn-field">
              <label for="pn_repay">${tr('Exact Sum Repayable (₹)','తిరిగి చెల్లించాల్సిన మొత్తం (₹)')}</label>
              <input id="pn_repay" type="number" data-live="1" value="${esc(d.repay)}" placeholder="${esc(d.amt)}" oninput="updatePNoteLive()">
            </div>
            <div class="nf-pn-field">
              <label for="pn_due_date">${tr('Target Due Date (Optional)','గడువు తేదీ (ఐచ్ఛికం)')}</label>
              <input id="pn_due_date" type="date" value="${esc(d.dueDate)}" oninput="updatePNoteLive()">
            </div>
          `}
          <div class="nf-pn-field">
            <label for="pn_jurisdiction">${tr('Court / Village Jurisdiction','న్యాయస్థానం / ప్రాంతం')}</label>
            <input id="pn_jurisdiction" data-live="1" value="${esc(d.jurisdiction)}" placeholder="e.g. Guntur Civil Courts" oninput="updatePNoteLive()">
          </div>
        </div>

        <!-- Penalty Till Date & Manual Actions After Penalty Date -->
        <div class="nf-pn-grid4" style="margin-top:12px;padding-top:12px;border-top:1px dashed var(--line-strong)">
          <div class="nf-pn-field">
            <label for="pn_pen_type">${tr('Penalty / Late Fee (Optional)','ఆలస్య జరిమానా (ఐచ్ఛికం)')}</label>
            <select id="pn_pen_type" onchange="togglePNoteSelectAndRedraw('penaltyType', this.value)">
              <option value="none" ${(d.penaltyType||'none')==='none'?'selected':''}>${tr('No Penalty Clause','జరిమానా లేదు')}</option>
              <option value="fixed_week" ${d.penaltyType==='fixed_week'?'selected':''}>${tr('Fixed ₹ / Missed Week','వారపు ఆలస్య రుసుము (₹)')}</option>
              <option value="daily" ${d.penaltyType==='daily'?'selected':''}>${tr('Daily Fine (₹ / Day)','రోజువారీ జరిమానా (₹/రోజు)')}</option>
              <option value="extra_pct" ${d.penaltyType==='extra_pct'?'selected':''}>${tr('Extra Default Interest (%/mo)','అదనపు వడ్డీ (%/నెల)')}</option>
              <option value="custom" ${d.penaltyType==='custom'?'selected':''}>${tr('Custom Penalty Clause','కస్టమ్ జరిమానా షరతు')}</option>
            </select>
          </div>
          <div class="nf-pn-field">
            <label for="pn_pen_till">${tr('Penalty Till Date','జరిమానా వర్తించు తేదీ వరకు')}</label>
            <input id="pn_pen_till" type="date" value="${esc(d.penaltyTillDate)}" oninput="updatePNoteLive()">
          </div>
          <div class="nf-pn-field">
            <label for="pn_pen_act_type">${tr('Post-Date Action Preset','గడువు తర్వాత చర్య ఎంపిక')}</label>
            <select id="pn_pen_act_type" onchange="setPNoteActionPreset(this.value)">
              <option value="handover" ${(d.penaltyActionType||'handover')==='handover'?'selected':''}>${tr('Surety Handed Over to Lender','హామీ / ఆస్తి స్వాధీనం (Handover)')}</option>
              <option value="auction_adjust" ${d.penaltyActionType==='auction_adjust'?'selected':''}>${tr('Sell / Realize Surety Asset','ఆస్తి విక్రయించి బకాయి సర్దుబాటు')}</option>
              <option value="surety_recover" ${d.penaltyActionType==='surety_recover'?'selected':''}>${tr('Surety Direct Liability & Recovery','హామీదారునిపై పూర్తి వసూలు చర్యలు')}</option>
              <option value="legal_notice" ${d.penaltyActionType==='legal_notice'?'selected':''}>${tr('Legal Notice & Court Action','లీగల్ నోటీసు & కోర్టు చర్యలు')}</option>
              <option value="custom" ${d.penaltyActionType==='custom'?'selected':''}>${tr('Custom Manual Action','కస్టమ్ మాన్యువల్ చర్య')}</option>
            </select>
          </div>
          <div class="nf-pn-field">
            <label for="pn_pen_action">${tr('Manual Actions (Exact Terms Written on Note)','మాన్యువల్ చర్యలు (నోట్‌పై వ్రాయవలసిన పూర్తి వివరాలు)')}</label>
            <input id="pn_pen_action" data-live="1" value="${esc(d.penaltyAction)}" placeholder="${tr('Type exact manual action or surety handover rule','తీసుకోబోయే చర్య లేదా హామీ అప్పగింత వివరాలు వ్రాయండి')}" oninput="updatePNoteLive()">
          </div>
          ${(d.penaltyType && d.penaltyType !== 'none') ? `
            ${d.penaltyType !== 'custom' ? `
              <div class="nf-pn-field">
                <label for="pn_pen_val">${d.penaltyType==='extra_pct' ? tr('Extra Rate (%)','అదనపు %') : tr('Penalty Fee (₹)','జరిమానా మొత్తం (₹)')}</label>
                <input id="pn_pen_val" type="number" min="0" data-live="1" value="${esc(d.penaltyVal)}" placeholder="${d.penaltyType==='extra_pct'?'1':'100'}" oninput="updatePNoteLive()">
              </div>
              <div class="nf-pn-field">
                <label for="pn_pen_grace">${tr('Grace Days','మినహాయింపు రోజులు')}</label>
                <input id="pn_pen_grace" type="number" min="0" value="${esc(d.penaltyGrace)}" placeholder="e.g. 3" oninput="updatePNoteLive()">
              </div>
            ` : ''}
            <div class="nf-pn-field">
              <label for="pn_pen_note">${tr('Penalty / Default Note','జరిమానా / బౌన్స్ వివరణ')}</label>
              <input id="pn_pen_note" data-live="1" value="${esc(d.penaltyNote)}" placeholder="${tr('e.g. Cheque bounce / delay recovery note','ఆలస్య లేదా చెక్ బౌన్స్ నిబంధన')}" oninput="updatePNoteLive()">
            </div>
          ` : ''}
        </div>
        ${d.docType === 'agreement' ? `
          <div style="margin-top:12px;padding-top:12px;border-top:1px dashed var(--line-strong)">
            <div class="nf-pn-grid4">
              <div class="nf-pn-field">
                <label for="pn_start_date">${tr('Schedule Start Date','వాయిదా ప్రారంభ తేదీ')}</label>
                <input id="pn_start_date" type="date" value="${esc(d.startDate || d.date)}" oninput="updatePNoteLive()">
              </div>
              <div class="nf-pn-field">
                <label for="pn_repay_mode">${tr('Accepted Repayment Modes','చెల్లింపు విధానాలు')}</label>
                <input id="pn_repay_mode" data-live="1" value="${esc(d.repayMode || 'Cash / Collector / Official UPI')}" oninput="updatePNoteLive()">
              </div>
            </div>
            <div class="nf-pn-field" style="margin-top:10px">
              <label for="pn_custom_clauses">${tr('Extra Special Covenants / Agreement Conditions (One per line, Optional)','అదనపు ప్రత్యేక ఒప్పంద నిబంధనలు (ఒక్కో లైన్ ఒక్కో షరతు)')}</label>
              <textarea id="pn_custom_clauses" rows="3" style="width:100%" placeholder="${tr('e.g. Original documents released immediately upon full payment clearance.\nBorrower shall inform prior in case of travel.','ఉదా: పూర్తి బకాయి చెల్లించిన వెంటనే పత్రాలు తిరిగి ఇవ్వబడును.')}" oninput="updatePNoteLive()">${esc(d.customClauses || '')}</textarea>
            </div>
          </div>
        ` : ''}
      </div>

      <!-- Surety / Collateral Security Given (Manual Case Ready · Printed Only If Entered) -->
      <div class="nf-pn-card" style="margin-bottom:16px;border-left:4px solid var(--warn)">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">
          <h4 style="margin:0">${tr('4. Surety / Security Given (Manual Case Ready · Printed If Entered)','4. హామీ / పూచీకత్తు వివరాలు (మాన్యువల్ కేసుకు సిద్ధం · నమోదు చేస్తేనే PDFలో వస్తుంది)')}</h4>
          <div style="min-width:220px">
            <select id="pn_sur_mode" onchange="togglePNoteSelectAndRedraw('suretyMode', this.value)">
              <option value="both" ${(d.suretyMode||'both')==='both'?'selected':''}>${tr('Both Guarantor & Security Asset','హామీదారుడు & ఆస్తి పత్రం రెండూ')}</option>
              <option value="person" ${d.suretyMode==='person'?'selected':''}>${tr('Personal Guarantor / Surety','వ్యక్తిగత హామీదారుడు (Surety)')}</option>
              <option value="property" ${d.suretyMode==='property'?'selected':''}>${tr('Document / Asset / Cheque Pledge','పత్రం / బంగారం / చెక్ పూచీకత్తు')}</option>
              <option value="none" ${d.suretyMode==='none'?'selected':''}>${tr('No Surety / Unsecured','హామీ / పూచీకత్తు లేదు')}</option>
            </select>
          </div>
        </div>
        ${(d.suretyMode && d.suretyMode !== 'none') ? `
          <div class="nf-pn-stack">
            ${(d.suretyMode === 'property' || d.suretyMode === 'both') ? `
              <div class="nf-pn-field">
                <label for="pn_sasset">${tr('Security / Document / Item Given','పూచీకత్తుగా ఇచ్చిన పత్రం / వస్తువు / చెక్ వివరాలు')}</label>
                <input id="pn_sasset" data-live="1" value="${esc(d.sAsset)}" placeholder="${tr('e.g. Original Land Document No. 452, Post-dated Cheque #112004, Gold ring 8g','ఉదా: భూమి పట్టా, పోస్ట్ డేటెడ్ చెక్ నం., బంగారం వివరాలు')}" oninput="updatePNoteLive()">
              </div>
            ` : ''}
            ${(d.suretyMode === 'person' || d.suretyMode === 'both') ? `
              <div class="nf-pn-grid4">
                <div class="nf-pn-field">
                  <label for="pn_sname">${tr('Guarantor / Surety Name','హామీదారుని పూర్తి పేరు')}</label>
                  <input id="pn_sname" data-live="1" value="${esc(d.sName)}" placeholder="${tr('Surety Full Name','హామీదారుని పేరు')}" oninput="updatePNoteLive()">
                </div>
                <div class="nf-pn-field">
                  <label for="pn_srel">${tr('S/o or W/o','తండ్రి / భర్త పేరు')}</label>
                  <input id="pn_srel" data-live="1" value="${esc(d.sRel)}" placeholder="${tr('S/o, W/o ...','తండ్రి / భర్త పేరు')}" oninput="updatePNoteLive()">
                </div>
                <div class="nf-pn-field">
                  <label for="pn_sphone">${tr('Surety Phone','మొబైల్ నంబర్')}</label>
                  <input id="pn_sphone" maxlength="10" inputmode="numeric" value="${esc(d.sPhone)}" placeholder="${tr('10-digit mobile','10 అంకెల నంబర్')}" oninput="updatePNoteLive()">
                </div>
                <div class="nf-pn-field">
                  <label for="pn_saddr">${tr('Surety Village / Address','గ్రామం / చిరునామా')}</label>
                  <input id="pn_saddr" data-live="1" value="${esc(d.sAddr)}" placeholder="${tr('Village, Mandal','గ్రామం, మండలం')}" oninput="updatePNoteLive()">
                </div>
              </div>
            ` : ''}
            <label style="display:flex;align-items:center;gap:8px;margin:2px 0 0;text-transform:none;font-size:12.5px;color:var(--ink)">
              <input type="checkbox" id="pn_sur_after_date" ${d.suretyLiableAfterDate!==false?'checked':''} style="width:auto !important;display:inline-block !important;margin:0" onchange="updatePNoteLive()">
              ${tr('After Penalty Till Date, surety / security stands handed over to Lender & manual recovery action applies','జరిమానా తేదీ తర్వాత బకాయి ఉంటే హామీ / పూచీకత్తు ఆస్తి అప్పు ఇచ్చినవారికి అప్పగించబడి రికవరీ చర్యలు వర్తిస్తాయి')}
            </label>
          </div>
        ` : ''}
      </div>

      <!-- Optional Two Witnesses & Legal Checkboxes -->
      <div class="nf-pn-2col">
        <div class="nf-pn-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
            <h4 style="margin:0">${tr('5. First Witness (Optional)','5. మొదటి సాక్షి (ఐచ్ఛికం)')}</h4>
            <label style="display:flex;align-items:center;gap:6px;margin:0;text-transform:none;font-size:12px;color:var(--ink)">
              <input type="checkbox" id="pn_inc_w1" ${d.includeW1!==false?'checked':''} style="width:auto !important;display:inline-block !important;margin:0" onchange="updatePNoteLive()">
              ${tr('Include on PDF','PDF లో చూపు')}
            </label>
          </div>
          <div class="nf-pn-stack">
            <input id="pn_w1_name" data-live="1" value="${esc(d.w1Name)}" placeholder="${tr('Witness 1 Full Name (Optional)','సాక్షి 1 పేరు (ఐచ్ఛికం)')}" oninput="updatePNoteLive()">
            <input id="pn_w1_rel" data-live="1" value="${esc(d.w1Rel)}" placeholder="${tr('S/o or W/o','తండ్రి / భర్త పేరు')}" oninput="updatePNoteLive()">
            <div class="nf-pn-split2wit">
              <input id="pn_w1_addr" data-live="1" value="${esc(d.w1Addr)}" placeholder="${tr('Village / Address','గ్రామం / చిరునామా')}" oninput="updatePNoteLive()">
              <input id="pn_w1_phone" maxlength="10" inputmode="numeric" value="${esc(d.w1Phone)}" placeholder="${tr('Mobile','మొబైల్')}" oninput="updatePNoteLive()">
            </div>
          </div>
        </div>
        <div class="nf-pn-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px">
            <h4 style="margin:0">${tr('6. Second Witness (Optional)','6. రెండవ సాక్షి (ఐచ్ఛికం)')}</h4>
            <label style="display:flex;align-items:center;gap:6px;margin:0;text-transform:none;font-size:12px;color:var(--ink)">
              <input type="checkbox" id="pn_inc_w2" ${d.includeW2!==false?'checked':''} style="width:auto !important;display:inline-block !important;margin:0" onchange="updatePNoteLive()">
              ${tr('Include on PDF','PDF లో చూపు')}
            </label>
          </div>
          <div class="nf-pn-stack">
            <input id="pn_w2_name" data-live="1" value="${esc(d.w2Name)}" placeholder="${tr('Witness 2 Full Name (Optional)','సాక్షి 2 పేరు (ఐచ్ఛికం)')}" oninput="updatePNoteLive()">
            <input id="pn_w2_rel" data-live="1" value="${esc(d.w2Rel)}" placeholder="${tr('S/o or W/o','తండ్రి / భర్త పేరు')}" oninput="updatePNoteLive()">
            <div class="nf-pn-split2wit">
              <input id="pn_w2_addr" data-live="1" value="${esc(d.w2Addr)}" placeholder="${tr('Village / Address','గ్రామం / చిరునామా')}" oninput="updatePNoteLive()">
              <input id="pn_w2_phone" maxlength="10" inputmode="numeric" value="${esc(d.w2Phone)}" placeholder="${tr('Mobile','మొబైల్')}" oninput="updatePNoteLive()">
            </div>
          </div>
        </div>
      </div>

      <div class="row" style="margin-bottom:14px">
        <label style="display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:13px;color:var(--ink)">
          <input type="checkbox" id="pn_stamp" ${d.includeStamp!==false?'checked':''} style="width:auto;margin:0" onchange="updatePNoteLive()">
          ${tr('Include ₹1 Revenue Stamp Box','₹1 రెవెన్యూ స్టాంప్ బాక్స్ చేర్చండి')}
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:13px;color:var(--ink)">
          <input type="checkbox" id="pn_lti" ${d.includeLti!==false?'checked':''} style="width:auto;margin:0" onchange="updatePNoteLive()">
          ${tr('Include Left Thumb Impression (LTI) Box','ఎడమ బొటనవేలి ముద్ర (LTI) బాక్స్ చేర్చండి')}
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:13px;color:var(--ink)">
          <input type="checkbox" id="pn_sign_per_page" ${d.signPerPage!==false?'checked':''} style="width:auto;margin:0" onchange="updatePNoteLive()">
          ${tr('Sign on Every Printed Page (Anti-Tamper Footer)','ప్రింట్ చేసే ప్రతి పేజీ క్రింద సంతకం బాక్స్')}
        </label>
        ${(d.docType || 'pnote') === 'pnote' ? `
          <label style="display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:13px;color:var(--ok);font-weight:700">
            <input type="checkbox" id="pn_duplex" ${d.duplexSheet!==false?'checked':''} style="width:auto;margin:0" onchange="updatePNoteLive()">
            ${tr('Print Both Sides (Front Note + Reverse Endorsement Sheet)','రెండు వైపులా ప్రింట్ (ముందు నోట్ + వెనక ఎండార్స్‌మెంట్ షీట్)')}
          </label>
        ` : ''}
        ${(d.docType === 'agreement' && d.mid) ? `
          <label style="display:flex;align-items:center;gap:8px;margin:0;text-transform:none;font-size:13px;color:var(--ok);font-weight:700">
            <input type="checkbox" id="pn_sync_mem" ${d.syncToMember!==false?'checked':''} style="width:auto;margin:0" onchange="updatePNoteLive()">
            ${tr('Sync Agreement to Borrower App Agreement Tab','ఈ ఒప్పందాన్ని సభ్యుని యాప్ అగ్రిమెంట్ ట్యాబ్‌లో చూపించు')}
          </label>
        ` : ''}
      </div>

      <div class="err" id="pne"></div>
      <div class="row" id="pn_action_bar" style="margin-top:12px">${renderPNoteActionBar(d)}</div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <h3 style="margin:0">${tr('Live Document Preview','లైవ్ పత్రం ప్రివ్యూ')}</h3>
        ${(() => {
          const pc = (d.paperColor === 'white' || d.paperColor === 'green') ? d.paperColor : ((d.docType || 'pnote') === 'pnote' ? 'green' : 'white');
          const paperLbl = pc === 'green' ? tr('Green Bond Paper · Both Sides', 'గ్రీన్ బాండ్ పేపర్ · రెండు వైపులా') : tr('White Paper', 'వైట్ పేపర్');
          return `<div class="row" style="gap:6px"><span class="chip ${pc==='green'?'ok':''}">${paperLbl}</span><span class="chip ${(d.docType==='agreement' && d.agrBrand==='firm')?'':'ok'}">${!canPrintPNote(d) ? tr('Draft Preview · Print Unlocks After Admin Approval','ప్రివ్యూ · అడ్మిన్ ఆమోదం తర్వాత ప్రింట్ అన్‌లాక్') : d.docType==='notice' ? tr('Single A4 Page · Custom Noticery Format','కేవలం 1 A4 పేజీ · కస్టమ్ నోటరీ ఫార్మాట్') : ((d.docType==='agreement' && d.agrBrand==='firm') ? tr('Official Gangaya Header · Ready for A4 Print','గంగయ్య హెడర్‌తో') : tr('Zero Firm Branding · Ready for A4 Print','సంస్థ పేరు లేని స్వచ్ఛమైన పత్రం'))}</span></div>`;
        })()}
      </div>
      <div id="pn_preview_box" style="overflow-x:auto">${buildPromissoryNoteBodyHtml(d, false)}</div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
        <h3 style="margin:0">${tr('Prepared Notes & Agreements History','తయారు చేసిన ప్రామిసరీ నోట్లు & ఒప్పందాల రికార్డులు')}</h3>
        <div class="row">
          <input id="pn_hist_q" data-live="1" style="padding:6px 10px;font-size:13px" placeholder="${tr('Search saved records...','రికార్డులను వెతకండి...')}" value="${esc(window.pnHistQ||'')}" oninput="window.pnHistQ=this.value;clearTimeout(window.pnHt);window.pnHt=setTimeout(()=>{draw();const hi=document.getElementById('pn_hist_q');if(hi){hi.focus();hi.setSelectionRange(window.pnHistQ.length,window.pnHistQ.length)}},220)">
          <span class="chip">${allSaved.length} ${tr('Saved','భద్రపరచినవి')}</span>
        </div>
      </div>
      <div class="pills" style="margin-bottom:10px">
        ${['all','pending_review','approved','rejected'].map(k => {
          const cnt = k === 'all' ? allSaved.length : allSaved.filter(x => pNoteStatus(x) === k).length;
          const lbl = { all: tr('All','అన్నీ'), pending_review: tr('Pending Review','పరిశీలనలో'), approved: tr('Approved','ఆమోదించినవి'), rejected: tr('Needs Revision','మార్పులు') }[k];
          return `<button class="pill ${hs===k?'on':''}" onclick="window.pnHistStatus='${k}';draw()">${lbl} (${cnt})</button>`;
        }).join('')}
      </div>
      ${saved.map(n => {
        const st = pNoteStatus(n);
        const stOk = st === 'approved';
        const showPrint = adm || stOk;
        return `
        <div class="item">
          <div>
            <b>${esc(n.bName)}</b> <span class="mute">${Number(n.amt)>0 ? '· ' + inr(n.amt) : ''} · ${esc(n.date || '')}</span>
            ${pNoteStatusChip(n)}
            <span class="chip ${n.docType==='agreement'?'ok':n.docType==='notice'?'warn':''}" style="font-size:10px;margin-left:4px">${n.docType==='notice'?tr('Noticery Note (1-Page)','నోటరీ నోట్ (1-పేజీ)'):n.docType==='agreement'?tr('Agreement','ఒప్పందం'):tr('Promissory Note','ప్రామిసరీ నోట్')}</span>
            ${(n.docType==='agreement' && n.agrBrand==='firm') ? `<span class="chip warn" style="font-size:10px;margin-left:4px">Gangaya</span>` : ''}
            ${(n.docType==='agreement' && n.mid && n.syncToMember && stOk) ? `<span class="chip ok" style="font-size:10px;margin-left:4px">${tr('Synced ✓','లింక్ ✓')}</span>` : (n.docType==='agreement' && n.mid && n.syncToMember) ? `<span class="chip warn" style="font-size:10px;margin-left:4px">${tr('Sync On Approval','ఆమోదం తర్వాత లింక్')}</span>` : ''}
            <span class="chip" style="font-size:10px;margin-left:4px">${n.docLang==='te'?'Telugu':n.docLang==='en'?'English':'EN+TE'}</span>
            ${((n.penaltyType && n.penaltyType!=='none') || n.penaltyTillDate) ? `<span class="chip warn" style="font-size:10px;margin-left:4px">${n.penaltyTillDate ? tr('Till ','వరకు ') + esc(n.penaltyTillDate) : tr('Penalty','జరిమానా')}</span>` : ''}
            ${(n.suretyMode && n.suretyMode!=='none' && ((n.sName||'').trim() || (n.sAsset||'').trim() || (n.sPhone||'').trim() || (n.sAddr||'').trim())) ? `<span class="chip" style="font-size:10px;margin-left:4px">${tr('Surety','హామీ')}</span>` : ''}
            <div class="mute" style="font-size:12px">${(n.mid && n.noteNo) ? `<code>${esc(n.noteNo)}</code> · ` : ''}${esc(n.termType === 'weekly' ? 'Weekly' : n.termType === 'fixed' ? 'Fixed' : 'On Demand')} · ${esc(n.place || '-')}${n.createdBy ? ' · ' + tr('By ','తయారీ: ') + esc(n.createdBy) : ''}${st==='rejected'&&n.rejectReason ? ` · <span style="color:var(--bad)">${tr('Note: ','కారణం: ')}${esc(n.rejectReason)}</span>` : ''}</div>
          </div>
          <div class="row">
            ${(adm && st !== 'approved') ? `<button class="gold" onclick="approvePNote('${n.id}',false)">${tr('Approve ✓','ఆమోదించు ✓')}</button>` : ''}
            ${(adm && st === 'pending_review') ? `<button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="rejectPNotePrompt('${n.id}')">${tr('Reject','వెనక్కి పంపు')}</button>` : ''}
            ${showPrint
              ? `<button class="gold" onclick="printPromissoryNoteById('${n.id}')">${tr('Print PDF','ప్రింట్ PDF')}</button>`
              : `<button class="ghost" disabled style="opacity:0.45;cursor:not-allowed" title="${tr('Print unlocks after Admin approves','అడ్మిన్ ఆమోదం తర్వాత అన్‌లాక్')}">${tr('Print Locked','ప్రింట్ లాక్')}</button>`}
            <button class="ghost" onclick="loadSavedPNote('${n.id}')">${(!adm && st==='rejected') ? tr('Fix & Resubmit','సరిచేసి పంపు') : tr('Edit','సవరించు')}</button>
            ${showPrint
              ? `<button class="ghost" onclick="duplicateSavedPNote('${n.id}')">${tr('Duplicate','కాపీ')}</button>`
              : `<button class="ghost" disabled style="opacity:0.45;cursor:not-allowed" title="${tr('Duplicate unlocks after Admin approves','అడ్మిన్ ఆమోదం తర్వాత అన్‌లాక్')}">${tr('Duplicate','కాపీ')}</button>`}
            ${(adm || n.createdBy === 'Collector') ? `<button class="ghost" style="color:var(--bad);border-color:var(--bad)" onclick="deleteSavedPNote('${n.id}')">${tr('Delete','తొలగించు')}</button>` : ''}
          </div>
        </div>
      `;
      }).join('') || emptyStateHtml({
        compact: true,
        tag: (hq || window.pnStatusFilter !== 'all') ? tr('NO MATCHING DOCUMENTS', 'సరిపోయే పత్రాలు లేవు') : tr('NO SAVED NOTES', 'భద్రపరిచిన నోట్లు లేవు'),
        title: (hq || window.pnStatusFilter !== 'all') ? tr('No matching Promissory Notes or Agreements found', 'మీ ఫిల్టర్‌కు సరిపోయే నోట్లు లేదా ఒప్పందాలు లేవు') : tr('No saved Promissory Notes or Agreements yet', 'ఇంకా ఎటువంటి ప్రామిసరీ నోట్లు భద్రపరచబడలేదు'),
        desc: (hq || window.pnStatusFilter !== 'all') ? tr('Clear the search query or switch the status filter back to All.', 'సెర్చ్ క్లియర్ చేసి లేదా అన్ని ఫిల్టర్లను ఎంచుకుని చూడండి.') : tr('Fill out the bilingual form above and save or submit for Admin approval.', 'పైన ఉన్న ఫారమ్‌ను నింపి సేవ్ చేయండి లేదా అడ్మిన్ ఆమోదానికి పంపండి.'),
        actionsHtml: (hq || window.pnStatusFilter !== 'all') ? `<button class="gold" onclick="window.pnSearch='';window.pnStatusFilter='all';draw()">${tr('Show All Documents','అన్నీ చూడు')}</button>` : ''
      })}
    </div>
  `;
}


    return {
      openPNoteForMember,
      readPNoteFromDom,
      updatePNoteLive,
      autoCalcPNoteWeekly,
      duplicateSavedPNote,
      switchPNoteTermMode,
      togglePNoteSelectAndRedraw,
      setPNoteActionPreset,
      approvePNote,
      rejectPNotePrompt,
      rejectPNoteConfirm,
      printPromissoryNoteDoc,
      savePNoteRecord,
      loadSavedPNote,
      deleteSavedPNote,
      resetPNoteForm,
      openCustomNoticeryForm,
      fillNoticerySample,
      vPn
    };
  };
})(typeof window !== 'undefined' ? window : globalThis);
