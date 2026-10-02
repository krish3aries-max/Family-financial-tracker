const LS="familyFinanceStateV1";
const SESSION_KEY="familyFinanceCloudSessionV1";
const CFG=window.FAMILY_FINANCE_CONFIG||{};
const SB_URL=CFG.SUPABASE_URL||"";
const SB_KEY=CFG.SUPABASE_ANON_KEY||"";
const REDIRECT_URL=location.origin+location.pathname;
let state=structuredClone(window.INITIAL_DATA), currentMonth="October 2026", cloud=false, session=null;

function money(n){return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(Number(n)||0)}
function num(v){return Number(v)||0}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]))}
function months(){
  const order=["October 2026","November 2026","December 2026",
    "January 2027","February 2027","March 2027","April 2027","May 2027","June 2027",
    "July 2027","August 2027","September 2027","October 2027","November 2027","December 2027"];
  const available=Object.keys(state.months||{});
  return [...order.filter(m=>available.includes(m)),...available.filter(m=>!order.includes(m))];
}
function calc(m){const d=state.months[m];const income=num(d.income.your)+num(d.income.husband);const fixed=d.fixed.filter(x=>x.paid==="Yes").reduce((a,x)=>a+num(x.amount),0);const cards=d.cards.reduce((a,x)=>a+(x.status==="Yes"?num(x.amount):x.status==="Partial"?num(x.paidAmount):0),0);const monthly=d.monthly.reduce((a,x)=>a+num(x.actual),0);const planned=d.monthly.reduce((a,x)=>a+num(x.planned),0);return {income,fixed,cards,monthly,planned,balance:income-fixed-cards-monthly,totalExpenses:fixed+cards+monthly}}
function saveLocal(){localStorage.setItem(LS,JSON.stringify(state));setSaveState()}
function loadLocal(){try{const x=JSON.parse(localStorage.getItem(LS));if(x&&x.months&&x.months["October 2026"])state=x}catch(e){}}
function setSaveState(){const el=document.getElementById("saveState");if(el)el.textContent=cloud?"Synced to cloud":"Saved on this device";const b=document.getElementById("syncBtn");if(b)b.textContent=cloud?"Cloud synced":"Cloud login"}
function renderSelects(){
  const opts=months().map(m=>`<option>${esc(m)}</option>`).join("");
  for(const id of ["dashMonth","monthSelect"]){const el=document.getElementById(id);el.innerHTML=opts;el.value=currentMonth}
}
function openView(v){document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.view===v));document.querySelectorAll(".view").forEach(x=>x.classList.toggle("active",x.id===v));render()}
function render(){renderSelects();renderDashboard();renderMonth();renderBusiness();renderParents();renderYearly();setSaveState()}
function renderDashboard(){const c=calc(currentMonth),d=state.months[currentMonth];document.getElementById("monthLabel").textContent=currentMonth;document.getElementById("kpis").innerHTML=[["Total income",c.income],["Fixed paid",c.fixed],["Cards paid",c.cards],["Monthly expenses",c.monthly],["Final balance",c.balance]].map(x=>`<div class="kpi"><div class="label">${x[0]}</div><div class="value">${money(x[1])}</div></div>`).join("");document.getElementById("position").innerHTML=`<div class="rowline"><span>Fixed</span><div class="bar"><i style="width:${Math.min(100,c.income?c.fixed/c.income*100:0)}%"></i></div><b>${money(c.fixed)}</b></div><div class="rowline"><span>Cards</span><div class="bar"><i style="width:${Math.min(100,c.income?c.cards/c.income*100:0)}%"></i></div><b>${money(c.cards)}</b></div><div class="rowline"><span>Monthly</span><div class="bar"><i style="width:${Math.min(100,c.income?c.monthly/c.income*100:0)}%"></i></div><b>${money(c.monthly)}</b></div>`;const funds=d.monthly.filter(x=>/Fund|SIP|RD/.test(x.name));document.getElementById("funds").innerHTML=funds.map(x=>`<div class="rowline"><span>${esc(x.name)}</span><div class="bar"><i style="width:${Math.min(100,x.planned?x.actual/x.planned*100:0)}%"></i></div><b>${money(x.actual)}</b></div>`).join("")||`<div class="empty">No fund entries</div>`;document.getElementById("cardSummary").innerHTML=`<table><thead><tr><th>Card</th><th>Bill</th><th>Status</th><th>Counted</th></tr></thead><tbody>${d.cards.map(x=>{let p=x.status==="Yes"?x.amount:x.status==="Partial"?x.paidAmount:0;return `<tr><td>${esc(x.name)}</td><td class="money">${money(x.amount)}</td><td><span class="status ${x.status.toLowerCase()}">${x.status}</span></td><td class="money">${money(p)}</td></tr>`}).join("")}</tbody></table>`}
function renderMonth(){
  const d=state.months[currentMonth]; const c=calc(currentMonth);
  document.getElementById("monthTitle").textContent=currentMonth;
  document.getElementById("yourIncome").value=d.income.your;
  document.getElementById("husbandIncome").value=d.income.husband;
  document.getElementById("fixedTable").innerHTML=tableFixed(d);
  document.getElementById("cardTable").innerHTML=tableCards(d);
  document.getElementById("monthlyTable").innerHTML=tableMonthly(d,c);
}
function tableFixed(d){return `<div class="table-wrap"><table class="finance-table fixed-table"><thead><tr><th>Expense</th><th>Amount</th><th>Paid</th><th><button class="add-icon" title="Add expense" onclick="addFixedRow()">+</button></th></tr></thead><tbody>${d.fixed.map((x,i)=>`<tr class="${x.paid==="Yes"?"paid-row":""}"><td><input class="cell-input name-input" value="${esc(x.name)}" onchange="setFixedName(${i},this.value)"></td><td><input class="cell-input amount-input" type="number" value="${num(x.amount)}" onchange="setFixedAmount(${i},this.value)"></td><td><select onchange="setFixed(${i},this.value)"><option ${x.paid==="No"?"selected":""}>No</option><option ${x.paid==="Yes"?"selected":""}>Yes</option></select></td><td><button class="delete-icon" title="Delete expense" onclick="deleteFixedRow(${i})">×</button></td></tr>`).join("")}</tbody></table></div>`}
function tableCards(d){return `<div class="table-wrap"><table class="finance-table cards-table"><thead><tr><th>Card</th><th>Bill</th><th>Status</th><th>Paid</th><th>Pending</th><th>Due</th><th><button class="add-icon" title="Add card" onclick="addCardRow()">+</button></th></tr></thead><tbody>${d.cards.map((x,i)=>{const paid=x.status==="Partial"?num(x.paidAmount):x.status==="Yes"?num(x.amount):0;const pending=Math.max(0,num(x.amount)-paid);return `<tr class="${x.status==="Yes"?"paid-row":""}"><td><input class="cell-input name-input" value="${esc(x.name)}" onchange="setCardName(${i},this.value)"></td><td><input class="cell-input amount-input" type="number" value="${num(x.amount)}" onchange="setCardAmount(${i},this.value)"></td><td><select onchange="setCardStatus(${i},this.value)"><option ${x.status==="No"?"selected":""}>No</option><option ${x.status==="Partial"?"selected":""}>Partial</option><option ${x.status==="Yes"?"selected":""}>Yes</option></select></td><td class="money">${money(paid)}</td><td class="money">${money(pending)}</td><td>${x.dueDate||"—"}</td><td><button class="delete-icon" title="Delete card" onclick="deleteCardRow(${i})">×</button></td></tr>`}).join("")}</tbody></table></div>`}
function tableMonthly(d,c){return `<div class="table-wrap"><table class="finance-table monthly-table"><thead><tr><th>Category</th><th>Budget</th><th>Actual</th><th>Difference</th></tr></thead><tbody>${d.monthly.map((x,i)=>`<tr><td>${esc(x.name)}</td><td class="money">${money(x.planned)}</td><td><input class="cell-input amount-input" type="number" value="${num(x.actual)}" onchange="setActual(${i},this.value)"></td><td class="money">${money(num(x.planned)-num(x.actual))}</td></tr>`).join("")}</tbody><tfoot><tr><th>TOTAL</th><th class="money">${money(c.planned)}</th><th class="money">${money(c.monthly)}</th><th class="money">${money(c.planned-c.monthly)}</th></tr></tfoot></table></div>`}

function syncMummyLoanParent(month){
  state.parents=state.parents||[];
  const d=state.months[month];
  if(!d) return;
  const loan=(d.fixed||[]).find(x=>String(x.name||"").trim().toLowerCase()==="mummy loan");
  if(!loan) return;
  let row=state.parents.find(x=>x.month===month && (x.mummyLoan===true || (String(x.person||"").toLowerCase()==="mummy" && String(x.reason||"").toLowerCase().includes("loan"))));
  if(!row){
    row={month,person:"Mummy",reason:"Mummy loan",paidByMe:0,received:0,remarks:"",mummyLoan:true};
    state.parents.push(row);
  }
  row.mummyLoan=true;
  row.person="Mummy";
  row.reason="Mummy loan";
  row.paidByMe=loan.paid==="Yes"?num(loan.amount):0;
}
function setFixed(i,v){const d=state.months[currentMonth];const x=d.fixed[i];x.paid=v;if(String(x.name||"").trim().toLowerCase()==="mummy loan")syncMummyLoanParent(currentMonth);saveLocal();render();cloudSave()}
function setFixedName(i,v){const d=state.months[currentMonth];const wasMummy=String(d.fixed[i].name||"").trim().toLowerCase()==="mummy loan";d.fixed[i].name=v;if(wasMummy||String(v||"").trim().toLowerCase()==="mummy loan")syncMummyLoanParent(currentMonth);saveLocal();render();cloudSave()}
function setFixedAmount(i,v){const d=state.months[currentMonth];d.fixed[i].amount=num(v);if(String(d.fixed[i].name||"").trim().toLowerCase()==="mummy loan")syncMummyLoanParent(currentMonth);saveLocal();render();cloudSave()}
function deleteFixedRow(i){if(!confirm("Delete this fixed expense?"))return;const d=state.months[currentMonth];const wasMummy=String(d.fixed[i]?.name||"").trim().toLowerCase()==="mummy loan";d.fixed.splice(i,1);if(wasMummy){const row=(state.parents||[]).find(x=>x.month===currentMonth&&x.mummyLoan===true);if(row)row.paidByMe=0}saveLocal();render();cloudSave()}
function addFixedRow(){const d=state.months[currentMonth];d.fixed.push({name:"New expense",amount:0,paid:"No",remarks:""});saveLocal();render();cloudSave()}
function setCardName(i,v){state.months[currentMonth].cards[i].name=v;saveLocal();render();cloudSave()}
function setCardAmount(i,v){const x=state.months[currentMonth].cards[i];x.amount=num(v);if(x.status==="Yes")x.paidAmount=x.amount;if(x.status==="Partial")x.paidAmount=Math.min(num(x.paidAmount),x.amount);saveLocal();render();cloudSave()}
function setCardStatus(i,v){const x=state.months[currentMonth].cards[i]; if(v==="Partial"){openPartial(i);return;} x.status=v; if(v==="Yes"){x.paidAmount=num(x.amount); x.dueDate="";} else {x.paidAmount=0;} saveLocal(); render(); cloudSave()}
function deleteCardRow(i){if(!confirm("Delete this credit card?"))return;state.months[currentMonth].cards.splice(i,1);saveLocal();render();cloudSave()}
function addCardRow(){state.months[currentMonth].cards.push({name:"New card",amount:0,status:"No",paidAmount:0,dueDate:"",remarks:""});saveLocal();render();cloudSave()}
function setFixedRemark(i,v){return}
function openPartial(i){const x=state.months[currentMonth].cards[i];document.getElementById("modalTitle").textContent="Partial payment — "+x.name;document.getElementById("modalBody").innerHTML=`<label>Amount paid<input id="partialAmt" type="number" value="${x.paidAmount||0}" min="0" max="${x.amount}"></label><label>Due date<input id="partialDate" type="date" value="${x.dueDate||""}"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="savePartial(${i})">Save payment</button></div>`;document.getElementById("modal").classList.remove("hidden")}
function savePartial(i){const x=state.months[currentMonth].cards[i];x.status="Partial";x.paidAmount=Math.min(x.amount,num(document.getElementById("partialAmt").value));x.dueDate=document.getElementById("partialDate").value;saveLocal();closeModal();render();cloudSave()}
function setActual(i,v){state.months[currentMonth].monthly[i].actual=num(v);saveLocal();renderDashboard();cloudSave()}
function closeModal(){document.getElementById("modal").classList.add("hidden")}
function renderBusiness(){const keys=Object.keys(state.business||{});document.getElementById("businessTable").innerHTML=`<table><thead><tr><th>Month</th><th>Income</th><th>Used</th><th>Amount left</th></tr></thead><tbody>${keys.map(k=>{let used=(state.businessUses||[]).filter(x=>x.month===k).reduce((a,x)=>a+num(x.amount),0),inc=num(state.business[k].income);return `<tr><td>${esc(k)}</td><td><input type="number" value="${inc}" onchange="setBusinessIncome('${esc(k)}',this.value)"></td><td class="money">${money(used)}</td><td class="money">${money(inc-used)}</td></tr>`}).join("")}</tbody></table>`;document.getElementById("businessUses").innerHTML=(state.businessUses||[]).filter(x=>x.amount||x.howUsed).map(x=>`<div class="notice"><b>${esc(x.month)}</b> · ${esc(x.howUsed||"Business use")} — ${money(x.amount)} ${x.remarks?`<span class="muted">· ${esc(x.remarks)}</span>`:""}</div>`).join("")||`<div class="empty">No business usage recorded.</div>`}
function setBusinessIncome(k,v){state.business[k].income=num(v);saveLocal();renderBusiness();cloudSave()}
function addBusinessUse(){document.getElementById("modalTitle").textContent="Add business use";document.getElementById("modalBody").innerHTML=`<label>Month${selectHTML("buMonth",months()[0],months())}</label><label>How used<input id="buHow"></label><label>Amount<input id="buAmount" type="number"></label><label>Remarks<input id="buRemarks"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveBusinessUse()">Add</button></div>`;document.getElementById("modal").classList.remove("hidden")}
function saveBusinessUse(){state.businessUses=state.businessUses||[];state.businessUses.push({date:new Date().toISOString().slice(0,10),month:document.getElementById("buMonth").value,howUsed:document.getElementById("buHow").value,amount:num(document.getElementById("buAmount").value),remarks:document.getElementById("buRemarks").value});saveLocal();cloudSave();closeModal();renderBusiness()}
function renderParents(){const rows=(state.parents||[]).map((x,i)=>({x,i,o:Math.max(0,num(x.paidByMe)-num(x.received))})).filter(r=>num(r.x.paidByMe)>0||num(r.x.received)>0);const total=rows.reduce((a,r)=>a+r.o,0);document.getElementById("parentsTable").innerHTML=`<div class="receivable-total"><div><span class="muted">TOTAL PENDING NOW</span><strong>${money(total)}</strong></div><span class="pill ${total?"pending":"settled"}">${total?"Pending":"Settled"}</span></div><div class="table-wrap"><table class="finance-table parents-table"><thead><tr><th>Month</th><th>Paid by me</th><th>Received</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>${rows.map(({x,i,o})=>`<tr><td>${esc(x.month)}</td><td class="money">${money(x.paidByMe)}</td><td><input class="cell-input amount-input" type="number" value="${num(x.received)}" onchange="setParentReceived(${i},this.value)"></td><td class="money">${money(o)}</td><td><span class="pill ${o?"pending":"settled"}">${o?"Pending":"Settled"}</span></td></tr>`).join("")||`<tr><td colspan="5" class="empty">No pending receivables.</td></tr>`}</tbody></table></div>`}
function setParentReceived(i,v){state.parents[i].received=num(v);saveLocal();renderParents();cloudSave()}
function addParentRow(){document.getElementById("modalTitle").textContent="Add receivable";document.getElementById("modalBody").innerHTML=`<label>Month<input id="prMonth" value="${currentMonth}"></label><label>Amount paid by me<input id="prPaid" type="number"></label><label>Amount received<input id="prRec" type="number" value="0"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveParent()">Add</button></div>`;document.getElementById("modal").classList.remove("hidden")}
function saveParent(){state.parents.push({month:document.getElementById("prMonth").value,person:"Parents",reason:"Other receivable",paidByMe:num(document.getElementById("prPaid").value),received:num(document.getElementById("prRec").value),remarks:"",mummyLoan:false});saveLocal();cloudSave();closeModal();renderParents()}
function syncAllMummyLoans(){months().forEach(m=>syncMummyLoanParent(m))}
function renderYearly(){const year=document.getElementById("yearSelect").value;const ms=months().filter(m=>m.endsWith(year));const rows=ms.map(m=>{const c=calc(m),b=state.business[m],bo=(state.parents||[]).filter(x=>x.month===m).reduce((a,x)=>a+Math.max(0,num(x.paidByMe)-num(x.received)),0);return `<tr><td>${m}</td><td class="money">${money(c.income)}</td><td class="money">${money(c.fixed)}</td><td class="money">${money(c.cards)}</td><td class="money">${money(c.totalExpenses)}</td><td class="money">${money(c.monthly)}</td><td class="money">${money(c.balance)}</td><td class="money">${money(b?.income||0)}</td><td class="money">${money(bo)}</td></tr>`}).join("");document.getElementById("yearlyTable").innerHTML=`<table><thead><tr><th>Month</th><th>Income</th><th>Fixed</th><th>Cards</th><th>Total expenses</th><th>Expenses/savings</th><th>Cash left</th><th>Business income</th><th>Parents owed</th></tr></thead><tbody>${rows}</tbody></table>`}
function selectHTML(id,value,items){return `<select id="${id}">${items.map(x=>`<option ${x===value?"selected":""}>${esc(x)}</option>`).join("")}</select>`}

async function sb(path,options={}){const headers={"apikey":SB_KEY,"Content-Type":"application/json",...(options.headers||{})};if(session?.access_token)headers.Authorization=`Bearer ${session.access_token}`;const r=await fetch(SB_URL+path,{...options,headers});let data=null;try{data=await r.json()}catch(e){}if(!r.ok)throw new Error(data?.msg||data?.message||data?.error_description||data?.error||`Supabase error ${r.status}`);return data}
function saveSession(s){session=s;localStorage.setItem(SESSION_KEY,JSON.stringify(s))}
function loadSession(){try{const s=JSON.parse(localStorage.getItem(SESSION_KEY));if(s?.access_token)session=s}catch(e){}}
async function refreshSession(){if(!session?.refresh_token)return false;try{const d=await sb("/auth/v1/token?grant_type=refresh_token",{method:"POST",body:JSON.stringify({refresh_token:session.refresh_token})});saveSession(d);return true}catch(e){localStorage.removeItem(SESSION_KEY);session=null;return false}}
async function ensureSession(){if(!session)return false;const exp=(session.expires_at||0)*1000;if(exp&&Date.now()>exp-60000)return await refreshSession();return true}
async function getUser(){if(!await ensureSession())return null;try{return await sb("/auth/v1/user",{method:"GET"})}catch(e){return null}}
async function pullCloud(){const user=await getUser();if(!user)return false;const rows=await sb(`/rest/v1/finance_profiles?select=data&id=eq.${encodeURIComponent(user.id)}`,{method:"GET",headers:{Prefer:"return=representation"}});if(rows?.[0]?.data?.months){state=rows[0].data;syncAllMummyLoans();return true}return false}
async function pushCloud(){const user=await getUser();if(!user)return false;await sb("/rest/v1/finance_profiles",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify({id:user.id,data:state,updated_at:new Date().toISOString()})});return true}
async function cloudSave(){saveLocal();if(!session)return;try{if(await pushCloud()){cloud=true;setSaveState()}}catch(e){console.error("Cloud save failed",e);setSaveState()}}
async function initCloud(){if(!SB_URL||!SB_KEY){setSaveState();return}loadSession();if(session){try{const found=await pullCloud();if(found){cloud=true;saveLocal()}else{await pushCloud();cloud=true;saveLocal()}}catch(e){console.error(e);session=null;localStorage.removeItem(SESSION_KEY)}}setSaveState();render()}
function openAuth(){document.getElementById("authError").textContent="";document.getElementById("authModal").classList.remove("hidden");setTimeout(()=>document.getElementById("authEmail").focus(),50)}
function closeAuth(){document.getElementById("authModal").classList.add("hidden")}
function authValues(){const email=document.getElementById("authEmail").value.trim(),password=document.getElementById("authPassword").value;if(!email||!password){document.getElementById("authError").textContent="Enter your email and password.";return null}if(password.length<6){document.getElementById("authError").textContent="Password must be at least 6 characters.";return null}return {email,password}}
async function signInCloud(){const v=authValues();if(!v)return;const btn=document.querySelector("#authModal .primary");btn.disabled=true;btn.textContent="Signing in…";try{const d=await sb("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify(v)});saveSession(d);const found=await pullCloud();if(!found)await pushCloud();cloud=true;saveLocal();closeAuth();render()}catch(e){document.getElementById("authError").textContent=e.message||"Unable to sign in."}finally{btn.disabled=false;btn.textContent="Sign in";setSaveState()}}
async function signUpCloud(){const v=authValues();if(!v)return;const btn=document.querySelector("#authModal button:nth-of-type(2)");btn.disabled=true;btn.textContent="Creating…";try{const d=await sb("/auth/v1/signup",{method:"POST",body:JSON.stringify({...v,data:{},redirect_to:REDIRECT_URL})});if(d.access_token){saveSession(d);await pushCloud();cloud=true;saveLocal();closeAuth();render()}else{document.getElementById("authError").textContent="Account created. Check your email to confirm your account, then sign in."}}catch(e){document.getElementById("authError").textContent=e.message||"Unable to create account."}finally{btn.disabled=false;btn.textContent="Create account"}}
function signOutCloud(){localStorage.removeItem(SESSION_KEY);session=null;cloud=false;setSaveState()}

document.getElementById("dashMonth").addEventListener("change",e=>{currentMonth=e.target.value;render()});
document.getElementById("monthSelect").addEventListener("change",e=>{currentMonth=e.target.value;render()});
document.getElementById("yearSelect").addEventListener("change",renderYearly);
document.getElementById("yourIncome").addEventListener("change",e=>{state.months[currentMonth].income.your=num(e.target.value);saveLocal();renderDashboard();cloudSave()});
document.getElementById("husbandIncome").addEventListener("change",e=>{state.months[currentMonth].income.husband=num(e.target.value);saveLocal();renderDashboard();cloudSave()});
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>openView(b.dataset.view)));
document.getElementById("syncBtn").addEventListener("click",openAuth);
document.getElementById("resetBtn").addEventListener("click",()=>{if(confirm("Reset this browser to the original Excel-imported data? This does not delete cloud data.")){localStorage.removeItem(LS);state=structuredClone(window.INITIAL_DATA);currentMonth="October 2026";render()}});
loadLocal();
syncAllMummyLoans();
if(!state?.months?.["October 2026"]){localStorage.removeItem(LS);state=structuredClone(window.INITIAL_DATA)}
render();
initCloud();
