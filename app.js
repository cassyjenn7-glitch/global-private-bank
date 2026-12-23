(() => {
  const cfg = window.GPB_CONFIG || {};
  const $ = id => document.getElementById(id);
  const say = (id, text, error=false) => { const el=$(id); if(el){el.textContent=text;el.classList.toggle('error',!!error);} };
  $('year').textContent = new Date().getFullYear();
  if (!window.supabase || !cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes('YOUR-PROJECT') || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes('YOUR-SUPABASE')) {
    say('auth-message','Add your Supabase project URL and anon public key to config.js before signing in.',true);
    return;
  }
  const client = window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
  let currentUser = null, currentProfile = null, currentAccount = null;
  const money = (n,c) => new Intl.NumberFormat(undefined,{style:'currency',currency:c||'USD'}).format(Number(n||0));
  function showApp(on){$('auth-view').classList.toggle('hidden',on);$('app-view').classList.toggle('hidden',!on);$('logout').classList.toggle('hidden',!on);}
  async function refresh(){
    const {data:profile,error:pErr}=await client.from('profiles').select('*').eq('id',currentUser.id).single();
    if(pErr){say('global-message','Could not load profile: '+pErr.message,true);return;}
    currentProfile=profile; $('welcome').textContent='Welcome, '+(profile.full_name||'Customer');
    $('admin-panel').classList.toggle('hidden',profile.role!=='admin');
    const {data:accounts,error:aErr}=await client.from('accounts').select('*').order('created_at',{ascending:false});
    if(aErr){say('global-message','Could not load account: '+aErr.message,true);return;}
    currentAccount=accounts && accounts[0] || null;
    if(currentAccount){
      $('account-number').textContent=currentAccount.account_ref;
      $('account-status').textContent=currentAccount.status;
      const {data:ledger}=await client.from('ledger_entries').select('*').eq('account_id',currentAccount.id).order('created_at',{ascending:false}).limit(15);
      let total=0; (ledger||[]).forEach(x=>{total += Number(x.direction==='credit'?x.amount:-x.amount);});
      $('balance').textContent=money(total,currentAccount.currency);
      $('ledger-list').innerHTML=(ledger||[]).length ? (ledger||[]).map(x=>`<div class="activity-row"><div>${escapeHtml(x.description)}<small>${new Date(x.created_at).toLocaleString()} · ${escapeHtml(x.entry_type)}</small></div><b>${x.direction==='credit'?'+':'−'}${money(x.amount,x.currency)}</b></div>`).join('') : '<div class="empty">No ledger activity recorded.</div>';
    } else {
      $('account-number').textContent='Not assigned';$('account-status').textContent='—';$('balance').textContent=money(0,'USD');
      $('ledger-list').textContent='No account has been assigned yet.';
    }
    const {data:reqs}=await client.from('transfer_requests').select('*').order('created_at',{ascending:false}).limit(10);
    $('transfer-list').innerHTML=(reqs||[]).length ? reqs.map(x=>`<div class="activity-row"><div>${escapeHtml(x.beneficiary_name)}<small>${new Date(x.created_at).toLocaleString()}</small></div><span class="pill">${escapeHtml(x.status)}</span></div>`).join('') : '<div class="empty">No transfer requests.</div>';
    if(profile.role==='admin') await loadAdmin();
  }
  function escapeHtml(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  async function loadAdmin(){
    const {data:accounts,error}=await client.from('admin_account_directory').select('*').order('created_at',{ascending:false});
    if(error){$('customer-list').textContent='Could not load accounts: '+error.message;return;}
    $('credit-account').innerHTML='<option value="">Choose an account</option>'+(accounts||[]).map(a=>`<option value="${a.account_id}">${escapeHtml(a.full_name)} · ${escapeHtml(a.account_ref)}</option>`).join('');
    $('customer-list').innerHTML=(accounts||[]).length?(accounts||[]).map(a=>`<div class="activity-row"><div>${escapeHtml(a.full_name)}<small>${escapeHtml(a.email||'')} · ${escapeHtml(a.account_ref)}</small></div><span class="pill">${escapeHtml(a.status)}</span></div>`).join(''):'<div class="empty">No customer accounts yet.</div>';
  }
  async function sessionChanged(session){
    currentUser=session?.user||null;
    if(!currentUser){showApp(false);$('session-label').textContent='Secure account portal';return;}
    $('session-label').textContent=currentUser.email||'Signed in';showApp(true);await refresh();
  }
  $('login-form').addEventListener('submit',async e=>{
    e.preventDefault();say('auth-message','Signing in…');
    const {data,error}=await client.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});
    if(error){say('auth-message',error.message,true);return;} await sessionChanged(data.session);
  });
  $('logout').addEventListener('click',async()=>{await client.auth.signOut();await sessionChanged(null);});
  $('transfer-form').addEventListener('submit',async e=>{
    e.preventDefault();if(!currentAccount){say('transfer-message','No account is assigned to this login.',true);return;}
    const amount=Number($('transfer-amount').value);if(!Number.isFinite(amount)||amount<=0){say('transfer-message','Enter a valid amount.',true);return;}
    const payload={account_id:currentAccount.id,beneficiary_name:$('beneficiary').value.trim(),beneficiary_reference:$('beneficiary-ref').value.trim(),amount,currency:$('currency').value,note:$('transfer-note').value.trim()};
    const {error}=await client.from('transfer_requests').insert(payload);
    if(error){say('transfer-message',error.message,true);return;}
    say('transfer-message','Request submitted for review. No funds have been transferred.');$('transfer-form').reset();await refresh();
  });
  $('create-customer-form').addEventListener('submit',async e=>{
    e.preventDefault();say('create-message','Creating customer…');
    const {data:{session}}=await client.auth.getSession();
    const {data,error}=await client.functions.invoke('admin-create-customer',{body:{email:$('new-email').value.trim(),password:$('new-password').value,full_name:$('new-name').value.trim()}});
    if(error){say('create-message',error.message,true);return;}
    say('create-message','Customer created. Ask them to sign in and change their password securely.');
    $('create-customer-form').reset();await loadAdmin();
  });
  $('credit-form').addEventListener('submit',async e=>{
    e.preventDefault();say('credit-message','Recording simulated credit…');
    
const { data, error } = await client.rpc('admin_add_simulated_credit', {
  p_account_id: $('credit-account').value,
  p_amount: Number($('credit-amount').value),
  p_currency: $('credit-currency').value,
  p_description: $('credit-note').value.trim()
});

if (error) {
  say('credit-message', error.message, true);
  return;
}

if (!data || !data.success) {
  say('credit-message', 'Simulated credit could not be recorded.', true);
  return;
}

say(
  'credit-message',
  'Simulated credit recorded successfully. This is not real money and cannot be withdrawn.'
);

$('credit-form').reset();
await refresh();

  client.auth.onAuthStateChange((_event,session)=>{setTimeout(()=>sessionChanged(session),0);});
  client.auth.getSession().then(({data})=>sessionChanged(data.session));
})();
