const LS="familyFinanceStateV1";
const SESSION_KEY="familyFinanceCloudSessionV1";
const OFFLINE_META_KEY="familyFinanceOfflineMetaV1";
const IDB_NAME="FamilyFinanceOfflineDB";
const IDB_STORE="snapshots";
let offlineDB=null, pendingSync=false, lastLocalSaveAt=0, syncInProgress=false;
const CFG=window.FAMILY_FINANCE_CONFIG||{};
const SB_URL=CFG.SUPABASE_URL||"";
const SB_KEY=CFG.SUPABASE_ANON_KEY||"";
const REDIRECT_URL=location.origin+location.pathname;
let state=structuredClone(window.INITIAL_DATA), currentMonth="October 2026", cloud=false, session=null;
let monthPanelOpen={income:false,fixed:false,cards:false,household:false,savings:false,receivable:false,daily:false};
let businessSelectedMonth="October 2026";
let businessDrillOpen={earnings:false,used:false,left:false,month:false};
let businessYearOpen={} ;
let focusedMonthPanel=null;
let startupPromptShown=false;
// Tracks the real calendar month separately from the user's manual month selection.
let lastObservedCalendarMonth=todayISO().slice(0,7);

function money(n){return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(Number(n)||0)}
function num(v){return Number(v)||0}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]))}
function monthLabelToKey(label){
  const d=new Date(`1 ${label}`);
  return Number.isNaN(d.getTime())?"":`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
}
function monthKeyToLabel(key){
  const m=String(key||"").match(/^(\d{4})-(\d{2})$/);
  if(!m)return "";
  const d=new Date(Number(m[1]),Number(m[2])-1,1);
  return d.toLocaleString("en-US",{month:"long",year:"numeric"});
}
function months(){
  const available=Object.keys(state.months||{});
  return available.sort((a,b)=>{
    const ak=monthLabelToKey(a),bk=monthLabelToKey(b);
    return ak.localeCompare(bk);
  });
}
function blankMonthTemplate(){
  const source=state.months?.[months()[0]];
  if(source){
    const d=structuredClone(source);
    d.income={your:0,husband:0};
    d.incomeEntries=[];
    d.fixed=(d.fixed||[]).map(x=>({...x,paid:"No"}));
    d.cards=(d.cards||[]).map(x=>({...x,status:"No",paidAmount:0,dueDate:""}));
    d.householdExpenses=(d.householdExpenses||[]).map(x=>({...x,actual:0}));
    d.plannedSavings=(d.plannedSavings||[]).map(x=>({...x,actual:0}));
    return d;
  }
  return {income:{your:0,husband:0},incomeEntries:[],fixed:[],cards:[],householdExpenses:[],plannedSavings:[],receivableExpenses:[],dailyExpenses:[]};
}
function ensureMonth(label){
  if(!label)return;
  state.months=state.months||{};
  if(!state.months[label])state.months[label]=blankMonthTemplate();
  normalizeMonth(label);
}
function normalizeMonth(m){
  const d=state.months?.[m]; if(!d) return;
  if(!Array.isArray(d.householdExpenses) || !Array.isArray(d.plannedSavings)){
    const old=Array.isArray(d.monthly)?d.monthly:[];
    const savingsNames=["Land Fund","Land Savings","Trip Fund","Trip Savings","Emergency Fund","Emergency Savings"];
    const household=[]; const savings=[];
    old.forEach(x=>{
      const name=String(x.name||"").trim();
      if(savingsNames.includes(name) || /^(land|trip|emergency)\s*(fund|savings)$/i.test(name)) savings.push({...x,name:name.replace(/^Land Fund$/i,"Land Savings")});
      else household.push({...x});
    });
    d.householdExpenses=household;
    d.plannedSavings=savings;
    if(!d.plannedSavings.length){
      d.plannedSavings=[{name:"Land Savings",planned:50000,actual:0},{name:"Trip Fund",planned:10000,actual:0},{name:"Emergency Fund",planned:15000,actual:0}];
    }
    delete d.monthly;
  }
  // Savings rows are user-managed: deleted goals must stay deleted.
  if(!Array.isArray(d.incomeEntries)) d.incomeEntries=[];
  if(!Array.isArray(d.receivableExpenses)) d.receivableExpenses=[];
  if(!Array.isArray(d.dailyExpenses)) d.dailyExpenses=[];
  // Mummy Loan stays in Fixed Expenses. Restore it if an earlier build migrated it out.
  let mummy=(d.fixed||[]).find(x=>String(x.name||"").trim().toLowerCase()==="mummy loan");
  if(!mummy){
    const migrated=(d.receivableExpenses||[]).find(x=>String(x.remarks||"").trim().toLowerCase()==="mummy loan" || String(x.lender||"").trim().toLowerCase()==="mummy");
    const amount=migrated?num(migrated.amount):28581;
    d.fixed.push({name:"Mummy Loan",amount,paid:"No"});
  }
  // Remove only auto-migrated Mummy Loan rows from Lending Expenses; other lending rows stay untouched.
  d.receivableExpenses=d.receivableExpenses.filter(x=>String(x.remarks||"").trim().toLowerCase()!=="mummy loan");
}
const QUICK_EXPENSE_CATEGORIES=["Groceries","Household","Meat / Fish","Dairy","Cleaning","Other"];
function ensureDailyExpenses(m){const d=state.months?.[m];if(d&&!Array.isArray(d.dailyExpenses))d.dailyExpenses=[];return d?.dailyExpenses||[]}
function todayISO(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`}
function findHouseholdCategory(d,category){const rules={"groceries":n=>/grocery|groceries/i.test(n),"household":n=>/household/i.test(n),"meat / fish":n=>/meat|fish|chicken|mutton/i.test(n),"dairy":n=>/dairy|milk/i.test(n),"cleaning":n=>/clean/i.test(n),"other":n=>/other/i.test(n)};const key=String(category).toLowerCase();const rule=rules[key];return (d.householdExpenses||[]).find(x=>rule?rule(String(x.name||"")):String(x.name||"").trim().toLowerCase()===key)}
function ensureReceivableExpenses(m){const d=state.months?.[m];if(d&&!Array.isArray(d.receivableExpenses))d.receivableExpenses=[];return d?.receivableExpenses||[]}
function receivableTotal(m){return ensureReceivableExpenses(m).reduce((a,x)=>a+Math.max(0,num(x.amount)-num(x.received)),0)}
function receivableStatus(x){const a=num(x.amount),r=Math.min(a,Math.max(0,num(x.received)));return r>=a&&a>0?"Settled":r>0?"Partial":"Pending"}
function renderQuickExpense(){const el=document.getElementById("quickExpense");if(el)el.innerHTML=""}
function openQuickExpense(){
  // Dashboard shortcut skips the opening Yes/No question and goes straight to the fast entry screen.
  document.getElementById("modal").classList.remove("hidden");
  showQuickExpenseEntry(todayISO());
}
function openStartupExpensePrompt(){
  if(startupPromptShown)return;
  const modal=document.getElementById("modal");
  if(!modal || !modal.classList.contains("hidden"))return;
  startupPromptShown=true;
  modal.classList.remove("hidden");
  document.getElementById("modalTitle").textContent="Daily expenses";
  document.getElementById("modalBody").innerHTML=`<div class="expense-question"><div class="expense-question-title">Do you have any expenses to enter?</div><div class="expense-question-sub">Add today's expenses in a few seconds.</div><div class="expense-question-actions"><button class="small expense-no" onclick="closeModal()">No</button><button class="primary expense-yes" onclick="showQuickExpenseEntry()">Yes</button></div></div>`;
}
function monthLabelForISO(iso){
  const m=String(iso||"").match(/^(\d{4})-(\d{2})-/);
  return m?monthKeyToLabel(`${m[1]}-${m[2]}`):currentMonth;
}
function showQuickExpenseEntry(dateValue=todayISO(), amountValue=""){
  const expenseMonth=monthLabelForISO(dateValue);
  ensureMonth(expenseMonth);
  const d=state.months[expenseMonth]||blankMonthTemplate();
  const categories=(d.householdExpenses||[]).map(x=>String(x.name||"").trim()).filter(Boolean);
  const unique=[...new Set(categories)];
  if(!unique.length)unique.push("Other");
  document.getElementById("modalTitle").textContent="Add expense";
  document.getElementById("modalBody").innerHTML=`<div class="quick-entry"><div class="quick-topline"><label class="quick-amount-label">Amount<input id="quickAmount" class="quick-amount" type="number" inputmode="decimal" min="0" step="1" placeholder="₹ 0" value="${esc(amountValue)}" autofocus></label><label class="quick-date-label">Date<input id="quickExpenseDate" class="quick-date" type="date" value="${esc(dateValue)}" onchange="showQuickExpenseEntry(this.value,document.getElementById('quickAmount')?.value||'')"></label></div><div class="quick-category-label">Category</div><div class="quick-categories">${unique.map((x,i)=>`<button type="button" class="quick-category ${i===0?"selected":""}" data-category="${esc(x)}" onclick="selectQuickCategory(this)">${esc(x)}</button>`).join("")}</div><label class="quick-purpose-label">Purpose <span>(optional)</span><input id="quickPurpose" class="quick-purpose" type="text" maxlength="80" placeholder="Add a note (optional)"></label><div class="quick-choice-group"><div class="quick-choice-title">Payment mode</div><div class="quick-choice-row" id="quickPaymentChoices">${["Not set","UPI","Cash","Card"].map((v,i)=>`<button type="button" class="quick-choice ${i===0?"selected":""}" data-choice="${v}" onclick="selectQuickChoice('quickPaymentChoices',this)">${v}</button>`).join("")}</div><input type="hidden" id="quickPaymentMode" value="Not set"></div><div class="quick-choice-group"><div class="quick-choice-title">Paid by</div><div class="quick-choice-row" id="quickPaidByChoices">${["Not set","Wife","Husband"].map((v,i)=>`<button type="button" class="quick-choice ${i===0?"selected":""}" data-choice="${v}" onclick="selectQuickChoice('quickPaidByChoices',this)">${v}</button>`).join("")}</div><input type="hidden" id="quickPaidBy" value="Not set"></div><label>Was this amount used from business funds?<select id="quickBusinessUse"><option value="No" selected>No</option><option value="Yes">Yes</option></select></label><button class="primary quick-save" onclick="saveQuickExpense()">✓ Add expense</button><div class="quick-hint">${esc(expenseMonth)} · saved instantly</div></div>`;
  setTimeout(()=>document.getElementById("quickAmount")?.focus(),50);
  document.getElementById("quickAmount")?.addEventListener("keydown",e=>{if(e.key==="Enter")saveQuickExpense()});
}
function askForMoreExpenses(){
  document.getElementById("modalTitle").textContent="Daily expense";
  document.getElementById("modalBody").innerHTML=`<div class="expense-question"><div class="expense-question-title">Any more expenses?</div><div class="expense-question-sub">Your last entry was saved.</div><div class="expense-question-actions"><button class="small expense-no" onclick="closeModal()">No, done</button><button class="primary expense-yes" onclick="showQuickExpenseEntry()">Yes, add more</button></div></div>`;
}

function selectQuickCategory(btn){document.querySelectorAll(".quick-category").forEach(x=>x.classList.remove("selected"));btn.classList.add("selected")}
function selectQuickChoice(groupId,btn){const group=document.getElementById(groupId);if(!group)return;group.querySelectorAll(".quick-choice").forEach(x=>x.classList.remove("selected"));btn.classList.add("selected");const hidden=document.getElementById(groupId==="quickPaymentChoices"?"quickPaymentMode":"quickPaidBy");if(hidden)hidden.value=btn.dataset.choice}
function saveQuickExpense(){
  const amount=num(document.getElementById("quickAmount")?.value);
  const date=document.getElementById("quickExpenseDate")?.value||todayISO();
  const selected=document.querySelector(".quick-category.selected")?.dataset.category||"Other";
  if(amount<=0){document.getElementById("quickAmount")?.focus();return}
  const expenseMonth=monthLabelForISO(date);
  ensureMonth(expenseMonth);
  const d=state.months[expenseMonth];
  const purpose=(document.getElementById("quickPurpose")?.value||"").trim();
  // Check all months so entries made by either family member are compared.
  // Same date + same amount is a possible duplicate, not an automatic block.
  const possibleDuplicates=Object.entries(state.months||{}).flatMap(([month,monthData])=>
    (Array.isArray(monthData?.dailyExpenses)?monthData.dailyExpenses:[])
      .filter(x=>String(x.date||"")===String(date) && Math.round(num(x.amount)*100)===Math.round(amount*100))
      .map(x=>({...x,month}))
  );
  if(possibleDuplicates.length){
    const match=possibleDuplicates[0];
    const details=[match.purpose||match.category||"Expense",match.paidBy&&match.paidBy!=="Not set"?`entered by ${match.paidBy}`:"",`₹${amount.toLocaleString("en-IN")}`,date].filter(Boolean).join(" · ");
    const same=confirm(`Possible duplicate found in the shared family tracker:

${details}

Is this the SAME transaction?

OK = Same transaction (do not add again)
Cancel = Different transaction (add it separately)`);
    if(same){closeModal();return}
  }
  const dailyId=`${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
  const fromBusiness=document.getElementById("quickBusinessUse")?.value==="Yes";
  // All daily household entries appear under their household category for reference.
  // Business-funded entries are excluded from personal-income calculations in calc().
  {
    const row=findHouseholdCategory(d,selected);
    if(row)row.actual=num(row.actual)+amount;else d.householdExpenses.push({name:selected,planned:0,actual:amount});
  }
  let businessUseId="";
  if(fromBusiness){
    state.businessUses=state.businessUses||[];
    businessUseId=`bu-${dailyId}`;
    state.businessUses.push({id:businessUseId,date,month:expenseMonth,howUsed:purpose||selected,amount,remarks:"Added from daily expense",householdUse:true,householdCategory:selected,linkedDailyExpenseId:dailyId,householdActualIncluded:true});
  }
  ensureDailyExpenses(expenseMonth).push({id:dailyId,date,amount,category:selected,purpose,paymentMode:document.getElementById("quickPaymentMode")?.value||"Not set",paidBy:document.getElementById("quickPaidBy")?.value||"Not set",...(businessUseId?{businessUseId,source:"Business"}:{})});
  currentMonth=expenseMonth;
  saveLocal();cloudSave();render();askForMoreExpenses()
}
function deleteDailyExpense(id){const d=state.months[currentMonth];const idx=ensureDailyExpenses(currentMonth).findIndex(x=>String(x.id)===String(id));if(idx<0)return;const item=d.dailyExpenses[idx];if(!confirm(`Delete this daily expense of ${money(item.amount)} (${item.category})?`))return;const row=findHouseholdCategory(d,item.category);if(row)row.actual=Math.max(0,num(row.actual)-num(item.amount));if(item.businessUseId){state.businessUses=(state.businessUses||[]).filter(x=>String(x.id)!==String(item.businessUseId))}d.dailyExpenses.splice(idx,1);saveLocal();cloudSave();render()}
function editDailyExpense(id){
  const month=currentMonth,d=state.months[month],item=ensureDailyExpenses(month).find(x=>String(x.id)===String(id));
  if(!item)return;
  const cats=[...new Set((d.householdExpenses||[]).map(x=>String(x.name||'').trim()).filter(Boolean))];
  if(!cats.includes(String(item.category||'')))cats.unshift(String(item.category||''));
  document.getElementById("modal").classList.remove("hidden");
  document.getElementById("modalTitle").textContent="Edit daily expense";
  document.getElementById("modalBody").innerHTML=`<div class="edit-expense-form"><label>Amount<input id="editDailyAmount" type="number" inputmode="decimal" min="0" step="1" value="${num(item.amount)}"></label><label>Date<input id="editDailyDate" type="date" value="${esc(item.date||todayISO())}"></label><label>Category<select id="editDailyCategory">${cats.map(x=>`<option ${x===item.category?'selected':''}>${esc(x)}</option>`).join('')}</select></label><label>Purpose <span class="optional">(optional)</span><input id="editDailyPurpose" type="text" maxlength="80" value="${esc(item.purpose||'')}" placeholder="e.g. weekly groceries"></label><label>Payment mode<select id="editDailyPayment"><option ${item.paymentMode==='Cash'?'selected':''}>Cash</option><option ${item.paymentMode==='UPI'?'selected':''}>UPI</option><option ${item.paymentMode==='Card'?'selected':''}>Card</option><option ${!item.paymentMode||item.paymentMode==='Not set'?'selected':''}>Not set</option></select></label><label>Paid by<select id="editDailyPaidBy"><option ${item.paidBy==='Husband'?'selected':''}>Husband</option><option ${item.paidBy==='Wife'?'selected':''}>Wife</option><option ${!item.paidBy||item.paidBy==='Not set'?'selected':''}>Not set</option></select></label><label>Was this amount used from business funds?<select id="editDailyBusinessUse"><option value="No" ${item.businessUseId?'':'selected'}>No</option><option value="Yes" ${item.businessUseId?'selected':''}>Yes</option></select></label><div class="edit-expense-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary" onclick="saveDailyExpenseEdit('${esc(id)}')">Save changes</button></div></div>`;
}
function saveDailyExpenseEdit(id){
  const oldMonth=currentMonth,oldD=state.months[oldMonth],idx=ensureDailyExpenses(oldMonth).findIndex(x=>String(x.id)===String(id));
  if(idx<0)return;
  const old=oldD.dailyExpenses[idx],amount=num(document.getElementById("editDailyAmount")?.value),date=document.getElementById("editDailyDate")?.value||old.date||todayISO(),category=document.getElementById("editDailyCategory")?.value||old.category||"Other",purpose=(document.getElementById("editDailyPurpose")?.value||"").trim(),paymentMode=document.getElementById("editDailyPayment")?.value||"Not set",paidBy=document.getElementById("editDailyPaidBy")?.value||"Not set",fromBusiness=document.getElementById("editDailyBusinessUse")?.value==="Yes";
  if(amount<=0)return document.getElementById("editDailyAmount")?.focus();
  state.businessUses=state.businessUses||[];
  const oldBusinessId=old.businessUseId||"";
  const oldWasBusiness=!!oldBusinessId;
  {const oldRow=findHouseholdCategory(oldD,old.category);if(oldRow)oldRow.actual=Math.max(0,num(oldRow.actual)-num(old.amount));}
  const newMonth=monthLabelForISO(date);ensureMonth(newMonth);const newD=state.months[newMonth];
  let businessUseId="";
  if(fromBusiness){
    businessUseId=oldBusinessId||`bu-${old.id||Date.now()}`;
    let bu=state.businessUses.find(x=>String(x.id)===String(businessUseId));
    if(!bu){bu={id:businessUseId,householdUse:true};state.businessUses.push(bu)}
    Object.assign(bu,{date,month:newMonth,howUsed:purpose||category,amount,remarks:"Added from daily expense",householdUse:true,householdCategory:category,linkedDailyExpenseId:old.id,householdActualIncluded:true});
  }else{
    if(oldBusinessId)state.businessUses=state.businessUses.filter(x=>String(x.id)!==String(oldBusinessId));
  }
  const newRow=findHouseholdCategory(newD,category);if(newRow)newRow.actual=num(newRow.actual)+amount;else newD.householdExpenses.push({name:category,planned:0,actual:amount});
  const updated={...old,date,amount,category,purpose,paymentMode,paidBy};
  if(fromBusiness){updated.businessUseId=businessUseId;updated.source="Business"}else{delete updated.businessUseId;delete updated.source}
  if(newMonth===oldMonth)oldD.dailyExpenses[idx]=updated;else{oldD.dailyExpenses.splice(idx,1);ensureDailyExpenses(newMonth).push(updated)}
  currentMonth=newMonth;saveLocal();cloudSave();closeModal();render();
}
function dailyExpenseMeta(x){const parts=[x.date||"",x.purpose||"",x.paymentMode&&x.paymentMode!=="Not set"?x.paymentMode:"",x.paidBy&&x.paidBy!=="Not set"?x.paidBy:""];return parts.filter(Boolean).join(" · ")}
function renderDailyExpenses(){
  const el=document.getElementById("dailyExpenseList");if(!el)return;
  const all=ensureDailyExpenses(currentMonth).slice().reverse();
  const filterState=window.dailyExpenseFilters||(window.dailyExpenseFilters={category:[],payment:[],paidBy:"All",business:"All",purpose:"",dateFrom:"",dateTo:"",amountMin:"",amountMax:""});
  const prevCategory=Array.isArray(filterState.category)?filterState.category:(filterState.category==="All"?[]:[filterState.category]);
  const prevPayment=Array.isArray(filterState.payment)?filterState.payment:(filterState.payment==="All"?[]:[filterState.payment]);
  const prevPaidBy=filterState.paidBy||"All"; const prevBusiness=filterState.business||"All"; const prevPurpose=filterState.purpose||"";
  const prevDateFrom=filterState.dateFrom||"";
  const prevDateTo=filterState.dateTo||"";
  const prevAmountMin=filterState.amountMin;
  const prevAmountMax=filterState.amountMax;
  const sortMode=window.dailyExpenseSortMode||"date-desc";
  let rows=all.filter(x=>(!prevCategory.length||prevCategory.includes(String(x.category||"")))&&(!prevPayment.length||prevPayment.includes(String(x.paymentMode||"Not set")))&&(prevPaidBy==="All"||String(x.paidBy||"Not set")===prevPaidBy)&&(prevBusiness==="All"||(prevBusiness==="Yes"&&!!(x.businessUseId||x.source==="Business"))||(prevBusiness==="No"&&!(x.businessUseId||x.source==="Business")))&&(!prevPurpose||String(x.purpose||"").toLowerCase().includes(prevPurpose.toLowerCase()))&&(!prevDateFrom||String(x.date||"")>=prevDateFrom)&&(!prevDateTo||String(x.date||"")<=prevDateTo)&&(prevAmountMin===""||num(x.amount)>=num(prevAmountMin))&&(prevAmountMax===""||num(x.amount)<=num(prevAmountMax)));
  rows.sort((a,b)=>{if(sortMode.startsWith("date")){const c=String(a.date||"").localeCompare(String(b.date||""));return sortMode==="date-asc"?c:-c}if(sortMode.startsWith("amount")){const c=num(a.amount)-num(b.amount);return sortMode==="amount-asc"?c:-c}const field=sortMode==="payment-asc"?"paymentMode":"paidBy";return String(a[field]||"Not set").localeCompare(String(b[field]||"Not set"))||String(b.date||"").localeCompare(String(a.date||""))});
  const total=rows.reduce((a,x)=>a+num(x.amount),0);
  const businessTotal=rows.filter(x=>!!(x.businessUseId||x.source==="Business")).reduce((a,x)=>a+num(x.amount),0);
  const personalTotal=total-businessTotal;
  const d=state.months[currentMonth]||{};
  const categoryOptions=[...new Set([...(d.householdExpenses||[]).map(x=>String(x.name||"").trim()),...all.map(x=>String(x.category||"").trim())].filter(Boolean))];
  const filtersOpen=window.dailyFiltersOpen===true;
  const sortLabels={"date-desc":"Date ↓","date-asc":"Date ↑","amount-desc":"Amount ↓","amount-asc":"Amount ↑"};
  el.innerHTML=`<div class="daily-expense-head"><div><h3>Daily expenses</h3><span class="muted daily-expense-summary">All entries shown for reference · Personal ${money(personalTotal)} · Business ${money(businessTotal)} (excluded from personal cash-flow)</span></div><b class="daily-filtered-total">${money(total)}</b></div>
  <div class="daily-toolbar"><button type="button" class="small daily-toolbar-btn" onclick="toggleDailyFilters()"><img src="filter.svg" alt="" class="toolbar-icon"> Filters ${[prevCategory.length>0,prevPayment.length>0,prevPaidBy!=="All",prevBusiness!=="All",!!prevPurpose,!!prevDateFrom,!!prevDateTo,prevAmountMin!=="",prevAmountMax!==""].filter(Boolean).length?`· ${[prevCategory.length>0,prevPayment.length>0,prevPaidBy!=="All",prevBusiness!=="All",!!prevPurpose,!!prevDateFrom,!!prevDateTo,prevAmountMin!=="",prevAmountMax!==""].filter(Boolean).length}`:""}</button><label class="daily-sort-control"><img src="sort.svg" alt="" class="toolbar-icon"><select id="dailyExpenseSort" aria-label="Sort expenses" onchange="setDailySort(this.value)"><option value="date-desc" ${sortMode==="date-desc"?"selected":""}>Date: newest</option><option value="date-asc" ${sortMode==="date-asc"?"selected":""}>Date: oldest</option><option value="amount-desc" ${sortMode==="amount-desc"?"selected":""}>Amount: high to low</option><option value="amount-asc" ${sortMode==="amount-asc"?"selected":""}>Amount: low to high</option><option value="payment-asc" ${sortMode==="payment-asc"?"selected":""}>Payment mode</option><option value="paidby-asc" ${sortMode==="paidby-asc"?"selected":""}>Paid by</option></select></label></div>
  <div class="daily-expense-filters" ${filtersOpen?"":"hidden"}>
    <fieldset class="multi-filter"><legend>Category · select multiple</legend><div>${categoryOptions.map(x=>`<label><input type="checkbox" ${prevCategory.includes(x)?"checked":""} onchange="setDailyMultiFilter('category','${esc(x)}',this.checked)">${esc(x)}</label>`).join("")}</div></fieldset>
    <fieldset class="multi-filter"><legend>Payment mode · select multiple</legend><div>${["Cash","UPI","Card","Not set"].map(x=>`<label><input type="checkbox" ${prevPayment.includes(x)?"checked":""} onchange="setDailyMultiFilter('payment','${x}',this.checked)">${x}</label>`).join("")}</div></fieldset>
    <label>Paid by<select id="dailyExpensePaidByFilter" onchange="setDailyFilter('paidBy',this.value)"><option>All</option><option ${prevPaidBy==="Husband"?"selected":""}>Husband</option><option ${prevPaidBy==="Wife"?"selected":""}>Wife</option><option ${prevPaidBy==="Not set"?"selected":""}>Not set</option></select></label>
    <label>Business funded<select onchange="setDailyFilter('business',this.value)"><option value="All" ${prevBusiness==="All"?"selected":""}>All</option><option value="Yes" ${prevBusiness==="Yes"?"selected":""}>Yes</option><option value="No" ${prevBusiness==="No"?"selected":""}>No</option></select></label>
    <label>Purpose / comments<input type="search" placeholder="Search purpose…" value="${esc(prevPurpose)}" oninput="setDailyFilter('purpose',this.value)"></label>
    <label>From date<input id="dailyExpenseDateFrom" type="date" value="${esc(prevDateFrom)}" onchange="setDailyFilter('dateFrom',this.value)"></label>
    <label>To date<input id="dailyExpenseDateTo" type="date" value="${esc(prevDateTo)}" onchange="setDailyFilter('dateTo',this.value)"></label>
    <label>Amount from<input id="dailyExpenseAmountMin" type="number" min="0" placeholder="Min ₹" value="${esc(prevAmountMin)}" oninput="setDailyFilter('amountMin',this.value)"></label>
    <label>Amount to<input id="dailyExpenseAmountMax" type="number" min="0" placeholder="Max ₹" value="${esc(prevAmountMax)}" oninput="setDailyFilter('amountMax',this.value)"></label>
    <button type="button" class="small" onclick="clearDailyFilters()">Clear filters</button>
  </div>
  ${rows.length?`<div class="daily-expense-list">${rows.map(x=>`<div class="daily-expense-row" data-search="${esc([x.category,x.purpose,x.date,x.paymentMode,x.paidBy,x.amount].filter(Boolean).join(" "))}" data-amount="${num(x.amount)}" data-business="${!!(x.businessUseId||x.source==="Business")}"><div><b>${esc(x.category)}</b><small>${esc(dailyExpenseMeta(x))}</small></div><strong>${money(x.amount)}</strong><button class="edit-icon" title="Edit expense" onclick="editDailyExpense('${esc(x.id)}')">✎</button><button class="delete-icon" title="Delete expense" onclick="deleteDailyExpense('${esc(x.id)}')">×</button></div>`).join("")}</div>`:`<div class="empty">No daily expenses for these filters.</div>`}`;
}
function setDailyMultiFilter(key,value,checked){const f=window.dailyExpenseFilters||(window.dailyExpenseFilters={category:[],payment:[],paidBy:"All",business:"All",purpose:""});const a=Array.isArray(f[key])?f[key]:[];f[key]=checked?[...new Set([...a,value])]:a.filter(x=>x!==value);renderDailyExpenses()}
function setDailyFilter(key,value){
  const f=window.dailyExpenseFilters||(window.dailyExpenseFilters={category:[],payment:[],paidBy:"All",business:"All",purpose:"",dateFrom:"",dateTo:"",amountMin:"",amountMax:""});
  f[key]=value;
  // Keep the live search input in place while typing: replacing the entire filter
  // panel on every character dismisses the iOS keyboard and can trigger zoom.
  if(key==="purpose"){applyDailyPurposeSearch(value);return;}
  renderDailyExpenses();
}
function applyDailyPurposeSearch(value){
  const q=String(value||"").trim().toLowerCase();
  const rows=[...document.querySelectorAll(".daily-expense-row")];
  rows.forEach(row=>{row.hidden=!!q&&!String(row.dataset.search||"").toLowerCase().includes(q)});
  const visible=rows.filter(row=>!row.hidden);
  const total=visible.reduce((sum,row)=>sum+num(row.dataset.amount),0);
  const business=visible.filter(row=>row.dataset.business==="true").reduce((sum,row)=>sum+num(row.dataset.amount),0);
  const personal=total-business;
  const totalEl=document.querySelector(".daily-filtered-total");
  if(totalEl)totalEl.textContent=money(total);
  const summary=document.querySelector(".daily-expense-summary");
  if(summary)summary.textContent=`Filtered entries · Personal ${money(personal)} · Business ${money(business)} (excluded from personal cash-flow)`;
}
function toggleDailyFilters(){window.dailyFiltersOpen=!window.dailyFiltersOpen;renderDailyExpenses()}
function setDailySort(value){window.dailyExpenseSortMode=value;renderDailyExpenses()}
function cycleDailySort(){const modes=["date-desc","date-asc","amount-desc","amount-asc","payment-asc","paidby-asc"];window.dailyExpenseSortMode=modes[(modes.indexOf(window.dailyExpenseSortMode||"date-desc")+1)%modes.length];renderDailyExpenses()}
function clearDailyFilters(){
  window.dailyExpenseFilters={category:[],payment:[],paidBy:"All",business:"All",purpose:"",dateFrom:"",dateTo:"",amountMin:"",amountMax:""};
  window.dailyExpenseSortMode="date-desc";
  window.dailyFiltersOpen=false;
  renderDailyExpenses();
}

function normalizeState(){
  state.months=state.months||{};
  Object.keys(state.months).forEach(normalizeMonth);
  normalizeDailyMetadata();
  // One-time migration: move legacy Parents rows into the new month-level receivable source.
  if(!state._receivablesMigrated){
    const legacy=Array.isArray(state.parents)?state.parents:[];
    state.legacyReceivables=Array.isArray(state.legacyReceivables)?state.legacyReceivables:[];
    legacy.forEach(x=>{
      const month=String(x.month||"").trim();
      const lender=String(x.person||"Other").trim()||"Other";
      const amount=num(x.paidByMe); const received=num(x.received);
      if(amount<=0)return;
      if(month && state.months[month]){
        const d=state.months[month];
        if(!d.receivableExpenses.some(r=>String(r.lender||"").trim().toLowerCase()===lender.toLowerCase() && num(r.amount)===amount)){
          d.receivableExpenses.push({lender,amount,received,remarks:x.reason||""});
        }
      }else if(!state.legacyReceivables.some(r=>String(r.month||"")===month && String(r.lender||"").toLowerCase()===lender.toLowerCase() && num(r.amount)===amount)){
        state.legacyReceivables.push({month:month||"Prior",lender,amount,received,remarks:x.reason||""});
      }
    });
    state.parents=[];
    state._receivablesMigrated=true;
  }
  // Keep Mummy Loan sourced only from Fixed Expenses to avoid duplicate receivables.
  if(Array.isArray(state.legacyReceivables)) state.legacyReceivables=state.legacyReceivables.filter(x=>String(x.remarks||"").trim().toLowerCase()!=="mummy loan");
}
function businessUsesOnce(){
  const seen=new Set();
  return (state.businessUses||[]).filter(x=>{
    if(!x)return false;
    // A daily expense and its linked Business-page row are one transaction.
    const key=x.linkedDailyExpenseId?`daily:${x.linkedDailyExpenseId}`:`business:${x.id}`;
    if(seen.has(key))return false;
    seen.add(key);return true;
  });
}
function normalizeDailyMetadata(){
  if(state._dailyMetadataMigrated)return;
  Object.values(state.months||{}).forEach(d=>{
    (d.dailyExpenses||[]).forEach(x=>{
      if(x.paidBy==="Me")x.paidBy="Wife";
      if(x.paymentMode==="UPI" && (x.paidBy==="Wife" || x.paidBy==="Not set"))x.paymentMode="Not set";
      if(!x.paymentMode)x.paymentMode="Not set";
      if(!x.paidBy)x.paidBy="Not set";
    });
  });
  state._dailyMetadataMigrated=true;
  // One-time correction for older versions that also added business-funded
  // daily/business-use entries to household actuals. Keep the ledger entry,
  // but remove its duplicate personal-income deduction.
  if(!state._businessDailyPersonalDeductionFixed){
    businessUsesOnce().filter(x=>x&&x.householdUse).forEach(x=>{
      const d=state.months?.[x.month];
      if(!d)return;
      const row=findHouseholdCategory(d,x.householdCategory);
      if(row)row.actual=Math.max(0,num(row.actual)-num(x.amount));
    });
    state._businessDailyPersonalDeductionFixed=true;
    try{localStorage.setItem(LS,JSON.stringify(state))}catch(e){}
  }
  // Re-add business-funded daily expenses to their household categories for
  // reporting/reference only. calc() subtracts this business-funded portion
  // before calculating personal available funds, preventing double deduction.
  if(!state._businessDailyHouseholdReferenceAdded){
    businessUsesOnce().filter(x=>x&&x.householdUse).forEach(x=>{
      const d=state.months?.[x.month];if(!d)return;
      const row=findHouseholdCategory(d,x.householdCategory);
      if(row)row.actual=num(row.actual)+num(x.amount);
      else d.householdExpenses.push({name:x.householdCategory||"Other",planned:0,actual:num(x.amount)});
    });
    state._businessDailyHouseholdReferenceAdded=true;
    try{localStorage.setItem(LS,JSON.stringify(state))}catch(e){}
  }
}
function businessFixedPaid(m){const d=state.months?.[m];return (d?.fixed||[]).filter(x=>x.paid==="Yes"&&x.paidFromBusiness===true).reduce((a,x)=>a+num(x.amount),0)}
function calc(m){normalizeMonth(m);normalizeDailyMetadata();const d=state.months[m];const income=num(d.income.your)+num(d.income.husband);const fixedBusiness=businessFixedPaid(m);const fixedDue=d.fixed.reduce((a,x)=>a+num(x.amount),0);const fixed=d.fixed.filter(x=>x.paid==="Yes"&&x.paidFromBusiness!==true).reduce((a,x)=>a+num(x.amount),0);const fixedPaidTotal=d.fixed.filter(x=>x.paid==="Yes").reduce((a,x)=>a+num(x.amount),0);const fixedPending=Math.max(0,fixedDue-fixedPaidTotal);const cardsDue=d.cards.reduce((a,x)=>a+num(x.amount),0);const cards=d.cards.reduce((a,x)=>a+(x.status==="Yes"?num(x.amount):x.status==="Partial"?num(x.paidAmount):0),0);const cardsPending=Math.max(0,cardsDue-cards);const householdBudget=d.householdExpenses.reduce((a,x)=>a+num(x.planned),0);const householdActual=d.householdExpenses.reduce((a,x)=>a+num(x.actual),0);const businessHouseholdReference=businessUsesOnce().filter(x=>x&&x.householdUse&&x.month===m).reduce((a,x)=>a+num(x.amount),0);const householdPersonalActual=Math.max(0,householdActual-businessHouseholdReference);const plannedSavings=d.plannedSavings.reduce((a,x)=>a+num(x.planned),0);const actualSavings=d.plannedSavings.reduce((a,x)=>a+num(x.actual),0);const receivableGiven=ensureReceivableExpenses(m).reduce((a,x)=>a+num(x.amount),0); const receivablePending=receivableTotal(m); const availableFund=income-fixed-cards-householdPersonalActual-receivableGiven;const monthlyPosition=income-(fixedDue-fixedBusiness)-cardsDue-householdBudget-receivableGiven;const requiredFunds=monthlyPosition<0?Math.abs(monthlyPosition):0;const remainingPlannedSavings=Math.max(0,plannedSavings-actualSavings);const fundsAfterActualSavings=availableFund-actualSavings;const savingsCapacity=Math.max(0,monthlyPosition);const savingsPossible=Math.min(savingsCapacity,remainingPlannedSavings);const savingsShortfall=Math.max(0,remainingPlannedSavings-savingsCapacity);const savingsCanBeAccommodated=savingsShortfall===0;const availableAfterPlannedSavings=Math.max(0,savingsCapacity-savingsPossible);return {income,fixed,fixedBusiness,fixedPaidTotal,fixedDue,fixedPending,cards,cardsDue,cardsPending,householdBudget,householdActual,householdPersonalActual,businessHouseholdReference,receivableGiven,receivablePending,plannedSavings,actualSavings,remainingPlannedSavings,savingsPossible,fundsAfterActualSavings,availableForSavings:monthlyPosition,monthlyPosition,availableFund,savingsShortfall,savingsCanBeAccommodated,availableAfterPlannedSavings,requiredFunds,monthly:householdActual,planned:householdBudget,balance:monthlyPosition,totalExpenses:fixed+cards+householdPersonalActual+receivableGiven}}
function openOfflineDB(){return new Promise((resolve)=>{if(!('indexedDB' in window)){resolve(null);return}const req=indexedDB.open(IDB_NAME,1);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains(IDB_STORE))db.createObjectStore(IDB_STORE)};req.onsuccess=()=>{offlineDB=req.result;resolve(offlineDB)};req.onerror=()=>resolve(null)})}
function idbGet(key){return new Promise(resolve=>{if(!offlineDB){resolve(null);return}try{const r=offlineDB.transaction(IDB_STORE,'readonly').objectStore(IDB_STORE).get(key);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>resolve(null)}catch(e){resolve(null)}})}
function idbPut(key,value){return new Promise(resolve=>{if(!offlineDB){resolve(false);return}try{const tx=offlineDB.transaction(IDB_STORE,'readwrite');tx.objectStore(IDB_STORE).put(value,key);tx.oncomplete=()=>resolve(true);tx.onerror=()=>resolve(false)}catch(e){resolve(false)}})}
function readOfflineMeta(){try{return JSON.parse(localStorage.getItem(OFFLINE_META_KEY)||'{}')}catch(e){return {}}}
function writeOfflineMeta(patch){const m={...readOfflineMeta(),...patch};try{localStorage.setItem(OFFLINE_META_KEY,JSON.stringify(m))}catch(e){}pendingSync=!!m.pending;lastLocalSaveAt=Number(m.savedAt)||lastLocalSaveAt;return m}
async function persistSnapshot(markDirty=true){const savedAt=Date.now();if(markDirty)writeOfflineMeta({pending:true,savedAt});else writeOfflineMeta({savedAt});const payload={state,savedAt,pending:pendingSync};try{localStorage.setItem(LS,JSON.stringify(state))}catch(e){console.warn('Local storage snapshot failed',e)}await idbPut('latest',payload);setSaveState();return payload}
function saveLocal(){try{localStorage.setItem(LS,JSON.stringify(state))}catch(e){console.warn('Local storage snapshot failed',e)}persistSnapshot(true);setSaveState()}
function loadLocal(){try{const x=JSON.parse(localStorage.getItem(LS));if(x&&x.months&&x.months["October 2026"])state=x}catch(e){}const m=readOfflineMeta();pendingSync=!!m.pending;lastLocalSaveAt=Number(m.savedAt)||0}
async function restoreOfflineSnapshot(){await openOfflineDB();const snap=await idbGet('latest');if(snap?.state?.months?.['October 2026']){const localTime=lastLocalSaveAt||0;if(!localTime||Number(snap.savedAt)>localTime){state=snap.state;try{localStorage.setItem(LS,JSON.stringify(state))}catch(e){}}if(snap.pending){pendingSync=true;lastLocalSaveAt=Math.max(lastLocalSaveAt,Number(snap.savedAt)||0);writeOfflineMeta({pending:true,savedAt:lastLocalSaveAt})}}}
function setSaveState(){const el=document.getElementById("saveState");if(el){const age=lastLocalSaveAt?Math.max(0,Date.now()-lastLocalSaveAt):0;el.textContent=!navigator.onLine?`Offline · ${pendingSync?'changes waiting to sync':'saved on this device'}`:pendingSync?`Saved on this device · sync pending`:cloud?'Synced to cloud':'Saved on this device';el.title=lastLocalSaveAt?`Last local save: ${new Date(lastLocalSaveAt).toLocaleString()}`:''}const b=document.getElementById("syncBtn");if(b)b.textContent=(cloud||session)?"Logged in":"Login";const badge=document.getElementById('offlineBackupNotice');if(badge){badge.hidden=!(pendingSync&&lastLocalSaveAt&&Date.now()-lastLocalSaveAt>24*60*60*1000)}}
function downloadLocalBackup(){const payload={app:'Family Finance',backupVersion:1,createdAt:new Date().toISOString(),state};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`family-finance-backup-${todayISO()}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
function renderSelects(){
  const value=monthLabelToKey(currentMonth);
  for(const id of ["dashMonth","monthSelect"]){
    const el=document.getElementById(id);
    if(!el)continue;
    if(el.tagName!=="INPUT" || el.type!=="month"){
      const input=document.createElement("input");
      input.id=id; input.type="month"; input.className=el.className||"month-picker";
      input.min="2020-01"; input.max="2040-12"; input.title="Select month";
      el.replaceWith(input);
    }
    const input=document.getElementById(id);
    input.value=value;
  }
}

function bindSwipeNavigation(){
  const main=document.querySelector("main");if(!main||main.dataset.swipeBound)return;main.dataset.swipeBound="1";
  const order=["dashboard","month","business","parents","yearly"];let sx=0,sy=0,started=false;
  main.addEventListener("touchstart",e=>{const t=e.touches?.[0];if(!t)return;if(e.target.closest("input,select,textarea,button,a,.table-wrap,.daily-expense-list,.tabs")){started=false;return;}sx=t.clientX;sy=t.clientY;started=true;},{passive:true});
  main.addEventListener("touchend",e=>{if(!started)return;started=false;const t=e.changedTouches?.[0];if(!t)return;const dx=t.clientX-sx,dy=t.clientY-sy;if(Math.abs(dx)<65||Math.abs(dx)<Math.abs(dy)*1.25)return;const active=document.querySelector(".view.active")?.id;const i=order.indexOf(active);if(i<0)return;const next=order[Math.max(0,Math.min(order.length-1,i+(dx<0?1:-1)))];if(next!==active)openView(next);},{passive:true});
}

function openView(v){clearFocusedMonthPanel();document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.view===v));document.querySelectorAll(".view").forEach(x=>x.classList.toggle("active",x.id===v));render()}
function render(){renderSelects();renderDashboard();renderMonth();renderBusiness();renderParents();renderYearly();setSaveState()}
// If the app remains open over midnight on the last day of a month, switch to the
// new month as soon as the calendar rolls over. Also catches up after the app resumes.
function checkCalendarMonth(){
  const actualKey=todayISO().slice(0,7);
  if(actualKey===lastObservedCalendarMonth)return;
  const previousKey=lastObservedCalendarMonth;
  lastObservedCalendarMonth=actualKey;
  const previousLabel=monthKeyToLabel(previousKey);
  const actualLabel=monthKeyToLabel(actualKey);
  ensureMonth(actualLabel);
  if(businessSelectedMonth===previousLabel)businessSelectedMonth=actualLabel;
  currentMonth=actualLabel;
  saveLocal();
  render();
  cloudSave();
}
function renderDashboard(){
  const c=calc(currentMonth),d=state.months[currentMonth];
  renderQuickExpense();
  document.getElementById("monthLabel").textContent=currentMonth;
  const remainingBudget=Math.max(0,c.householdBudget-c.householdActual);
  document.getElementById("kpis").innerHTML=[
    ["Total income",money(c.income),""],
    ["Fixed paid",money(c.fixed),`Due ${money(c.fixedDue)} · Pending ${money(c.fixedPending)}`],
    ["Cards paid",money(c.cards),`Due ${money(c.cardsDue)} · Pending ${money(c.cardsPending)}`],
    ["Monthly household expense",money(c.householdPersonalActual),`Personal-funded paid · Business-funded ${money(c.businessHouseholdReference)} for reference`],
    ["Lending expenses",money(c.receivableGiven),`Lent ${money(c.receivableGiven)} · Pending ${money(c.receivablePending)}`],
    ["Available funds",money(c.availableFund),"After personal-funded household expenses only; business-funded entries are excluded"]
  ].map(x=>`<div class="kpi"><div class="label">${x[0]}</div><div class="value">${x[1]}</div>${x[2]?`<div class="kpi-note">${x[2]}</div>`:""}</div>`).join("");
  document.getElementById("position").innerHTML=`<div class="position-summary">
    <div class="position-heading"><span>Cash-flow overview</span><b>${money(c.income)} income</b></div>
    <div class="rowline"><span>Fixed paid <small>(total due ${money(c.fixedDue)})</small></span><div class="bar"><i style="width:${Math.min(100,c.fixedDue?c.fixedPaidTotal/c.fixedDue*100:0)}%"></i></div><b>${money(c.fixedPaidTotal)} <small>pending ${money(c.fixedPending)}</small></b></div>
    <div class="rowline"><span>Credit cards <small>(total due ${money(c.cardsDue)})</small></span><div class="bar"><i style="width:${Math.min(100,c.cardsDue?c.cards/c.cardsDue*100:0)}%"></i></div><b>${money(c.cards)} <small>pending ${money(c.cardsPending)}</small></b></div>
    <div class="rowline"><span>Monthly household <small>(personal-funded · budget ${money(c.householdBudget)})</small></span><div class="bar"><i style="width:${Math.min(100,c.householdBudget?c.householdPersonalActual/c.householdBudget*100:0)}%"></i></div><b>${money(c.householdPersonalActual)} <small>personal actual</small></b></div>
    <div class="cashflow-note">Business-funded household entries: ${money(c.businessHouseholdReference)} · included in Monthly category actuals for reference, excluded from personal cash-flow</div>
    <div class="rowline"><span>Lending expenses</span><div class="bar"><i style="width:${Math.min(100,c.income?c.receivableGiven/c.income*100:0)}%"></i></div><b>${money(c.receivableGiven)} <small>lent · pending ${money(c.receivablePending)}</small></b></div>
    <div class="available-fund"><span>Available funds</span><strong>${money(c.monthlyPosition)}</strong></div>
    <div class="savings-note">Planned savings: ${money(c.plannedSavings)} · Possible this month: ${money(c.savingsPossible)}</div>
    <div class="saving-after ${c.savingsCanBeAccommodated?"ok":"shortfall"}"><span>Saving after planned savings</span><strong>${money(c.availableAfterPlannedSavings)}</strong></div>
  </div>`;
  const funds=d.plannedSavings||[];
  document.getElementById("funds").innerHTML=`<div class="funds-head"><span>Planned savings</span><b>${money(c.plannedSavings)}</b></div>`+funds.map(x=>`<div class="rowline"><span>${esc(x.name)}</span><div class="bar"><i style="width:${Math.min(100,x.planned?x.actual/x.planned*100:0)}%"></i></div><b>${money(x.actual)} <small>of ${money(x.planned)}</small></b></div>`).join("")||`<div class="empty">No planned savings</div>`;
  document.getElementById("cardSummary").innerHTML=`<table><thead><tr><th>Card</th><th>Bill</th><th>Status</th><th>Counted</th></tr></thead><tbody>${d.cards.map(x=>{let p=x.status==="Yes"?x.amount:x.status==="Partial"?x.paidAmount:0;return `<tr><td>${esc(x.name)}</td><td class="money">${money(x.amount)}</td><td><span class="status ${x.status.toLowerCase()}">${x.status}</span></td><td class="money">${money(p)}</td></tr>`}).join("")}</tbody></table>`;
}
function sectionSummary(key,d,c){
  if(key==="income")return `Total ${money(c.income)}`;
  if(key==="fixed")return `Due ${money(c.fixedDue)} · Paid ${money(c.fixedPaidTotal)} · Pending ${money(c.fixedPending)}`;
  if(key==="cards")return `Due ${money(c.cardsDue)} · Paid ${money(c.cards)} · Pending ${money(c.cardsPending)}`;
  if(key==="household")return `Budget ${money(c.householdBudget)} · Personal ${money(c.householdPersonalActual)} · Business ${money(c.businessHouseholdReference)} · Left ${money(Math.max(0,c.householdBudget-c.householdActual))}`;
  if(key==="savings")return `Planned ${money(c.plannedSavings)} · Actual ${money(c.actualSavings)} · Left ${money(c.remainingPlannedSavings)}`;
  if(key==="receivable")return `Lent ${money(c.receivableGiven)} · Received ${money(c.receivableGiven-c.receivablePending)} · Pending ${money(c.receivablePending)}`;
  if(key==="daily")return `Spent ${money((d.dailyExpenses||[]).reduce((a,x)=>a+num(x.amount),0))} · ${(d.dailyExpenses||[]).length} entries`;
  return "";
}
function sectionPeek(key,d,c){
  const title={income:"Income",fixed:"Fixed expenses",cards:"Credit-card payments",household:"Monthly household expenses",savings:"Planned savings",receivable:"Lending expenses",daily:"Daily expenses"}[key]||key;
  let summary=sectionSummary(key,d,c),detail="";
  if(key==="fixed"){
    const pending=(d.fixed||[]).filter(x=>x.paid!=="Yes");detail=pending.length?`<div class="peek-label">Pending</div><div class="peek-list">${pending.slice(0,8).map(x=>`<div><span>${esc(x.name)}</span><b>${money(x.amount)}</b></div>`).join("")}</div>`:`<div class="peek-good">Nothing pending</div>`;
  }else if(key==="cards"){
    const pending=(d.cards||[]).filter(x=>x.status!=="Yes");detail=pending.length?`<div class="peek-label">Pending / partial</div><div class="peek-list">${pending.slice(0,8).map(x=>{const p=x.status==="Partial"?num(x.paidAmount):0;return `<div><span>${esc(x.name)}</span><b>${money(Math.max(0,num(x.amount)-p))}</b></div>`}).join("")}</div>`:`<div class="peek-good">Nothing pending</div>`;
  }else if(key==="receivable"){
    const pending=(d.receivableExpenses||[]).filter(x=>num(x.amount)-num(x.received)>0);detail=pending.length?`<div class="peek-label">Money expected back</div><div class="peek-list">${pending.slice(0,8).map(x=>`<div><span>${esc(x.lender||"Debtor")}</span><b>${money(Math.max(0,num(x.amount)-num(x.received)))}</b></div>`).join("")}</div>`:`<div class="peek-good">Nothing pending</div>`;
  }else if(key==="daily"){
    detail=`<div class="peek-label">Recent entries</div><div class="peek-list">${(d.dailyExpenses||[]).slice(-6).reverse().map(x=>`<div><span>${esc(x.category)}<small>${esc(dailyExpenseMeta(x))}</small></span><b>${money(x.amount)}</b></div>`).join("")||`<div class="peek-good">No daily expenses</div>`}</div>`;
  }else if(key==="household"){
    const over=(d.householdExpenses||[]).filter(x=>num(x.actual)>num(x.planned));detail=over.length?`<div class="peek-label">Over budget</div><div class="peek-list">${over.slice(0,8).map(x=>`<div><span>${esc(x.name)}</span><b>${money(num(x.actual)-num(x.planned))}</b></div>`).join("")}</div>`:`<div class="peek-good">No category is over budget</div>`;
  }else if(key==="savings"){
    detail=`<div class="peek-label">Saving goals</div><div class="peek-list">${(d.plannedSavings||[]).slice(0,8).map(x=>`<div><span>${esc(x.name)}</span><b>${money(num(x.planned)-num(x.actual))} left</b></div>`).join("")}</div>`;
  }
  document.getElementById("modal").classList.remove("hidden");document.getElementById("modalTitle").textContent=title;document.getElementById("modalBody").innerHTML=`<div class="section-peek"><div class="peek-summary">${esc(summary)}</div>${detail}<button class="primary peek-close" onclick="closeModal()">Close</button></div>`;
}
let focusPreviousOpenState=null;
function syncMonthPanelOpenState(key){
  const content=document.getElementById("monthPanelContent-"+key),btn=document.getElementById("monthPanelToggle-"+key);
  if(content)content.hidden=!monthPanelOpen[key];
  if(btn){btn.textContent=monthPanelOpen[key]?"⌃":"⌄";btn.setAttribute("aria-expanded",String(!!monthPanelOpen[key]));}
}
function toggleFocusedMonthPanel(panel){
  if(!panel)return;
  if(panel.classList.contains("focused-month-panel")){
    if(focusPreviousOpenState){const prev=focusPreviousOpenState;monthPanelOpen[prev.key]=prev.wasOpen;syncMonthPanelOpenState(prev.key);}
    focusPreviousOpenState=null;panel.classList.remove("focused-month-panel","focus-entering");
    document.body.classList.remove("month-panel-focus-active");focusedMonthPanel=null;return;
  }
  if(focusedMonthPanel){focusedMonthPanel.classList.remove("focused-month-panel","focus-entering");}
  document.body.classList.remove("month-panel-focus-active");focusedMonthPanel=null;
  const head=panel.querySelector('.collapsible-head[data-panel-key]');const key=head?.dataset.panelKey;
  if(key){focusPreviousOpenState={key,wasOpen:!!monthPanelOpen[key]};monthPanelOpen[key]=true;syncMonthPanelOpenState(key);}
  panel.classList.add("focused-month-panel","focus-entering");document.body.classList.add("month-panel-focus-active");focusedMonthPanel=panel;
  requestAnimationFrame(()=>panel.classList.remove("focus-entering"));
}
function clearFocusedMonthPanel(){if(focusedMonthPanel&&focusPreviousOpenState){monthPanelOpen[focusPreviousOpenState.key]=focusPreviousOpenState.wasOpen;syncMonthPanelOpenState(focusPreviousOpenState.key)}document.querySelectorAll(".month-panel.focused-month-panel").forEach(x=>x.classList.remove("focused-month-panel","focus-entering"));focusPreviousOpenState=null;focusedMonthPanel=null;document.body.classList.remove("month-panel-focus-active")}

function bindMonthHeaderTaps(){
  document.querySelectorAll("#month .month-panel .collapsible-head[data-panel-key]").forEach(head=>{
    if(head.dataset.tapToggleBound)return;
    head.dataset.tapToggleBound="1";
    head.addEventListener("click",e=>{
      if(e.target.closest("button,input,select,textarea,a"))return;
      const key=head.dataset.panelKey;
      if(key)toggleMonthPanel(key);
    });
  });
}
function bindSectionLongPress(){ /* intentionally disabled: Monthly uses simple tap-to-expand/collapse */ }

function renderMonth(){
  normalizeState();
  const d=state.months[currentMonth]; const c=calc(currentMonth);
  document.getElementById("monthTitle").textContent=currentMonth;
  const set=(id,html)=>{const el=document.getElementById(id);if(el)el.innerHTML=html};
  d.incomeEntries=Array.isArray(d.incomeEntries)?d.incomeEntries:[];
  set("monthPanelContent-income",`<div class="income-entry-toolbar"><button type="button" class="add-icon" title="Add income entry" onclick="openIncomeEntry()">+</button><button type="button" class="small" onclick="showIncomeLogs()">Logs (${d.incomeEntries.length})</button></div><div class="form-grid"><label>Wife income<input type="number" id="yourIncome" inputmode="decimal" value="${num(d.income.your)}"></label><label>Husband income<input type="number" id="husbandIncome" inputmode="decimal" value="${num(d.income.husband)}"></label></div>`);
  set("monthPanelContent-fixed",tableFixed(d));
  set("monthPanelContent-cards",tableCards(d));
  set("monthPanelContent-household",tableHousehold(d,c));
  set("monthPanelContent-savings",tableSavings(d,c));
  set("monthPanelContent-receivable",tableReceivables(d));
  set("monthPanelContent-daily",`<div id="dailyExpenseList"></div>`);
  renderDailyExpenses();
  Object.keys(monthPanelOpen).forEach(k=>{const content=document.getElementById("monthPanelContent-"+k),btn=document.getElementById("monthPanelToggle-"+k),summary=document.getElementById("monthSummary-"+k);if(content)content.hidden=!monthPanelOpen[k];if(btn){btn.textContent=monthPanelOpen[k]?"⌃":"⌄";btn.setAttribute("aria-expanded",String(!!monthPanelOpen[k]));}if(summary)summary.textContent=sectionSummary(k,d,c);});
  bindMonthHeaderTaps();
}
function toggleMonthPanel(key){monthPanelOpen[key]=!monthPanelOpen[key];renderMonth()}
function tableFixed(d){const due=d.fixed.reduce((a,x)=>a+num(x.amount),0),paid=d.fixed.filter(x=>x.paid==="Yes").reduce((a,x)=>a+num(x.amount),0);if(!monthPanelOpen.fixed)return `<div class="fixed-collapsed-summary"><span>${d.fixed.length} fixed expenses</span><b>${money(paid)} paid · ${money(Math.max(0,due-paid))} pending</b></div>`;return `<div class="table-wrap"><table class="finance-table fixed-table"><thead><tr><th>Expense</th><th>Amount</th><th>Paid</th><th><button class="add-icon" title="Add fixed expense" onclick="addFixedRow()">+</button></th></tr></thead><tbody>${d.fixed.map((x,i)=>`<tr class="${x.paid==="Yes"?"paid-row":""}"><td><input class="cell-input name-input" value="${esc(x.name)}" onchange="setFixedName(${i},this.value)"></td><td><input class="cell-input amount-input" type="number" value="${num(x.amount)}" onchange="setFixedAmount(${i},this.value)"></td><td><select onchange="setFixed(${i},this.value)"><option ${x.paid==="No"?"selected":""}>No</option><option ${x.paid==="Yes"?"selected":""}>Yes</option></select></td><td><button class="delete-icon" title="Delete expense" onclick="deleteFixedRow(${i})">×</button></td></tr>`).join("")}</tbody></table></div>`}
function tableCards(d){return `<div class="table-wrap"><table class="finance-table cards-table"><thead><tr><th>Card</th><th>Bill</th><th>Status</th><th>Pending</th><th><button class="add-icon" title="Add card" onclick="addCardRow()">+</button></th></tr></thead><tbody>${d.cards.map((x,i)=>{const paid=x.status==="Partial"?num(x.paidAmount):x.status==="Yes"?num(x.amount):0;const pending=Math.max(0,num(x.amount)-paid);return `<tr class="${x.status==="Yes"?"paid-row":""}"><td><input class="cell-input name-input" value="${esc(x.name)}" onchange="setCardName(${i},this.value)"></td><td><input class="cell-input amount-input" type="number" value="${num(x.amount)}" onchange="setCardAmount(${i},this.value)"></td><td><select onchange="setCardStatus(${i},this.value)"><option ${x.status==="No"?"selected":""}>No</option><option ${x.status==="Partial"?"selected":""}>Partial</option><option ${x.status==="Yes"?"selected":""}>Yes</option></select></td><td class="money pending-cell">${money(pending)}</td><td><button class="delete-icon" title="Delete card" onclick="deleteCardRow(${i})">×</button></td></tr>`}).join("")}</tbody></table></div>`}
function tableReceivables(d){const rows=ensureReceivableExpenses(currentMonth);return `<div class="table-wrap"><table class="finance-table receivable-month-table"><thead><tr><th>Person name</th><th>Amount lent</th><th><button class="add-icon" title="Add lending entry" onclick="addReceivableRow()">+</button></th></tr></thead><tbody>${rows.map((x,i)=>`<tr><td><input class="cell-input name-input" value="${esc(x.lender||"")}" placeholder="Person name" onchange="setReceivableLender(${i},this.value)"></td><td><input class="cell-input amount-input" type="number" inputmode="decimal" value="${num(x.amount)}" onchange="setReceivableAmount(${i},this.value)"></td><td><button class="delete-icon" title="Delete lending entry" onclick="deleteReceivableRow(${i})">×</button></td></tr>`).join("")||`<tr><td colspan="3" class="empty">No lending entries this month. Received and pending amounts are managed in Receivables.</td></tr>`}</tbody></table></div><p class="muted lending-note">Update received and pending amounts in the Receivables page.</p>`}
function setReceivableLender(i,v){ensureReceivableExpenses(currentMonth)[i].lender=v.trim();saveLocal();render();cloudSave()}
function setReceivableAmount(i,v){ensureReceivableExpenses(currentMonth)[i].amount=num(v);saveLocal();render();cloudSave()}
function setReceivableReceived(i,v){const x=ensureReceivableExpenses(currentMonth)[i];x.received=Math.min(num(x.amount),Math.max(0,num(v)));saveLocal();render();cloudSave()}
function addReceivableRow(){ensureReceivableExpenses(currentMonth).push({lender:"",amount:0,received:0,remarks:""});saveLocal();render();cloudSave()}
function deleteReceivableRow(i){const rows=ensureReceivableExpenses(currentMonth);const item=rows[i];if(!item)return;if(!confirm(`Delete this receivable record${item.lender?` for ${item.lender}`:""} of ${money(item.amount)}?`))return;rows.splice(i,1);saveLocal();render();cloudSave()}

function tableHousehold(d,c){return `<div class="table-wrap"><table class="finance-table monthly-table household-table"><thead><tr><th>Category</th><th>Budget</th><th>Actual</th><th>Difference</th><th></th></tr></thead><tbody>${d.householdExpenses.map((x,i)=>{const uses=businessUsesOnce().filter(b=>b&&b.householdUse&&b.month===currentMonth&&b.householdCategory===x.name);const business=uses.reduce((a,b)=>a+num(b.amount),0);const personal=Math.max(0,num(x.actual)-business);const open=window.householdCategoryOpen?.[i]===true;return `<tr><td><div class="household-category-name"><button class="category-expand" aria-label="Show ${esc(x.name)} entries" onclick="toggleHouseholdCategory(${i})">${open?"⌃":"⌄"}</button><input class="cell-input name-input" value="${esc(x.name)}" onchange="setHouseholdName(${i},this.value)"></div></td><td><input class="cell-input amount-input" type="number" value="${num(x.planned)}" onchange="setHouseholdBudget(${i},this.value)"></td><td><b>${money(num(x.actual))}</b><small class="household-funding-breakdown"><span>Personal ${money(personal)}</span><span>Business ${money(business)}</span></small></td><td class="money">${money(num(x.planned)-num(x.actual))}</td><td><button class="delete-icon" title="Delete household expense" onclick="deleteHouseholdRow(${i})">×</button></td></tr>${open?`<tr class="household-detail-row"><td colspan="5"><div class="household-detail-split"><section><b>Personal-funded</b>${renderHouseholdDailyMatches(currentMonth,x.name,false)}</section><section><b>Business-funded</b>${renderHouseholdDailyMatches(currentMonth,x.name,true)}</section></div><div class="household-detail-tools"><input type="search" id="householdSearch${i}" placeholder="Search entries…" oninput="filterHouseholdEntries(${i})"><button class="small" onclick="sortHouseholdEntries(${i})">Sort: date ↓</button></div></td></tr>`:""}`}).join("")}</tbody><tfoot><tr><th>TOTAL</th><th class="money">${money(c.householdBudget)}</th><th class="money">${money(c.householdActual)}</th><th class="money">${money(c.householdBudget-c.householdActual)}</th><th></th></tr></tfoot></table></div>`}
function renderHouseholdDailyMatches(month,category,business){const rows=ensureDailyExpenses(month).filter(x=>String(x.category)===String(category)&&!!(x.businessUseId||x.source==="Business")===business);return rows.length?`<div class="household-entry-list">${rows.map(x=>`<div class="household-entry" data-search="${esc([x.date,x.purpose,x.category,x.amount,x.paymentMode,x.paidBy].filter(Boolean).join(" "))}"><span class="household-entry-description">${esc(x.date||"")} · ${esc(x.purpose||"No purpose")}</span><b class="household-entry-amount">${money(x.amount)}</b><button class="edit-icon" title="Edit transaction" onclick="editDailyExpense('${esc(x.id)}')">✎</button></div>`).join("")}</div>`:`<small class="muted">No entries</small>`}
function toggleHouseholdCategory(i){window.householdCategoryOpen=window.householdCategoryOpen||{};window.householdCategoryOpen[i]=!window.householdCategoryOpen[i];renderMonth()}
function filterHouseholdEntries(i){const q=(document.getElementById("householdSearch"+i)?.value||"").toLowerCase();document.querySelectorAll(".household-detail-row .household-entry").forEach(el=>el.hidden=!el.dataset.search.toLowerCase().includes(q))}
function sortHouseholdEntries(i){const lists=[...document.querySelectorAll(".household-detail-row .household-entry-list")];lists.forEach(list=>{const items=[...list.children].reverse();items.forEach(x=>list.appendChild(x))})}
function tableSavings(d,c){return `<div class="table-wrap"><table class="finance-table monthly-table savings-table"><thead><tr><th>Saving goal</th><th>Planned</th><th>Actual</th><th>Difference</th><th><button class="add-icon" title="Add planned saving" onclick="addSavingsRow()">+</button></th></tr></thead><tbody>${d.plannedSavings.map((x,i)=>`<tr><td><input class="cell-input name-input" value="${esc(x.name)}" onchange="setSavingsName(${i},this.value)"></td><td><input class="cell-input amount-input" type="number" value="${num(x.planned)}" onchange="setSavingsPlanned(${i},this.value)"></td><td><input class="cell-input amount-input" type="number" value="${num(x.actual)}" onchange="setSavingsActual(${i},this.value)"></td><td class="money">${money(num(x.planned)-num(x.actual))}</td><td><button class="delete-icon" title="Delete planned saving" onclick="deleteSavingsRow(${i})">×</button></td></tr>`).join("")}</tbody><tfoot><tr><th>TOTAL</th><th class="money">${money(c.plannedSavings)}</th><th class="money">${money(c.actualSavings)}</th><th class="money">${money(c.plannedSavings-c.actualSavings)}</th><th></th></tr></tfoot></table></div>`}

function syncMummyLoanParent(month){return}
function setFixed(i,v){const d=state.months[currentMonth];const x=d.fixed[i];if(v==="Yes"){document.getElementById("modalTitle").textContent="Payment source";document.getElementById("modalBody").innerHTML=`<div class="fixed-source-prompt"><p>Was <b>${esc(x.name)}</b> paid from business funds?</p><p class="muted">Choose where this payment should be deducted from.</p><div class="modal-actions"><button class="small" onclick="closeModal();render()">Cancel</button><button class="small" onclick="confirmFixedPayment(${i},false)">Personal funds</button><button class="primary small" onclick="confirmFixedPayment(${i},true)">Business funds</button></div></div>`;document.getElementById("modal").classList.remove("hidden");return;}x.paid="No";x.paidFromBusiness=false;if(String(x.name||"").trim().toLowerCase()==="mummy loan"&&state.mummyLoanReceived)delete state.mummyLoanReceived[currentMonth];saveLocal();render();cloudSave()}
function confirmFixedPayment(i,fromBusiness){const d=state.months[currentMonth],x=d?.fixed?.[i];if(!x)return;x.paid="Yes";x.paidFromBusiness=!!fromBusiness;saveLocal();closeModal();render();cloudSave()}
function setFixedName(i,v){const d=state.months[currentMonth];d.fixed[i].name=v;saveLocal();render();cloudSave()}
function setFixedAmount(i,v){const d=state.months[currentMonth];d.fixed[i].amount=num(v);saveLocal();render();cloudSave()}
function deleteFixedRow(i){if(!confirm("Delete this fixed expense?"))return;const d=state.months[currentMonth];d.fixed.splice(i,1);saveLocal();render();cloudSave()}
function addFixedRow(){const d=state.months[currentMonth];d.fixed.push({name:"New expense",amount:0,paid:"No",remarks:""});saveLocal();render();cloudSave()}
function setCardName(i,v){state.months[currentMonth].cards[i].name=v;saveLocal();render();cloudSave()}
function setCardAmount(i,v){const x=state.months[currentMonth].cards[i];x.amount=num(v);if(x.status==="Yes")x.paidAmount=x.amount;if(x.status==="Partial")x.paidAmount=Math.min(num(x.paidAmount),x.amount);saveLocal();render();cloudSave()}
function setCardStatus(i,v){const x=state.months[currentMonth].cards[i]; if(v==="Partial"){openPartial(i);return;} x.status=v; if(v==="Yes"){x.paidAmount=num(x.amount); x.dueDate="";} else {x.paidAmount=0;} saveLocal(); render(); cloudSave()}
function deleteCardRow(i){if(!confirm("Delete this credit card?"))return;state.months[currentMonth].cards.splice(i,1);saveLocal();render();cloudSave()}
function addCardRow(){state.months[currentMonth].cards.push({name:"New card",amount:0,status:"No",paidAmount:0,dueDate:"",remarks:""});saveLocal();render();cloudSave()}
function setFixedRemark(i,v){return}
function openPartial(i){const x=state.months[currentMonth].cards[i];document.getElementById("modalTitle").textContent="Partial payment — "+x.name;document.getElementById("modalBody").innerHTML=`<label>Amount paid<input id="partialAmt" type="number" value="${x.paidAmount||0}" min="0" max="${x.amount}"></label><label>Due date<input id="partialDate" type="date" value="${x.dueDate||""}"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="savePartial(${i})">Save payment</button></div>`;document.getElementById("modal").classList.remove("hidden")}
function savePartial(i){const x=state.months[currentMonth].cards[i];x.status="Partial";x.paidAmount=Math.min(x.amount,num(document.getElementById("partialAmt").value));x.dueDate=document.getElementById("partialDate").value;saveLocal();closeModal();render();cloudSave()}
function setHouseholdName(i,v){normalizeMonth(currentMonth);state.months[currentMonth].householdExpenses[i].name=v;saveLocal();render();cloudSave()}
function setHouseholdBudget(i,v){normalizeMonth(currentMonth);state.months[currentMonth].householdExpenses[i].planned=num(v);saveLocal();render();cloudSave()}
function setHouseholdActual(i,v){normalizeMonth(currentMonth);state.months[currentMonth].householdExpenses[i].actual=num(v);saveLocal();render();cloudSave()}
function addHouseholdRow(){normalizeMonth(currentMonth);state.months[currentMonth].householdExpenses.push({name:"New household expense",planned:0,actual:0});saveLocal();render();cloudSave()}
function deleteHouseholdRow(i){if(!confirm("Delete this household expense?"))return;normalizeMonth(currentMonth);state.months[currentMonth].householdExpenses.splice(i,1);saveLocal();render();cloudSave()}
function openIncomeEntry(){
  document.getElementById("modalTitle").textContent="Add income";
  document.getElementById("modalBody").innerHTML=`<div class="business-use-form"><label>Income for<select id="incomePerson"><option value="your">Wife</option><option value="husband">Husband</option></select></label><label>Amount<input id="incomeEntryAmount" type="number" inputmode="decimal" min="1" placeholder="₹ 0"></label><label>Remarks <span class="optional">(only shown in Logs)</span><input id="incomeEntryRemarks" type="text" maxlength="100" placeholder="Salary / bonus / other"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveIncomeEntry()">Add income</button></div></div>`;
  document.getElementById("modal").classList.remove("hidden");
}
function saveIncomeEntry(){
  normalizeMonth(currentMonth);const d=state.months[currentMonth];const person=document.getElementById("incomePerson")?.value||"your";const amount=num(document.getElementById("incomeEntryAmount")?.value);const remarks=(document.getElementById("incomeEntryRemarks")?.value||"").trim();
  if(amount<=0){alert("Enter an amount greater than zero.");return;}
  d.incomeEntries=Array.isArray(d.incomeEntries)?d.incomeEntries:[];d.income[person]=num(d.income[person])+amount;
  d.incomeEntries.push({id:`inc-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,person,amount,remarks,date:todayISO()});
  saveLocal();closeModal();render();cloudSave();
}
function showIncomeLogs(){
  normalizeMonth(currentMonth);const entries=state.months[currentMonth].incomeEntries||[];const total=entries.reduce((a,x)=>a+num(x.amount),0);
  document.getElementById("modalTitle").textContent=`Income logs · ${currentMonth}`;
  document.getElementById("modalBody").innerHTML=`<div class="income-log-list">${entries.slice().reverse().map(x=>`<div class="income-log-row"><div><b>${x.person==="husband"?"Husband":"Wife"}</b><small>${esc(x.date||"")}${x.remarks?` · ${esc(x.remarks)}`:""}</small></div><strong>${money(x.amount)}</strong><button class="delete-icon" title="Delete income entry" onclick="deleteIncomeEntry('${esc(x.id)}')">×</button></div>`).join("")||`<div class="empty">No income entries have been added through this form.</div>`}<div class="income-log-total">Logged income ${money(total)}</div></div>`;
  document.getElementById("modal").classList.remove("hidden");
}
function deleteIncomeEntry(id){const d=state.months[currentMonth];const i=(d.incomeEntries||[]).findIndex(x=>String(x.id)===String(id));if(i<0)return;const x=d.incomeEntries[i];if(!confirm(`Remove this ${money(x.amount)} income entry?`))return;d.income[x.person]=Math.max(0,num(d.income[x.person])-num(x.amount));d.incomeEntries.splice(i,1);saveLocal();cloudSave();showIncomeLogs();renderMonth();renderDashboard();}
function setSavingsName(i,v){normalizeMonth(currentMonth);state.months[currentMonth].plannedSavings[i].name=v;saveLocal();render();cloudSave()}
function setSavingsPlanned(i,v){normalizeMonth(currentMonth);state.months[currentMonth].plannedSavings[i].planned=num(v);saveLocal();render();cloudSave()}
function setSavingsActual(i,v){normalizeMonth(currentMonth);state.months[currentMonth].plannedSavings[i].actual=num(v);saveLocal();render();cloudSave()}
function addSavingsRow(){normalizeMonth(currentMonth);state.months[currentMonth].plannedSavings.push({name:"New saving goal",planned:0,actual:0});saveLocal();render();cloudSave()}
function deleteSavingsRow(i){if(!confirm("Delete this planned saving?"))return;normalizeMonth(currentMonth);state.months[currentMonth].plannedSavings.splice(i,1);saveLocal();render();cloudSave()}
function closeModal(){document.getElementById("modal").classList.add("hidden")}
function businessMonths(){
  const maxKey=monthLabelToKey(currentMonth)||monthLabelToKey("October 2026");
  const labels=new Set([
    ...Object.keys(state.months||{}),
    ...Object.keys(state.business||{}),
    ...(state.businessUses||[]).map(x=>x.month||"")
  ]);
  return [...labels].filter(m=>{const k=monthLabelToKey(m);return k&&k<=maxKey}).sort((a,b)=>monthLabelToKey(a).localeCompare(monthLabelToKey(b)));
}
function businessHouseholdCategories(month){
  ensureMonth(month);
  const cats=(state.months[month]?.householdExpenses||[]).map(x=>String(x.name||"").trim()).filter(Boolean);
  return [...new Set(cats)];
}
function renderBusiness(){
  state.business=state.business||{};state.businessUses=state.businessUses||[];
  const month=businessSelectedMonth||currentMonth;ensureMonth(month);
  const allEarnings=Object.values(state.business).reduce((a,x)=>a+num(x?.income),0);
  const allUsed=businessUsesOnce().reduce((a,x)=>a+num(x.amount),0)+Object.keys(state.months||{}).reduce((a,m)=>a+businessFixedPaid(m),0);
  const monthUses=businessUsesOnce().filter(x=>x.month===month&&(x.amount||x.howUsed));
  const monthIncome=num(state.business[month]?.income),monthUsed=monthUses.reduce((a,x)=>a+num(x.amount),0)+businessFixedPaid(month);
  const allLeft=allEarnings-allUsed;
  const maxKey=monthLabelToKey(currentMonth)||todayISO().slice(0,7);
  const years=[...new Set(businessMonths().map(monthLabelToKey).filter(k=>k&&k<=maxKey).map(k=>k.slice(0,4)))].sort();
  const drillHtml=(kind)=>{
    if(!businessDrillOpen[kind])return '';
    return `<div class="business-drill">${years.map(y=>{
      const lastMonth=Number(y)<Number(maxKey.slice(0,4))?12:Number(y)===Number(maxKey.slice(0,4))?Number(maxKey.slice(5,7)):0;
      const ym=Array.from({length:lastMonth},(_,i)=>monthKeyToLabel(`${y}-${String(i+1).padStart(2,"0")}`));
      const val=m=>kind==='earnings'?num(state.business[m]?.income):kind==='used'?businessUsesOnce().filter(x=>x.month===m).reduce((a,x)=>a+num(x.amount),0)+businessFixedPaid(m):num(state.business[m]?.income)-businessUsesOnce().filter(x=>x.month===m).reduce((a,x)=>a+num(x.amount),0)-businessFixedPaid(m);
      const total=ym.reduce((a,m)=>a+val(m),0);
      return `<div class="business-drill-year"><button type="button" onclick="toggleBusinessYear('${kind}','${y}')"><b>${y}</b><strong>${money(total)}</strong><span>${businessYearOpen[kind+'-'+y]?'−':'+'}</span></button>${businessYearOpen[kind+'-'+y]?ym.map(m=>`<div class="business-drill-month"><span>${esc(m)}</span><b>${money(val(m))}</b>${kind==='earnings'?`<button type="button" class="edit-icon business-month-edit" title="Edit ${esc(m)} earnings" onclick="editBusinessMonthEarnings('${esc(m)}')">✎</button>`:''}</div>`).join('')||'<div class="empty">No entries</div>':''}</div>`;
    }).join('')||'<div class="empty">No recorded entries yet.</div>'}</div>`;
  };
  document.getElementById("businessTable").innerHTML=`<div class="business-kpis business-kpis-top"><button type="button" class="business-kpi business-kpi-button" onclick="toggleBusinessDrill('earnings')"><span>All-time earnings</span><b>${money(allEarnings)}</b></button><button type="button" class="business-kpi business-kpi-button" onclick="toggleBusinessDrill('used')"><span>All-time used</span><b>${money(allUsed)}</b></button><button type="button" class="business-kpi business-kpi-button" onclick="toggleBusinessDrill('left')"><span>All-time left</span><b>${money(allLeft)}</b></button></div>${drillHtml('earnings')}${drillHtml('used')}${drillHtml('left')}<div class="business-overview-head"><div class="business-month-control"><label for="businessMonth">Selected month</label><input id="businessMonth" class="month-picker business-month-picker" type="month" min="2020-01" max="${esc(maxKey)}" value="${esc(monthLabelToKey(month))}" title="Select business month"></div><button class="primary small" onclick="addBusinessEarnings()">+ Add earnings</button></div><button type="button" class="business-month-summary ${businessDrillOpen.month?'is-open':''}" onclick="toggleBusinessDrill('month')" aria-expanded="${!!businessDrillOpen.month}"><b>${esc(month)}</b><span>Earnings ${money(monthIncome)} · Used ${money(monthUsed)} · Left ${money(monthIncome-monthUsed)}</span><span class="business-summary-chevron">${businessDrillOpen.month?'⌃':'⌄'}</span></button>${businessDrillOpen.month?`<div class="business-month-detail business-earnings-detail">${renderBusinessEarningEntries(month,monthIncome)}</div>`:''}`;
  const businessFixedRows=(state.months[month]?.fixed||[]).filter(x=>x.paid==="Yes"&&x.paidFromBusiness===true).map(x=>`<div class="notice business-use-row"><div class="business-use-text"><b>${esc(x.name)}</b> — ${money(x.amount)} <span class="muted">· Fixed expense paid from business</span></div></div>`).join("");document.getElementById("businessUses").innerHTML=businessFixedRows+monthUses.map(x=>`<div class="notice business-use-row"><div class="business-use-text"><b>${esc(x.howUsed||"Business use")}</b> — ${money(x.amount)} ${x.householdUse?`<span class="muted">· Household: ${esc(x.householdCategory||"—")}</span>`:""} ${x.remarks?`<span class="muted">· ${esc(x.remarks)}</span>`:""}</div><div class="business-use-actions"><button class="edit-icon" title="Edit business use" onclick="editBusinessUse('${esc(x.id)}')">✎</button><button class="delete-icon" title="Delete business use" onclick="deleteBusinessUse('${esc(x.id)}')">×</button></div></div>`).join("")||`<div class="empty">No business usage for ${esc(month)}.</div>`;
  const bm=document.getElementById("businessMonth");if(bm)bm.onchange=()=>{const label=monthKeyToLabel(bm.value);if(!label)return;businessSelectedMonth=label;ensureMonth(label);renderBusiness();cloudSave()};
}
function toggleBusinessDrill(kind){businessDrillOpen[kind]=!businessDrillOpen[kind];renderBusiness()}
function toggleBusinessYear(kind,year){const k=kind+'-'+year;businessYearOpen[k]=!businessYearOpen[k];renderBusiness()}

function renderBusinessEarningEntries(month,monthIncome){
  const b=state.business?.[month]||{};const entries=Array.isArray(b.entries)?b.entries:[];
  const entryTotal=entries.reduce((a,e)=>a+num(e.amount),0);const legacy=Math.max(0,num(b.income)-entryTotal);
  const rows=entries.slice().sort((a,b)=>String(a.date||'').localeCompare(String(b.date||''))).map(e=>`<div class="business-earning-entry"><div><span>${esc(e.date||'Date not set')}</span><b>${money(e.amount)}</b></div><div class="business-earning-actions"><button type="button" class="edit-icon" title="Edit earning entry" onclick="editBusinessEarningEntry('${esc(month)}','${esc(e.id)}')">✎</button><button type="button" class="delete-icon" title="Delete earning entry" onclick="deleteBusinessEarningEntry('${esc(month)}','${esc(e.id)}')">×</button></div></div>`).join('');
  return `${legacy>0?`<div class="business-earning-entry"><div><span>Previously recorded earnings</span><b>${money(legacy)}</b></div><button type="button" class="edit-icon" title="Edit previous monthly earnings" onclick="editBusinessMonthEarnings('${esc(month)}')">✎</button></div>`:''}${rows||(legacy>0?'':'<div class="empty">No dated earnings entries yet. Use Add earnings to record one.</div>')}`;
}
function addBusinessEarnings(){
  const month=businessSelectedMonth||currentMonth;const existing=num(state.business?.[month]?.income);
  document.getElementById("modalTitle").textContent="Add business earnings";
  document.getElementById("modalBody").innerHTML=`<div class="business-use-form"><label>Month<input id="earnMonth" class="month-picker" type="month" min="2020-01" max="${esc(monthLabelToKey(currentMonth)||todayISO().slice(0,7))}" value="${esc(monthLabelToKey(month))}"></label><label>Date received<input id="earnDate" type="date" value="${todayISO()}"></label><label>Earnings amount<input id="earnAmount" type="number" min="0" step="1" inputmode="decimal" placeholder="₹ 0"></label><div class="muted">Already recorded for this month: ${money(existing)}. The amount entered will be added to it.</div><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveBusinessEarnings()">Add earnings</button></div></div>`;
  document.getElementById("modal").classList.remove("hidden");
}
function saveBusinessEarnings(){const key=document.getElementById("earnMonth")?.value;const month=monthKeyToLabel(key);const amount=num(document.getElementById("earnAmount")?.value);const date=document.getElementById("earnDate")?.value||todayISO();if(!month||amount<=0)return;state.business=state.business||{};state.business[month]=state.business[month]||{income:0,entries:[]};state.business[month].entries=Array.isArray(state.business[month].entries)?state.business[month].entries:[];state.business[month].entries.push({id:`be-${Date.now()}-${Math.random().toString(36).slice(2,7)}`,date,amount});state.business[month].income=num(state.business[month].income)+amount;businessSelectedMonth=month;ensureMonth(month);saveLocal();closeModal();render();cloudSave()}
function editBusinessMonthEarnings(month){
 const b=state.business?.[month]||{income:0};const entries=Array.isArray(b.entries)?b.entries:[];const legacy=Math.max(0,num(b.income)-entries.reduce((a,e)=>a+num(e.amount),0));
 document.getElementById('modalTitle').textContent='Edit monthly earnings';
 document.getElementById('modalBody').innerHTML=`<div class="business-use-form"><label>Month<input disabled value="${esc(month)}"></label><label>Previously recorded earnings amount<input id="editLegacyEarnings" type="number" min="0" step="1" value="${legacy}"></label><div class="muted">This changes only the undated/previously recorded amount. Dated entries remain unchanged.</div><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveBusinessMonthEarnings('${esc(month)}')">Save changes</button></div></div>`;
 document.getElementById('modal').classList.remove('hidden');
}
function saveBusinessMonthEarnings(month){const b=state.business[month]||{income:0,entries:[]};const entries=Array.isArray(b.entries)?b.entries:[];const dated=entries.reduce((a,e)=>a+num(e.amount),0);b.income=dated+num(document.getElementById('editLegacyEarnings')?.value);state.business[month]=b;businessSelectedMonth=month;saveLocal();closeModal();render();cloudSave()}
function editBusinessEarningEntry(month,id){const b=state.business?.[month];const e=b?.entries?.find(x=>String(x.id)===String(id));if(!e)return;document.getElementById('modalTitle').textContent='Edit earning entry';document.getElementById('modalBody').innerHTML=`<div class="business-use-form"><label>Date received<input id="editEarnDate" type="date" value="${esc(e.date||todayISO())}"></label><label>Amount<input id="editEarnAmount" type="number" min="0" step="1" value="${num(e.amount)}"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveBusinessEarningEntry('${esc(month)}','${esc(id)}')">Save changes</button></div></div>`;document.getElementById('modal').classList.remove('hidden')}

function deleteBusinessEarningEntry(month,id){
 const b=state.business?.[month];if(!b||!Array.isArray(b.entries))return;
 const i=b.entries.findIndex(x=>String(x.id)===String(id));if(i<0)return;
 const e=b.entries[i];if(!confirm(`Delete business earning of ${money(e.amount)} dated ${e.date||'unknown date'}?`))return;
 b.entries.splice(i,1);b.income=Math.max(0,num(b.income)-num(e.amount));businessSelectedMonth=month;saveLocal();render();cloudSave();
}
function saveBusinessEarningEntry(month,id){const b=state.business?.[month];const e=b?.entries?.find(x=>String(x.id)===String(id));if(!e)return;const old=num(e.amount);e.date=document.getElementById('editEarnDate')?.value||e.date;e.amount=num(document.getElementById('editEarnAmount')?.value);b.income=Math.max(0,num(b.income)-old+num(e.amount));businessSelectedMonth=month;saveLocal();closeModal();render();cloudSave()}
function setBusinessIncome(k,v){state.business=state.business||{};state.business[k]=state.business[k]||{income:0};state.business[k].income=num(v);saveLocal();renderBusiness();cloudSave()}
function toggleBusinessHousehold(){const yes=document.getElementById("buHousehold")?.value==="Yes";const wrap=document.getElementById("buHouseholdCategoryWrap");if(wrap)wrap.hidden=!yes}
function businessMonthPickerValue(month){const key=monthLabelToKey(month);return key||todayISO().slice(0,7)}
function addBusinessUse(editId=""){
  const existing=editId?(state.businessUses||[]).find(x=>String(x.id)===String(editId)):null;
  const m=existing?.month||currentMonth;
  ensureMonth(m);
  const cats=businessHouseholdCategories(m); if(!cats.length)cats.push("Other");
  document.getElementById("modalTitle").textContent=existing?"Edit business use":"Add business use";
  document.getElementById("modalBody").innerHTML=`<div class="business-use-form"><label>Month<input id="buMonth" class="month-picker" type="month" min="2020-01" max="${esc(monthLabelToKey(currentMonth)||todayISO().slice(0,7))}" value="${esc(businessMonthPickerValue(m))}"></label><label>Date used<input id="buDate" type="date" value="${esc(existing?.date||todayISO())}"></label><label>How used<input id="buHow" placeholder="e.g. office purchase" value="${esc(existing?.howUsed||"")}"></label><label>Amount<input id="buAmount" type="number" inputmode="decimal" min="0" step="1" value="${existing?esc(existing.amount):""}"></label><label>Is this usage for monthly household expenses?<select id="buHousehold" onchange="toggleBusinessHousehold()"><option value="No" ${!existing?.householdUse?"selected":""}>No</option><option value="Yes" ${existing?.householdUse?"selected":""}>Yes</option></select></label><label id="buHouseholdCategoryWrap" ${existing?.householdUse?"":"hidden"}>Household expense category<select id="buHouseholdCategory">${cats.map((x,i)=>`<option ${x===(existing?.householdCategory||cats[0])?"selected":""}>${esc(x)}</option>`).join("")}</select></label><label>Remarks<input id="buRemarks" value="${esc(existing?.remarks||"")}"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveBusinessUse('${esc(editId)}')">${existing?"Save":"Add"}</button></div></div>`;
  document.getElementById("modal").classList.remove("hidden");
}
function removeBusinessUseEffects(x){
  if(!x||!x.householdUse)return;
  const d=state.months?.[x.month];
  if(d){
    const daily=(d.dailyExpenses||[]).findIndex(e=>String(e.businessUseId||"")===String(x.id));
    if(daily>=0)d.dailyExpenses.splice(daily,1);
    // Reverse the category-reference amount whenever this business use
    // contributed to Monthly Household actuals.
    if(x.householdActualIncluded||x.linkedDailyExpenseId||state._businessDailyHouseholdReferenceAdded){
      const row=findHouseholdCategory(d,x.householdCategory);
      if(row)row.actual=Math.max(0,num(row.actual)-num(x.amount));
    }
  }
}
function applyBusinessUseEffects(x){
  if(!x||!x.householdUse)return;
  ensureMonth(x.month);
  const d=state.months[x.month];
  // Business household spending is shown in the category actual for reference,
  // but calc() excludes the business-funded portion from personal cash-flow.
  if(x.householdActualIncluded){
    const row=findHouseholdCategory(d,x.householdCategory);
    if(row)row.actual=num(row.actual)+num(x.amount);
    else d.householdExpenses.push({name:x.householdCategory||"Other",planned:0,actual:num(x.amount)});
  }
  const dailyId=x.linkedDailyExpenseId||`${x.id}-daily`;
  const dailyList=ensureDailyExpenses(x.month);
  const existingDaily=dailyList.find(e=>String(e.id)===String(dailyId));
  const dailyRecord={id:dailyId,date:x.date||todayISO(),amount:num(x.amount),category:x.householdCategory||"Other",purpose:`${x.howUsed||"Business use"}${x.remarks?` · ${x.remarks}`:""}${x.linkedDailyExpenseId?"":" · Added from business"}`,paymentMode:existingDaily?.paymentMode||"Not set",paidBy:existingDaily?.paidBy||"Not set",source:"Business",businessUseId:x.id};
  if(existingDaily)Object.assign(existingDaily,dailyRecord);else dailyList.push(dailyRecord);
}
function saveBusinessUse(editId=""){
  const monthKey=document.getElementById("buMonth")?.value||monthLabelToKey(currentMonth);const month=monthKeyToLabel(monthKey);ensureMonth(month);
  const amount=num(document.getElementById("buAmount")?.value);if(amount<=0){document.getElementById("buAmount")?.focus();return}
  const date=document.getElementById("buDate")?.value||todayISO();
  const howUsed=(document.getElementById("buHow")?.value||"").trim()||"Business use";const remarks=(document.getElementById("buRemarks")?.value||"").trim();const householdUse=document.getElementById("buHousehold")?.value==="Yes";const householdCategory=document.getElementById("buHouseholdCategory")?.value||"";
  state.businessUses=state.businessUses||[];
  if(editId){const x=state.businessUses.find(v=>String(v.id)===String(editId));if(!x)return;removeBusinessUseEffects(x);x.month=month;x.date=date;x.howUsed=howUsed;x.amount=amount;x.remarks=remarks;x.householdUse=householdUse;x.householdCategory=householdCategory;x.householdActualIncluded=householdUse;x.date=x.date||todayISO();applyBusinessUseEffects(x)}else{const id=`bu-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;const x={id,date,month,howUsed,amount,remarks,householdUse,householdCategory,householdActualIncluded:householdUse};state.businessUses.push(x);applyBusinessUseEffects(x)}
  saveLocal();cloudSave();closeModal();render();
}
function editBusinessUse(id){addBusinessUse(id)}
function deleteBusinessUse(id){const idx=(state.businessUses||[]).findIndex(x=>String(x.id)===String(id));if(idx<0)return;const x=state.businessUses[idx];if(!confirm(`Delete business use of ${money(x.amount)}?`))return;removeBusinessUseEffects(x);state.businessUses.splice(idx,1);saveLocal();cloudSave();render()}
function getMummyReceivableRows(){
  const receivedMap=state.mummyLoanReceived||{};
  const rows=[];
  months().forEach(m=>{
    normalizeMonth(m);
    const fixed=state.months[m].fixed||[];
    const x=fixed.find(v=>String(v.name||"").trim().toLowerCase()==="mummy loan");
    if(x?.paid==="Yes" && num(x.amount)>0){
      const received=Math.min(num(x.amount),Math.max(0,num(receivedMap[m])));
      rows.push({month:m,source:"mummy",x:{lender:"Mummy",amount:num(x.amount),received,remarks:"Mummy Loan"}});
    }
  });
  return rows;
}
function renderParents(){
  const all=[];
  months().forEach(m=>ensureReceivableExpenses(m).forEach((x,i)=>all.push({month:m,x,i,source:"lending"})));
  getMummyReceivableRows().forEach(r=>all.push(r));
  (state.legacyReceivables||[]).forEach((x,i)=>all.push({month:x.month||"Prior",x,i,legacy:true,source:"legacy"}));
  const rows=all.map(r=>({...r,pending:Math.max(0,num(r.x.amount)-num(r.x.received))})).sort((a,b)=>{const ak=monthLabelToKey(a.month),bk=monthLabelToKey(b.month);if(ak&&bk)return ak.localeCompare(bk);if(ak)return -1;if(bk)return 1;return String(a.month).localeCompare(String(b.month))});
  const total=rows.reduce((a,r)=>a+r.pending,0);
  const renderRow=r=>`<div class="receivable-line"><div class="receivable-person"><small>${esc(r.month)}</small><b>${esc(r.x.lender||"")}</b><small>Amount lent ${money(r.x.amount)}</small></div><div class="receivable-line-value"><small>Received</small><b>${money(r.x.received)}</b></div><div class="receivable-line-value"><small>Pending</small><b>${money(r.pending)}</b><span class="pill ${r.pending?"pending":"settled"}">${receivableStatus(r.x)}</span></div><button class="edit-icon" title="Edit amount lent and received" onclick="editReceivableSource('${esc(r.source)}','${esc(r.month)}',${Number.isInteger(r.i)?r.i:-1})">✎</button></div>`;
  document.getElementById("parentsTable").innerHTML=`<div class="receivable-total"><div><span class="muted">TOTAL PENDING NOW</span><strong>${money(total)}</strong></div><span class="pill ${total?"pending":"settled"}">${total?"Pending":"Settled"}</span></div><div class="receivable-line-list">${rows.map(renderRow).join("")||`<div class="empty">No receivables.</div>`}</div>`;
}
function editReceivableSource(source,month,i){
  let x=null;
  if(source==="mummy"){const loan=(state.months?.[month]?.fixed||[]).find(v=>String(v.name||"").trim().toLowerCase()==="mummy loan");if(loan)x={lender:"Mummy",amount:num(loan.amount),received:num(state.mummyLoanReceived?.[month])};}
  else {const list=source==="legacy"?(state.legacyReceivables||[]):state.months?.[month]?.receivableExpenses;x=list?.[i];}
  if(!x)return;
  document.getElementById("modalTitle").textContent="Edit receivable";
  document.getElementById("modalBody").innerHTML=`<div class="business-use-form"><label>Debtor name<input id="editRecName" value="${esc(x.lender||"")}" ${source==="mummy"?"disabled":""}></label><label>Amount lent<input id="editRecAmount" type="number" min="0" value="${num(x.amount)}"></label><label>Amount received<input id="editRecReceived" type="number" min="0" value="${num(x.received)}"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveReceivableEdit('${esc(source)}','${esc(month)}',${Number.isInteger(i)?i:-1})">Save changes</button></div></div>`;
  document.getElementById("modal").classList.remove("hidden");
}
function saveReceivableEdit(source,month,i){
  const amount=Math.max(0,num(document.getElementById("editRecAmount")?.value)),received=Math.min(amount,Math.max(0,num(document.getElementById("editRecReceived")?.value)));
  if(source==="mummy"){const loan=(state.months?.[month]?.fixed||[]).find(v=>String(v.name||"").trim().toLowerCase()==="mummy loan");if(loan)loan.amount=amount;state.mummyLoanReceived=state.mummyLoanReceived||{};state.mummyLoanReceived[month]=received;}
  else {const list=source==="legacy"?(state.legacyReceivables||[]):state.months?.[month]?.receivableExpenses;const x=list?.[i];if(!x)return;x.lender=(document.getElementById("editRecName")?.value||x.lender||"").trim();x.amount=amount;x.received=received;}
  saveLocal();closeModal();render();cloudSave();
}
function setReceivableReceivedSource(source,month,i,v){
  if(source==="mummy"){
    state.mummyLoanReceived=state.mummyLoanReceived||{};
    const fixed=state.months?.[month]?.fixed||[];
    const loan=fixed.find(x=>String(x.name||"").trim().toLowerCase()==="mummy loan");
    if(!loan)return;
    state.mummyLoanReceived[month]=Math.min(num(loan.amount),Math.max(0,num(v)));
  }else{
    const list=source==="legacy"?(state.legacyReceivables||[]):state.months?.[month]?.receivableExpenses;
    const x=list?.[i]; if(!x)return;
    x.received=Math.min(num(x.amount),Math.max(0,num(v)));
  }
  saveLocal();render();cloudSave();
}
function setReceivableReceivedByMonth(month,i,v){setReceivableReceivedSource("lending",month,i,v)}
function addParentRow(){addReceivableRow()}

function renderYearly(){
  const select=document.getElementById("yearSelect");
  const selected=String(select?.value||new Date().getFullYear());
  const currentKey=monthLabelToKey(currentMonth)||todayISO().slice(0,7);
  const currentYear=Number(currentKey.slice(0,4)), currentMonthNum=Number(currentKey.slice(5,7));
  const knownYears=new Set([currentYear]);
  [...Object.keys(state.months||{}),...Object.keys(state.business||{}),...(state.businessUses||[]).map(x=>x.month||'')].forEach(m=>{const y=Number((monthLabelToKey(m)||'').slice(0,4));if(y>=2020&&y<=currentYear)knownYears.add(y)});
  // Offer a broad year range, including future years, rather than limiting the picker to years already present in data.
  const years=Array.from({length:41},(_,i)=>2020+i);
  if(select){const keep=selected;select.innerHTML=years.map(y=>`<option value="${y}" ${String(y)===keep?'selected':''}>${y}</option>`).join('');if(!years.includes(Number(keep)))select.value=String(currentYear)}
  const year=Number(select?.value||currentYear);
  const last=year<currentYear?12:year===currentYear?currentMonthNum:0;
  const data=[];
  for(let mth=1;mth<=last;mth++){
    const m=monthKeyToLabel(`${year}-${String(mth).padStart(2,'0')}`);
    const exists=!!state.months?.[m];
    if(!exists){data.push({m,income:0,expenses:0,savings:0});continue}
    const c=calc(m);const savings=num(c.actualSavings);const expenses=num(c.fixed)+num(c.cards)+num(c.householdPersonalActual)+num(c.receivableGiven);
    data.push({m,income:c.income,expenses,savings});
  }
  const totals=data.reduce((a,r)=>({income:a.income+r.income,expenses:a.expenses+r.expenses,savings:a.savings+r.savings}),{income:0,expenses:0,savings:0});
  const rows=data.map(r=>`<tr class="${r.income<r.expenses?'yearly-deficit':''}"><td>${esc(r.m)}</td><td class="money">${money(r.income)}</td><td class="money">${money(r.expenses)}</td><td class="money">${money(r.savings)}</td></tr>`).join("");
  document.getElementById("yearlyTable").innerHTML=`<div class="yearly-note">Monthly totals through ${esc(data.at(-1)?.m||'no months yet')}. Expenses include fixed expenses paid, credit-card payments, household actuals and lending amounts.</div><div class="table-wrap yearly-wrap"><table class="yearly-table yearly-simple"><thead><tr><th>Month</th><th>Income</th><th>Expenses</th><th>Savings</th></tr></thead><tbody>${rows}<tr class="yearly-total"><th>TOTAL</th><th class="money">${money(totals.income)}</th><th class="money">${money(totals.expenses)}</th><th class="money">${money(totals.savings)}</th></tr></tbody></table></div>`;
}

function selectHTML(id,value,items){return `<select id="${id}">${items.map(x=>`<option ${x===value?"selected":""}>${esc(x)}</option>`).join("")}</select>`}

async function sb(path,options={}){const headers={"apikey":SB_KEY,"Content-Type":"application/json",...(options.headers||{})};if(session?.access_token)headers.Authorization=`Bearer ${session.access_token}`;const r=await fetch(SB_URL+path,{...options,headers});let data=null;try{data=await r.json()}catch(e){}if(!r.ok)throw new Error(data?.msg||data?.message||data?.error_description||data?.error||`Supabase error ${r.status}`);return data}
function saveSession(s){session=s;localStorage.setItem(SESSION_KEY,JSON.stringify(s))}
function loadSession(){try{const s=JSON.parse(localStorage.getItem(SESSION_KEY));if(s?.access_token)session=s}catch(e){}}
async function refreshSession(){if(!session?.refresh_token)return false;try{const d=await sb("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:JSON.stringify({refresh_token:session.refresh_token})});saveSession(d);return true}catch(e){localStorage.removeItem(SESSION_KEY);session=null;return false}}
async function ensureSession(){if(!session)return false;const exp=(session.expires_at||0)*1000;if(exp&&Date.now()>exp-60000)return await refreshSession();return true}
async function getUser(){if(!await ensureSession())return null;try{return await sb("/auth/v1/user",{method:"GET"})}catch(e){return null}}
async function pullCloud(){const user=await getUser();if(!user)return false;const rows=await sb(`/rest/v1/finance_profiles?select=data&id=eq.${encodeURIComponent(user.id)}`,{method:"GET",headers:{Prefer:"return=representation"}});if(rows?.[0]?.data?.months){state=rows[0].data;return true}return false}
async function pushCloud(){const user=await getUser();if(!user)return false;await sb("/rest/v1/finance_profiles",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify({id:user.id,data:state,updated_at:new Date().toISOString()})});return true}
async function syncPendingChanges(){if(syncInProgress||!navigator.onLine||!session||!pendingSync)return false;syncInProgress=true;setSaveState();try{if(await pushCloud()){cloud=true;pendingSync=false;writeOfflineMeta({pending:false,syncedAt:Date.now()});await idbPut('latest',{state,savedAt:lastLocalSaveAt||Date.now(),pending:false});setSaveState();return true}}catch(e){console.error('Offline sync pending; will retry',e)}finally{syncInProgress=false;setSaveState()}return false}
async function cloudSave(){saveLocal();if(!session||!navigator.onLine)return;await syncPendingChanges()}
async function initCloud(){if(!SB_URL||!SB_KEY){setSaveState();return}loadSession();if(session){try{if(pendingSync){await syncPendingChanges()}else{const found=await pullCloud();if(found){cloud=true;await persistSnapshot(false)}else{await pushCloud();cloud=true;await persistSnapshot(false)}}}catch(e){console.error(e);setSaveState()}}setSaveState();render()}
function installOfflineSafety(){if(navigator.storage?.persist){navigator.storage.persist().then(ok=>{if(ok)console.info('Persistent storage granted')}).catch(()=>{})}window.addEventListener('online',()=>{setSaveState();syncPendingChanges()});window.addEventListener('offline',setSaveState);document.addEventListener('visibilitychange',()=>{if(!document.hidden){setSaveState();if(navigator.onLine)syncPendingChanges()}});window.addEventListener('pageshow',()=>{setSaveState();if(navigator.onLine)syncPendingChanges()});setInterval(()=>{if(navigator.onLine&&pendingSync)syncPendingChanges()},60000);if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('Offline app shell registration failed',e)))}}
async function bootApp(){loadLocal();await restoreOfflineSnapshot();normalizeState();currentMonth=monthKeyToLabel(todayISO().slice(0,7));ensureMonth(currentMonth);businessSelectedMonth=currentMonth;Object.keys(state.months||{}).forEach(ensureDailyExpenses);if(!state?.months?.['October 2026']){localStorage.removeItem(LS);state=structuredClone(window.INITIAL_DATA)}render();openStartupExpensePrompt();installOfflineSafety();initCloud();const pendingAge=lastLocalSaveAt?Date.now()-lastLocalSaveAt:0;if(pendingSync&&pendingAge>24*60*60*1000){setTimeout(()=>{if(pendingSync)alert('You have changes waiting to sync. Please connect to the internet and sign in/sync. You can also download a backup now.')},1800)}}
function openAuth(){document.getElementById("authError").textContent="";document.getElementById("authModal").classList.remove("hidden");setTimeout(()=>document.getElementById("authEmail").focus(),50)}
function closeAuth(){document.getElementById("authModal").classList.add("hidden")}
function authValues(){const email=document.getElementById("authEmail").value.trim(),password=document.getElementById("authPassword").value;if(!email||!password){document.getElementById("authError").textContent="Enter your email and password.";return null}if(password.length<6){document.getElementById("authError").textContent="Password must be at least 6 characters.";return null}return {email,password}}
async function signInCloud(){const v=authValues();if(!v)return;const btn=document.querySelector("#authModal .primary");btn.disabled=true;btn.textContent="Signing in…";try{const d=await sb("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify(v)});saveSession(d);if(pendingSync){await syncPendingChanges()}else{const found=await pullCloud();if(!found)await pushCloud();cloud=true;await persistSnapshot(false)}closeAuth();render()}catch(e){document.getElementById("authError").textContent=e.message||"Unable to sign in."}finally{btn.disabled=false;btn.textContent="Sign in";setSaveState()}}
async function signUpCloud(){const v=authValues();if(!v)return;const btn=document.querySelector("#authModal button:nth-of-type(2)");btn.disabled=true;btn.textContent="Creating…";try{const d=await sb("/auth/v1/signup",{method:"POST",body:JSON.stringify({...v,data:{},redirect_to:REDIRECT_URL})});if(d.access_token){saveSession(d);await pushCloud();cloud=true;pendingSync=false;writeOfflineMeta({pending:false,syncedAt:Date.now()});await persistSnapshot(false);closeAuth();render()}else{document.getElementById("authError").textContent="Account created. Check your email to confirm your account, then sign in."}}catch(e){document.getElementById("authError").textContent=e.message||"Unable to create account."}finally{btn.disabled=false;btn.textContent="Create account"}}
function signOutCloud(){localStorage.removeItem(SESSION_KEY);session=null;cloud=false;setSaveState()}

document.addEventListener("change",e=>{if(e.target?.id!=="dashMonth"&&e.target?.id!=="monthSelect")return;const label=monthKeyToLabel(e.target.value);if(!label)return;ensureMonth(label);currentMonth=label;saveLocal();render();cloudSave()});
document.getElementById("yearSelect").addEventListener("change",renderYearly);
document.addEventListener("click",e=>{if(document.body.classList.contains("month-panel-focus-active")&&!e.target.closest(".month-panel")&&!e.target.closest(".tabs"))clearFocusedMonthPanel()});
document.addEventListener("change",e=>{if(e.target?.id==="yourIncome"){state.months[currentMonth].income.your=num(e.target.value);saveLocal();renderDashboard();cloudSave()} if(e.target?.id==="husbandIncome"){state.months[currentMonth].income.husband=num(e.target.value);saveLocal();renderDashboard();cloudSave()}});
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>openView(b.dataset.view)));
bindSwipeNavigation();
document.getElementById("syncBtn").addEventListener("click",openAuth);
document.getElementById("backupBtn")?.addEventListener("click",downloadLocalBackup);
document.getElementById("resetBtn").addEventListener("click",()=>{if(confirm("Reset this browser to the original Excel-imported data? This does not delete cloud data.")){localStorage.removeItem(LS);state=structuredClone(window.INITIAL_DATA);currentMonth="October 2026";render()}});
// Poll lightly while open, and re-check immediately when returning to the app/tab.
setInterval(checkCalendarMonth,30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkCalendarMonth()});
window.addEventListener("focus",checkCalendarMonth);

bootApp();
