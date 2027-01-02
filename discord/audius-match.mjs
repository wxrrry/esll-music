// Compare actual song titles, including the common "Artist - Title" form,
// without accepting a different artist, remix, live recording, or preview.
function normalize(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('und')
    .replace(/[\p{P}\p{S}]+/gu,' ').replace(/\s+/g,' ').trim()
}
function songTitle(value, artist) {
  let title=String(value || '').trim()
  const pair=title.match(/^(.+?)\s+[-–—:]\s+(.+)$/u)
  if (pair && normalize(pair[1])===normalize(artist)) title=pair[2]
  // Only descriptive upload labels, never version labels like remix or live.
  title=title.replace(/\s*[\[(](?:official\s+)?(?:music\s+)?(?:audio|video|visuali[sz]er|lyrics?)(?:\s+video)?[\])]\s*$/iu,'')
  return normalize(title)
}
export function durationMatches(expected, actual) {
  return Number.isFinite(actual) && actual > 0 && (!expected || Math.abs(actual-expected)<=Math.max(8,Math.min(12,expected*0.03)))
}
export async function matchAudius(track, search) {
  if (!track?.name || !track?.artist || !Number.isFinite(track.d) || track.d < 0) return null
  const title=songTitle(track.name,track.artist), artist=normalize(track.artist)
  if (!title || !artist) return null
  const query=(track.artist+' '+track.name).slice(0,180)
  const result=await search(query)
  const matches=(result?.items||[]).filter(item => /^au:[A-Za-z0-9_-]{1,80}$/.test(item.key || '') &&
    songTitle(item.name,item.artist)===title && normalize(item.artist)===artist &&
    durationMatches(track.d,item.d) && (track.d>0 || item.d>=30))
  const unique=[...new Map(matches.map(item=>[item.key,item])).values()]
  return unique.length===1 ? unique[0] : null
}
