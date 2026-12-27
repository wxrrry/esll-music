const tokens=s=>new Set(String(s||'').normalize('NFKD').toLowerCase().replace(/\([^)]*(?:feat|remaster)[^)]*\)/gi,'').match(/[\p{L}\d]+/gu)||[])
export function similarity(a,b){
 let x=tokens(a),y=tokens(b)
 return 2*[...x].filter(k=>y.has(k)).length/Math.max(1,x.size+y.size)
}
function score(t,x){
 let title=similarity(t.name,x.name),artist=similarity(t.artist.split(/,| & /)[0],x.artist.split(/,| & /)[0])
 const delta=t.d&&x.d?Math.abs(t.d-x.d):null
 const alternate=["live","remix","demo","slowed","cover","instrumental","acoustic","karaoke","sped","ремикс","кавер"].some(k=>tokens(t.name).has(k)!==tokens(x.name).has(k));return (alternate?-.32:0)+.62*title+.32*artist+(delta===null?0:delta<6?.06:delta>15?-.28:0)
}
export function matchQuality(t,x){
 const base=primary(t),other=primary(x)
 const a=scoreAudio(base,other)
 const title=similarity(base.name,other.name)
 const common=similarity(base.artist+' '+base.name,other.name+' '+other.artist)
 let value=Math.max(a,.87*common)
 if(similarity(base.artist,other.artist)<.65||title<.7)value=Math.min(value,.66)
 const alt=['unreleased','leak','reverb','ускоренная','минус','замедленная','remix','demo','live','slowed','cover','sped','instrumental','acoustic','karaoke','nightcore','edit','караоке','ремикс','кавер']
 if(alt.some(k=>tokens(base.name).has(k)!==tokens(other.name).has(k)))value=Math.min(value,.63)
 if(base.d&&other.d&&Math.abs(base.d-other.d)>Math.max(7,.05*base.d))value=Math.min(value,.69)
 if(title===0&&common<.45)value=0
 return Math.max(0,Math.min(1,value))
}
export function primary(t){
 let name=t.name.replace(/\s*[\[(](?:feat\.?|ft\.?|official|original version)[^)\]]*[)\]]/gi,'').trim()
 let artist=t.artist.split(/,| & | feat\.? /i)[0].trim()
 const parts=name.split(/\s+[-–—]\s+/)
 if(t.video&&parts.length===2)[artist,name]=parts
 return {...t,name,artist}
}
function scoreAudio(t,x){
 const base=primary(t),other=primary(x)
 const joined=s=>Array.from(tokens(s)).sort().join('')
 const a=joined(base.name+' '+base.artist),b=joined(other.name)
 const exact=a===b||joined(base.name)===b&&joined(base.artist)===joined(other.artist)
 if(exact&&(!t.d||!x.d||Math.abs(t.d-x.d)<12))return 1
 return score(base,other)
}

