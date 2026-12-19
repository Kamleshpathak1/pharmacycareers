(() => {
 const cfg=window.PC_CONFIG||{};
 const ready=cfg.SUPABASE_URL&&!cfg.SUPABASE_URL.includes('PASTE_')&&cfg.SUPABASE_PUBLISHABLE_KEY&&!cfg.SUPABASE_PUBLISHABLE_KEY.includes('PASTE_');
 const $=id=>document.getElementById(id);
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 if(!window.supabase||!ready){$('loginStatus').textContent='Supabase configuration is missing. Check the existing /config.js values.';return}
 const db=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY);
 let adminUser=null;

 async function isAdmin(){
  const {data:{user},error}=await db.auth.getUser();
  if(error||!user)return false;
  const {data,error:e}=await db.from('admin_users').select('user_id').eq('user_id',user.id).maybeSingle();
  if(e||!data){await db.auth.signOut();return false}
  adminUser=user;
  return true;
 }

 async function showDashboard(){
  if(!await isAdmin()){
   $('dashboard').classList.add('hidden');
   $('loginCard').classList.remove('hidden');
   return;
  }
  $('loginCard').classList.add('hidden');
  $('dashboard').classList.remove('hidden');
  $('welcome').textContent='Signed in as '+adminUser.email;
  await loadJobs();
 }

 $('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const f=new FormData(e.currentTarget);
  $('loginStatus').textContent='Signing in…';
  const {error}=await db.auth.signInWithPassword({email:f.get('email'),password:f.get('password')});
  if(error){
   $('loginStatus').textContent='Sign-in failed. Check your credentials.';
   return;
  }
  if(!await isAdmin()){
   $('loginStatus').textContent='This account is not authorised as an administrator.';
   return;
  }
  await showDashboard();
 });

 $('signOut').addEventListener('click',async()=>{
  await db.auth.signOut();
  adminUser=null;
  $('dashboard').classList.add('hidden');
  $('loginCard').classList.remove('hidden');
  $('loginStatus').textContent='You have signed out.';
 });

 function validHttps(v){
  try{return new URL(v).protocol==='https:'}catch{return false}
 }

 $('jobForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!await isAdmin()){
   $('formStatus').textContent='Admin session expired. Please sign in again.';
   return;
  }
  const d=Object.fromEntries(new FormData(e.currentTarget).entries());
  if(!validHttps(d.source_url)||!validHttps(d.application_url)){
   $('formStatus').textContent='Both source and application links must use HTTPS.';
   return;
  }
  const payload={
   job_title:d.job_title.trim(),
   company_name:d.company_name.trim(),
   category:d.category,
   location:d.location.trim(),
   qualification:d.qualification.trim(),
   experience:d.experience.trim(),
   employment_type:d.employment_type,
   work_mode:d.work_mode,
   description:d.description.trim(),
   application_deadline:d.application_deadline||null,
   application_url:d.application_url.trim(),
   status:'approved',
   employer_verified:false,
   listing_type:'external',
   source_url:d.source_url.trim()
  };
  $('publishBtn').disabled=true;
  $('formStatus').textContent='Publishing…';
  const {error}=await db.from('jobs').insert(payload);
  $('publishBtn').disabled=false;
  if(error){
   console.error(error);
   $('formStatus').textContent='Could not publish. Confirm the database migration has been applied and review the Supabase error in the browser console.';
   return;
  }
  e.currentTarget.reset();
  $('formStatus').textContent='Published successfully. The vacancy is now eligible to appear in Explore Jobs.';
  await loadJobs();
 });

 async function loadJobs(){
  const {data,error}=await db.from('jobs').select('id,job_title,company_name,location,status,listing_type,created_at').order('created_at',{ascending:false}).limit(100);
  if(error){
   $('jobsRows').innerHTML='<tr><td colspan="5">Unable to load jobs. Check table access and RLS.</td></tr>';
   console.error(error);
   return;
  }
  if(!data?.length){
   $('jobsRows').innerHTML='<tr><td colspan="5">No job records found.</td></tr>';
   return;
  }
  $('jobsRows').innerHTML=data.map(j=>`<tr><td><strong>${esc(j.job_title)}</strong><br>${esc(j.company_name)}</td><td><span class="tag">${esc(j.listing_type||'direct')}</span></td><td>${esc(j.status)}</td><td>${esc(j.location)}</td><td><button class="danger" data-id="${esc(j.id)}">Delete</button></td></tr>`).join('');
  $('jobsRows').querySelectorAll('button[data-id]').forEach(b=>b.addEventListener('click',async()=>{
   if(!confirm('Delete this job listing?'))return;
   const {error}=await db.from('jobs').delete().eq('id',b.dataset.id);
   if(error){alert('Delete failed.');console.error(error)}
   else await loadJobs();
  }));
 }

 $('refresh').addEventListener('click',loadJobs);
 $('resetBtn').addEventListener('click',()=>$('formStatus').textContent='');
 db.auth.getSession().then(({data})=>{if(data.session)showDashboard()});
})();
