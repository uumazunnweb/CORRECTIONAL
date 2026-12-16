require('dotenv').config();
const express=require('express');const cors=require('cors');const helmet=require('helmet');const compression=require('compression');const rateLimit=require('express-rate-limit');const morgan=require('morgan');
const {Pool,types}=require('pg');types.setTypeParser(1082,v=>v);types.setTypeParser(1700,v=>parseFloat(v));const bcrypt=require('bcryptjs');const jwt=require('jsonwebtoken');
const app=express();const PORT=process.env.PORT||10000;
if(process.env.NODE_ENV==='production'&&(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32))throw new Error('JWT_SECRET must be at least 32 characters in production');
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DB_SSL==='true'?{rejectUnauthorized:false}:undefined,max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:10000});
const allowedOrigins=(process.env.FRONTEND_ORIGIN||'').split(',').map(x=>x.trim()).filter(Boolean);
if(process.env.NODE_ENV==='production'&&allowedOrigins.length===0)throw new Error('Set FRONTEND_ORIGIN to the website origin(s)');
app.set('trust proxy',1);app.use(helmet());app.use(compression());
app.use(cors({origin:(o,cb)=>{if(!o||allowedOrigins.length===0||allowedOrigins.includes(o))return cb(null,true);cb(new Error('Origin not allowed by CORS'))}}));
app.use(express.json({limit:'1mb'}));app.use(morgan('combined'));app.use('/api/',rateLimit({windowMs:15*60*1000,limit:400,standardHeaders:true,legacyHeaders:false}));
const JWT_SECRET=process.env.JWT_SECRET||'development-only-change-this-secret-please';
const ANNUAL_DUES=Number(process.env.ANNUAL_DUES||0);
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const fail=(status,msg)=>Object.assign(new Error(msg),{status});
async function audit(req,action,resource,recordId,details={}){try{await pool.query('INSERT INTO audit_logs(user_id,action,resource,record_id,ip_address,details) VALUES($1,$2,$3,$4,$5,$6)',[req.user?.id||null,action,resource,recordId||null,req.ip,details])}catch(e){console.error('audit',e.message)}}
function auth(req,res,next){const h=req.headers.authorization||'';const t=h.startsWith('Bearer ')?h.slice(7):'';if(!t)return res.status(401).json({error:'Authentication required'});try{req.user=jwt.verify(t,JWT_SECRET);next()}catch{return res.status(401).json({error:'Invalid or expired session'})}}
async function loadCtx(req){if(req.ctx)return req.ctx;const {rows}=await pool.query('SELECT u.id,u.active,u.member_id,ro.role_key,ro.permissions FROM users u LEFT JOIN roles ro ON ro.id=u.role_id WHERE u.id=$1',[req.user.id]);req.ctx=rows[0]||null;return req.ctx}
function permit(permission){return asyncRoute(async(req,res,next)=>{const c=await loadCtx(req);if(!c||!c.active)return res.status(403).json({error:'Account inactive'});const p=c.permissions||[];const need=[].concat(permission);if(!p.includes('*')&&!need.some(x=>p.includes(x)))return res.status(403).json({error:'Permission denied'});next()})}
const requireMember=asyncRoute(async(req,res,next)=>{const c=await loadCtx(req);if(!c||!c.active)return res.status(403).json({error:'Account inactive'});if(c.role_key!=='member'||!c.member_id)return res.status(403).json({error:'Permission denied'});next()});
const denyMember=asyncRoute(async(req,res,next)=>{const c=await loadCtx(req);if(!c||!c.active)return res.status(403).json({error:'Account inactive'});if(c.role_key==='member')return res.status(403).json({error:'Permission denied'});next()});
const nextNumber=async(client,key,prefix,pad=4)=>{const r=await client.query('INSERT INTO counters(counter_key,last_value) VALUES($1,1) ON CONFLICT(counter_key) DO UPDATE SET last_value=counters.last_value+1 RETURNING last_value',[key]);return `${prefix}-${String(r.rows[0].last_value).padStart(pad,'0')}`};
const userOut=u=>({id:u.id,email:u.email,fullName:u.full_name||u.email,role:u.role_key,roleName:u.role_name,permissions:u.permissions,mustChangePassword:u.must_change_password,memberId:u.member_id});
const USER_SQL='SELECT u.id,u.email,u.password_hash,u.active,u.must_change_password,u.member_id,COALESCE(m.full_name,u.display_name) AS full_name,ro.role_key,ro.name AS role_name,ro.permissions FROM users u LEFT JOIN members m ON m.id=u.member_id LEFT JOIN roles ro ON ro.id=u.role_id';

app.get('/api/health',asyncRoute(async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'UMAZUNN INCLUSION API',database:'connected',time:new Date().toISOString()})}));
app.post('/api/auth/bootstrap',rateLimit({windowMs:60*60*1000,limit:5}),asyncRoute(async(req,res)=>{
 if(!process.env.BOOTSTRAP_ADMIN_SECRET||req.body.bootstrapSecret!==process.env.BOOTSTRAP_ADMIN_SECRET)return res.status(403).json({error:'Invalid bootstrap secret'});
 const {email,password,fullName}=req.body;if(!email||!password||password.length<12||!fullName)return res.status(400).json({error:'Full name, email and password (minimum 12 characters) are required'});
 const c=await pool.connect();try{await c.query('BEGIN');const n=await c.query('SELECT count(*)::int AS n FROM users');if(n.rows[0].n>0){await c.query('ROLLBACK');return res.status(409).json({error:'Bootstrap already completed'})}
  const role=await c.query("SELECT id FROM roles WHERE role_key='admin'");if(!role.rows[0]){await c.query('ROLLBACK');return res.status(500).json({error:'Roles are missing. Run schema.sql in Supabase first.'})}
  const u=await c.query('INSERT INTO users(display_name,email,password_hash,role_id,active,must_change_password) VALUES($1,$2,$3,$4,true,false) RETURNING id,email',[fullName,email.toLowerCase(),await bcrypt.hash(password,12),role.rows[0].id]);await c.query('COMMIT');res.status(201).json({message:'Initial administrator created. Sign in now.',user:u.rows[0]})}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}));
app.post('/api/auth/login',rateLimit({windowMs:15*60*1000,limit:25}),asyncRoute(async(req,res)=>{
 const {email,password}=req.body||{};if(!email||!password)return res.status(400).json({error:'Email (or member number) and password are required'});
 const r=await pool.query(USER_SQL+' WHERE lower(u.email)=lower($1) OR u.member_id IN (SELECT id FROM members WHERE upper(member_no)=upper($1))',[String(email).trim()]);
 const u=r.rows[0];if(!u||!u.active||!(await bcrypt.compare(String(password),u.password_hash)))return res.status(401).json({error:'Invalid login details'});
 await pool.query('UPDATE users SET last_login_at=now() WHERE id=$1',[u.id]);
 const token=jwt.sign({id:u.id,email:u.email,role:u.role_key},JWT_SECRET,{expiresIn:process.env.JWT_EXPIRES_IN||'8h',issuer:'umazunn-inclusion'});req.user={id:u.id};await audit(req,'login','auth',u.id);res.json({token,user:userOut(u)})}));
app.get('/api/auth/me',auth,asyncRoute(async(req,res)=>{const r=await pool.query(USER_SQL+' WHERE u.id=$1',[req.user.id]);if(!r.rows[0])return res.status(404).json({error:'User not found'});res.json({user:userOut(r.rows[0])})}));
app.post('/api/auth/change-password',auth,asyncRoute(async(req,res)=>{
 const {currentPassword,newPassword}=req.body||{};const rk=(await loadCtx(req))?.role_key;const min=rk==='member'?8:12;
 if(!newPassword||newPassword.length<min)return res.status(400).json({error:`New password must contain at least ${min} characters`});
 const r=await pool.query('SELECT password_hash FROM users WHERE id=$1',[req.user.id]);if(!r.rows[0]||!(await bcrypt.compare(currentPassword||'',r.rows[0].password_hash)))return res.status(400).json({error:'Current password is incorrect'});
 await pool.query('UPDATE users SET password_hash=$1,must_change_password=false WHERE id=$2',[await bcrypt.hash(newPassword,12),req.user.id]);res.json({message:'Password updated'})}));

// ---------- staff user management ----------
app.get('/api/users',auth,permit('users'),asyncRoute(async(req,res)=>{const r=await pool.query("SELECT u.id,u.email,u.active,u.must_change_password,u.created_at,COALESCE(m.full_name,u.display_name) AS full_name,ro.role_key,ro.name AS role_name FROM users u LEFT JOIN members m ON m.id=u.member_id LEFT JOIN roles ro ON ro.id=u.role_id WHERE ro.role_key IS DISTINCT FROM 'member' ORDER BY u.created_at DESC");res.json({data:r.rows})}));
app.get('/api/roles',auth,permit('users'),asyncRoute(async(req,res)=>{const r=await pool.query("SELECT role_key,name FROM roles WHERE role_key<>'member' ORDER BY name");res.json({data:r.rows})}));
app.post('/api/users',auth,permit('users'),asyncRoute(async(req,res)=>{
 const {email,password,role_key,fullName}=req.body||{};if(!email||!password||password.length<12||!role_key||!fullName)return res.status(400).json({error:'Full name, email, role and password (minimum 12 characters) are required'});
 if(role_key==='member')return res.status(400).json({error:'Member logins are created from the Members page (Create login button).'});
 const role=await pool.query('SELECT id FROM roles WHERE role_key=$1',[role_key]);if(!role.rows[0])return res.status(400).json({error:'Unknown role'});
 const r=await pool.query('INSERT INTO users(display_name,email,password_hash,role_id,active,must_change_password) VALUES($1,$2,$3,$4,true,true) RETURNING id,email,active,created_at',[fullName,String(email).toLowerCase(),await bcrypt.hash(password,12),role.rows[0].id]);await audit(req,'create','users',r.rows[0].id);res.status(201).json({data:r.rows[0]})}));
app.patch('/api/users/:id/status',auth,permit('users'),asyncRoute(async(req,res)=>{if(req.params.id===req.user.id&&!req.body.active)return res.status(400).json({error:'You cannot disable your own account'});const r=await pool.query('UPDATE users SET active=$1 WHERE id=$2 RETURNING id,email,active',[!!req.body.active,req.params.id]);if(!r.rows[0])return res.status(404).json({error:'User not found'});await audit(req,'status_change','users',req.params.id,{active:!!req.body.active});res.json({data:r.rows[0]})}));

// ---------- generic resources ----------
const R={
 members:{perm:'members',search:['full_name','member_no','phone','email','lga','disability_type'],no:['member_no','UIN','members',4],order:'created_at',fields:['full_name','gender','date_of_birth','phone','alternate_phone','email','address','state','lga','community','disability_type','disability_detail','severity','cause','assistive_devices','communication_needs','health_notes','education_level','occupation','employment_status','skills','income_band','guardian_name','guardian_relationship','guardian_phone','emergency_contact','membership_status','joined_at','notes']},
 support_requests:{perm:'support',search:['request_no','category','description','status'],no:['request_no','SUP','support',5],order:'created_at',fields:['member_id','category','description','urgency','amount_requested','amount_approved','status','decision_note']},
 devices:{perm:'devices',search:['device_no','name','device_type'],no:['device_no','DEV','devices',4],order:'created_at',fields:['name','device_type','quantity','reorder_level','condition','notes']},
 device_issues:{perm:'devices',search:['status','notes'],order:'issued_at',fields:['device_id','member_id','support_request_id','quantity','status','notes']},
 empowerment:{perm:'empowerment',search:['kind','title','provider','status'],order:'created_at',fields:['member_id','kind','title','provider','amount','started_at','ended_at','status','notes']},
 programs:{perm:'programs',search:['program_no','title','program_type','location'],no:['program_no','PRG','programs',4],order:'starts_at',fields:['title','program_type','description','location','starts_at','ends_at','capacity','accessibility_notes','status']},
 program_registrations:{perm:'programs',search:['id'],order:'created_at',fields:['program_id','member_id','attended']},
 volunteers:{perm:'volunteers',search:['full_name','volunteer_no','phone','role','skills'],no:['volunteer_no','VOL','volunteers',4],order:'created_at',fields:['full_name','role','phone','email','address','skills','availability','member_id','status']},
 transactions:{perm:'finance',search:['txn_no','category','party_name','reference','description'],no:['txn_no','TXN','transactions',5],order:'txn_date',fields:['txn_type','category','member_id','party_name','amount','method','reference','txn_date','description']},
 announcements:{perm:'announcements',search:['title','body'],order:'created_at',fields:['title','body','audience','published']}
};
const STATUS_DECIDED=['approved','declined','fulfilled'];
const DEVICE_STATUS=['issued','returned'];
for(const [key,cfg] of Object.entries(R)){
 const t=key;
 app.get(`/api/${key}`,auth,permit(cfg.perm),asyncRoute(async(req,res)=>{
  const page=Math.max(1,parseInt(req.query.page)||1),limit=Math.min(100,Math.max(1,parseInt(req.query.limit)||25)),offset=(page-1)*limit;const q=(req.query.q||'').trim();
  const conds=[],params=[];if(q){params.push(`%${q}%`);conds.push('('+cfg.search.map(f=>`CAST(${t}.${f} AS TEXT) ILIKE $1`).join(' OR ')+')')}
  for(const f of ['member_id','program_id','status','disability_type','category'])if(req.query[f]&&cfg.fields.includes(f)){params.push(req.query[f]);conds.push(`${t}.${f}=$${params.length}`)}
  const where=conds.length?'WHERE '+conds.join(' AND '):'';
  const total=(await pool.query(`SELECT count(*)::int AS n FROM ${t} ${where}`,params)).rows[0].n;
  const data=await pool.query(`SELECT * FROM ${t} ${where} ORDER BY ${t}.${cfg.order} DESC LIMIT $${params.length+1} OFFSET $${params.length+2}`,[...params,limit,offset]);
  res.json({data:data.rows,pagination:{page,limit,total,pages:Math.ceil(total/limit)}})}));
 app.get(`/api/${key}/:id`,auth,permit(cfg.perm),asyncRoute(async(req,res)=>{const r=await pool.query(`SELECT * FROM ${t} WHERE id=$1`,[req.params.id]);if(!r.rows[0])return res.status(404).json({error:'Record not found'});res.json({data:r.rows[0]})}));
 app.post(`/api/${key}`,auth,permit(cfg.perm),asyncRoute(async(req,res)=>{
  const body={...(req.body||{})};const client=await pool.connect();
  try{await client.query('BEGIN');
   if(t==='members'&&!body.full_name)throw fail(400,'Full name is required');
   if(t==='support_requests'&&(!body.member_id||!body.category||!body.description))throw fail(400,'Member, category and description are required');
   if(t==='device_issues'){const q=Number(body.quantity||1);const d=await client.query('UPDATE devices SET quantity=quantity-$1 WHERE id=$2 AND quantity>=$1 RETURNING id',[q,body.device_id]);if(!d.rows[0])throw fail(400,'Not enough of this device in stock');body.status='issued'}
   if(t==='program_registrations'){const p=(await client.query('SELECT capacity,(SELECT count(*)::int FROM program_registrations WHERE program_id=$1) AS n FROM programs WHERE id=$1',[body.program_id])).rows[0];if(!p)throw fail(400,'Program not found');if(p.capacity&&p.n>=p.capacity)throw fail(409,'This program is full')}
   const cols=cfg.fields.filter(f=>body[f]!==undefined&&body[f]!=='');const vals=cols.map(f=>body[f]);
   if(cfg.no){cols.push(cfg.no[0]);vals.push(await nextNumber(client,cfg.no[2],cfg.no[1],cfg.no[3]))}
   if(t==='support_requests'&&STATUS_DECIDED.includes(body.status)){cols.push('decided_at');vals.push(new Date())}
   if(!cols.length)throw fail(400,'No fields supplied');
   const r=await client.query(`INSERT INTO ${t}(${cols.join(',')}) VALUES(${cols.map((_,i)=>'$'+(i+1)).join(',')}) RETURNING *`,vals);
   await client.query('COMMIT');await audit(req,'create',t,r.rows[0].id);res.status(201).json({data:r.rows[0]})}
  catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}}));
 app.patch(`/api/${key}/:id`,auth,permit(cfg.perm),asyncRoute(async(req,res)=>{
  const body={...(req.body||{})};const keys=cfg.fields.filter(f=>body[f]!==undefined);if(!keys.length)throw fail(400,'No editable fields supplied');
  const client=await pool.connect();
  try{await client.query('BEGIN');
   const old=(await client.query(`SELECT * FROM ${t} WHERE id=$1 FOR UPDATE`,[req.params.id])).rows[0];if(!old)throw fail(404,'Record not found');
   const sets=[],vals=[];for(const k of keys){vals.push(body[k]===''?null:body[k]);sets.push(`${k}=$${vals.length}`)}
   if(t==='members'||false)sets.push('updated_at=now()');
   if(t==='support_requests'&&body.status&&body.status!==old.status){if(STATUS_DECIDED.includes(body.status)&&!old.decided_at)sets.push('decided_at=now()')}
   if(t==='device_issues'){if(body.status&&!DEVICE_STATUS.includes(body.status))throw fail(400,'Invalid status');if(body.status==='returned'&&old.status==='issued'){await client.query('UPDATE devices SET quantity=quantity+$1 WHERE id=$2',[old.quantity,old.device_id]);sets.push('returned_at=now()')}else if(body.status==='issued'&&old.status==='returned')throw fail(400,'A returned device cannot be set back to issued; issue it again.');const lock=keys.filter(k=>['device_id','quantity'].includes(k));if(lock.length)throw fail(400,'Device and quantity cannot be changed. Return it and issue again.')}
   vals.push(req.params.id);const r=await client.query(`UPDATE ${t} SET ${sets.join(',')} WHERE id=$${vals.length} RETURNING *`,vals);
   await client.query('COMMIT');await audit(req,'update',t,req.params.id);res.json({data:r.rows[0]})}
  catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}}));
}

// ---------- lookups, member account, dashboard ----------
const LOOK={members:"SELECT id,member_no,full_name FROM members ORDER BY full_name LIMIT 1000",devices:'SELECT id,device_no,name,quantity FROM devices ORDER BY name LIMIT 500',programs:"SELECT id,program_no,title,starts_at FROM programs ORDER BY starts_at DESC LIMIT 300",support_requests:"SELECT s.id,s.request_no,s.category,m.full_name FROM support_requests s JOIN members m ON m.id=s.member_id ORDER BY s.created_at DESC LIMIT 300"};
app.get('/api/lookups/:name',auth,denyMember,asyncRoute(async(req,res)=>{const q=LOOK[req.params.name];if(!q)return res.status(404).json({error:'Unknown list'});res.json({data:(await pool.query(q)).rows})}));
app.post('/api/members/:id/account',auth,permit('member_accounts'),asyncRoute(async(req,res)=>{
 const m=(await pool.query('SELECT id,member_no,full_name,phone FROM members WHERE id=$1',[req.params.id])).rows[0];if(!m)return res.status(404).json({error:'Member not found'});
 const pwd=String(m.phone||'').replace(/\D/g,'');if(pwd.length<6)return res.status(400).json({error:'Add the member phone number first (at least 6 digits). The first password is the phone number.'});
 const role=(await pool.query("SELECT id FROM roles WHERE role_key='member'")).rows[0];if(!role)return res.status(500).json({error:'Member role is missing. Run schema.sql again.'});
 const hash=await bcrypt.hash(pwd,10);const ex=(await pool.query('SELECT id FROM users WHERE member_id=$1',[m.id])).rows[0];
 if(ex)await pool.query('UPDATE users SET password_hash=$1,must_change_password=true,active=true WHERE id=$2',[hash,ex.id]);
 else await pool.query('INSERT INTO users(display_name,email,password_hash,role_id,member_id,active,must_change_password) VALUES($1,$2,$3,$4,$5,true,true)',[m.full_name,`${m.member_no.toLowerCase()}@members.umazunn.local`,hash,role.id,m.id]);
 await audit(req,ex?'reset_member_login':'create_member_login','users',m.id);res.status(201).json({data:{login:m.member_no,initialPassword:pwd,fullName:m.full_name,created:!ex}})}));

app.get('/api/dashboard/summary',auth,permit('dashboard'),asyncRoute(async(req,res)=>{
 const ctx=await loadCtx(req);const all=(ctx.permissions||[]).includes('*');const has=p=>all||(ctx.permissions||[]).includes(p);const q=async(sql,p=[])=>(await pool.query(sql,p)).rows;
 const out={};
 out.members=(await q("SELECT count(*)::int AS total,count(*) FILTER (WHERE membership_status='active')::int AS active,count(*) FILTER (WHERE membership_status='pending')::int AS pending,count(*) FILTER (WHERE created_at>now()-interval '30 days')::int AS new30 FROM members"))[0];
 out.byDisability=await q("SELECT disability_type AS label,count(*)::int AS n FROM members GROUP BY 1 ORDER BY n DESC");
 out.byGender=await q("SELECT COALESCE(gender,'Not stated') AS label,count(*)::int AS n FROM members GROUP BY 1 ORDER BY n DESC");
 out.byLga=await q("SELECT COALESCE(NULLIF(lga,''),'Not stated') AS label,count(*)::int AS n FROM members GROUP BY 1 ORDER BY n DESC LIMIT 8");
 out.bySeverity=await q("SELECT COALESCE(severity,'Not stated') AS label,count(*)::int AS n FROM members GROUP BY 1 ORDER BY n DESC");
 out.byEmployment=await q("SELECT COALESCE(NULLIF(employment_status,''),'Not stated') AS label,count(*)::int AS n FROM members GROUP BY 1 ORDER BY n DESC");
 if(has('support')){out.support=await q("SELECT status AS label,count(*)::int AS n FROM support_requests GROUP BY 1 ORDER BY n DESC");out.urgent=await q("SELECT s.id,s.request_no,s.category,s.urgency,s.status,s.created_at,m.full_name,m.member_no FROM support_requests s JOIN members m ON m.id=s.member_id WHERE s.status IN ('submitted','under_review') ORDER BY (s.urgency='urgent') DESC,s.created_at LIMIT 8")}
 if(has('devices'))out.lowDevices=await q('SELECT id,device_no,name,quantity,reorder_level FROM devices WHERE quantity<=reorder_level ORDER BY quantity LIMIT 8');
 if(has('programs')){out.upcoming=await q("SELECT p.id,p.program_no,p.title,p.starts_at,p.location,p.capacity,(SELECT count(*)::int FROM program_registrations r WHERE r.program_id=p.id) AS registered FROM programs p WHERE p.starts_at>=now() AND p.status='open' ORDER BY p.starts_at LIMIT 5");out.volunteers=(await q("SELECT count(*)::int AS n FROM volunteers WHERE status='active'"))[0].n}
 if(has('finance')){out.finance=(await q("SELECT COALESCE(sum(amount) FILTER (WHERE txn_type='income'),0)::float AS income,COALESCE(sum(amount) FILTER (WHERE txn_type='expense'),0)::float AS expense FROM transactions WHERE txn_date>=date_trunc('year',CURRENT_DATE)"))[0];out.dues=(await q("SELECT count(DISTINCT member_id)::int AS paid FROM transactions WHERE category='Membership dues' AND txn_date>=date_trunc('year',CURRENT_DATE) AND member_id IS NOT NULL"))[0].paid}
 res.json({data:out})}));

// ---------- member portal ----------
const OPEN_STATES=['submitted','under_review'];
app.get('/api/me/member/dashboard',auth,requireMember,asyncRoute(async(req,res)=>{
 const mid=(await loadCtx(req)).member_id;const q=async(sql,p=[mid])=>(await pool.query(sql,p)).rows;
 const [m,support,programs,devices,emp,ann,dues]=await Promise.all([
  q('SELECT * FROM members WHERE id=$1'),
  q('SELECT id,request_no,category,description,urgency,amount_requested,amount_approved,status,decision_note,created_at,decided_at FROM support_requests WHERE member_id=$1 ORDER BY created_at DESC LIMIT 50'),
  q("SELECT p.id,p.program_no,p.title,p.program_type,p.description,p.location,p.starts_at,p.ends_at,p.capacity,p.accessibility_notes,(SELECT count(*)::int FROM program_registrations r WHERE r.program_id=p.id) AS registered,EXISTS(SELECT 1 FROM program_registrations r WHERE r.program_id=p.id AND r.member_id=$1) AS joined FROM programs p WHERE p.status='open' AND p.starts_at>=now()-interval '1 day' ORDER BY p.starts_at LIMIT 30"),
  q('SELECT di.id,d.name,di.quantity,di.status,di.issued_at,di.returned_at FROM device_issues di JOIN devices d ON d.id=di.device_id WHERE di.member_id=$1 ORDER BY di.issued_at DESC'),
  q('SELECT id,kind,title,provider,amount,started_at,ended_at,status FROM empowerment WHERE member_id=$1 ORDER BY created_at DESC'),
  q("SELECT id,title,body,created_at FROM announcements WHERE published AND audience IN ('all','members') ORDER BY created_at DESC LIMIT 15",[]),
  q("SELECT txn_no,amount::float AS amount,txn_date,method,reference FROM transactions WHERE member_id=$1 AND category='Membership dues' ORDER BY txn_date DESC LIMIT 20")]);
 const year=new Date().getFullYear();const paidYear=dues.filter(d=>new Date(d.txn_date).getFullYear()===year).reduce((a,d)=>a+d.amount,0);
 const {notes,health_notes,...member}=m[0];
 res.json({data:{member,support,programs,devices,empowerment:emp,announcements:ann,dues:{annual:ANNUAL_DUES,paidThisYear:paidYear,upToDate:ANNUAL_DUES>0?paidYear>=ANNUAL_DUES:paidYear>0,history:dues}}})}));
const PROFILE_FIELDS=['phone','alternate_phone','email','address','community','communication_needs','assistive_devices','guardian_name','guardian_relationship','guardian_phone','emergency_contact','skills','occupation','employment_status'];
app.patch('/api/me/member/profile',auth,requireMember,asyncRoute(async(req,res)=>{const mid=(await loadCtx(req)).member_id;const keys=PROFILE_FIELDS.filter(f=>req.body?.[f]!==undefined);if(!keys.length)throw fail(400,'Nothing to update');const r=await pool.query(`UPDATE members SET ${keys.map((k,i)=>`${k}=$${i+1}`).join(',')},updated_at=now() WHERE id=$${keys.length+1} RETURNING id`,[...keys.map(k=>String(req.body[k]).trim()||null),mid]);await audit(req,'member_update_profile','members',mid);res.json({data:r.rows[0]})}));
const CATEGORIES=['Assistive device','Medical / health','Education / school fees','Skills training','Start-up capital / business','Food / basic needs','Transport','Housing / rent','Legal / documents','Other'];
app.get('/api/me/member/categories',auth,requireMember,(req,res)=>res.json({data:CATEGORIES}));
app.post('/api/me/member/support',auth,requireMember,asyncRoute(async(req,res)=>{
 const mid=(await loadCtx(req)).member_id;const {category,description,urgency,amount_requested}=req.body||{};
 if(!CATEGORIES.includes(category))throw fail(400,'Choose the type of help you need');if(!description||String(description).trim().length<10)throw fail(400,'Please explain what you need (at least 10 letters)');
 if(amount_requested!==undefined&&amount_requested!==''&&(isNaN(Number(amount_requested))||Number(amount_requested)<0))throw fail(400,'Amount is not valid');
 const open=(await pool.query("SELECT count(*)::int AS n FROM support_requests WHERE member_id=$1 AND status IN ('submitted','under_review')",[mid])).rows[0].n;if(open>=5)throw fail(409,'You already have 5 requests waiting. Please wait for a decision.');
 const client=await pool.connect();try{await client.query('BEGIN');const no=await nextNumber(client,'support','SUP',5);const r=await client.query('INSERT INTO support_requests(request_no,member_id,category,description,urgency,amount_requested,submitted_by_member) VALUES($1,$2,$3,$4,$5,$6,true) RETURNING *',[no,mid,category,String(description).trim().slice(0,2000),urgency==='urgent'?'urgent':'normal',amount_requested===''||amount_requested===undefined?null:Number(amount_requested)]);await client.query('COMMIT');await audit(req,'member_support_request','support_requests',r.rows[0].id);res.status(201).json({data:r.rows[0]})}catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}}));
app.post('/api/me/member/support/:id/cancel',auth,requireMember,asyncRoute(async(req,res)=>{const mid=(await loadCtx(req)).member_id;const r=await pool.query("UPDATE support_requests SET status='cancelled',decided_at=now() WHERE id=$1 AND member_id=$2 AND status='submitted' RETURNING id",[req.params.id,mid]);if(!r.rows[0])throw fail(409,'Only a request that has not been opened yet can be cancelled');res.json({message:'Request cancelled'})}));
app.post('/api/me/member/programs/:id/join',auth,requireMember,asyncRoute(async(req,res)=>{
 const mid=(await loadCtx(req)).member_id;const client=await pool.connect();try{await client.query('BEGIN');
  const p=(await client.query("SELECT id,capacity,status,starts_at FROM programs WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0];if(!p||p.status!=='open')throw fail(400,'This program is not open');if(new Date(p.starts_at)<new Date(Date.now()-24*3600e3))throw fail(400,'This program has already taken place');
  const n=(await client.query('SELECT count(*)::int AS n FROM program_registrations WHERE program_id=$1',[p.id])).rows[0].n;if(p.capacity&&n>=p.capacity)throw fail(409,'Sorry, this program is full');
  await client.query('INSERT INTO program_registrations(program_id,member_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[p.id,mid]);await client.query('COMMIT');res.status(201).json({message:'You are registered'})}catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}}));
app.post('/api/me/member/programs/:id/leave',auth,requireMember,asyncRoute(async(req,res)=>{const mid=(await loadCtx(req)).member_id;await pool.query('DELETE FROM program_registrations WHERE program_id=$1 AND member_id=$2',[req.params.id,mid]);res.json({message:'Registration cancelled'})}));

app.use((req,res)=>res.status(404).json({error:'API endpoint not found'}));
app.use((err,req,res,next)=>{console.error(err);const pg={'22P02':'One of the values has the wrong format (choose records from the lists, and use valid dates).','22007':'A date or time value is not valid.','23503':'A selected record does not exist.','23502':'A required field is missing.','22001':'A value is too long.','23514':'A value is not allowed for this field.'};const status=err.status||(err.code==='23505'?409:(pg[err.code]?400:500));const msg=err.code==='23505'?'This record already exists (duplicate value).':(pg[err.code]||err.message);res.status(status).json({error:status===500?'Internal server error':msg,...(process.env.NODE_ENV!=='production'?{detail:err.message}:{})})});
(async()=>{
 if(process.env.RUN_SCHEMA==='true'){try{await pool.query(require('fs').readFileSync(require('path').join(__dirname,'../sql/schema.sql'),'utf8'));console.log('Database schema applied.')}catch(e){console.error('Schema error:',e.message)}}
 app.listen(PORT,()=>console.log(`UMAZUNN INCLUSION API listening on ${PORT}`));
})();
