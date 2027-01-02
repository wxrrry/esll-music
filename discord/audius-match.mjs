// A deliberately conservative fallback: do not silently choose a remix,
// uploader or ambiguous result. Matching by metadata is not proof of identity.
function normalize(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('und')
    .replace(/[\p{P}\p{S}]+/gu,' ').replace(/\s+/g,' ').trim()
}
export async function matchAudius(track, search) {
  if (!track?.name || !track?.artist || !Number.isFinite(track.d) || track.d < 30) return null
  const query=(track.artist+' '+track.name).slice(0,180)
  const result=await search(query)
  const title=normalize(track.name), artist=normalize(track.artist)
  const matches=(result?.items||[]).filter(item => /^au:[A-Za-z0-9_-]{1,80}$/.test(item.key || '') &&
    normalize(item.name)===title && normalize(item.artist)===artist &&
    Number.isFinite(item.d) && Math.abs(item.d-track.d)<=3)
  return matches.length===1 ? matches[0] : null
}
