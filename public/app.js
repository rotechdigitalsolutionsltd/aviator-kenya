const $ = id => document.getElementById(id);
const state = { token: localStorage.getItem('ak_token'), user: null, socket: null, phase: 'connecting', roundId: null, multiplier: 1, bets: {}, sound: false, authMode: 'login' };
const money = n => 'KES ' + Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function setBalance(n) { $('balance').textContent = money(n); }
function toastStatus(slot, msg) { $('status'+slot).textContent = msg; }
function showAuth(mode='login') { state.authMode=mode; $('authModal').hidden=false; $('authError').textContent=''; $('authName').style.display=mode==='register'?'block':'none'; $('nameOptional').style.display=mode==='register'?'inline':'none'; $('modalTitle').textContent=mode==='register'?'Create your account':'Welcome aboard'; $('modalSubtitle').textContent=mode==='register'?'Save your demo profile and balance.':'Sign in to continue your demo session.'; $('authSubmit').textContent=mode==='register'?'Create account':'Sign in'; document.querySelectorAll('.auth-tabs button').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode)); }
function updateAccount() { $('accountBtn').textContent=state.user?state.user.name.split(' ')[0]+' · Sign out':'Sign in'; $('accountHint').style.display=state.user?'none':'flex'; if(state.user)setBalance(state.user.demoBalance); }
async function api(path, options={}) { const res=await fetch('/api'+path,{...options,headers:{'Content-Type':'application/json',...(state.token?{Authorization:'Bearer '+state.token}:{}),...(options.headers||{})}}); const data=await res.json().catch(()=>({})); if(!res.ok)throw new Error(data.error||'Request failed'); return data; }
async function loadMe(){if(!state.token)return;try{const d=await api('/auth/me');state.user=d.user;updateAccount();}catch{localStorage.removeItem('ak_token');state.token=null;}}
async function loadWallet(){if(!state.token){$('walletError').textContent='Please sign in to view your wallet.';return;}$('walletError').textContent='Loading wallet…';try{const w=await api('/payments/wallet');$('walletTotal').textContent=money(w.balance);$('walletCash').textContent=money(w.cashBalance);$('walletBonus').textContent=money(w.bonusBalance);$('walletBalanceInline').textContent=money(w.balance);$('walletBonusLabel').textContent=Number(w.depositBonusPercent||0)+'% deposit bonus';$('walletError').textContent='Deposit bonus: '+Number(w.depositBonusPercent||50)+'% on confirmed deposits.';}catch(e){$('walletError').textContent=e.message;}}
function openWallet(){if(!$('walletModal').hidden)return;$('walletModal').hidden=false;loadWallet();}
async function loadPaymentMode(){
  const el=$('paymentMode'); if(!el)return;
  try{
    const cfg=await fetch('/api/payments/config').then(r=>r.json());
    el.textContent=cfg.depositsEnabled
      ? 'M-PESA DEPOSITS ENABLED · DEMO GAMEPLAY ONLY'
      : 'M-PESA DEPOSITS NOT ENABLED';
  }catch{el.textContent='PAYMENT STATUS UNAVAILABLE';}
}
function connectSocket(){if(state.socket)state.socket.disconnect();const auth=state.token?{token:state.token}:{};state.socket=io({auth});state.socket.on('connect_error',e=>{console.warn(e.message);});state.socket.on('round:update',renderRound);state.socket.on('round:tick',d=>{renderRound(d);});state.socket.on('round:crash',d=>{renderRound({...d,phase:'crashed'});addHistory(d.multiplier);$('stageMessage').textContent='AIRCRAFT HAS FLOWN AWAY';$('countdown').textContent='ROUND COMPLETE';for(let i=1;i<=2;i++)if(state.bets[i]?.status==='active'){state.bets[i].status='lost';toastStatus(i,'Round crashed. Bet lost.');setBetButton(i,'BET',false);}});state.socket.on('wallet:balance',d=>{if(state.user){state.user.demoBalance=d.demoBalance;setBalance(d.demoBalance);}});state.socket.on('bet:update',d=>{state.bets[d.slot]={...state.bets[d.slot],...d};toastStatus(d.slot,`Cashed out at ${d.multiplier.toFixed(2)}x · ${money(d.payout)}`);setBetButton(d.slot,'BET',false);});}
function renderRound(d){state.phase=d.phase||state.phase;state.roundId=d.roundId||state.roundId;state.multiplier=d.multiplier||1;$('phaseLabel').textContent=state.phase.toUpperCase();$('roundId').textContent=state.roundId?'ROUND '+state.roundId:'ROUND —';$('seedShort').textContent=d.serverSeedHash?'HASH '+d.serverSeedHash.slice(0,12)+'…':'HASH —';$('multiplier').innerHTML=Number(state.multiplier).toFixed(2)+'<span>x</span>';$('gameStage').classList.toggle('crashed',state.phase==='crashed');const elapsedX=Math.min(84,Math.max(4,(Math.log(Math.max(1,state.multiplier))*19)+4));const y=Math.min(72,Math.max(8,9+Math.log(Math.max(1,state.multiplier))*17));$('plane').style.left=elapsedX+'%';$('plane').style.bottom=y+'%';if(state.phase==='betting'){$('stageMessage').textContent='PLACE YOUR BETS';$('countdown').textContent=`BETS CLOSE IN ${d.bettingClosesIn??'—'}s`;}else if(state.phase==='running'){$('stageMessage').textContent='FLIGHT IN PROGRESS';$('countdown').textContent='CASH OUT BEFORE THE CRASH';}else if(state.phase==='crashed'){$('stageMessage').textContent='CRASHED AT '+Number(d.multiplier).toFixed(2)+'x';$('countdown').textContent='PREPARING NEXT ROUND';}else{$('stageMessage').textContent='CONNECTING TO GAME';$('countdown').textContent='PLEASE WAIT';}for(let i=1;i<=2;i++){const b=state.bets[i];if(state.phase==='betting'){setBetButton(i,b?.status==='active'?'BET PLACED':'BET',!!b&&b.status==='active');}else if(state.phase==='running'){if(b?.status==='active')setBetButton(i,'CASH OUT',false,true);else setBetButton(i,'BET',true);}else setBetButton(i,'BET',true);}}
function setBetButton(slot,label,disabled,cashout=false){const b=$('betBtn'+slot);b.textContent=label;b.disabled=disabled;b.classList.toggle('cashout',cashout);}
function addHistory(mult){const list=$('historyList');if(list.querySelector('.history-empty'))list.innerHTML='';const chip=document.createElement('span');chip.className='history-chip '+(mult<2?'low':'');chip.textContent=Number(mult).toFixed(2)+'x';list.prepend(chip);while(list.children.length>12)list.lastChild.remove();}
async function loadHistory(){try{const rows=await api('/history');const list=$('historyList');list.innerHTML='';rows.forEach(r=>{const chip=document.createElement('span');chip.className='history-chip '+(r.multiplier<2?'low':'');chip.textContent=Number(r.multiplier).toFixed(2)+'x';chip.title='Round '+r.roundId+' · commitment '+r.serverSeedHash;list.append(chip);});if(!rows.length)list.innerHTML='<span class="history-empty">Round history will appear here.</span>';}catch{}}
async function placeBet(slot){if(!state.user){showAuth('login');return;}if(!state.socket?.connected){toastStatus(slot,'Connect to the game before betting.');return;}const stake=Number($('stake'+slot).value),auto=$('auto'+slot).value;state.socket.emit('bet:place',{slot,stake,autoCashout:auto||null},d=>{if(!d.ok){toastStatus(slot,d.error);return;}state.bets[slot]={...d.bet,status:'active'};state.user.demoBalance=d.demoBalance;setBalance(d.demoBalance);toastStatus(slot,`Bet placed · ${money(stake)}${auto?' · Auto '+auto+'x':''}`);setBetButton(slot,'BET PLACED',true);});}
async function cashout(slot){state.socket.emit('bet:cashout',{slot},d=>{if(!d.ok){toastStatus(slot,d.error);return;}state.bets[slot]={...state.bets[slot],status:'cashed_out'};state.user.demoBalance=d.demoBalance;setBalance(d.demoBalance);toastStatus(slot,`Cashed out at ${d.multiplier.toFixed(2)}x · ${money(d.payout)}`);setBetButton(slot,'BET',false);});}
for(let i=1;i<=2;i++)$('betBtn'+i).addEventListener('click',()=>{if(state.bets[i]?.status==='active'&&state.phase==='running')cashout(i);else placeBet(i);});
document.querySelectorAll('[data-step]').forEach(b=>b.addEventListener('click',()=>{const el=$(b.dataset.input);el.value=Math.max(10,Math.min(5000,Number(el.value||0)+Number(b.dataset.step)));}));
document.querySelectorAll('[data-amount]').forEach(b=>b.addEventListener('click',()=>$(b.dataset.input).value=b.dataset.amount));

async function pollDeposit(reference){
  const statusEl=$('depositStatus');
  for(let attempt=0;attempt<18;attempt++){
    await new Promise(resolve=>setTimeout(resolve,5000));
    try{
      const result=await api('/payments/deposit/'+encodeURIComponent(reference)+'/status');
      statusEl.textContent='Payment '+result.status+'. '+(result.message||'');
      if(result.status==='completed'){
        statusEl.textContent='Deposit confirmed. Your wallet has been updated.';
        await loadWallet();
        return;
      }
      if(result.status==='failed'){
        statusEl.textContent='Payment was not completed. You can try again if no money was deducted.';
        return;
      }
      if(result.status==='reconciliation_required'){
        statusEl.textContent='Payment needs provider reconciliation. Do not repeat the payment; contact support with reference '+reference+'.';
        return;
      }
    }catch(e){
      console.error('[Deposit status check failed]', { reference, message: e.message });
      statusEl.textContent='Status check error: '+e.message+' · Reference: '+reference;
      return;
    }
  }
  statusEl.textContent='Payment is still pending. Do not submit another deposit. Reference: '+reference;
}
$('depositForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const statusEl=$('depositStatus');
  if(!state.token){statusEl.textContent='Please sign in before making a deposit.';return;}
  const phone=$('depositPhone').value.trim();
  const amount=Number($('depositAmount').value);
  if(!Number.isFinite(amount)||amount<1||amount>100000){statusEl.textContent='Enter a valid deposit amount between KES 1 and KES 100,000.';return;}
  $('depositSubmit').disabled=true;
  statusEl.textContent='Requesting M-Pesa STK push…';
  try{
    const result=await api('/payments/deposit',{method:'POST',body:JSON.stringify({phone,amount})});
    statusEl.textContent=(result.message||'STK request sent.')+' Reference: '+result.reference;
    if(result.status==='completed'){await loadWallet();statusEl.textContent='Deposit confirmed. Your wallet has been updated.';}
    else if(result.reference){pollDeposit(result.reference);}
  }catch(err){statusEl.textContent=err.message;}
  finally{$('depositSubmit').disabled=false;}
});

$('walletBtn').addEventListener('click',openWallet);$('closeWallet').addEventListener('click',()=>$('walletModal').hidden=true);$('refreshWallet').addEventListener('click',loadWallet);$('walletModal').addEventListener('click',e=>{if(e.target===$('walletModal'))$('walletModal').hidden=true;});$('accountBtn').addEventListener('click',()=>{if(state.user){if(confirm('Sign out of your account?')){state.socket?.disconnect();localStorage.removeItem('ak_token');state.token=null;state.user=null;state.bets={};updateAccount();location.reload();}}else showAuth('login');});$('createAccount').addEventListener('click',()=>showAuth('register'));$('closeModal').addEventListener('click',()=>$('authModal').hidden=true);$('authModal').addEventListener('click',e=>{if(e.target===$('authModal'))$('authModal').hidden=true;});document.querySelectorAll('.auth-tabs button').forEach(b=>b.addEventListener('click',()=>showAuth(b.dataset.mode)));
$('authForm').addEventListener('submit',async e=>{e.preventDefault();$('authError').textContent='';$('authSubmit').disabled=true;try{const mode=state.authMode;const payload={email:$('authEmail').value,password:$('authPassword').value};if(mode==='register')payload.name=$('authName').value;const d=await api('/auth/'+mode,{method:'POST',body:JSON.stringify(payload)});state.token=d.token;state.user=d.user;localStorage.setItem('ak_token',d.token);$('authModal').hidden=true;updateAccount();connectSocket();loadHistory();loadWallet();}catch(err){$('authError').textContent=err.message;}finally{$('authSubmit').disabled=false;}});
$('soundBtn').addEventListener('click',()=>{state.sound=!state.sound;$('soundBtn').textContent=state.sound?'♫':'♪';$('soundBtn').title=state.sound?'Sound enabled (visual demo)':'Sound off';});$('year').textContent=new Date().getFullYear();
(async()=>{await loadMe();connectSocket();loadHistory();if(state.user){loadWallet();}else{$('phaseLabel').textContent='CONNECTING TO GAME';$('stageMessage').textContent='WATCH THE FLIGHT';$('countdown').textContent='LIVE DEMO ROUND';$('betBtn1').disabled=true;$('betBtn2').disabled=true;}})();

loadPaymentMode();
