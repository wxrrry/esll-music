// Draw the record at 2x resolution. Reflections follow the concentric grooves.
import { writeFileSync } from 'node:fs'
const n=1024, stride=n*4
const bmp=Buffer.alloc(54+n*stride)
bmp.write('BM')
for(const [i,v] of [[2,bmp.length],[10,54],[14,40],[18,n],[22,n],[28,32]])bmp.writeInt32LE(v,i)
bmp.writeUInt16LE(1,26)
const {cos,sin,abs,pow,round,hypot,atan2,exp}=Math
let seed=17
const noise=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)-.5
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 const dx=x-511.5,dy=y-511.5,r=hypot(dx,dy),a=atan2(dy,dx)
 const shimmer=pow(abs(cos(a+.74)),10)+.47*pow(abs(cos(a-1.08)),18)
 const groove=.48+.31*sin(r*1.41)+.21*cos(r*.52)
 const gap=[229,302,363,414,462,495].some(k=>abs(r-k)<3)
 const dust=noise()*5
 let light=9+groove*17+shimmer*(23+groove*42)+dust
 if(gap||r<206||r>496)light=7+shimmer*21+dust
 if(r>504)light+=18+18*cos(r*1.56)
 const red=exp((cos(a+2.86)-1)*8)*pow(r/512,3)*105
 let rgb=[light+red,light*.98+red*.05,light*1.07+red*.13]
 if(r<185){
  const k=.5+.5*cos(a+2)*r/185
  rgb=[211+k*50+dust*2,15+k*65+dust*2,44+k*35+dust*2]
  if(abs(r-169)<1||abs(r-91)<1)rgb=rgb.map(v=>v*.76)
  if(r<14)rgb=[14,11,13]
  else if(r<17)rgb=[143,10,26]
 }
 const i=54+(n-y-1)*stride+x*4
 for(let c=0;c<3;c++)bmp[i+c]=Math.max(0,Math.min(255,round(rgb[2-c])))
 bmp[i+3]=255
}
writeFileSync(process.argv[2],bmp)
