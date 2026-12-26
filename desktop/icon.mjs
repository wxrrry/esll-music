import fs from 'node:fs'
const n=64,size=40+n*n*4+n*n/8,icon=Buffer.alloc(22+size)
icon.writeUInt16LE(1,2);icon.writeUInt16LE(1,4)
icon[6]=icon[7]=n
icon.writeUInt16LE(1,10);icon.writeUInt16LE(32,12)
icon.writeUInt32LE(size,14);icon.writeUInt32LE(22,18)
icon.writeUInt32LE(40,22);icon.writeUInt32LE(n,26);icon.writeUInt32LE(n*2,30)
icon.writeUInt16LE(1,34);icon.writeUInt16LE(32,36)
for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 const k=x-y*.36
 const red=y>=12&&y<52&&((k>7&&k<16)||(k>23&&k<32))
 icon.writeUInt32LE(red?0xfffa2542:0xff0a090a,62+(y*n+x)*4)
}
fs.mkdirSync('desktop/icons',{recursive:true})
fs.writeFileSync('desktop/icons/icon.ico',icon)
