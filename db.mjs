import {DatabaseSync} from 'node:sqlite'
import {readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
export function openDB(memory=false,dir){
 if(!memory)mkdirSync(dir||new URL('./private-data/',import.meta.url),{recursive:true})
 const handle=new DatabaseSync(memory?':memory:':dir?join(dir,'library.sqlite'):new URL('./private-data/library.sqlite',import.meta.url))
 if(handle.prepare('PRAGMA user_version').get().user_version===0){
  handle.exec('BEGIN;'+readFileSync(new URL('./drizzle/0000_library.sql',import.meta.url),'utf8')+'; PRAGMA user_version=1; COMMIT;')
 }
 return {prepare(sql){const stmt=handle.prepare(sql);return {bind(...args){return {first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)}),run:()=>stmt.run(...args)}}}}}
}
