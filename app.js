const LS="familyFinanceStateV1", SB_URL=(window.FAMILY_FINANCE_CONFIG||{}).SUPABASE_URL||"", SB_KEY=(window.FAMILY_FINANCE_CONFIG||{}).SUPABASE_ANON_KEY||"";
let state=structuredClone(window.INITIAL_DATA), currentMonth="October 2026", supabase=null, cloud=false, cloudSaveQueue=Promise.resolve();

function money(n){return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(Number(n)||0)}
function num(v){return Number(v)||0}
function saveLocal(){localStorage.setItem(LS,JSON.stringify(state)); document.getElementById("saveState").textContent=cloud?"Synced to cloud":"Saved on this device"}
function validState(x){return !!(x&&x.months&&x.months["October 2026"]&&x.business&&Array.isArray(x.parents))}
function loadLocal(){try{const x=JSON.parse(localStorage.getItem(LS));if(validState(x)) state=x}catch(e){}}
function months(){return Object.keys(state.months)}
function calc(m){const d=state.months[m];const income=num(d.income.your)+num(d.income.husband);const fixed=d.fixed.filter(x=>x.paid==="Yes").reduce((a,x)=>a+num(x.amount),0);const cards=d.cards.reduce((a,x)=>a+(x.status==="Yes"?num(x.amount):x.status==="Partial"?num(x.paidAmount):0),0);const monthly=d.monthly.reduce((a,x)=>a+num(x.actual),0);const planned=d.monthly.reduce((a,x)=>a+num(x.planned),0);return {income,fixed,cards,monthly,planned,balance:income-fixed-cards-monthly,totalExpenses:fixed+cards+monthly}}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function openView(v){document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.view===v));document.querySelectorAll(".view").forEach(x=>x.classList.toggle("active",x.id===v));render()}
function selectHTML(id,value,items){return `<select id="${id}">${items.map(x=>`<option ${x===value?"selected":""}>${esc(x)}</option>`).join("")}</select>`}
function renderSelects(){let opts=months().map(m=>`<option>${esc(m)}</option>`).join("");for(const id of ["dashMonth","monthSelect"])document.getElementById(id).innerHTML=opts;document.getElementById("dashMonth").value=currentMonth;document.getElementById("monthSelect").value=currentMonth;document.getElementById("yearSelect").value=document.getElementById("yearSelect").value||"2026"}
function render(){renderSelects();renderDashboard();renderMonth();renderBusiness();renderParents();renderYearly()}
function renderDashboard(){const c=calc(currentMonth),d=state.months[currentMonth];document.getElementById("monthLabel").textContent=currentMonth;document.getElementById("kpis").innerHTML=[["Total income",c.income],["Fixed paid",c.fixed],["Cards paid",c.cards],["Final balance",c.balance]].map(x=>`<div class="kpi"><div class="label">${x[0]}</div><div class="value">${money(x[1])}</div></div>`).join("");document.getElementById("position").innerHTML=`<div class="rowline"><span>Fixed</span><div class="bar"><i style="width:${Math.min(100,c.income?c.fixed/c.income*100:0)}%"></i></div><b>${money(c.fixed)}</b></div><div class="rowline"><span>Cards</span><div class="bar"><i style="width:${Math.min(100,c.income?c.cards/c.income*100:0)}%"></i></div><b>${money(c.cards)}</b></div><div class="rowline"><span>Monthly</span><div class="bar"><i style="width:${Math.min(100,c.income?c.monthly/c.income*100:0)}%"></i></div><b>${money(c.monthly)}</b></div>`;const funds=d.monthly.filter(x=>/Fund|SIP|RD/.test(x.name));document.getElementById("funds").innerHTML=funds.map(x=>`<div class="rowline"><span>${esc(x.name)}</span><div class="bar"><i style="width:${Math.min(100,x.planned?x.actual/x.planned*100:0)}%"></i></div><b>${money(x.actual)}</b></div>`).join("")||`<div class="empty">No fund entries</div>`;document.getElementById("cardSummary").innerHTML=`<table><thead><tr><th>Card</th><th>Bill</th><th>Status</th><th>Counted</th></tr></thead><tbody>${d.cards.map(x=>{let p=x.status==="Yes"?x.amount:x.status==="Partial"?x.paidAmount:0;return `<tr><td>${esc(x.name)}</td><td class="money">${money(x.amount)}</td><td><span class="status ${x.status.toLowerCase()}">${x.status}</span></td><td class="money">${money(p)}</td></tr>`}).join("")}</tbody></table>`}
function renderMonth(){const d=state.months[currentMonth];const c=calc(currentMonth);document.getElementById("monthTitle").textContent=currentMonth;document.getElementById("yourIncome").value=d.income.your;document.getElementById("husbandIncome").value=d.income.husband;document.getElementById("fixedTable").innerHTML=tableFixed(d);document.getElementById("cardTable").innerHTML=tableCards(d);document.getElementById("monthlyTable").innerHTML=tableMonthly(d,c)}
function tableFixed(d){return `<table><thead><tr><th>Expense</th><th>Amount</th><th>Paid?</th><th>Remarks</th></tr></thead><tbody>${d.fixed.map((x,i)=>`<tr class="${x.paid==="Yes"?"paid-row":""}"><td>${esc(x.name)}</td><td class="money">${money(x.amount)}</td><td><select onchange="setFixed(${i},this.value)"><option ${x.paid==="No"?"selected":""}>No</option><option ${x.paid==="Yes"?"selected":""}>Yes</option></select></td><td><input value="${esc(x.remarks)}" onchange="setFixedRemark(${i},this.value)"></td></tr>`).join("")}</tbody></table>`}
function tableCards(d){return `<table><thead><tr><th>Credit card</th><th>Bill</th><th>Status</th><th>Paid amount</th><th>Pending</th><th>Due date</th></tr></thead><tbody>${d.cards.map((x,i)=>`<tr class="${x.status==="Yes"?"paid-row":""}"><td>${esc(x.name)}</td><td class="money">${money(x.amount)}</td><td><select onchange="setCardStatus(${i},this.value)"><option>No</option><option ${x.status==="Partial"?"selected":""}>Partial</option><option ${x.status==="Yes"?"selected":""}>Yes</option></select></td><td class="money">${money(x.status==="Partial"?x.paidAmount:x.status==="Yes"?x.amount:0)}</td><td class="money">${money(Math.max(0,x.amount-(x.status==="Partial"?x.paidAmount:x.status==="Yes"?x.amount:0)))}</td><td>${x.dueDate||"—"}</td></tr>`).join("")}</tbody></table>`}
function tableMonthly(d,c){return `<table><thead><tr><th>Category</th><th>Budget</th><th>Actual spent</th><th>Difference</th></tr></thead><tbody>${d.monthly.map((x,i)=>`<tr><td>${esc(x.name)}</td><td class="money">${money(x.planned)}</td><td><input type="number" value="${x.actual}" onchange="setActual(${i},this.value)"></td><td class="money">${money(num(x.planned)-num(x.actual))}</td></tr>`).join("")}</tbody><tfoot><tr><th>TOTAL</th><th class="money">${money(c.planned)}</th><th class="money">${money(c.monthly)}</th><th class="money">${money(c.planned-c.monthly)}</th></tr></tfoot></table>`}
function setFixed(i,v){state.months[currentMonth].fixed[i].paid=v;cloudSave();render()}
function setFixedRemark(i,v){state.months[currentMonth].fixed[i].remarks=v;cloudSave()}
function setCardStatus(i,v){let x=state.months[currentMonth].cards[i];if(v==="Partial"){openPartial(i)}else{x.status=v;if(v==="Yes")x.paidAmount=x.amount;else x.paidAmount=0;cloudSave();render()}}
function openPartial(i){let x=state.months[currentMonth].cards[i];document.getElementById("modalTitle").textContent="Partial payment — "+x.name;document.getElementById("modalBody").innerHTML=`<label>Amount paid<input id="partialAmt" type="number" value="${x.paidAmount||0}" min="0" max="${x.amount}"></label><label>Due date<input id="partialDate" type="date" value="${x.dueDate||""}"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="savePartial(${i})">Save payment</button></div>`;document.getElementById("modal").classList.remove("hidden")}
function savePartial(i){let x=state.months[currentMonth].cards[i];x.status="Partial";x.paidAmount=Math.min(x.amount,num(document.getElementById("partialAmt").value));x.dueDate=document.getElementById("partialDate").value;cloudSave();closeModal();render()}
function setActual(i,v){state.months[currentMonth].monthly[i].actual=num(v);cloudSave();renderDashboard()}
function closeModal(){document.getElementById("modal").classList.add("hidden")}
function renderBusiness(){const keys=Object.keys(state.business);document.getElementById("businessTable").innerHTML=`<table><thead><tr><th>Month</th><th>Income</th><th>Used</th><th>Amount left</th></tr></thead><tbody>${keys.map(k=>{let used=(state.businessUses||[]).filter(x=>x.month===k).reduce((a,x)=>a+num(x.amount),0),inc=num(state.business[k].income);return `<tr><td>${esc(k)}</td><td><input type="number" value="${inc}" onchange="setBusinessIncome('${esc(k)}',this.value)"></td><td class="money">${money(used)}</td><td class="money">${money(inc-used)}</td></tr>`}).join("")}</tbody></table>`;document.getElementById("businessUses").innerHTML=(state.businessUses||[]).filter(x=>x.amount||x.howUsed).map((x,i)=>`<div class="notice"><b>${esc(x.month)}</b> · ${esc(x.howUsed||"Business use")} — ${money(x.amount)} ${x.remarks?`<span class="muted">· ${esc(x.remarks)}</span>`:""}</div>`).join("")||`<div class="empty">No business usage recorded.</div>`}
function setBusinessIncome(k,v){state.business[k].income=num(v);cloudSave();renderBusiness()}
function addBusinessUse(){document.getElementById("modalTitle").textContent="Add business use";document.getElementById("modalBody").innerHTML=`<label>Month${selectHTML("buMonth",months()[0],months())}</label><label>How used<input id="buHow"></label><label>Amount<input id="buAmount" type="number"></label><label>Remarks<input id="buRemarks"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveBusinessUse()">Add</button></div>`;document.getElementById("modal").classList.remove("hidden")}
function saveBusinessUse(){state.businessUses=state.businessUses||[];state.businessUses.push({date:new Date().toISOString().slice(0,10),month:document.getElementById("buMonth").value,howUsed:document.getElementById("buHow").value,amount:num(document.getElementById("buAmount").value),remarks:document.getElementById("buRemarks").value});cloudSave();closeModal();renderBusiness()}
function renderParents(){document.getElementById("parentsTable").innerHTML=`<table><thead><tr><th>Month</th><th>Person</th><th>Reason</th><th>Paid by me</th><th>Received</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>${state.parents.map((x,i)=>{let o=Math.max(0,num(x.paidByMe)-num(x.received));return `<tr><td>${esc(x.month)}</td><td>${esc(x.person)}</td><td>${esc(x.reason)}</td><td class="money">${money(x.paidByMe)}</td><td><input type="number" value="${x.received}" onchange="setParentReceived(${i},this.value)"></td><td class="money">${money(o)}</td><td><span class="pill">${o?"Pending":"Settled"}</span></td></tr>`}).join("")}</tbody></table>`}
function setParentReceived(i,v){state.parents[i].received=num(v);cloudSave();renderParents()}
function addParentRow(){document.getElementById("modalTitle").textContent="Add receivable";document.getElementById("modalBody").innerHTML=`<label>Month<input id="prMonth" value="${currentMonth}"></label><label>Person<input id="prPerson" value="Parents"></label><label>Reason<input id="prReason"></label><label>Amount paid by me<input id="prPaid" type="number"></label><label>Amount received<input id="prRec" type="number" value="0"></label><div class="modal-actions"><button class="small" onclick="closeModal()">Cancel</button><button class="primary small" onclick="saveParent()">Add</button></div>`;document.getElementById("modal").classList.remove("hidden")}
function saveParent(){state.parents.push({month:document.getElementById("prMonth").value,person:document.getElementById("prPerson").value,reason:document.getElementById("prReason").value,paidByMe:num(document.getElementById("prPaid").value),received:num(document.getElementById("prRec").value),remarks:""});cloudSave();closeModal();renderParents()}
function renderYearly(){const year=document.getElementById("yearSelect").value;const ms=months().filter(m=>m.endsWith(year));let rows=ms.map(m=>{let c=calc(m);let b=state.business[m];let bo=(state.parents||[]).filter(x=>x.month===m).reduce((a,x)=>a+Math.max(0,num(x.paidByMe)-num(x.received)),0);return `<tr><td>${m}</td><td class="money">${money(c.income)}</td><td class="money">${money(c.fixed)}</td><td class="money">${money(c.cards)}</td><td class="money">${money(c.totalExpenses)}</td><td class="money">${money(c.monthly)}</td><td class="money">${money(c.balance)}</td><td class="money">${money(b?.income||0)}</td><td class="money">${money(bo)}</td></tr>`}).join("");document.getElementById("yearlyTable").innerHTML=`<table><thead><tr><th>Month</th><th>Income</th><th>Fixed</th><th>Cards</th><th>Total expenses</th><th>Expenses/savings</th><th>Cash left</th><th>Business income</th><th>Parents owed</th></tr></thead><tbody>${rows}</tbody></table>`}
async function pullCloud(){
  if(!supabase) return false;
  const {data:{user},error:userError}=await supabase.auth.getUser();
  if(userError || !user) return false;
  const r=await supabase.from("finance_profiles").select("data").eq("id",user.id).maybeSingle();
  if(r.error) throw r.error;
  if(r.data && r.data.data && validState(r.data.data)){ state=r.data.data; return true; }
  return false;
}
async function pushCloud(){
  if(!supabase) return;
  const {data:{user},error:userError}=await supabase.auth.getUser();
  if(userError || !user) return;
  const r=await supabase.from("finance_profiles").upsert({id:user.id,data:state,updated_at:new Date().toISOString()});
  if(r.error) throw r.error;
}
function cloudSave(){
  saveLocal();
  if(!supabase) return cloudSaveQueue;
  cloudSaveQueue=cloudSaveQueue.then(async()=>{
    const {data:{session}}=await supabase.auth.getSession();
    if(session){
      await pushCloud();
      cloud=true;
      document.getElementById("saveState").textContent="Synced to cloud";
      document.getElementById("syncBtn").textContent="Cloud synced";
    }
  }).catch(e=>console.error("Cloud save failed",e));
  return cloudSaveQueue;
}
async function initCloud(){
  if(!SB_URL || !SB_KEY || !window.supabase){ cloud=false; return; }
  supabase=window.supabase.createClient(SB_URL,SB_KEY);
  try{
    const {data:{session}}=await supabase.auth.getSession();
    if(session){
      cloud=true;
      const found=await pullCloud();
      if(!found) await pushCloud();
      document.getElementById("syncBtn").textContent="Cloud synced";
      saveLocal();
    }else{
      cloud=false;
      document.getElementById("syncBtn").textContent="Cloud login";
    }
  }catch(e){ cloud=false; document.getElementById("syncBtn").textContent="Cloud login"; console.error(e); }
  render();
}
document.getElementById("dashMonth").addEventListener("change",e=>{currentMonth=e.target.value;render()});
document.getElementById("monthSelect").addEventListener("change",e=>{currentMonth=e.target.value;render()});
document.getElementById("yearSelect").addEventListener("change",renderYearly);
document.getElementById("yourIncome").addEventListener("change",e=>{state.months[currentMonth].income.your=num(e.target.value);cloudSave();renderDashboard()});
document.getElementById("husbandIncome").addEventListener("change",e=>{state.months[currentMonth].income.husband=num(e.target.value);cloudSave();renderDashboard()});
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>openView(b.dataset.view)));
function openAuth(){if(!supabase){alert("Cloud login is not configured.");return}document.getElementById("authError").textContent="";document.getElementById("authModal").classList.remove("hidden");setTimeout(()=>document.getElementById("authEmail").focus(),50)}
function closeAuth(){document.getElementById("authModal").classList.add("hidden")}
function authValues(){const email=document.getElementById("authEmail").value.trim(),password=document.getElementById("authPassword").value;if(!email||!password){document.getElementById("authError").textContent="Enter your email and password.";return null}if(password.length<6){document.getElementById("authError").textContent="Password must be at least 6 characters.";return null}return {email,password}}
async function signInCloud(){const v=authValues();if(!v)return;const btn=document.querySelector("#authModal .primary");btn.disabled=true;btn.textContent="Signing in…";try{const r=await supabase.auth.signInWithPassword(v);if(r.error)throw r.error;cloud=true;const found=await pullCloud();if(!found)await pushCloud();saveLocal();document.getElementById("syncBtn").textContent="Cloud synced";closeAuth();render()}catch(e){document.getElementById("authError").textContent=e.message||"Unable to sign in."}finally{btn.disabled=false;btn.textContent="Sign in"}}
async function signUpCloud(){const v=authValues();if(!v)return;const btn=document.querySelector("#authModal .small:nth-of-type(2)");btn.disabled=true;btn.textContent="Creating…";try{const r=await supabase.auth.signUp(v);if(r.error)throw r.error;if(r.data.session){cloud=true;await pushCloud();document.getElementById("syncBtn").textContent="Cloud synced";saveLocal();closeAuth();render()}else{document.getElementById("authError").textContent="Account created. Check your email to confirm your account, then return here and sign in."}}catch(e){document.getElementById("authError").textContent=e.message||"Unable to create account."}finally{btn.disabled=false;btn.textContent="Create account"}}
document.getElementById("syncBtn").addEventListener("click",openAuth);
document.getElementById("resetBtn").addEventListener("click",()=>{if(confirm("Reset this browser to the original Excel-imported data? This does not delete cloud data.")){localStorage.removeItem(LS);state=structuredClone(window.INITIAL_DATA);currentMonth="October 2026";render()}});
loadLocal();
if(!validState(state)){localStorage.removeItem(LS);state=structuredClone(window.INITIAL_DATA)}
render();initCloud();
