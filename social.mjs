export async function account(req,db,owner){
 const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
 if(!owner||!db)return reply({error:'Требуется вход в профиль сайта'},401)
 const stmt=(sql,...args)=>db.prepare(sql).bind(...args)
 const get=()=>stmt('SELECT name,code,saved FROM profiles WHERE owner=?',owner).first()
 const me=await get()
 if(req.method==='GET'){
  if(!me)return reply({profile:null})
  if(new URL(req.url).searchParams.has('restore')){
   const row=await stmt('SELECT snapshot FROM profiles WHERE owner=?',owner).first()
   return reply({snapshot:row?.snapshot||null})
  }
  const links=await stmt('SELECT p.name,p.code,c.accepted,c.sender FROM contacts c JOIN profiles p ON p.code=CASE WHEN c.sender=? THEN c.recipient ELSE c.sender END WHERE c.sender=? OR c.recipient=? LIMIT 200',me.code,me.code,me.code).all()
  return reply({profile:me,links:links.results})
 }
 if(req.method!=='POST'||!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'Неверный формат'},400)
 if(req.headers.get('Origin')&&req.headers.get('Origin')!==new URL(req.url).origin)return reply({error:'Неизвестный источник'},403)
 const raw=await req.text()
 if(raw.length>900000)return reply({error:'Медиатека слишком велика для резервной копии'},413)
 const {action,name,code,snapshot}=JSON.parse(raw)
 if(action==='register'&&typeof name==='string'&&name.trim()){
  const fresh=crypto.randomUUID().replaceAll('-','').slice(0,12)
  await stmt('INSERT INTO profiles(owner,code,name) VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET name=excluded.name',owner,fresh,name.trim().slice(0,30)).run()
  return reply({profile:await get()})
 }
 if(!me)return reply({error:'Сначала создайте профиль'},400)
 if(action==='backup'&&typeof snapshot==='string'){
  const obj=JSON.parse(snapshot)
  if(!Array.isArray(obj.lists)||!Array.isArray(obj.remote))return reply({error:'Ошибка формата'},400)
  await stmt('UPDATE profiles SET snapshot=?,saved=? WHERE owner=?',snapshot,Date.now(),owner).run()
  return reply({ok:true})
 }
 if(typeof code!=='string'||!/^[a-f0-9]{12}$/.test(code)||code===me.code||!await stmt('SELECT code FROM profiles WHERE code=?',code).first())return reply({error:'Проверьте код друга'},400)
 if(action==='invite'){
  await stmt('UPDATE contacts SET accepted=1 WHERE sender=? AND recipient=?',code,me.code).run()
  await stmt('INSERT OR IGNORE INTO contacts(sender,recipient) SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM contacts WHERE sender=? AND recipient=?)',me.code,code,code,me.code).run()
 }else if(action==='accept'){
  await stmt('UPDATE contacts SET accepted=1 WHERE recipient=? AND sender=?',me.code,code).run()
 }else if(action==='remove'){
  await stmt('DELETE FROM contacts WHERE (sender=? AND recipient=?) OR (recipient=? AND sender=?)',me.code,code,me.code,code).run()
 }else return reply({error:'Неизвестное действие'},400)
 return reply({ok:true})
}
